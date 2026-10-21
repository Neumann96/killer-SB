import { create } from "zustand";
import {
  createBlock,
  demoFlow,
  publishFlow,
  savedProjectSchema,
  type Block,
  type BlockKind,
  type Flow,
  type Publication,
} from "@killer-sb/domain";

export const STORAGE_KEY = "killer-sb:editor:v1";
type SaveStatus = "loading" | "pending" | "saved" | "error" | "conflict";
type EditorState = {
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
  duplicate: (id: string) => void;
  remove: (id: string) => void;
  connect: (source: string, target: string, handle: string) => void;
  disconnect: (edgeIds: string[]) => void;
  move: (positions: { id: string; x: number; y: number }[]) => void;
  checkpoint: () => void;
  undo: () => void;
  redo: () => void;
  publish: () => Publication;
};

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
    history: grouped
      ? state.history
      : [...state.history.slice(-39), state.flow],
    groupKey: groupKey ?? null,
    groupTime: now,
  };
}

export const useEditor = create<EditorState>((set, get) => ({
  flow: structuredClone(demoFlow),
  publication: null,
  selectedId: "welcome",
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
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const data = savedProjectSchema.parse(JSON.parse(raw));
        set({
          flow: data.flow,
          publication: data.publication,
          selectedId:
            data.flow.nodes.find((node) => node.kind === "message")?.id ?? null,
        });
      } else {
        localStorage.setItem(
          STORAGE_KEY,
          JSON.stringify({
            schemaVersion: 1,
            flow: get().flow,
            publication: null,
          }),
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
  select: (selectedId) => set({ selectedId }),
  updateBlock(id, patch) {
    const state = get();
    const node = state.flow.nodes.find((item) => item.id === id);
    if (!node || JSON.stringify(patch) === "{}") return;
    const updated = { ...node, ...patch };
    if (JSON.stringify(updated) === JSON.stringify(node)) return;
    const handles = updated.buttons.map((button) => button.id);
    const flow = {
      ...state.flow,
      nodes: state.flow.nodes.map((item) => (item.id === id ? updated : item)),
      edges: patch.buttons
        ? state.flow.edges.filter(
            (edge) =>
              edge.source !== id ||
              (handles.length
                ? handles.includes(edge.sourceHandle)
                : edge.sourceHandle === "next"),
          )
        : state.flow.edges,
    };
    set(change(state, flow, `${id}:${Object.keys(patch).sort().join(",")}`));
  },
  rename(title) {
    const state = get();
    if (title !== state.flow.title && title.trim())
      set(change(state, { ...state.flow, title }, "title"));
  },
  addBlock(kind, position, sourceId, sourceHandle = "next") {
    const state = get();
    const id = crypto.randomUUID();
    const source = state.flow.nodes.find((node) => node.id === sourceId);
    const block = createBlock(
      kind,
      id,
      position ?? {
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
        ]
      : state.flow.edges;
    set({
      ...change(state, {
        ...state.flow,
        nodes: [...state.flow.nodes, block],
        edges,
      }),
      selectedId: id,
    });
    return id;
  },
  duplicate(id) {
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
      selectedId: copy.id,
    });
  },
  remove(id) {
    const state = get();
    if (state.flow.nodes.find((node) => node.id === id)?.kind === "start")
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
    if (!edgeIds.length) return;
    set(
      change(state, {
        ...state.flow,
        edges: state.flow.edges.filter((edge) => !edgeIds.includes(edge.id)),
      }),
    );
  },
  move(positions) {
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
    const state = get();
    set({
      history: [...state.history.slice(-39), state.flow],
      future: [],
      groupKey: null,
    });
  },
  undo() {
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
}));
