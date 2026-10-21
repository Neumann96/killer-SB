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

const opened: LocalRepository[] = [],
  temporary: string[] = [];
afterEach(() => {
  for (const repo of opened.splice(0)) repo.db.close();
  for (const directory of temporary.splice(0)) {
    if (!path.basename(directory).startsWith("flowbot-collab-test-"))
      throw new Error("Unexpected cleanup path");
    rmSync(directory, { recursive: true });
  }
});
function setup(filename = ":memory:", key = randomBytes(32)) {
  const local = new LocalRepository(filename, key);
  opened.push(local);
  return new CollaborationRepository(local);
}
async function account(repo: CollaborationRepository, name = "Первый") {
  return repo.register({
    name,
    email: `${randomUUID()}@example.test`,
    password: "test-password-only-2026",
  });
}
async function shared(repo = setup()) {
  const first = await account(repo),
    second = await account(repo, "Второй"),
    project = first.projects[0];
  repo.importLegacy(first.user.id, project.id, {
    schemaVersion: 1,
    flow: demoFlow,
    publication: null,
  });
  repo.changeMember(first.user.id, project.id, {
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
    expect(repo.session(first.token)?.id).toBe(first.user.id);
    expect(
      repo.repository.db
        .prepare("SELECT password,payload FROM accounts WHERE id=?")
        .get(first.user.id),
    ).not.toMatchObject({ password: "test-password-only-2026" });
    expect(
      JSON.stringify(
        repo.repository.db.prepare("SELECT * FROM accounts").all(),
      ),
    ).not.toContain(first.user.email);
    expect(repo.permission(first.user.id, project.id).permissions).toEqual(
      ownerPermissions,
    );
    expect(() =>
      repo.permission(second.user.id, project.id, "publish"),
    ).toThrow("Недостаточно");
    const other = repo.createProject(second.user.id, "Личный");
    expect(() => repo.documents(first.user.id, other.id)).toThrow(
      "Нет доступа",
    );
    const logged = await repo.login({
      email: first.user.email.toUpperCase(),
      password: "test-password-only-2026",
    });
    expect(logged.user.id).toBe(first.user.id);
    repo.logout(logged.token);
    expect(repo.session(logged.token)).toBeNull();
    await expect(
      repo.login({ email: first.user.email, password: "wrong" }),
    ).rejects.toThrow("Неверный email или пароль");
  });
  it("protects the owner and prevents granting capabilities the manager does not possess", async () => {
    const { repo, first, second, project } = await shared();
    expect(() =>
      repo.changeMember(second.user.id, project.id, {
        email: first.user.email,
        permissions: null,
      }),
    ).toThrow("Недостаточно");
    expect(() =>
      repo.changeMember(first.user.id, project.id, {
        email: first.user.email,
        permissions: viewerPermissions,
      }),
    ).toThrow("владельца");
    repo.changeMember(first.user.id, project.id, {
      email: second.user.email,
      permissions: { ...editorPermissions, members: true },
    });
    const third = await account(repo, "Третий");
    expect(() =>
      repo.changeMember(second.user.id, project.id, {
        email: third.user.email,
        permissions: ownerPermissions,
      }),
    ).toThrow("только владелец");
  });
  it("claims old bots only for the first account and imports old drafts once", async () => {
    const repo = setup();
    repo.repository.saveBot("42", "Test", "test", "TEST_ONLY");
    const first = await account(repo),
      second = await account(repo);
    expect(repo.repository.listBots(first.projects[0].id)).toHaveLength(1);
    expect(second.projects).toHaveLength(0);
    repo.importLegacy(first.user.id, first.projects[0].id, {
      schemaVersion: 1,
      flow: demoFlow,
      publication: null,
    });
    expect(() =>
      repo.importLegacy(first.user.id, first.projects[0].id, {
        schemaVersion: 1,
        flow: demoFlow,
        publication: null,
      }),
    ).toThrow("уже");
  });
});
describe("exclusive block leases and shared changes", () => {
  it("rejects concurrent edits to one block while allowing another block", async () => {
    const { repo, first, second, project, doc, a, b } = await shared();
    const lease = repo.acquire(first.user.id, project.id, doc, "welcome", a);
    expect(() =>
      repo.acquire(second.user.id, project.id, doc, "welcome", b),
    ).toThrow("Первый");
    expect(() =>
      repo.acquire(first.user.id, project.id, doc, "welcome", b),
    ).toThrow("Первый");
    const other = repo.acquire(second.user.id, project.id, doc, "courses", b);
    repo.command(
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
    repo.command(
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
    const flow = repo.snapshot(first.user.id, project.id, doc).flow;
    expect(flow.nodes.find((n) => n.id === "welcome")?.text).toBe("Автор A");
    expect(flow.nodes.find((n) => n.id === "courses")?.text).toBe("Автор B");
    expect(
      repo
        .events(second.user.id, project.id, doc, 0)
        .map((event) => event.actorId),
    ).toEqual([first.user.id, second.user.id]);
    expect(() =>
      repo.command(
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
      ),
    ).toThrow("Первый");
  });
  it("fences expired and replaced leases and revokes access immediately", async () => {
    const { repo, first, second, project, doc, a, b } = await shared();
    const old = repo.acquire(first.user.id, project.id, doc, "welcome", a);
    const current = repo.acquire(first.user.id, project.id, doc, "welcome", a);
    expect(() =>
      repo.renew(first.user.id, project.id, doc, "welcome", a, old.token),
    ).toThrow("истекло");
    repo.release(first.user.id, project.id, doc, "welcome", a, old.token);
    expect(repo.leases(project.id, doc)).toHaveLength(1);
    repo.db.prepare("UPDATE editor_leases SET expires_at=0").run();
    const next = repo.acquire(second.user.id, project.id, doc, "welcome", b);
    expect(next.generation).not.toBe(current.generation);
    expect(() =>
      repo.renew(first.user.id, project.id, doc, "welcome", a, current.token),
    ).toThrow("истекло");
    repo.changeMember(first.user.id, project.id, {
      email: second.user.email,
      permissions: viewerPermissions,
    });
    expect(repo.leases(project.id, doc)).toHaveLength(0);
    expect(() =>
      repo.renew(second.user.id, project.id, doc, "welcome", b, next.token),
    ).toThrow("Недостаточно");
    expect(() =>
      repo.command(
        second.user.id,
        project.id,
        doc,
        command(b, undefined, {}, "undo"),
      ),
    ).toThrow("Недостаточно");
    repo.changeMember(first.user.id, project.id, {
      email: second.user.email,
      permissions: null,
    });
    expect(() => repo.events(second.user.id, project.id, doc, 0)).toThrow(
      "Нет доступа",
    );
  });
  it("deduplicates commands, rejects stale expected values and bypass attempts atomically", async () => {
    const { repo, first, project, doc, a } = await shared();
    const lease = repo.acquire(first.user.id, project.id, doc, "welcome", a);
    const before = repo.snapshot(first.user.id, project.id, doc).flow,
      after = {
        ...before,
        nodes: before.nodes.map((node) =>
          node.id === "welcome" ? { ...node, text: "Новый" } : node,
        ),
      };
    const input = command(a, diffFlows(before, after), {
      welcome: lease.token,
    });
    const event = repo.command(first.user.id, project.id, doc, input);
    expect(repo.command(first.user.id, project.id, doc, input).revision).toBe(
      event.revision,
    );
    expect(repo.history(first.user.id, project.id, doc).undo).toBe(1);
    expect(() =>
      repo.command(first.user.id, project.id, doc, {
        ...input,
        delta: [{ ...input.delta![0], after: "Другое" }],
      }),
    ).toThrow("уже");
    expect(() =>
      repo.command(
        first.user.id,
        project.id,
        doc,
        command(a, diffFlows(before, after), { welcome: lease.token }),
      ),
    ).toThrow("конфликтует");
    expect(() =>
      repo.command(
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
      ),
    ).toThrow("отдельными полями");
    expect(() =>
      repo.command(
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
      ),
    ).toThrow("конфликтует");
    expect(repo.snapshot(first.user.id, project.id, doc).revision).toBe(1);
  });
});
describe("personal persistent history", () => {
  it("replays compact journal entries across two connections and ignores rolled-back cached writes", async () => {
    const directory = mkdtempSync(
      path.join(os.tmpdir(), "flowbot-collab-test-"),
    );
    temporary.push(directory);
    const filename = path.join(directory, "test.sqlite"),
      key = randomBytes(32);
    const { repo, first, second, project, doc, a, b } = await shared(
      setup(filename, key),
    );
    const peer = setup(filename, key);
    const one = repo.acquire(first.user.id, project.id, doc, "welcome", a),
      two = peer.acquire(second.user.id, project.id, doc, "courses", b);
    const initial = repo.snapshot(first.user.id, project.id, doc).flow;
    expect(() =>
      repo.repository.transaction(() => {
        repo.command(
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
        repo.snapshot(first.user.id, project.id, doc);
        throw new Error("outer rollback");
      }),
    ).toThrow("outer rollback");
    let courses = initial.nodes.find((node) => node.id === "courses")!.text;
    for (let i = 0; i < 30; i++) {
      peer.command(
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
      const current = repo.snapshot(first.user.id, project.id, doc).flow;
      expect(current.nodes[1].text).toBe(initial.nodes[1].text);
      expect(current.nodes.find((node) => node.id === "courses")!.text).toBe(
        courses,
      );
    }
    const row = repo.db
      .prepare(
        "SELECT checkpoint_revision,revision FROM editor_documents WHERE project_id=? AND id=?",
      )
      .get(project.id, doc);
    expect(row).toMatchObject({ checkpoint_revision: 25, revision: 30 });
    const reopened = setup(filename, key);
    expect(
      reopened
        .snapshot(first.user.id, project.id, doc)
        .flow.nodes.find((node) => node.id === "courses")!.text,
    ).toBe("Peer 29");
  });
  it("migrates an existing full-snapshot document without replaying its old events twice", async () => {
    const { repo, first, project, doc, a } = await shared();
    repo.command(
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
    const snapshot = repo.snapshot(first.user.id, project.id, doc);
    repo.db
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
    repo.db.exec(
      "ALTER TABLE editor_documents DROP COLUMN checkpoint_revision",
    );
    const migrated = new CollaborationRepository(repo.repository);
    expect(migrated.snapshot(first.user.id, project.id, doc).flow.title).toBe(
      "Existing snapshot",
    );
    expect(
      repo.db
        .prepare(
          "SELECT checkpoint_revision FROM editor_documents WHERE project_id=? AND id=?",
        )
        .get(project.id, doc),
    ).toMatchObject({ checkpoint_revision: 1 });
  });
  it("restores deleted blocks and arrows as one action; a move does not clear redo", async () => {
    const { repo, first, project, doc, a } = await shared();
    const before = repo.snapshot(first.user.id, project.id, doc).flow;
    const after = {
      ...before,
      nodes: before.nodes.filter((node) => node.id !== "courses"),
      edges: before.edges.filter(
        (edge) => edge.source !== "courses" && edge.target !== "courses",
      ),
    };
    repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, diffFlows(before, after)),
    );
    repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, {}, "undo"),
    );
    const restored = repo.snapshot(first.user.id, project.id, doc).flow;
    expect(
      [...restored.nodes].sort((a, b) => a.id.localeCompare(b.id)),
    ).toEqual([...before.nodes].sort((a, b) => a.id.localeCompare(b.id)));
    expect(
      [...restored.edges].sort((a, b) => a.id.localeCompare(b.id)),
    ).toEqual([...before.edges].sort((a, b) => a.id.localeCompare(b.id)));
    repo.command(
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
    expect(repo.history(first.user.id, project.id, doc)).toEqual({
      undo: 0,
      redo: 1,
    });
    repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, {}, "redo"),
    );
    expect(
      repo
        .snapshot(first.user.id, project.id, doc)
        .flow.nodes.some((node) => node.id === "courses"),
    ).toBe(false);
    repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, {}, "undo"),
    );
    const flow = repo.snapshot(first.user.id, project.id, doc).flow;
    expect(flow.nodes.find((node) => node.id === "courses")?.position).toEqual({
      x: 1500,
      y: 900,
    });
    repo.command(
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
    expect(repo.history(first.user.id, project.id, doc)).toEqual({
      undo: 1,
      redo: 0,
    });
  });
  it("commits publication and bot activation together, without adding an undo action", async () => {
    const { repo, first, project, doc } = await shared();
    repo.repository.saveBot("42", "Test", "test", "TEST_ONLY", project.id);
    expect(() =>
      repo.repository.transaction(() => {
        const publication = repo.repository.activate("42", demoFlow);
        repo.savePublication(first.user.id, project.id, doc, publication);
        throw new Error("rollback test");
      }),
    ).toThrow("rollback test");
    expect(repo.repository.bot("42")?.enabled).toBe(0);
    expect(
      repo.snapshot(first.user.id, project.id, doc).publication,
    ).toBeNull();
    const publication = repo.repository.transaction(() => {
      const publication = repo.repository.activate("42", demoFlow);
      repo.savePublication(first.user.id, project.id, doc, publication);
      return publication;
    });
    expect(repo.snapshot(first.user.id, project.id, doc).publication).toEqual(
      publication,
    );
    expect(repo.history(first.user.id, project.id, doc).undo).toBe(0);
  });
  it("undoes only personal changes and preserves the current block position", async () => {
    const { repo, first, second, project, doc, a, b } = await shared();
    const one = repo.acquire(first.user.id, project.id, doc, "welcome", a),
      two = repo.acquire(second.user.id, project.id, doc, "courses", b);
    const flow = repo.snapshot(first.user.id, project.id, doc).flow;
    repo.command(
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
    repo.command(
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
    repo.command(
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
    repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, { welcome: one.token }, "undo"),
    );
    const result = repo.snapshot(first.user.id, project.id, doc);
    expect(result.flow.nodes[1].text).toBe(flow.nodes[1].text);
    expect(result.flow.nodes[1].position).toEqual({ x: 1500, y: 700 });
    expect(result.flow.nodes.find((n) => n.id === "courses")!.text).toBe(
      "Другой автор",
    );
    expect(result.history).toEqual({ undo: 0, redo: 1 });
    repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, { welcome: one.token }, "redo"),
    );
    expect(
      repo.snapshot(first.user.id, project.id, doc).flow.nodes[1].text,
    ).toBe("Изменён");
  });
  it("retains 50 actions after reopening the database, not fifty full-flow copies", async () => {
    const directory = mkdtempSync(
      path.join(os.tmpdir(), "flowbot-collab-test-"),
    );
    temporary.push(directory);
    const filename = path.join(directory, "test.sqlite"),
      key = randomBytes(32),
      { repo, first, project, doc, a } = await shared(setup(filename, key));
    let before: Flow = repo.snapshot(first.user.id, project.id, doc).flow;
    for (let i = 0; i < 55; i++) {
      const after = { ...before, title: `Лист ${i}` };
      repo.command(
        first.user.id,
        project.id,
        doc,
        command(a, diffFlows(before, after)),
      );
      before = after;
    }
    expect(repo.history(first.user.id, project.id, doc)).toEqual({
      undo: 50,
      redo: 0,
    });
    repo.repository.db.close();
    opened.splice(opened.indexOf(repo.repository), 1);
    const reopened = setup(filename, key);
    expect(reopened.session(first.token)?.id).toBe(first.user.id);
    expect(reopened.snapshot(first.user.id, project.id, doc).history.undo).toBe(
      50,
    );
    for (let i = 0; i < 50; i++)
      reopened.command(
        first.user.id,
        project.id,
        doc,
        command(a, undefined, {}, "undo"),
      );
    expect(reopened.snapshot(first.user.id, project.id, doc).flow.title).toBe(
      "Лист 4",
    );
    expect(() =>
      reopened.command(
        first.user.id,
        project.id,
        doc,
        command(a, undefined, {}, "undo"),
      ),
    ).toThrow("Нет действий");
  });
  it("groups typing, excludes moves and rejects undo that would erase a colleague's edits", async () => {
    const { repo, first, second, project, doc, a, b } = await shared();
    const node = createBlock("message", randomUUID(), { x: 900, y: 900 });
    repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, [{ entity: "node", id: node.id, before: null, after: node }]),
    );
    const lease = repo.acquire(second.user.id, project.id, doc, node.id, b);
    repo.command(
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
    repo.command(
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
    expect(repo.history(second.user.id, project.id, doc).undo).toBe(1);
    repo.release(second.user.id, project.id, doc, node.id, b, lease.token);
    expect(() =>
      repo.command(
        first.user.id,
        project.id,
        doc,
        command(a, undefined, {}, "undo"),
      ),
    ).toThrow("конфликтует");
    repo.command(
      second.user.id,
      project.id,
      doc,
      command(b, undefined, {}, "undo"),
    );
    expect(
      repo.snapshot(first.user.id, project.id, doc).flow.nodes.at(-1)?.text,
    ).toBe(node.text);
    repo.command(
      first.user.id,
      project.id,
      doc,
      command(a, undefined, {}, "undo"),
    );
    expect(
      repo
        .snapshot(first.user.id, project.id, doc)
        .flow.nodes.some((item) => item.id === node.id),
    ).toBe(false);
  });
});
