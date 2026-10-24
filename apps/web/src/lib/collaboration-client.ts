"use client";
import { emptyFlow, type Flow, type SavedWorkspace } from "@killer-sb/domain";
import {
  applyDelta,
  composeDeltas,
  diffFlows,
  type Delta,
  type DocumentEvent,
  type DocumentInfo,
  type DocumentSnapshot,
  type GrantedLease,
  type Permissions,
  type Project,
  type Account,
} from "@killer-sb/domain/collaboration";
import { setRemoteActions, useEditor } from "./editor-store";

export class RequestError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
export async function api<T>(path: string, body?: unknown): Promise<T> {
  if (
    /^auth\/(login|register)$/.test(path) &&
    typeof window !== "undefined" &&
    window.location.protocol !== "https:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)
  )
    throw new RequestError(
      403,
      "Для безопасного входа откройте сайт по HTTPS.",
    );
  const response = await fetch(
    `/api/collaboration/${path}`,
    body === undefined
      ? { cache: "no-store", signal: AbortSignal.timeout(15000) }
      : {
          method: "POST",
          signal: AbortSignal.timeout(15000),
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        },
  );
  const data = await response.json();
  if (!response.ok)
    throw new RequestError(
      response.status,
      data.error ?? "Не удалось выполнить запрос.",
    );
  return data;
}
type Pending = {
  operationId: string;
  kind: "edit" | "layout" | "undo" | "redo";
  delta?: Delta;
  groupId?: string | null;
};
type Recovery = { pending: Pending[]; selectedId: string | null; base?: Flow };
let database: Promise<IDBDatabase> | undefined;
function openCache() {
  return (database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open("flowbot-recovery", 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("documents");
    request.onerror = () => reject(request.error);
    request.onsuccess = () => resolve(request.result);
  }));
}
async function cache(
  key: string,
  value?: Recovery,
): Promise<Recovery | undefined> {
  const db = await openCache();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(
        "documents",
        value ? "readwrite" : "readonly",
      ),
      object = transaction.objectStore("documents");
    const request = value ? object.put(value, key) : object.get(key);
    transaction.oncomplete = () => resolve(value ? undefined : request.result);
    transaction.onerror = () => reject(transaction.error);
    transaction.onabort = () => reject(transaction.error);
  });
}
let active: CollaborationClient | null = null;
export function collaborationClient() {
  return active;
}

export class CollaborationClient {
  private documentId = "";
  private base!: Flow;
  private localPreview?: Flow;
  private revision = 0;
  get documentRevision() {
    return this.revision;
  }
  private pending: Pending[] = [];
  private inflight: string | null = null;
  private sending: Promise<void> | null = null;
  private applying = false;
  private stopped = false;
  private stream?: EventSource;
  private timer?: ReturnType<typeof setTimeout>;
  private maximumTimer?: ReturnType<typeof setTimeout>;
  private retry?: ReturnType<typeof setTimeout>;
  private heartbeat?: ReturnType<typeof setInterval>;
  private unsubscribe?: () => void;
  private leases = new Map<string, GrantedLease>();
  private releasing = new Set<string>();
  private selection: Promise<void> = Promise.resolve();
  private changingSheet = false;
  private cacheFailed = false;
  private persistence: Promise<unknown> = Promise.resolve();
  private channel?: BroadcastChannel;
  editorId: string;
  constructor(
    readonly user: Account,
    readonly project: Project,
  ) {
    const previous = sessionStorage.getItem("flowbot:editor-id");
    this.editorId = previous ?? crypto.randomUUID();
    sessionStorage.setItem("flowbot:editor-id", this.editorId);
  }
  private path(suffix: string) {
    return `projects/${this.project.id}/documents/${this.documentId}/${suffix}`;
  }
  mediaUploadContext(blockId: string) {
    const lease = this.leases.get(blockId),
      state = useEditor.getState();
    if (
      this.stopped ||
      !lease ||
      state.remote?.leaseState !== "owned" ||
      state.remote.editingId !== blockId
    )
      throw new Error("Откройте блок для редактирования перед загрузкой.");
    return {
      projectId: this.project.id,
      documentId: this.documentId,
      editorId: this.editorId,
      token: lease.token,
      blockId,
    };
  }
  private key() {
    return `${this.user.id}:${this.project.id}:${this.documentId}:${this.editorId}`;
  }
  private remote(
    patch: Partial<
      NonNullable<ReturnType<typeof useEditor.getState>["remote"]>
    >,
  ) {
    const remote = useEditor.getState().remote;
    if (remote) useEditor.setState({ remote: { ...remote, ...patch } });
  }
  private message(error: unknown, conflict = false) {
    if (this.stopped) return;
    useEditor.setState({
      saveStatus: conflict ? "conflict" : "error",
      storageMessage:
        error instanceof Error
          ? error.message
          : "Соединение прервано. Правки остаются в этом браузере.",
    });
  }
  private persist() {
    const key = this.key(),
      data: Recovery = {
        pending: structuredClone(this.pending),
        selectedId: useEditor.getState().selectedId,
      };
    this.persistence = this.persistence
      .then(() => cache(key, data))
      .catch(() => {
        this.cacheFailed = true;
        this.message(
          new Error(
            "Не удалось сохранить резервную копию в браузере. Дождитесь сохранения на сервере перед обновлением.",
          ),
        );
      });
    return this.persistence;
  }
  private persistBase() {
    const key = `${this.key()}:base`,
      base = this.pending.length ? (this.localPreview ?? this.base) : this.base;
    this.persistence = this.persistence
      .then(() => cache(key, { pending: [], selectedId: null, base }))
      .catch(() => {
        this.cacheFailed = true;
      });
  }
  private setDocuments(documents: DocumentInfo[]) {
    this.applying = true;
    useEditor.setState({
      sheets: documents.map((document) => ({
        id: document.id,
        flow:
          document.id === this.documentId && this.base
            ? this.base
            : emptyFlow(document.id, document.title),
        publication: null,
      })),
    });
    this.applying = false;
  }
  async start(documentId?: string) {
    // sessionStorage survives reload but may be copied by "duplicate tab".
    // An already running editor makes that duplicate choose its own identity.
    if (typeof BroadcastChannel !== "undefined") {
      this.channel = new BroadcastChannel("flowbot:editor-tabs");
      const nonce = crypto.randomUUID();
      let duplicate = false;
      this.channel.onmessage = (event) => {
        if (event.data?.id !== this.editorId) return;
        if (event.data.type === "ping")
          this.channel?.postMessage({
            type: "pong",
            id: this.editorId,
            nonce: event.data.nonce,
          });
        if (event.data.type === "pong" && event.data.nonce === nonce)
          duplicate = true;
      };
      this.channel.postMessage({ type: "ping", id: this.editorId, nonce });
      await new Promise((resolve) => setTimeout(resolve, 60));
      if (duplicate) {
        this.editorId = crypto.randomUUID();
        sessionStorage.setItem("flowbot:editor-id", this.editorId);
      }
    }
    if (this.stopped) return;
    active = this;
    useEditor.setState({
      remote: {
        user: this.user,
        project: this.project,
        editorId: this.editorId,
        leases: [],
        editingId: null,
        leaseState: "none",
        leaseMessage: null,
        undo: 0,
        redo: 0,
      },
      ready: false,
      selectedId: null,
      history: [],
      future: [],
      storageMessage: null,
      saveStatus: "loading",
    });
    const data = await api<{ documents: DocumentInfo[] }>(
      `projects/${this.project.id}`,
    );
    if (this.stopped) return;
    this.setDocuments(data.documents);
    const remembered = localStorage.getItem(
      `flowbot:active:${this.user.id}:${this.project.id}`,
    );
    await this.load(
      data.documents.some((doc) => doc.id === documentId)
        ? documentId!
        : data.documents.some((doc) => doc.id === remembered)
          ? remembered!
          : data.documents[0].id,
    );
    if (this.stopped) return;
    setRemoteActions({
      select: (id) => this.select(id),
      undo: () => void this.history("undo"),
      redo: () => void this.history("redo"),
      switchSheet: (id) => void this.switchSheet(id),
      createSheet: (title) => void this.createSheet(title),
    });
    this.unsubscribe = useEditor.subscribe((state, previous) => {
      if (this.applying || this.stopped) return;
      if (state.flow !== previous.flow) {
        this.localPreview = state.flow;
        const delta = diffFlows(previous.flow, state.flow),
          semantic = delta.filter((change) => change.entity !== "position"),
          positions = delta.filter((change) => change.entity === "position");
        if (semantic.length)
          this.enqueue(
            "edit",
            semantic,
            state.groupKey ? `${this.editorId}:${state.groupKey}` : null,
          );
        if (positions.length) this.enqueue("layout", positions, "positions");
      }
      if (state.selectedId !== previous.selectedId) this.scheduleSelection();
    });
    this.heartbeat = setInterval(() => void this.renew(), 10000);
    window.addEventListener("beforeunload", this.beforeUnload);
    window.addEventListener("online", this.onOnline);
    window.addEventListener("pagehide", this.pageHide);
    if (useEditor.getState().selectedId) this.scheduleSelection();
  }
  private async load(id: string) {
    this.stream?.close();
    this.documentId = id;
    let recovery: Recovery | undefined;
    try {
      recovery = await cache(this.key());
      const previous = await cache(`${this.key()}:base`);
      this.localPreview = previous?.base;
      if (this.localPreview)
        for (const command of recovery?.pending ?? [])
          if (command.delta)
            this.localPreview = applyDelta(
              this.localPreview,
              command.delta,
              false,
            );
    } catch {
      this.cacheFailed = true;
    }
    this.pending = recovery?.pending ?? [];
    const snapshot = await api<DocumentSnapshot>(this.path("sync"), {
      pendingIds: this.pending.map((command) => command.operationId),
    });
    if (this.stopped) return;
    this.pending = this.pending.filter(
      (command) => !snapshot.acknowledged.includes(command.operationId),
    );
    this.base = snapshot.flow;
    this.revision = snapshot.revision;
    this.applying = true;
    useEditor.setState({
      activeSheetId: id,
      flow: snapshot.flow,
      publication: snapshot.publication,
      selectedId: this.pending.length ? (recovery?.selectedId ?? null) : null,
      ready: true,
      saveStatus: this.pending.length ? "pending" : "saved",
      storageMessage: null,
      history: [],
      future: [],
      groupKey: null,
    });
    this.applying = false;
    this.remote({
      leases: snapshot.leases,
      undo: snapshot.history.undo,
      redo: snapshot.history.redo,
      leaseState: "none",
      editingId: null,
      leaseMessage: null,
    });
    localStorage.setItem(
      `flowbot:active:${this.user.id}:${this.project.id}`,
      id,
    );
    this.render();
    this.openStream();
    // A reload may follow a committed write with a lost acknowledgement. The
    // previous lease still belongs to this tab but its secret token was in memory.
    // Rotate it before using or releasing it; old requests remain fenced out.
    for (const previous of snapshot.leases.filter(
      (lease) =>
        lease.userId === this.user.id && lease.editorId === this.editorId,
    )) {
      try {
        const lease = await api<GrantedLease>(this.path("leases/acquire"), {
          blockId: previous.blockId,
          editorId: this.editorId,
        });
        if (this.pending.length) this.leases.set(previous.blockId, lease);
        else
          await api(this.path("leases/release"), {
            blockId: previous.blockId,
            editorId: this.editorId,
            token: lease.token,
          });
      } catch (error) {
        if (!(
          error instanceof RequestError &&
          [403, 404, 423].includes(error.status)
        ))
          throw error;
      }
    }
    if (this.pending.length) {
      try {
        const fields = new Set(
          this.pending.flatMap(
            (command) =>
              command.delta
                ?.filter((change) => change.entity === "field")
                .map((change) => change.id) ?? [],
          ),
        );
        for (const blockId of fields)
          this.leases.set(
            blockId,
            await api<GrantedLease>(this.path("leases/acquire"), {
              blockId,
              editorId: this.editorId,
            }),
          );
        await this.flush();
      } catch (error) {
        this.message(
          error,
          error instanceof RequestError && error.status === 409,
        );
      }
    }
    await this.persist();
    if (!this.pending.length) this.persistBase();
  }
  private enqueue(
    kind: "edit" | "layout",
    delta: Delta,
    groupId: string | null,
  ) {
    const last = this.pending.at(-1);
    if (
      last &&
      last.operationId !== this.inflight &&
      last.kind === kind &&
      groupId &&
      last.groupId === groupId
    ) {
      last.delta = composeDeltas(last.delta ?? [], delta);
      if (!last.delta.length) this.pending.pop();
    } else
      this.pending.push({
        operationId: crypto.randomUUID(),
        kind,
        delta,
        groupId,
      });
    void this.persist();
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.flush().catch(() => {}), 350);
    this.maximumTimer ??= setTimeout(
      () => void this.flush().catch(() => {}),
      1000,
    );
  }
  private render() {
    try {
      let flow = this.base;
      for (const command of this.pending)
        if (command.delta) flow = applyDelta(flow, command.delta);
      this.localPreview = flow;
      this.applying = true;
      useEditor.setState({
        flow,
        saveStatus: this.pending.length ? "pending" : "saved",
        storageMessage: null,
      });
      this.applying = false;
    } catch {
      this.applying = false;
      if (this.localPreview?.id === this.documentId) {
        this.applying = true;
        useEditor.setState({ flow: this.localPreview });
        this.applying = false;
      }
      this.message(
        new Error(
          "Есть конфликт с общей схемой. Ваши правки сохранены в браузере. Экспортируйте проект перед исправлением.",
        ),
        true,
      );
    }
  }
  private receive(event: DocumentEvent) {
    if (this.stopped) return;
    const acknowledged = this.pending.some(
      (command) => command.operationId === event.operationId,
    );
    if (event.revision <= this.revision && !acknowledged) return;
    if (event.revision > this.revision + 1) {
      this.message(new Error("Соединение восстанавливается…"));
      this.scheduleRetry();
      return;
    }
    this.pending = this.pending.filter(
      (command) => command.operationId !== event.operationId,
    );
    if (event.revision > this.revision) {
      this.base = applyDelta(this.base, event.delta);
      this.revision = event.revision;
    }
    for (const id of this.leases.keys())
      if (!this.base.nodes.some((node) => node.id === id))
        this.leases.delete(id);
    if (event.actorId === this.user.id)
      this.remote({ undo: event.history.undo, redo: event.history.redo });
    if (event.publication)
      useEditor.setState({ publication: event.publication });
    this.render();
    void this.persist();
    this.persistBase();
  }
  private openStream() {
    this.stream?.close();
    const stream = (this.stream = new EventSource(
      `/api/collaboration/${this.path("events")}?since=${this.revision}`,
    ));
    stream.addEventListener("change", (event) => {
      try {
        this.receive(JSON.parse((event as MessageEvent).data));
      } catch (error) {
        this.message(error, true);
      }
    });
    stream.addEventListener("leases", (event) =>
      this.remote({ leases: JSON.parse((event as MessageEvent).data) }),
    );
    stream.addEventListener("documents", (event) =>
      this.setDocuments(JSON.parse((event as MessageEvent).data)),
    );
    stream.addEventListener("access", (event) => {
      const { permissions } = JSON.parse((event as MessageEvent).data) as {
        permissions: Permissions;
      };
      this.project.permissions = permissions;
      this.remote({ project: { ...this.project } });
      if (!permissions.edit)
        this.remote({
          leaseState: "busy",
          leaseMessage: "Доступно только чтение.",
        });
    });
    stream.addEventListener("failure", (event) => {
      this.message(new Error(JSON.parse((event as MessageEvent).data).error));
      stream.close();
    });
    stream.onerror = () => {
      if (!this.stopped) {
        this.message(
          new Error("Связь с сервером потеряна. Ожидаем подключения."),
        );
        this.scheduleRetry();
      }
    };
  }
  private scheduleRetry() {
    this.retry ??= setTimeout(() => {
      this.retry = undefined;
      void this.reconnect();
    }, 3000);
  }
  private onOnline = () => void this.reconnect();
  private async reconnect() {
    if (this.stopped || this.changingSheet || this.sending) return;
    try {
      const snapshot = await api<DocumentSnapshot>(this.path("sync"), {
        pendingIds: this.pending.map((command) => command.operationId),
      });
      this.pending = this.pending.filter(
        (command) => !snapshot.acknowledged.includes(command.operationId),
      );
      this.base = snapshot.flow;
      this.revision = snapshot.revision;
      this.remote({
        leases: snapshot.leases,
        undo: snapshot.history.undo,
        redo: snapshot.history.redo,
      });
      useEditor.setState({ publication: snapshot.publication });
      this.render();
      this.openStream();
      for (const blockId of new Set([
        ...this.leases.keys(),
        ...this.pending.flatMap(
          (command) =>
            command.delta
              ?.filter((change) => change.entity === "field")
              .map((change) => change.id) ?? [],
        ),
      ])) {
        this.leases.set(
          blockId,
          await api<GrantedLease>(this.path("leases/acquire"), {
            blockId,
            editorId: this.editorId,
          }),
        );
      }
      if (this.leases.has(useEditor.getState().selectedId ?? ""))
        this.remote({
          leaseState: "owned",
          editingId: useEditor.getState().selectedId,
          leaseMessage: null,
        });
      await this.flush();
    } catch (error) {
      this.message(
        error,
        error instanceof RequestError && [409, 423].includes(error.status),
      );
      if (!(error instanceof RequestError)) this.scheduleRetry();
    }
  }
  async flush(): Promise<void> {
    clearTimeout(this.timer);
    clearTimeout(this.maximumTimer);
    this.maximumTimer = undefined;
    if (this.sending) {
      await this.sending;
      if (this.pending.length) return this.flush();
      return;
    }
    if (!this.pending.length) return;
    this.sending = (async () => {
      await this.persistence;
      while (this.pending.length && !this.stopped) {
        const command = this.pending[0];
        this.inflight = command.operationId;
        const tokens = Object.fromEntries(
          [...this.leases].map(([id, lease]) => [id, lease.token]),
        );
        try {
          const event = await api<DocumentEvent>(this.path("commands"), {
            ...command,
            editorId: this.editorId,
            tokens,
          });
          if (event.revision > this.revision + 1) {
            const snapshot = await api<DocumentSnapshot>(this.path("sync"), {
              pendingIds: this.pending.map((item) => item.operationId),
            });
            this.pending = this.pending.filter(
              (item) => !snapshot.acknowledged.includes(item.operationId),
            );
            this.base = snapshot.flow;
            this.revision = snapshot.revision;
            this.remote({
              leases: snapshot.leases,
              undo: snapshot.history.undo,
              redo: snapshot.history.redo,
            });
            useEditor.setState({ publication: snapshot.publication });
            this.render();
            await this.persist();
          }
          this.receive(event);
        } catch (error) {
          this.message(
            error,
            error instanceof RequestError && [409, 423].includes(error.status),
          );
          if (!(error instanceof RequestError)) this.scheduleRetry();
          throw error;
        } finally {
          this.inflight = null;
        }
      }
    })();
    try {
      await this.sending;
    } finally {
      this.sending = null;
    }
  }
  select(id: string | null) {
    const same = useEditor.getState().selectedId === id;
    useEditor.setState({ selectedId: id });
    if (same) this.scheduleSelection();
  }
  private scheduleSelection() {
    this.remote({ leaseState: "loading", editingId: null, leaseMessage: null });
    this.selection = this.selection
      .catch(() => {})
      .then(async () => {
        if (this.stopped) return;
        const id = useEditor.getState().selectedId;
        try {
          await this.flush();
          for (const [blockId, lease] of this.leases) {
            if (blockId === id) continue;
            this.releasing.add(blockId);
            try {
              await api(this.path("leases/release"), {
                blockId,
                editorId: this.editorId,
                token: lease.token,
              });
              this.leases.delete(blockId);
            } finally {
              this.releasing.delete(blockId);
            }
          }
          if (id !== useEditor.getState().selectedId) return;
          if (!id || !this.project.permissions.edit) {
            this.remote({ leaseState: "none", editingId: null });
            return;
          }
          const lease =
            this.leases.get(id) ??
            (await api<GrantedLease>(this.path("leases/acquire"), {
              blockId: id,
              editorId: this.editorId,
            }));
          this.leases.set(id, lease);
          if (id === useEditor.getState().selectedId)
            this.remote({
              leaseState: "owned",
              editingId: id,
              leaseMessage: null,
            });
        } catch (error) {
          this.remote({
            leaseState: "busy",
            editingId: null,
            leaseMessage:
              error instanceof Error
                ? error.message
                : "Не удалось открыть блок.",
          });
        }
        void this.persist();
      });
  }
  private async renew() {
    if (this.stopped) return;
    for (const [blockId, lease] of this.leases) {
      if (this.releasing.has(blockId)) continue;
      try {
        await api(this.path("leases/renew"), {
          blockId,
          editorId: this.editorId,
          token: lease.token,
        });
      } catch (error) {
        if (
          this.stopped ||
          this.releasing.has(blockId) ||
          this.leases.get(blockId) !== lease
        )
          continue;
        this.remote({
          leaseState: "busy",
          leaseMessage: "Связь потеряна. Правки сохранены в браузере.",
        });
        this.message(error);
        this.scheduleRetry();
      }
    }
  }
  private async history(kind: "undo" | "redo") {
    if (!this.project.permissions.edit) return;
    try {
      await this.flush();
      this.pending.push({ operationId: crypto.randomUUID(), kind });
      await this.persist();
      await this.flush();
    } catch (error) {
      // A rejected undo has no local mutation and must not block subsequent edits.
      if (error instanceof RequestError && [409, 423].includes(error.status)) {
        this.pending = this.pending.filter(
          (command) => command.kind !== "undo" && command.kind !== "redo",
        );
        await this.persist();
        this.render();
        this.remote({ leaseMessage: error.message });
        window.dispatchEvent(
          new CustomEvent("flowbot:notice", { detail: error.message }),
        );
      }
    }
  }
  private async switchSheet(id: string) {
    if (id === this.documentId || this.changingSheet) return;
    this.changingSheet = true;
    try {
      this.select(null);
      await this.selection;
      await this.flush();
      useEditor.setState({ ready: false });
      await this.load(id);
    } catch (error) {
      this.message(error);
      useEditor.setState({ ready: true });
    } finally {
      this.changingSheet = false;
    }
  }
  private async createSheet(title: string) {
    if (!this.project.permissions.edit) return;
    try {
      await this.flush();
      const data = await api<{ document: DocumentInfo }>(
        `projects/${this.project.id}/documents`,
        { title },
      );
      const list = await api<{ documents: DocumentInfo[] }>(
        `projects/${this.project.id}`,
      );
      this.setDocuments(list.documents);
      await this.switchSheet(data.document.id);
    } catch (error) {
      this.message(error);
    }
  }
  async exportProject(): Promise<SavedWorkspace> {
    const workspace = await api<SavedWorkspace>(
      `projects/${this.project.id}/export`,
    );
    return {
      ...workspace,
      activeSheetId: this.documentId,
      sheets: workspace.sheets.map((sheet) =>
        sheet.id === this.documentId
          ? { ...sheet, flow: useEditor.getState().flow }
          : sheet,
      ),
    };
  }
  async retrySave() {
    await this.reconnect();
  }
  async recoverShared() {
    try {
      await this.sending?.catch(() => {});
      const flow = useEditor.getState().flow;
      await cache(`${this.key()}:conflict:${Date.now()}`, {
        pending: structuredClone(this.pending),
        selectedId: null,
        base: flow,
      });
      const url = URL.createObjectURL(
        new Blob(
          [
            JSON.stringify(
              {
                schemaVersion: 2,
                activeSheetId: flow.id,
                sheets: [
                  {
                    id: flow.id,
                    flow,
                    publication: useEditor.getState().publication,
                  },
                ],
              },
              null,
              2,
            ),
          ],
          { type: "application/json" },
        ),
      );
      const link = document.createElement("a");
      link.href = url;
      link.download = "flowbot-local-recovery.json";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      this.pending = [];
      await this.persist();
      for (const [blockId, lease] of this.leases)
        await api(this.path("leases/release"), {
          blockId,
          editorId: this.editorId,
          token: lease.token,
        });
      this.leases.clear();
      await this.load(this.documentId);
    } catch (error) {
      this.message(error);
    }
  }
  async leave() {
    this.select(null);
    await this.selection;
    await this.flush();
    for (const [blockId, lease] of this.leases)
      await api(this.path("leases/release"), {
        blockId,
        editorId: this.editorId,
        token: lease.token,
      });
    this.leases.clear();
    this.stop();
  }
  private beforeUnload = (event: BeforeUnloadEvent) => {
    if (this.pending.length || this.cacheFailed) {
      event.preventDefault();
      event.returnValue = "";
    }
  };
  private pageHide = () => {
    if (this.pending.length || this.sending) return;
    for (const [blockId, lease] of this.leases)
      navigator.sendBeacon(
        `/api/collaboration/${this.path("leases/release")}`,
        new Blob(
          [
            JSON.stringify({
              blockId,
              editorId: this.editorId,
              token: lease.token,
            }),
          ],
          { type: "application/json" },
        ),
      );
  };
  stop() {
    this.stopped = true;
    this.stream?.close();
    this.unsubscribe?.();
    clearTimeout(this.timer);
    clearTimeout(this.maximumTimer);
    clearTimeout(this.retry);
    clearInterval(this.heartbeat);
    window.removeEventListener("beforeunload", this.beforeUnload);
    window.removeEventListener("online", this.onOnline);
    window.removeEventListener("pagehide", this.pageHide);
    this.channel?.close();
    if (active === this) {
      active = null;
      setRemoteActions(null);
    }
  }
}
