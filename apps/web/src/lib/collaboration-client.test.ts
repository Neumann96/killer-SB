import { afterEach, describe, expect, it, vi } from "vitest";
import { indexedDB } from "fake-indexeddb";
import { randomBytes, randomUUID } from "node:crypto";
import { demoFlow } from "@killer-sb/domain";
import { editorPermissions } from "@killer-sb/domain/collaboration";
import { LocalRepository } from "../../../../packages/server/src/index";
import {
  CollaborationError,
  CollaborationRepository,
} from "../../../../packages/server/src/collaboration";
import { CollaborationClient } from "./collaboration-client";
import { setRemoteActions, useEditor } from "./editor-store";
const opened: LocalRepository[] = [],
  clients: CollaborationClient[] = [];
class Storage {
  values = new Map<string, string>();
  getItem(key: string) {
    return this.values.get(key) ?? null;
  }
  setItem(key: string, value: string) {
    this.values.set(key, value);
  }
}
class Events {
  static instances: Events[] = [];
  listeners = new Map<string, (event: unknown) => void>();
  constructor() {
    Events.instances.push(this);
  }
  addEventListener(type: string, listener: (event: unknown) => void) {
    this.listeners.set(type, listener);
  }
  close() {}
  emit(type: string, value: unknown) {
    this.listeners.get(type)?.({ data: JSON.stringify(value) });
  }
}
afterEach(async () => {
  for (const client of clients.splice(0)) client.stop();
  for (const repo of opened.splice(0)) await repo.db.close();
  setRemoteActions(null);
  useEditor.setState({ remote: null });
  vi.unstubAllGlobals();
  Events.instances = [];
});
async function setup() {
  vi.stubGlobal("indexedDB", indexedDB);
  vi.stubGlobal("sessionStorage", new Storage());
  vi.stubGlobal("localStorage", new Storage());
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.stubGlobal("EventSource", Events);
  vi.stubGlobal("window", {
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() {},
  });
  const local = new LocalRepository(":memory:", randomBytes(32));
  opened.push(local);
  const repo = new CollaborationRepository(local);
  const first = await repo.register({
      name: "Author",
      email: `${randomUUID()}@example.test`,
      password: "TEST-only-password-2026",
    }),
    project = first.projects[0];
  await repo.importLegacy(first.user.id, project.id, {
    schemaVersion: 1,
    flow: demoFlow,
    publication: null,
  });
  const transport: {
    loseAck: boolean;
    offline: boolean;
    renewalResponse?: () => Promise<Response>;
  } = { loseAck: false, offline: false };
  vi.stubGlobal("fetch", async (input: string, options?: RequestInit) => {
    const parts = input.split("/"),
      action = parts.at(-1),
      body = options?.body ? JSON.parse(String(options.body)) : {};
    try {
      let data: unknown;
      if (action === project.id)
        data = {
          project,
          documents: await repo.documents(first.user.id, project.id),
        };
      else if (action === "export")
        data = await repo.exportProject(first.user.id, project.id);
      else if (action === "sync")
        data = await repo.snapshot(
          first.user.id,
          project.id,
          demoFlow.id,
          body.pendingIds,
        );
      else if (action === "acquire")
        data = await repo.acquire(
          first.user.id,
          project.id,
          demoFlow.id,
          body.blockId,
          body.editorId,
        );
      else if (action === "release") {
        await repo.release(
          first.user.id,
          project.id,
          demoFlow.id,
          body.blockId,
          body.editorId,
          body.token,
        );
        data = { ok: true };
      } else if (action === "renew") {
        if (transport.renewalResponse) return transport.renewalResponse();
        await repo.renew(
          first.user.id,
          project.id,
          demoFlow.id,
          body.blockId,
          body.editorId,
          body.token,
        );
        data = { ok: true };
      } else if (action === "commands") {
        if (transport.offline) throw new TypeError("Connection interrupted");
        data = await repo.command(first.user.id, project.id, demoFlow.id, body);
        if (transport.loseAck) {
          transport.loseAck = false;
          throw new TypeError("Acknowledgement lost");
        }
      } else throw new Error(`Unexpected request ${input}`);
      return Response.json(data);
    } catch (error) {
      if (error instanceof CollaborationError)
        return Response.json(
          { error: error.message },
          { status: error.status },
        );
      throw error;
    }
  });
  const start = async () => {
    const client = new CollaborationClient(first.user, project);
    clients.push(client);
    await client.start();
    return client;
  };
  const edit = async (client: CollaborationClient) => {
    client.select("welcome");
    await vi.waitFor(
      () => expect(useEditor.getState().remote?.leaseState).toBe("owned"),
      { timeout: 1000, interval: 5 },
    );
  };
  return { repo, first, project, transport, start, edit };
}
describe("client/server recovery contract", () => {
  it("ignores a late renewal failure for a block already saved and released", async () => {
    const { start, edit, transport } = await setup();
    const client = await start();
    await edit(client);
    let complete!: (response: Response) => void;
    transport.renewalResponse = () =>
      new Promise((resolve) => {
        complete = resolve;
      });
    const renewal = (client as unknown as { renew(): Promise<void> }).renew();
    client.select(null);
    await vi.waitFor(() =>
      expect(useEditor.getState().remote?.leaseState).toBe("none"),
    );
    complete(
      Response.json({ error: "Lease already released" }, { status: 409 }),
    );
    await renewal;
    expect(useEditor.getState().storageMessage).toBeNull();
    expect(useEditor.getState().saveStatus).toBe("saved");
  });
  it("still reports renewal failures for an actively edited block", async () => {
    const { start, edit, transport } = await setup();
    const client = await start();
    await edit(client);
    transport.renewalResponse = async () =>
      Response.json({ error: "Lease expired" }, { status: 409 });
    await (client as unknown as { renew(): Promise<void> }).renew();
    expect(useEditor.getState().storageMessage).toBe("Lease expired");
    expect(useEditor.getState().remote?.leaseState).toBe("busy");
  });
  it("does not duplicate an action after its acknowledgement is lost and the page reloads", async () => {
    const { repo, first, project, transport, start, edit } = await setup();
    const client = await start();
    await edit(client);
    useEditor
      .getState()
      .updateBlock("welcome", { text: "Saved before lost acknowledgement" });
    transport.loseAck = true;
    await expect(client.flush()).rejects.toThrow("Acknowledgement lost");
    client.stop();
    const resumed = await start();
    expect(
      useEditor.getState().flow.nodes.find((node) => node.id === "welcome")
        ?.text,
    ).toBe("Saved before lost acknowledgement");
    expect(await repo.history(first.user.id, project.id, demoFlow.id)).toEqual({
      undo: 1,
      redo: 0,
    });
    useEditor.getState().undo();
    await vi.waitFor(
      () =>
        expect(
          useEditor.getState().flow.nodes.find((node) => node.id === "welcome")
            ?.text,
        ).toBe(demoFlow.nodes[1].text),
      { timeout: 1000, interval: 5 },
    );
    await resumed.flush();
    expect(await repo.history(first.user.id, project.id, demoFlow.id)).toEqual({
      undo: 0,
      redo: 1,
    });
  });
  it("retains and exports unsent text after a colleague edits the same block and the page reloads", async () => {
    const { repo, first, project, transport, start, edit } = await setup();
    const client = await start();
    await edit(client);
    useEditor.getState().updateBlock("welcome", { text: "My unsent text" });
    transport.offline = true;
    await expect(client.flush()).rejects.toThrow("Connection interrupted");
    client.stop();
    transport.offline = false;
    await repo.db.prepare("UPDATE editor_leases SET expires_at=0").run();
    const other = await repo.register({
      name: "Colleague",
      email: `${randomUUID()}@example.test`,
      password: "TEST-only-password-2026",
    });
    await repo.changeMember(first.user.id, project.id, {
      email: other.user.email,
      permissions: editorPermissions,
    });
    const editorId = randomUUID(),
      lease = await repo.acquire(
        other.user.id,
        project.id,
        demoFlow.id,
        "welcome",
        editorId,
      );
    await repo.command(other.user.id, project.id, demoFlow.id, {
      operationId: randomUUID(),
      editorId,
      kind: "edit",
      tokens: { welcome: lease.token },
      delta: [
        {
          entity: "field",
          id: "welcome",
          field: "text",
          before: demoFlow.nodes[1].text,
          after: "Colleague's saved text",
        },
      ],
    });
    await repo.release(
      other.user.id,
      project.id,
      demoFlow.id,
      "welcome",
      editorId,
      lease.token,
    );
    const resumed = await start();
    expect(useEditor.getState().saveStatus).toBe("conflict");
    expect(
      useEditor.getState().flow.nodes.find((node) => node.id === "welcome")
        ?.text,
    ).toBe("My unsent text");
    expect(
      (await repo.snapshot(first.user.id, project.id, demoFlow.id)).flow
        .nodes[1].text,
    ).toBe("Colleague's saved text");
    expect(
      (await resumed.exportProject()).sheets[0].flow.nodes.find(
        (node) => node.id === "welcome",
      )?.text,
    ).toBe("My unsent text");
  });
  it("saves layout without an undo step and preserves unchanged node references", async () => {
    const { repo, first, project, start, edit } = await setup();
    const client = await start();
    await edit(client);
    const unchanged = useEditor
      .getState()
      .flow.nodes.find((node) => node.id === "courses");
    useEditor.getState().updateBlock("welcome", { text: "Changed text" });
    useEditor.getState().move([{ id: "welcome", x: 1300, y: 500 }]);
    await client.flush();
    expect(
      useEditor.getState().flow.nodes.find((node) => node.id === "courses"),
    ).toBe(unchanged);
    expect(
      (await repo.history(first.user.id, project.id, demoFlow.id)).undo,
    ).toBe(1);
    useEditor.getState().undo();
    await vi.waitFor(() => expect(useEditor.getState().remote?.redo).toBe(1), {
      timeout: 1000,
      interval: 5,
    });
    expect(
      useEditor.getState().flow.nodes.find((node) => node.id === "welcome")
        ?.position,
    ).toEqual({ x: 1300, y: 500 });
  });
});
