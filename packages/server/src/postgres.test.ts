import { afterEach, describe, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import { LocalRepository } from "./index";
import { CollaborationRepository } from "./collaboration";
import { demoFlow } from "@killer-sb/domain";
import { editorPermissions } from "@killer-sb/domain/collaboration";
import { testDatabase, cleanTestDatabases } from "./test-database";

const opened: LocalRepository[] = [];
afterEach(async () => {
  for (const repo of opened.splice(0)) await repo.db.close();
  await cleanTestDatabases();
});
describe.skipIf(!process.env.FLOWBOT_TEST_DATABASE_URL)(
  "real PostgreSQL concurrency",
  () => {
    it("elects one worker and one block editor, merges simultaneous independent edits and keeps undo personal after reconnect", async () => {
      const url = await testDatabase(),
        key = randomBytes(32);
      const open = () => {
        const repo = new LocalRepository(url, key);
        opened.push(repo);
        return new CollaborationRepository(repo);
      };
      const a = open(),
        b = open();
      const register = (repo: CollaborationRepository, name: string) =>
        repo.register({
          name,
          email: `${randomUUID()}@example.test`,
          password: "testing-long-password",
        });
      const first = await register(a, "A"),
        second = await register(b, "B"),
        project = first.projects[0].id;
      await a.importLegacy(first.user.id, project, {
        schemaVersion: 1,
        flow: demoFlow,
        publication: null,
      });
      await a.changeMember(first.user.id, project, {
        email: second.user.email,
        permissions: editorPermissions,
      });
      const workers = await Promise.all([
        a.repository.lease("worker-a"),
        b.repository.lease("worker-b"),
      ]);
      expect(workers.filter(Boolean)).toHaveLength(1);
      const ea = randomUUID(),
        eb = randomUUID();
      const race = await Promise.allSettled([
        a.acquire(first.user.id, project, demoFlow.id, "welcome", ea),
        b.acquire(second.user.id, project, demoFlow.id, "welcome", eb),
      ]);
      expect(
        race.filter((result) => result.status === "fulfilled"),
      ).toHaveLength(1);
      await a.db.prepare("DELETE FROM editor_leases").run();
      const la = await a.acquire(
          first.user.id,
          project,
          demoFlow.id,
          "welcome",
          ea,
        ),
        lb = await b.acquire(
          second.user.id,
          project,
          demoFlow.id,
          "courses",
          eb,
        );
      const edit = (
        id: string,
        editorId: string,
        token: string,
        text: string,
      ) => ({
        operationId: randomUUID(),
        editorId,
        kind: "edit",
        tokens: { [id]: token },
        delta: [
          {
            entity: "field",
            id,
            field: "text",
            before: demoFlow.nodes.find((n) => n.id === id)!.text,
            after: text,
          },
        ],
      });
      const ca = edit("welcome", ea, la.token, "parallel A"),
        cb = edit("courses", eb, lb.token, "parallel B");
      await Promise.all([
        a.command(first.user.id, project, demoFlow.id, ca),
        b.command(second.user.id, project, demoFlow.id, cb),
      ]);
      const reopened = open();
      const snapshot = await reopened.snapshot(
        first.user.id,
        project,
        demoFlow.id,
      );
      expect(snapshot.revision).toBe(2);
      expect(snapshot.flow.nodes.find((n) => n.id === "welcome")!.text).toBe(
        "parallel A",
      );
      expect(snapshot.flow.nodes.find((n) => n.id === "courses")!.text).toBe(
        "parallel B",
      );
      expect(snapshot.history.undo).toBe(1);
      await reopened.command(first.user.id, project, demoFlow.id, {
        operationId: randomUUID(),
        editorId: ea,
        kind: "undo",
        tokens: { welcome: la.token },
      });
      const undone = await b.snapshot(second.user.id, project, demoFlow.id);
      expect(undone.flow.nodes.find((n) => n.id === "welcome")!.text).toBe(
        demoFlow.nodes.find((n) => n.id === "welcome")!.text,
      );
      expect(undone.flow.nodes.find((n) => n.id === "courses")!.text).toBe(
        "parallel B",
      );
      expect(undone.history.undo).toBe(1);
    });
  },
);
