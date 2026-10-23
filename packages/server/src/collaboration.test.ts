import { afterEach, describe, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createBlock, demoFlow, type Flow } from "@killer-sb/domain";
import {
  diffFlows,
  editorPermissions,
  ownerPermissions,
  viewerPermissions,
  type Delta,
} from "@killer-sb/domain/collaboration";
import { LocalRepository } from "./index";
import { CollaborationRepository } from "./collaboration";
import { testDatabase, cleanTestDatabases } from "./test-database";
const opened: LocalRepository[] = [],
  temporary: string[] = [];
afterEach(async () => {
  for (const repo of opened.splice(0)) await repo.db.close();
  await cleanTestDatabases();
  for (const directory of temporary.splice(0)) {
    if (!path.basename(directory).startsWith("flowbot-collab-test-"))
      throw new Error("Unexpected cleanup path");
    rmSync(directory, { recursive: true });
  }
});
async function setup(filename?: string, key = randomBytes(32)) {
  const local = new LocalRepository(filename ?? (await testDatabase()), key);
  opened.push(local);
  return new CollaborationRepository(local);
}
async function account(repo: CollaborationRepository, name = "Первый") {
  return await repo.register({
    name,
    email: `${randomUUID()}@example.test`,
    password: "test-password-only-2026",
  });
}
async function shared(input?: CollaborationRepository) {
  const repo = input ?? (await setup());
  const first = await account(repo),
    second = await account(repo, "Второй"),
    project = first.projects[0];
  await repo.importLegacy(first.user.id, project.id, {
    schemaVersion: 1,
    flow: demoFlow,
    publication: null,
  });
  await repo.changeMember(first.user.id, project.id, {
    email: second.user.email,
    permissions: editorPermissions,
  });
  return {
    repo,
    first,
    second,
    project,
    doc: demoFlow.id,
    a: randomUUID(),
    b: randomUUID(),
  };
}
function command(
  editorId: string,
  delta?: Delta,
  tokens = {},
  kind: "edit" | "undo" | "redo" | "layout" = "edit",
  groupId?: string,
) {
  return { operationId: randomUUID(), editorId, kind, delta, tokens, groupId };
}
describe("accounts and project isolation", () => {
  it("hashes passwords, uses revocable sessions and scopes project capabilities", async () => {
    const { repo, first, second, project } = await shared();
    expect((await repo.session(first.token))?.id).toBe(first.user.id);
    expect(
      await repo.repository.db
        .prepare("SELECT password,payload FROM accounts WHERE id=?")
        .get(first.user.id),
    ).not.toMatchObject({ password: "test-password-only-2026" });
    expect(
      JSON.stringify(
        await repo.repository.db.prepare("SELECT * FROM accounts").all(),
      ),
    ).not.toContain(first.user.email);
    expect(
      (await repo.permission(first.user.id, project.id)).permissions,
    ).toEqual(ownerPermissions);
    await expect(
      (async () =>
        await repo.permission(second.user.id, project.id, "publish"))(),
    ).rejects.toThrow("Недостаточно");
    const other = await repo.createProject(second.user.id, "Личный");
    await expect(
      (async () => await repo.documents(first.user.id, other.id))(),
    ).rejects.toThrow("Нет доступа");
    const logged = await repo.login({
      email: first.user.email.toUpperCase(),
      password: "test-password-only-2026",
    });
    expect(logged.user.id).toBe(first.user.id);
    await repo.logout(logged.token);
    expect(await repo.session(logged.token)).toBeNull();
    await expect(
      repo.login({ email: first.user.email, password: "wrong" }),
    ).rejects.toThrow("Неверный email или пароль");
  });
  it("protects the owner and prevents granting capabilities the manager does not possess", async () => {
    const { repo, first, second, project } = await shared();
    await expect(
      (async () =>
        await repo.changeMember(second.user.id, project.id, {
          email: first.user.email,
          permissions: null,
        }))(),
    ).rejects.toThrow("Недостаточно");
    await expect(
      (async () =>
        await repo.changeMember(first.user.id, project.id, {
          email: first.user.email,
          permissions: viewerPermissions,
        }))(),
    ).rejects.toThrow("владельца");
    await repo.changeMember(first.user.id, project.id, {
      email: second.user.email,
      permissions: { ...editorPermissions, members: true },
    });
    const third = await account(repo, "Третий");
    await expect(
      (async () =>
        await repo.changeMember(second.user.id, project.id, {
          email: third.user.email,
          permissions: ownerPermissions,
        }))(),
    ).rejects.toThrow("только владелец");
  });
  it("claims old bots only for the first account and imports old drafts once", async () => {
    const repo = await setup();
    await repo.repository.saveBot("42", "Test", "test", "TEST_ONLY");
    const first = await account(repo),
      second = await account(repo);
    expect(await repo.repository.listBots(first.projects[0].id)).toHaveLength(
      1,
    );
    expect(second.projects).toHaveLength(0);
    await repo.importLegacy(first.user.id, first.projects[0].id, {
      schemaVersion: 1,
      flow: demoFlow,
      publication: null,
    });
    await expect(
      (async () =>
        await repo.importLegacy(first.user.id, first.projects[0].id, {
          schemaVersion: 1,
          flow: demoFlow,
          publication: null,
        }))(),
    ).rejects.toThrow("уже");
  });
});
describe("exclusive block leases and shared changes", () => {
  it("keeps one start when two editors concurrently delete different starts", async () => {
    const { repo, first, second, project, doc, a, b } = await shared();
    const extra = {
      ...createBlock("start", "extra-start", { x: 100, y: 800 }),
      text: "/lesson",
    };
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, [
        { entity: "node", id: extra.id, before: null, after: extra },
      ]),
    );
    const before = (await repo.snapshot(first.user.id, project.id, doc)).flow;
    const remove = (id: string) =>
      diffFlows(before, {
        ...before,
        nodes: before.nodes.filter((node) => node.id !== id),
        edges: before.edges.filter((edge) => edge.source !== id),
      });
    const results = await Promise.allSettled([
      repo.command(first.user.id, project.id, doc, command(a, remove("start"))),
      repo.command(
        second.user.id,
        project.id,
        doc,
        command(b, remove(extra.id)),
      ),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.filter((result) => result.status === "rejected"),
    ).toHaveLength(1);
    expect(
      (await repo.snapshot(first.user.id, project.id, doc)).flow.nodes.filter(
        (node) => node.kind === "start",
      ),
    ).toHaveLength(1);
  });
  it("saves extra starts, undoes their creation/deletion, and atomically protects the last", async () => {
    const { repo, first, project, doc, a } = await shared();
    const node = {
      ...createBlock("start", "extra-start", { x: 100, y: 800 }),
      text: "/lesson",
    };
    const addition = [
      { entity: "node" as const, id: node.id, before: null, after: node },
    ];
    await repo.command(first.user.id, project.id, doc, command(a, addition));
    expect(
      (await repo.snapshot(first.user.id, project.id, doc)).flow.nodes.filter(
        (item) => item.kind === "start",
      ),
    ).toHaveLength(2);
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, {}, "undo"),
    );
    expect(
      (await repo.snapshot(first.user.id, project.id, doc)).flow.nodes.some(
        (item) => item.id === node.id,
      ),
    ).toBe(false);
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, {}, "redo"),
    );
    const before = (await repo.snapshot(first.user.id, project.id, doc)).flow;
    const after = {
      ...before,
      nodes: before.nodes.filter((item) => item.id !== "start"),
      edges: before.edges.filter((edge) => edge.source !== "start"),
    };
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, diffFlows(before, after)),
    );
    const lastRemoval = [
      { entity: "node" as const, id: node.id, before: node, after: null },
    ];
    await expect(
      repo.command(first.user.id, project.id, doc, command(a, lastRemoval)),
    ).rejects.toThrow("Последний стартовый");
    expect(
      (await repo.snapshot(first.user.id, project.id, doc)).flow.nodes.some(
        (item) => item.id === node.id,
      ),
    ).toBe(true);
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, {}, "undo"),
    );
    expect(
      diffFlows(
        before,
        (await repo.snapshot(first.user.id, project.id, doc)).flow,
      ),
    ).toEqual([]);
  });
  it("rejects concurrent edits to one block while allowing another block", async () => {
    const { repo, first, second, project, doc, a, b } = await shared();
    const lease = await repo.acquire(
      first.user.id,
      project.id,
      doc,
      "welcome",
      a,
    );
    await expect(
      (async () =>
        await repo.acquire(second.user.id, project.id, doc, "welcome", b))(),
    ).rejects.toThrow("Первый");
    await expect(
      (async () =>
        await repo.acquire(first.user.id, project.id, doc, "welcome", b))(),
    ).rejects.toThrow("Первый");
    const other = await repo.acquire(
      second.user.id,
      project.id,
      doc,
      "courses",
      b,
    );
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(
        a,
        [
          {
            entity: "field",
            id: "welcome",
            field: "text",
            before: demoFlow.nodes.find((n) => n.id === "welcome")!.text,
            after: "Автор A",
          },
        ],
        { welcome: lease.token },
      ),
    );
    await repo.command(
      second.user.id,
      project.id,
      doc,
      command(
        b,
        [
          {
            entity: "field",
            id: "courses",
            field: "text",
            before: demoFlow.nodes.find((n) => n.id === "courses")!.text,
            after: "Автор B",
          },
        ],
        { courses: other.token },
      ),
    );
    const flow = (await repo.snapshot(first.user.id, project.id, doc)).flow;
    expect(flow.nodes.find((n) => n.id === "welcome")?.text).toBe("Автор A");
    expect(flow.nodes.find((n) => n.id === "courses")?.text).toBe("Автор B");
    expect(
      (await repo.events(second.user.id, project.id, doc, 0)).map(
        (event) => event.actorId,
      ),
    ).toEqual([first.user.id, second.user.id]);
    await expect(
      (async () =>
        await repo.command(
          second.user.id,
          project.id,
          doc,
          command(
            b,
            [
              {
                entity: "position",
                id: "welcome",
                before: flow.nodes[1].position,
                after: { x: 0, y: 0 },
              },
            ],
            {},
            "layout",
          ),
        ))(),
    ).rejects.toThrow("Первый");
  });
  it("fences expired and replaced leases and revokes access immediately", async () => {
    const { repo, first, second, project, doc, a, b } = await shared();
    const old = await repo.acquire(
      first.user.id,
      project.id,
      doc,
      "welcome",
      a,
    );
    const current = await repo.acquire(
      first.user.id,
      project.id,
      doc,
      "welcome",
      a,
    );
    await expect(
      (async () =>
        await repo.renew(
          first.user.id,
          project.id,
          doc,
          "welcome",
          a,
          old.token,
        ))(),
    ).rejects.toThrow("истекло");
    await repo.release(first.user.id, project.id, doc, "welcome", a, old.token);
    expect(await repo.leases(project.id, doc)).toHaveLength(1);
    await repo.db.prepare("UPDATE editor_leases SET expires_at=0").run();
    const next = await repo.acquire(
      second.user.id,
      project.id,
      doc,
      "welcome",
      b,
    );
    expect(next.generation).not.toBe(current.generation);
    await expect(
      (async () =>
        await repo.renew(
          first.user.id,
          project.id,
          doc,
          "welcome",
          a,
          current.token,
        ))(),
    ).rejects.toThrow("истекло");
    await repo.changeMember(first.user.id, project.id, {
      email: second.user.email,
      permissions: viewerPermissions,
    });
    expect(await repo.leases(project.id, doc)).toHaveLength(0);
    await expect(
      (async () =>
        await repo.renew(
          second.user.id,
          project.id,
          doc,
          "welcome",
          b,
          next.token,
        ))(),
    ).rejects.toThrow("Недостаточно");
    await expect(
      (async () =>
        await repo.command(
          second.user.id,
          project.id,
          doc,
          command(b, undefined, {}, "undo"),
        ))(),
    ).rejects.toThrow("Недостаточно");
    await repo.changeMember(first.user.id, project.id, {
      email: second.user.email,
      permissions: null,
    });
    await expect(
      (async () => await repo.events(second.user.id, project.id, doc, 0))(),
    ).rejects.toThrow("Нет доступа");
  });
  it("deduplicates commands, rejects stale expected values and bypass attempts atomically", async () => {
    const { repo, first, project, doc, a } = await shared();
    const lease = await repo.acquire(
      first.user.id,
      project.id,
      doc,
      "welcome",
      a,
    );
    const before = (await repo.snapshot(first.user.id, project.id, doc)).flow,
      after = {
        ...before,
        nodes: before.nodes.map((node) =>
          node.id === "welcome" ? { ...node, text: "Новый" } : node,
        ),
      };
    const input = command(a, diffFlows(before, after), {
      welcome: lease.token,
    });
    const event = await repo.command(first.user.id, project.id, doc, input);
    expect(
      (await repo.command(first.user.id, project.id, doc, input)).revision,
    ).toBe(event.revision);
    expect((await repo.history(first.user.id, project.id, doc)).undo).toBe(1);
    await expect(
      (async () =>
        await repo.command(first.user.id, project.id, doc, {
          ...input,
          delta: [{ ...input.delta![0], after: "Другое" }],
        }))(),
    ).rejects.toThrow("уже");
    await expect(
      (async () =>
        await repo.command(
          first.user.id,
          project.id,
          doc,
          command(a, diffFlows(before, after), { welcome: lease.token }),
        ))(),
    ).rejects.toThrow("конфликтует");
    await expect(
      (async () =>
        await repo.command(
          first.user.id,
          project.id,
          doc,
          command(
            a,
            [
              {
                entity: "node",
                id: "welcome",
                before: after.nodes[1],
                after: { ...after.nodes[1], text: "Bypass" },
              },
            ],
            { welcome: lease.token },
          ),
        ))(),
    ).rejects.toThrow("отдельными полями");
    await expect(
      (async () =>
        await repo.command(
          first.user.id,
          project.id,
          doc,
          command(
            a,
            [
              {
                entity: "node",
                id: "welcome",
                before: after.nodes[1],
                after: null,
              },
            ],
            { welcome: lease.token },
          ),
        ))(),
    ).rejects.toThrow("конфликтует");
    expect((await repo.snapshot(first.user.id, project.id, doc)).revision).toBe(
      1,
    );
  });
});
describe("personal persistent history", () => {
  it("persists inert message code encrypted across reconnect and personal undo/redo, enforcing its size", async () => {
    const { repo, first, project, doc, a } = await shared();
    const lease = await repo.acquire(
      first.user.id,
      project.id,
      doc,
      "welcome",
      a,
    );
    const before = (await repo.snapshot(first.user.id, project.id, doc)).flow;
    const code = 'lesson = "Алгебра"\n  next_lesson(lesson)\n';
    const after = structuredClone(before);
    after.nodes.find((node) => node.id === "welcome")!.code = code;
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, diffFlows(before, after), { welcome: lease.token }),
    );
    const reopened = new CollaborationRepository(repo.repository);
    expect(
      (await reopened.snapshot(first.user.id, project.id, doc)).flow.nodes.find(
        (node) => node.id === "welcome",
      ),
    ).toMatchObject({
      code,
      text: before.nodes.find((node) => node.id === "welcome")!.text,
    });
    expect(
      JSON.stringify(
        await repo.db.prepare("SELECT payload FROM editor_documents").all(),
      ),
    ).not.toContain("next_lesson");
    await reopened.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, { welcome: lease.token }, "undo"),
    );
    expect(
      (await reopened.snapshot(first.user.id, project.id, doc)).flow,
    ).toEqual(before);
    await reopened.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, { welcome: lease.token }, "redo"),
    );
    const restored = (await reopened.snapshot(first.user.id, project.id, doc))
      .flow;
    expect(restored).toEqual(after);
    const oversized = structuredClone(restored);
    oversized.nodes.find((node) => node.id === "welcome")!.code = "x".repeat(
      32769,
    );
    await expect(
      reopened.command(
        first.user.id,
        project.id,
        doc,
        command(a, diffFlows(restored, oversized), { welcome: lease.token }),
      ),
    ).rejects.toThrow();
    expect(
      (await reopened.snapshot(first.user.id, project.id, doc)).flow,
    ).toEqual(restored);
  });
  it("persists HTML, URL buttons and colors, undoing the type/color change with its arrow", async () => {
    const { repo, first, second, project, doc, a } = await shared();
    const lease = await repo.acquire(
      first.user.id,
      project.id,
      doc,
      "welcome",
      a,
    );
    const before = (await repo.snapshot(first.user.id, project.id, doc)).flow;
    const after = structuredClone(before);
    const node = after.nodes.find((node) => node.id === "welcome")!;
    node.textFormat = "html";
    node.text = "<b>Привет, {first_name}!</b>";
    node.buttons[0] = {
      ...node.buttons[0],
      action: "url",
      url: "https://example.com",
      style: "success",
    };
    after.edges = after.edges.filter(
      (edge) =>
        !(
          edge.source === "welcome" && edge.sourceHandle === node.buttons[0].id
        ),
    );
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, diffFlows(before, after), { welcome: lease.token }),
    );
    expect((await repo.snapshot(second.user.id, project.id, doc)).flow).toEqual(
      after,
    );
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, { welcome: lease.token }, "undo"),
    );
    const restored = (await repo.snapshot(first.user.id, project.id, doc)).flow;
    expect(restored.nodes).toEqual(before.nodes);
    expect(
      restored.edges.slice().sort((a, b) => a.id.localeCompare(b.id)),
    ).toEqual(before.edges.slice().sort((a, b) => a.id.localeCompare(b.id)));
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, { welcome: lease.token }, "redo"),
    );
    expect((await repo.snapshot(second.user.id, project.id, doc)).flow).toEqual(
      after,
    );
  });
  it("replays compact journal entries across two connections and ignores rolled-back cached writes", async () => {
    const directory = mkdtempSync(
      path.join(os.tmpdir(), "flowbot-collab-test-"),
    );
    temporary.push(directory);
    const filename = path.join(directory, "test.sqlite"),
      key = randomBytes(32);
    const { repo, first, second, project, doc, a, b } = await shared(
      await setup(filename, key),
    );
    const peer = await setup(filename, key);
    const one = await repo.acquire(
        first.user.id,
        project.id,
        doc,
        "welcome",
        a,
      ),
      two = await peer.acquire(second.user.id, project.id, doc, "courses", b);
    const initial = (await repo.snapshot(first.user.id, project.id, doc)).flow;
    await expect(
      (async () =>
        await repo.repository.transaction(async () => {
          await repo.command(
            first.user.id,
            project.id,
            doc,
            command(
              a,
              [
                {
                  entity: "field",
                  id: "welcome",
                  field: "text",
                  before: initial.nodes[1].text,
                  after: "Rolled back",
                },
              ],
              { welcome: one.token },
            ),
          );
          await repo.snapshot(first.user.id, project.id, doc);
          throw new Error("outer rollback");
        }))(),
    ).rejects.toThrow("outer rollback");
    let courses = initial.nodes.find((node) => node.id === "courses")!.text;
    for (let i = 0; i < 30; i++) {
      await peer.command(
        second.user.id,
        project.id,
        doc,
        command(
          b,
          [
            {
              entity: "field",
              id: "courses",
              field: "text",
              before: courses,
              after: `Peer ${i}`,
            },
          ],
          { courses: two.token },
        ),
      );
      courses = `Peer ${i}`;
      const current = (await repo.snapshot(first.user.id, project.id, doc))
        .flow;
      expect(current.nodes[1].text).toBe(initial.nodes[1].text);
      expect(current.nodes.find((node) => node.id === "courses")!.text).toBe(
        courses,
      );
    }
    const row = await repo.db
      .prepare(
        "SELECT checkpoint_revision,revision FROM editor_documents WHERE project_id=? AND id=?",
      )
      .get(project.id, doc);
    expect(row).toMatchObject({ checkpoint_revision: 25, revision: 30 });
    const reopened = await setup(filename, key);
    expect(
      (await reopened.snapshot(first.user.id, project.id, doc)).flow.nodes.find(
        (node) => node.id === "courses",
      )!.text,
    ).toBe("Peer 29");
  });
  it("migrates an existing full-snapshot document without replaying its old events twice", async () => {
    const directory = mkdtempSync(
      path.join(os.tmpdir(), "flowbot-collab-test-"),
    );
    temporary.push(directory);
    const filename = path.join(directory, "legacy.sqlite"),
      key = randomBytes(32);
    const { repo, first, project, doc, a } = await shared(
      await setup(filename, key),
    );
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, [
        {
          entity: "title",
          id: "title",
          before: demoFlow.title,
          after: "Existing snapshot",
        },
      ]),
    );
    const snapshot = await repo.snapshot(first.user.id, project.id, doc);
    await repo.db
      .prepare(
        "UPDATE editor_documents SET payload=? WHERE project_id=? AND id=?",
      )
      .run(
        repo.repository.encode(
          { flow: snapshot.flow, publication: null },
          `document:${project.id}:${doc}`,
        ),
        project.id,
        doc,
      );
    await repo.db.exec(
      "ALTER TABLE editor_documents DROP COLUMN checkpoint_revision",
    );
    await repo.db.close();
    opened.splice(opened.indexOf(repo.repository), 1);
    const migrated = await setup(filename, key);
    expect(
      (await migrated.snapshot(first.user.id, project.id, doc)).flow.title,
    ).toBe("Existing snapshot");
    expect(
      await migrated.db
        .prepare(
          "SELECT checkpoint_revision FROM editor_documents WHERE project_id=? AND id=?",
        )
        .get(project.id, doc),
    ).toMatchObject({ checkpoint_revision: 1 });
  });
  it("restores deleted blocks and arrows as one action; a move does not clear redo", async () => {
    const { repo, first, project, doc, a } = await shared();
    const before = (await repo.snapshot(first.user.id, project.id, doc)).flow;
    const after = {
      ...before,
      nodes: before.nodes.filter((node) => node.id !== "courses"),
      edges: before.edges.filter(
        (edge) => edge.source !== "courses" && edge.target !== "courses",
      ),
    };
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, diffFlows(before, after)),
    );
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, {}, "undo"),
    );
    const restored = (await repo.snapshot(first.user.id, project.id, doc)).flow;
    expect(
      [...restored.nodes].sort((a, b) => a.id.localeCompare(b.id)),
    ).toEqual([...before.nodes].sort((a, b) => a.id.localeCompare(b.id)));
    expect(
      [...restored.edges].sort((a, b) => a.id.localeCompare(b.id)),
    ).toEqual([...before.edges].sort((a, b) => a.id.localeCompare(b.id)));
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(
        a,
        [
          {
            entity: "position",
            id: "courses",
            before: before.nodes.find((node) => node.id === "courses")!
              .position,
            after: { x: 1500, y: 900 },
          },
        ],
        {},
        "layout",
      ),
    );
    expect(await repo.history(first.user.id, project.id, doc)).toEqual({
      undo: 0,
      redo: 1,
    });
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, {}, "redo"),
    );
    expect(
      (await repo.snapshot(first.user.id, project.id, doc)).flow.nodes.some(
        (node) => node.id === "courses",
      ),
    ).toBe(false);
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, {}, "undo"),
    );
    const flow = (await repo.snapshot(first.user.id, project.id, doc)).flow;
    expect(flow.nodes.find((node) => node.id === "courses")?.position).toEqual({
      x: 1500,
      y: 900,
    });
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, [
        {
          entity: "title",
          id: "title",
          before: flow.title,
          after: "Новая ветка",
        },
      ]),
    );
    expect(await repo.history(first.user.id, project.id, doc)).toEqual({
      undo: 1,
      redo: 0,
    });
  });
  it("commits publication and bot activation together, without adding an undo action", async () => {
    const { repo, first, project, doc } = await shared();
    await repo.repository.saveBot(
      "42",
      "Test",
      "test",
      "TEST_ONLY",
      project.id,
    );
    await expect(
      (async () =>
        await repo.repository.transaction(async () => {
          const publication = await repo.repository.activate("42", demoFlow);
          await repo.savePublication(
            first.user.id,
            project.id,
            doc,
            publication,
          );
          throw new Error("rollback test");
        }))(),
    ).rejects.toThrow("rollback test");
    expect((await repo.repository.bot("42"))?.enabled).toBe(0);
    expect(
      (await repo.snapshot(first.user.id, project.id, doc)).publication,
    ).toBeNull();
    const publication = await repo.repository.transaction(async () => {
      const publication = await repo.repository.activate("42", demoFlow);
      await repo.savePublication(first.user.id, project.id, doc, publication);
      return publication;
    });
    expect(
      (await repo.snapshot(first.user.id, project.id, doc)).publication,
    ).toEqual(publication);
    expect((await repo.history(first.user.id, project.id, doc)).undo).toBe(0);
  });
  it("undoes only personal changes and preserves the current block position", async () => {
    const { repo, first, second, project, doc, a, b } = await shared();
    const one = await repo.acquire(
        first.user.id,
        project.id,
        doc,
        "welcome",
        a,
      ),
      two = await repo.acquire(second.user.id, project.id, doc, "courses", b);
    const flow = (await repo.snapshot(first.user.id, project.id, doc)).flow;
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(
        a,
        [
          {
            entity: "field",
            id: "welcome",
            field: "text",
            before: flow.nodes[1].text,
            after: "Изменён",
          },
        ],
        { welcome: one.token },
      ),
    );
    await repo.command(
      second.user.id,
      project.id,
      doc,
      command(
        b,
        [
          {
            entity: "field",
            id: "courses",
            field: "text",
            before: flow.nodes.find((n) => n.id === "courses")!.text,
            after: "Другой автор",
          },
        ],
        { courses: two.token },
      ),
    );
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(
        a,
        [
          {
            entity: "position",
            id: "welcome",
            before: flow.nodes[1].position,
            after: { x: 1500, y: 700 },
          },
        ],
        { welcome: one.token },
        "layout",
      ),
    );
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, { welcome: one.token }, "undo"),
    );
    const result = await repo.snapshot(first.user.id, project.id, doc);
    expect(result.flow.nodes[1].text).toBe(flow.nodes[1].text);
    expect(result.flow.nodes[1].position).toEqual({ x: 1500, y: 700 });
    expect(result.flow.nodes.find((n) => n.id === "courses")!.text).toBe(
      "Другой автор",
    );
    expect(result.history).toEqual({ undo: 0, redo: 1 });
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, { welcome: one.token }, "redo"),
    );
    expect(
      (await repo.snapshot(first.user.id, project.id, doc)).flow.nodes[1].text,
    ).toBe("Изменён");
  });
  it("retains 50 actions after reopening the database, not fifty full-flow copies", async () => {
    const directory = mkdtempSync(
      path.join(os.tmpdir(), "flowbot-collab-test-"),
    );
    temporary.push(directory);
    const filename = path.join(directory, "test.sqlite"),
      key = randomBytes(32),
      { repo, first, project, doc, a } = await shared(
        await setup(filename, key),
      );
    let before: Flow = (await repo.snapshot(first.user.id, project.id, doc))
      .flow;
    for (let i = 0; i < 55; i++) {
      const after = { ...before, title: `Лист ${i}` };
      await repo.command(
        first.user.id,
        project.id,
        doc,
        command(a, diffFlows(before, after)),
      );
      before = after;
    }
    expect(await repo.history(first.user.id, project.id, doc)).toEqual({
      undo: 50,
      redo: 0,
    });
    await repo.repository.db.close();
    opened.splice(opened.indexOf(repo.repository), 1);
    const reopened = await setup(filename, key);
    expect((await reopened.session(first.token))?.id).toBe(first.user.id);
    expect(
      (await reopened.snapshot(first.user.id, project.id, doc)).history.undo,
    ).toBe(50);
    for (let i = 0; i < 50; i++)
      await reopened.command(
        first.user.id,
        project.id,
        doc,
        command(a, undefined, {}, "undo"),
      );
    expect(
      (await reopened.snapshot(first.user.id, project.id, doc)).flow.title,
    ).toBe("Лист 4");
    await expect(
      (async () =>
        await reopened.command(
          first.user.id,
          project.id,
          doc,
          command(a, undefined, {}, "undo"),
        ))(),
    ).rejects.toThrow("Нет действий");
  });
  it("groups typing, excludes moves and rejects undo that would erase a colleague's edits", async () => {
    const { repo, first, second, project, doc, a, b } = await shared();
    const node = createBlock("message", randomUUID(), { x: 900, y: 900 });
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, [{ entity: "node", id: node.id, before: null, after: node }]),
    );
    const lease = await repo.acquire(
      second.user.id,
      project.id,
      doc,
      node.id,
      b,
    );
    await repo.command(
      second.user.id,
      project.id,
      doc,
      command(
        b,
        [
          {
            entity: "field",
            id: node.id,
            field: "text",
            before: node.text,
            after: "A",
          },
        ],
        { [node.id]: lease.token },
        "edit",
        "typing",
      ),
    );
    await repo.command(
      second.user.id,
      project.id,
      doc,
      command(
        b,
        [
          {
            entity: "field",
            id: node.id,
            field: "text",
            before: "A",
            after: "AB",
          },
        ],
        { [node.id]: lease.token },
        "edit",
        "typing",
      ),
    );
    expect((await repo.history(second.user.id, project.id, doc)).undo).toBe(1);
    await repo.release(
      second.user.id,
      project.id,
      doc,
      node.id,
      b,
      lease.token,
    );
    await expect(
      (async () =>
        await repo.command(
          first.user.id,
          project.id,
          doc,
          command(a, undefined, {}, "undo"),
        ))(),
    ).rejects.toThrow("конфликтует");
    await repo.command(
      second.user.id,
      project.id,
      doc,
      command(b, undefined, {}, "undo"),
    );
    expect(
      (await repo.snapshot(first.user.id, project.id, doc)).flow.nodes.at(-1)
        ?.text,
    ).toBe(node.text);
    await repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, {}, "undo"),
    );
    expect(
      (await repo.snapshot(first.user.id, project.id, doc)).flow.nodes.some(
        (item) => item.id === node.id,
      ),
    ).toBe(false);
  });
});
