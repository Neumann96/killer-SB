import { create } from "zustand";
import type {
  Account,
  BlockLease,
  Project,
} from "@killer-sb/domain/collaboration";
export type RemoteState = {
  user: Account;
  project: Project;
  editorId: string;
  leases: BlockLease[];
  editingId: string | null;
  leaseState: "none" | "loading" | "owned" | "busy";
  leaseMessage: string | null;
  undo: number;
  redo: number;
};
export type RemoteActions = {
  select(id: string | null): void;
  undo(): void;
  redo(): void;
  switchSheet(id: string): void;
  createSheet(title: string): void;
};
let remoteActions: RemoteActions | null = null;
export function setRemoteActions(actions: RemoteActions | null) {
  remoteActions = actions;
}
export function canChange(ids: string[] = [], content = false) {
  const state = useEditor.getState(),
    remote = state.remote;
  if (!remote) return true;
  if (!state.ready || state.storageMessage || !remote.project.permissions.edit)
    return false;
  if (content)
    return ids.every(
      (id) => remote.editingId === id && remote.leaseState === "owned",
    );
  return ids.every(
    (id) =>
      !remote.leases.some(
        (lease) =>
          lease.blockId === id &&
          !(
            lease.userId === remote.user.id &&
            lease.editorId === remote.editorId &&
            remote.editingId === id &&
            remote.leaseState === "owned"
          ),
      ),
  );
}
import {
  createBlock,
  demoFlow,
  publishFlow,
  readWorkspace,
  emptyFlow,
  outputHandles,
  type Sheet,
  type SavedWorkspace,
  type Block,
  type BlockKind,
  type Flow,
  type Publication,
} from "@killer-sb/domain";

export const STORAGE_KEY = "flowbot:workspace:v2";
export const LEGACY_STORAGE_KEY = "killer-sb:editor:v1";
type SaveStatus = "loading" | "pending" | "saved" | "error" | "conflict";
type EditorState = {
  remote: RemoteState | null;
  sheets: Sheet[];
  activeSheetId: string;
  flow: Flow;
  publication: Publication | null;
  selectedId: string | null;
  history: Flow[];
  future: Flow[];
  ready: boolean;
  saveStatus: SaveStatus;
  storageMessage: string | null;
  groupKey: string | null;
  groupTime: number;
  hydrate: () => void;
  setSaveStatus: (status: SaveStatus) => void;
  select: (id: string | null) => void;
  updateBlock: (id: string, patch: Partial<Omit<Block, "id" | "kind">>) => void;
  rename: (title: string) => void;
  addBlock: (
    kind: BlockKind,
    position?: Block["position"],
    sourceId?: string,
    sourceHandle?: string,
  ) => string;
  duplicate: (id: string, options?: { select?: boolean }) => void;
  remove: (id: string) => void;
  connect: (source: string, target: string, handle: string) => void;
  disconnect: (edgeIds: string[]) => void;
  move: (positions: { id: string; x: number; y: number }[]) => void;
  checkpoint: () => void;
  undo: () => void;
  redo: () => void;
  publish: () => Publication;
  switchSheet: (id: string) => void;
  createSheet: (title: string) => void;
};

export function serializeWorkspace(
  state: Pick<EditorState, "flow" | "publication" | "sheets" | "activeSheetId">,
): SavedWorkspace {
  return {
    schemaVersion: 2,
    activeSheetId: state.activeSheetId,
    sheets: state.sheets.map((sheet) =>
      sheet.id === state.activeSheetId
        ? { id: sheet.id, flow: state.flow, publication: state.publication }
        : sheet,
    ),
  };
}

function change(
  state: EditorState,
  flow: Flow,
  groupKey?: string,
): Partial<EditorState> {
  const now = Date.now();
  const grouped =
    groupKey && groupKey === state.groupKey && now - state.groupTime < 900;
  return {
    flow,
    future: [],
    saveStatus: "pending",
    history: state.remote
      ? []
      : grouped
        ? state.history
        : [...state.history.slice(-39), state.flow],
    groupKey: groupKey ?? null,
    groupTime: now,
  };
}

export const useEditor = create<EditorState>((set, get) => ({
  remote: null,
  sheets: [
    { id: demoFlow.id, flow: structuredClone(demoFlow), publication: null },
  ],
  activeSheetId: demoFlow.id,
  flow: structuredClone(demoFlow),
  publication: null,
  selectedId: null,
  history: [],
  future: [],
  ready: false,
  saveStatus: "loading",
  storageMessage: null,
  groupKey: null,
  groupTime: 0,
  hydrate() {
    if (get().ready) return;
    try {
      const raw =
        localStorage.getItem(STORAGE_KEY) ??
        localStorage.getItem(LEGACY_STORAGE_KEY);
      if (raw) {
        const data = readWorkspace(JSON.parse(raw));
        const active = data.sheets.find(
          (sheet) => sheet.id === data.activeSheetId,
        )!;
        set({
          sheets: data.sheets,
          activeSheetId: data.activeSheetId,
          flow: active.flow,
          publication: active.publication,
          selectedId: null,
        });
      } else {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify(serializeWorkspace(get())),
        );
      }
      set({ ready: true, saveStatus: "saved" });
      if (window.matchMedia("(max-width: 900px)").matches)
        set({ selectedId: null });
    } catch {
      set({
        ready: true,
        saveStatus: "error",
        storageMessage:
          "Не удалось открыть локальные данные. Исходная запись сохранена. Экспортируйте текущую схему перед закрытием.",
      });
    }
  },
  setSaveStatus: (saveStatus) => set({ saveStatus }),
  select: (selectedId) =>
    remoteActions ? remoteActions.select(selectedId) : set({ selectedId }),
  updateBlock(id, patch) {
    if (!canChange([id], true)) return;
    const state = get();
    const node = state.flow.nodes.find((item) => item.id === id);
    if (!node || JSON.stringify(patch) === "{}") return;
    const updated = { ...node, ...patch };
    if (JSON.stringify(updated) === JSON.stringify(node)) return;
    const handles = outputHandles(updated);
    const flow = {
      ...state.flow,
      nodes: state.flow.nodes.map((item) => (item.id === id ? updated : item)),
      edges: patch.buttons
        ? state.flow.edges.filter(
            (edge) => edge.source !== id || handles.includes(edge.sourceHandle),
          )
        : state.flow.edges,
    };
    set(change(state, flow, `${id}:${Object.keys(patch).sort().join(",")}`));
  },
  rename(title) {
    if (!canChange()) return;
    const state = get();
    if (title !== state.flow.title && title.trim())
      set(change(state, { ...state.flow, title }, "title"));
  },
  addBlock(kind, position, sourceId, sourceHandle = "next") {
    if (kind === "start" && sourceId) return "";
    if (!canChange(sourceId ? [sourceId] : [])) return "";
    const state = get();
    const id = crypto.randomUUID();
    const source = state.flow.nodes.find((node) => node.id === sourceId);
    const previousEdge = state.flow.edges.find(
      (edge) => edge.source === sourceId && edge.sourceHandle === sourceHandle,
    );
    const oldTarget = state.flow.nodes.find(
      (node) => node.id === previousEdge?.target,
    );
    const block = createBlock(
      kind,
      id,
      position ??
        oldTarget?.position ?? {
          x: (source?.position.x ?? 320) + 370,
          y: source?.position.y ?? 160,
        },
    );
    const edges = sourceId
      ? [
          ...state.flow.edges.filter(
            (edge) =>
              edge.source !== sourceId || edge.sourceHandle !== sourceHandle,
          ),
          {
            id: crypto.randomUUID(),
            source: sourceId,
            target: id,
            sourceHandle,
          },
          ...(previousEdge && kind !== "condition"
            ? [
                {
                  id: crypto.randomUUID(),
                  source: id,
                  target: previousEdge.target,
                  sourceHandle: "next",
                },
              ]
            : []),
        ]
      : state.flow.edges;
    const shifted = new Set<string>();
    const pending = oldTarget && !position ? [oldTarget.id] : [];
    while (pending.length) {
      const current = pending.pop()!;
      if (shifted.has(current) || current === sourceId) continue;
      shifted.add(current);
      for (const edge of state.flow.edges)
        if (edge.source === current) pending.push(edge.target);
    }
    set({
      ...change(state, {
        ...state.flow,
        nodes: [
          ...state.flow.nodes.map((node) =>
            shifted.has(node.id)
              ? {
                  ...node,
                  position: { ...node.position, x: node.position.x + 370 },
                }
              : node,
          ),
          block,
        ],
        edges,
      }),
      selectedId: id,
    });
    return id;
  },
  duplicate(id, options) {
    if (!canChange()) return;
    const state = get();
    const original = state.flow.nodes.find((node) => node.id === id);
    if (!original) return;
    const copy = {
      ...structuredClone(original),
      id: crypto.randomUUID(),
      title: `${original.title.slice(0, 90)} — копия`,
      position: { x: original.position.x + 44, y: original.position.y + 70 },
    };
    set({
      ...change(state, { ...state.flow, nodes: [...state.flow.nodes, copy] }),
      selectedId: options?.select === false ? state.selectedId : copy.id,
    });
  },
  remove(id) {
    const state = get();
    if (
      !canChange([
        id,
        ...state.flow.edges
          .filter((edge) => edge.target === id)
          .map((edge) => edge.source),
      ])
    )
      return;
    if (
      state.flow.nodes.find((node) => node.id === id)?.kind === "start" &&
      !state.flow.nodes.some((node) => node.kind === "start" && node.id !== id)
    )
      return;
    set({
      ...change(state, {
        ...state.flow,
        nodes: state.flow.nodes.filter((node) => node.id !== id),
        edges: state.flow.edges.filter(
          (edge) => edge.source !== id && edge.target !== id,
        ),
      }),
      selectedId: state.selectedId === id ? null : state.selectedId,
    });
  },
  connect(source, target, sourceHandle) {
    if (!canChange([source])) return;
    const state = get();
    if (
      source === target ||
      !state.flow.nodes.some((node) => node.id === source) ||
      !state.flow.nodes.some(
        (node) => node.id === target && node.kind !== "start",
      )
    )
      return;
    set(
      change(state, {
        ...state.flow,
        edges: [
          ...state.flow.edges.filter(
            (edge) =>
              edge.source !== source || edge.sourceHandle !== sourceHandle,
          ),
          { id: crypto.randomUUID(), source, target, sourceHandle },
        ],
      }),
    );
  },
  disconnect(edgeIds) {
    const state = get();
    if (
      !canChange(
        state.flow.edges
          .filter((edge) => edgeIds.includes(edge.id))
          .map((edge) => edge.source),
      )
    )
      return;
    if (!edgeIds.length) return;
    set(
      change(state, {
        ...state.flow,
        edges: state.flow.edges.filter((edge) => !edgeIds.includes(edge.id)),
      }),
    );
  },
  move(positions) {
    positions = positions.filter((position) => canChange([position.id]));
    if (!positions.length) return;
    const state = get();
    const map = new Map(positions.map((position) => [position.id, position]));
    const nodes = state.flow.nodes.map((node) => {
      const position = map.get(node.id);
      return position
        ? { ...node, position: { x: position.x, y: position.y } }
        : node;
    });
    set({ flow: { ...state.flow, nodes }, saveStatus: "pending" });
  },
  checkpoint() {
    if (get().remote) return;
    const state = get();
    set({
      history: [...state.history.slice(-39), state.flow],
      future: [],
      groupKey: null,
    });
  },
  undo() {
    if (remoteActions) {
      remoteActions.undo();
      return;
    }
    const state = get();
    const previous = state.history.at(-1);
    if (previous)
      set({
        flow: previous,
        history: state.history.slice(0, -1),
        future: [state.flow, ...state.future],
        saveStatus: "pending",
        groupKey: null,
      });
  },
  redo() {
    if (remoteActions) {
      remoteActions.redo();
      return;
    }
    const state = get();
    const next = state.future[0];
    if (next)
      set({
        flow: next,
        history: [...state.history.slice(-39), state.flow],
        future: state.future.slice(1),
        saveStatus: "pending",
        groupKey: null,
      });
  },
  publish() {
    const state = get();
    const publication = publishFlow(state.flow, state.publication);
    set({ publication, saveStatus: "pending" });
    return publication;
  },
  switchSheet(id) {
    if (remoteActions) {
      remoteActions.switchSheet(id);
      return;
    }
    const state = get();
    if (id === state.activeSheetId) return;
    const sheets = serializeWorkspace(state).sheets;
    const target = sheets.find((sheet) => sheet.id === id);
    if (!target) return;
    set({
      sheets,
      activeSheetId: id,
      flow: target.flow,
      publication: target.publication,
      selectedId: null,
      history: [],
      future: [],
      groupKey: null,
      saveStatus: "pending",
    });
  },
  createSheet(title) {
    if (remoteActions) {
      remoteActions.createSheet(title);
      return;
    }
    const state = get();
    if (state.sheets.length >= 50 || !title.trim()) return;
    const id = crypto.randomUUID();
    const flow = emptyFlow(id, title.trim().slice(0, 100));
    set({
      sheets: [
        ...serializeWorkspace(state).sheets,
        { id, flow, publication: null },
      ],
      activeSheetId: id,
      flow,
      publication: null,
      selectedId: flow.nodes[0].id,
      history: [],
      future: [],
      groupKey: null,
      saveStatus: "pending",
    });
  },
}));
