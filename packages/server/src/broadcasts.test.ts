import { afterEach, describe, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { demoFlow, type Flow } from "@killer-sb/domain";
import {
  viewerPermissions,
  editorPermissions,
} from "@killer-sb/domain/collaboration";
import { type BroadcastInput } from "@killer-sb/domain/broadcasts";
import { LocalRepository } from "./index";
import { CollaborationRepository } from "./collaboration";
import { BroadcastRepository } from "./broadcasts";
import { testDatabase, cleanTestDatabases } from "./test-database";

const opened: LocalRepository[] = [];
afterEach(async () => {
  for (const repo of opened.splice(0)) await repo.db.close();
  await cleanTestDatabases();
});
async function setup() {
  const local = new LocalRepository(await testDatabase(), randomBytes(32));
  opened.push(local);
  const collaboration = new CollaborationRepository(local);
  const owner = await collaboration.register({
    name: "Владелец",
    email: `${randomUUID()}@example.test`,
    password: "test-password-only-2026",
  });
  return {
    local,
    collaboration,
    owner,
    project: owner.projects[0],
    broadcasts: new BroadcastRepository(collaboration),
  };
}
const input: BroadcastInput = {
  name: "Открытый урок",
  text: "Привет, это личный текст рассылки",
  botIds: [],
  scheduledAt: null,
};
async function importFlow(
  collaboration: CollaborationRepository,
  userId: string,
  projectId: string,
  flow: Flow = demoFlow,
) {
  await collaboration.importLegacy(userId, projectId, {
    schemaVersion: 1,
    flow,
    publication: null,
  });
}

describe("saved broadcasts", () => {
  it("captures a message's HTML, media, styled URL/transition buttons and immutable encrypted scenario", async () => {
    const { local, collaboration, owner, project, broadcasts } = await setup();
    const flow = structuredClone(demoFlow),
      block = flow.nodes.find((node) => node.id === "welcome")!;
    block.text =
      '<b>Важный урок</b> <a href="https://example.test/lesson">Подробнее</a>';
    block.textFormat = "html";
    block.attachment = {
      kind: "image",
      url: "https://example.test/photo.png",
      name: "Фото.png",
    };
    block.buttons = [
      block.buttons[0],
      {
        id: "url-button",
        label: "Узнать подробнее",
        action: "url",
        url: "https://example.test/course",
        style: "danger",
      },
    ];
    flow.edges = flow.edges.filter(
      (edge) =>
        edge.source !== block.id || edge.sourceHandle === block.buttons[0].id,
    );
    await importFlow(collaboration, owner.user.id, project.id, flow);
    const source = {
      documentId: flow.id,
      blockId: block.id,
      revision: 0,
      requestId: randomUUID(),
    };
    const item = await broadcasts.createFromBlock(
      owner.user.id,
      project.id,
      source,
    );
    expect(item).toMatchObject({
      text: block.text,
      textFormat: "html",
      attachment: block.attachment,
      buttons: block.buttons,
      state: "draft",
      source: { blockId: block.id, documentId: flow.id, revision: 0 },
    });
    const stored = await local.db
      .prepare("SELECT payload FROM broadcast_sources WHERE broadcast_id=?")
      .get(item.id);
    expect(stored.payload).not.toContain(block.text);
    expect(
      local.decode(stored.payload, `broadcast-source:${project.id}:${item.id}`),
    ).toEqual(flow);
    expect(
      (await broadcasts.createFromBlock(owner.user.id, project.id, source)).id,
    ).toBe(item.id);
    expect((await broadcasts.list(owner.user.id, project.id)).counts.all).toBe(
      1,
    );
    const edited = await broadcasts.update(
      owner.user.id,
      project.id,
      item.id,
      item.revision,
      { ...input, name: "Новое название", text: item.text },
    );
    expect(edited).toMatchObject({
      textFormat: "html",
      attachment: block.attachment,
      buttons: block.buttons,
      source: item.source,
    });
    await expect(
      broadcasts.update(owner.user.id, project.id, item.id, edited.revision, {
        ...input,
        text: "Подменённый текст",
      }),
    ).rejects.toThrow("Содержимое");
    const editorId = randomUUID(),
      lease = await collaboration.acquire(
        owner.user.id,
        project.id,
        flow.id,
        block.id,
        editorId,
      );
    await collaboration.command(owner.user.id, project.id, flow.id, {
      operationId: randomUUID(),
      editorId,
      kind: "edit",
      tokens: { [block.id]: lease.token },
      delta: [
        {
          entity: "field",
          id: block.id,
          field: "text",
          before: block.text,
          after: "Изменённый исходник",
        },
      ],
    });
    expect(
      (await broadcasts.get(owner.user.id, project.id, item.id)).text,
    ).toBe(block.text);
    const afterSourceEdit = await local.db
      .prepare("SELECT payload FROM broadcast_sources WHERE broadcast_id=?")
      .get(item.id);
    expect(
      local.decode(
        afterSourceEdit.payload,
        `broadcast-source:${project.id}:${item.id}`,
      ),
    ).toEqual(flow);
    expect(await local.db.prepare("SELECT * FROM jobs").all()).toHaveLength(0);
  });
  it("rejects other block kinds, stale source revisions and access to another project", async () => {
    const { collaboration, owner, project, broadcasts } = await setup();
    await importFlow(collaboration, owner.user.id, project.id);
    const from = {
      documentId: demoFlow.id,
      blockId: "welcome",
      revision: 0,
      requestId: randomUUID(),
    };
    for (const block of demoFlow.nodes.filter(
      (block) => block.kind !== "message",
    ))
      await expect(
        broadcasts.createFromBlock(owner.user.id, project.id, {
          ...from,
          blockId: block.id,
        }),
      ).rejects.toThrow("только из блока");
    await expect(
      broadcasts.createFromBlock(owner.user.id, project.id, {
        ...from,
        revision: 99,
      }),
    ).rejects.toThrow("Блок изменился");
    const other = await collaboration.register({
      name: "Другой",
      email: `${randomUUID()}@example.test`,
      password: "test-password-only-2026",
    });
    await expect(
      broadcasts.createFromBlock(other.user.id, project.id, from),
    ).rejects.toThrow("Нет доступа");
    await collaboration.changeMember(owner.user.id, project.id, {
      email: other.user.email,
      permissions: viewerPermissions,
    });
    await expect(
      broadcasts.createFromBlock(other.user.id, project.id, from),
    ).rejects.toThrow("Недостаточно прав");
    expect(
      (await broadcasts.list(owner.user.id, project.id)).items,
    ).toHaveLength(0);
  });
  it("validates owned uploaded media and caption lengths when planning rich messages", async () => {
    const { local, collaboration, owner, project, broadcasts } = await setup();
    const mediaId = randomUUID();
    await local.db
      .prepare(
        "INSERT INTO media_assets(id,project_id,size,state,created_at,payload) VALUES(?,?,1,'ready',?,?)",
      )
      .run(
        mediaId,
        project.id,
        Date.now(),
        local.encode(
          {
            name: "Картинка.png",
            mimeType: "image/png",
            kind: "image",
            iv: "test-only",
            tag: "test-only",
          },
          `media:${mediaId}:${project.id}`,
        ),
      );
    const attachment = {
      kind: "image" as const,
      mediaId,
      url: `/api/media/${mediaId}`,
    };
    const item = await broadcasts.create(owner.user.id, project.id, {
      ...input,
      attachment,
      textFormat: "html",
      text: "<b>Привет</b>",
    });
    expect(item.attachment).toEqual(attachment);
    const other = await collaboration.createProject(owner.user.id, "Другой");
    await expect(
      broadcasts.create(owner.user.id, other.id, { ...input, attachment }),
    ).rejects.toThrow("Вложение не найдено");
    await local.saveBot(
      "test-bot",
      "Тест",
      "test_bot",
      "TEST_ONLY",
      project.id,
    );
    await expect(
      broadcasts.create(owner.user.id, project.id, {
        ...input,
        attachment,
        text: "я".repeat(5001),
        botIds: ["test-bot"],
        scheduledAt: Date.now() + 3600000,
      }),
    ).rejects.toThrow("5000");
    const longPlan = await broadcasts.create(owner.user.id, project.id, {
      ...input,
      attachment,
      text: "я".repeat(5000),
      botIds: ["test-bot"],
      scheduledAt: Date.now() + 3600000,
    });
    expect(longPlan.text).toHaveLength(5000);
    expect(longPlan.state).toBe("scheduled");
    const plan = await broadcasts.create(owner.user.id, project.id, {
      ...input,
      attachment,
      text: "",
      botIds: ["test-bot"],
      scheduledAt: Date.now() + 3600000,
    });
    expect(plan.state).toBe("scheduled");
  });
  it("keeps messages encrypted and survives a new repository without creating delivery jobs", async () => {
    const { local, collaboration, owner, project, broadcasts } = await setup();
    const item = await broadcasts.create(owner.user.id, project.id, input);
    const rows = await local.db.prepare("SELECT * FROM broadcasts").all();
    expect(JSON.stringify(rows)).not.toContain(input.name);
    expect(JSON.stringify(rows)).not.toContain(input.text);
    const reopened = new BroadcastRepository(
      new CollaborationRepository(local),
    );
    expect(
      await reopened.get(owner.user.id, project.id, item.id),
    ).toMatchObject({
      ...input,
      state: "draft",
      author: owner.user.name,
      recipientCount: null,
    });
    expect(
      (await broadcasts.list(owner.user.id, project.id)).counts,
    ).toMatchObject({ all: 1, draft: 1, sent: 0, processing: 0 });
    expect(await local.db.prepare("SELECT * FROM jobs").all()).toHaveLength(0);
    expect(
      await collaboration.permission(owner.user.id, project.id),
    ).toBeTruthy();
  });
  it("enforces project isolation and separate editing/publishing permissions", async () => {
    const { local, collaboration, owner, project, broadcasts } = await setup();
    const other = await collaboration.register({
      name: "Коллега",
      email: `${randomUUID()}@example.test`,
      password: "test-password-only-2026",
    });
    const item = await broadcasts.create(owner.user.id, project.id, input);
    await expect(
      broadcasts.get(other.user.id, project.id, item.id),
    ).rejects.toThrow("Нет доступа");
    await collaboration.changeMember(owner.user.id, project.id, {
      email: other.user.email,
      permissions: viewerPermissions,
    });
    expect(
      (await broadcasts.list(other.user.id, project.id)).items,
    ).toHaveLength(1);
    await expect(
      broadcasts.create(other.user.id, project.id, input),
    ).rejects.toThrow("Недостаточно прав");
    await expect(
      broadcasts.remove(other.user.id, project.id, item.id, item.revision),
    ).rejects.toThrow("Недостаточно прав");
    await collaboration.changeMember(owner.user.id, project.id, {
      email: other.user.email,
      permissions: editorPermissions,
    });
    await broadcasts.update(other.user.id, project.id, item.id, item.revision, {
      ...input,
      name: "Правка редактора",
    });
    await expect(
      broadcasts.stop(other.user.id, project.id, item.id, 2),
    ).rejects.toThrow("Недостаточно прав");
    await local.saveBot("456", "Тест", "test_bot", "TEST_ONLY", project.id);
    const planned = await broadcasts.create(owner.user.id, project.id, {
      ...input,
      botIds: ["456"],
      scheduledAt: Date.now() + 3600000,
    });
    await expect(
      broadcasts.update(
        other.user.id,
        project.id,
        planned.id,
        planned.revision,
        input,
      ),
    ).rejects.toThrow("Недостаточно прав");
  });
  it("rejects forged delivery states and cross-project bots; requires valid future scheduling", async () => {
    const { local, collaboration, owner, project, broadcasts } = await setup();
    const second = await collaboration.createProject(
      owner.user.id,
      "Другой проект",
    );
    await local.saveBot("123", "Тест", "test_bot", "TEST_ONLY", second.id);
    await expect(
      broadcasts.create(owner.user.id, project.id, { ...input, state: "sent" }),
    ).rejects.toThrow("Проверьте");
    await expect(
      broadcasts.create(owner.user.id, project.id, {
        ...input,
        botIds: ["123"],
      }),
    ).rejects.toThrow("недоступен");
    await expect(
      broadcasts.create(owner.user.id, project.id, {
        ...input,
        scheduledAt: Date.now() + 3600000,
      }),
    ).rejects.toThrow("выберите бота");
    await local.saveBot("456", "Тест", "test_bot_2", "TEST_ONLY", project.id);
    await expect(
      broadcasts.create(owner.user.id, project.id, {
        ...input,
        botIds: ["456"],
        scheduledAt: Date.now() - 1000,
      }),
    ).rejects.toThrow("в будущем");
    const item = await broadcasts.create(owner.user.id, project.id, {
      ...input,
      botIds: ["456"],
      scheduledAt: Date.now() + 3600000,
    });
    expect(item.state).toBe("scheduled");
    expect(await local.db.prepare("SELECT * FROM jobs").all()).toHaveLength(0);
  });
  it("rejects stale concurrent edits and does not overwrite the winning content", async () => {
    const { owner, project, broadcasts } = await setup();
    const item = await broadcasts.create(owner.user.id, project.id, input);
    const results = await Promise.allSettled([
      broadcasts.update(owner.user.id, project.id, item.id, item.revision, {
        ...input,
        name: "Первая правка",
      }),
      broadcasts.update(owner.user.id, project.id, item.id, item.revision, {
        ...input,
        name: "Вторая правка",
      }),
    ]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(results.filter((r) => r.status === "rejected")).toHaveLength(1);
    expect(
      (await broadcasts.get(owner.user.id, project.id, item.id)).revision,
    ).toBe(2);
    await expect(
      broadcasts.remove(owner.user.id, project.id, item.id, 1),
    ).rejects.toThrow("другой вкладке");
  });
  it("lists delivery states without allowing edits to an active or sent campaign", async () => {
    const { local, owner, project, broadcasts } = await setup();
    for (const state of ["processing", "sent", "error"] as const) {
      const item = await broadcasts.create(owner.user.id, project.id, input);
      // Future sender-owned states are fixtures, never accepted from public input.
      await local.db
        .prepare("UPDATE broadcasts SET state=? WHERE id=?")
        .run(state, item.id);
      const page = await broadcasts.list(owner.user.id, project.id, { state });
      expect(page.items.map((row) => row.id)).toEqual([item.id]);
      expect(page.counts[state]).toBe(1);
      if (state !== "error")
        await expect(
          broadcasts.update(owner.user.id, project.id, item.id, 1, input),
        ).rejects.toThrow("нельзя редактировать");
      if (state === "processing")
        await expect(
          broadcasts.remove(owner.user.id, project.id, item.id, 1),
        ).rejects.toThrow("остановите");
    }
    expect(await local.db.prepare("SELECT * FROM jobs").all()).toHaveLength(0);
  });
  it("stops plans and soft deletes without exposing deleted content", async () => {
    const { local, owner, project, broadcasts } = await setup();
    await local.saveBot("456", "Тест", "test_bot", "TEST_ONLY", project.id);
    const item = await broadcasts.create(owner.user.id, project.id, {
      ...input,
      botIds: ["456"],
      scheduledAt: Date.now() + 3600000,
    });
    const stopped = await broadcasts.stop(
      owner.user.id,
      project.id,
      item.id,
      item.revision,
    );
    expect(stopped).toMatchObject({
      state: "stopped",
      scheduledAt: null,
      revision: 2,
    });
    expect(
      (await broadcasts.list(owner.user.id, project.id, { state: "scheduled" }))
        .items,
    ).toHaveLength(0);
    await broadcasts.remove(
      owner.user.id,
      project.id,
      item.id,
      stopped.revision,
    );
    expect((await broadcasts.list(owner.user.id, project.id)).counts.all).toBe(
      0,
    );
    await expect(
      broadcasts.get(owner.user.id, project.id, item.id),
    ).rejects.toThrow("не найдена");
    expect(
      (
        await local.db
          .prepare("SELECT deleted_at FROM broadcasts WHERE id=?")
          .get(item.id)
      ).deleted_at,
    ).toBeTypeOf("number");
  });
  it("paginates stable recent rows and searches Cyrillic names without leaking another project", async () => {
    const { owner, project, broadcasts, collaboration } = await setup();
    const other = await collaboration.createProject(owner.user.id, "Другой");
    await broadcasts.create(owner.user.id, other.id, {
      ...input,
      name: "УРОК в другом проекте",
    });
    for (let index = 0; index < 7; index++)
      await broadcasts.create(owner.user.id, project.id, {
        ...input,
        name: `Открытый УРОК ${index}`,
      });
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const page = await broadcasts.list(owner.user.id, project.id, {
        limit: 3,
        query: "урок",
        cursor: cursor ?? undefined,
      });
      ids.push(...page.items.map((item) => item.id));
      cursor = page.nextCursor;
      expect(page.counts.all).toBe(7);
    } while (cursor);
    expect(ids).toHaveLength(7);
    expect(new Set(ids).size).toBe(7);
    await expect(
      broadcasts.list(owner.user.id, project.id, { cursor: "invalid" }),
    ).rejects.toThrow("страница");
  });
});
