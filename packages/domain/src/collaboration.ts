import { z } from "zod";
import {
  blockSchema,
  flowSchema,
  outputHandles,
  type Block,
  type Flow,
  type FlowEdge,
  type Publication,
} from "./index";

export const permissionsSchema = z.object({
  edit: z.boolean(),
  publish: z.boolean(),
  bots: z.boolean(),
  members: z.boolean(),
});
export type Permissions = z.infer<typeof permissionsSchema>;
export const ownerPermissions: Permissions = {
  edit: true,
  publish: true,
  bots: true,
  members: true,
};
export const viewerPermissions: Permissions = {
  edit: false,
  publish: false,
  bots: false,
  members: false,
};
export const editorPermissions: Permissions = {
  edit: true,
  publish: false,
  bots: false,
  members: false,
};
export type Account = { id: string; name: string; email: string };
export type Project = {
  id: string;
  title: string;
  ownerId: string;
  permissions: Permissions;
  legacyImport: boolean;
};
export type Member = Account & { owner: boolean; permissions: Permissions };
export type DocumentInfo = { id: string; title: string };
export type BlockLease = {
  blockId: string;
  userId: string;
  name: string;
  editorId: string;
  generation: string;
  expiresAt: number;
};
export type GrantedLease = BlockLease & { token: string };
export const contentFields = [
  "title",
  "text",
  "textFormat",
  "buttons",
  "attachment",
  "delay",
  "delayMinutes",
  "tag",
] as const;
const edgeSchema = flowSchema.shape.edges.element;
export const changeSchema = z.discriminatedUnion("entity", [
  z.object({
    entity: z.literal("node"),
    id: z.string().min(1),
    before: blockSchema.nullable(),
    after: blockSchema.nullable(),
  }),
  z.object({
    entity: z.literal("field"),
    id: z.string().min(1),
    field: z.enum(contentFields),
    before: z.unknown(),
    after: z.unknown(),
  }),
  z.object({
    entity: z.literal("edge"),
    id: z.string().min(1),
    before: edgeSchema.nullable(),
    after: edgeSchema.nullable(),
  }),
  z.object({
    entity: z.literal("position"),
    id: z.string().min(1),
    before: z.object({ x: z.number().finite(), y: z.number().finite() }),
    after: z.object({ x: z.number().finite(), y: z.number().finite() }),
  }),
  z.object({
    entity: z.literal("title"),
    id: z.literal("title"),
    before: z.string().min(1).max(100),
    after: z.string().min(1).max(100),
  }),
]);
export const deltaSchema = z.array(changeSchema).min(1).max(10000);
export type Change = z.infer<typeof changeSchema>;
export type Delta = Change[];
export type HistoryCounts = { undo: number; redo: number };
export type DocumentSnapshot = {
  flow: Flow;
  publication: Publication | null;
  revision: number;
  leases: BlockLease[];
  history: HistoryCounts;
  acknowledged: string[];
};
export type DocumentEvent = {
  revision: number;
  operationId: string;
  actorId: string;
  delta: Delta;
  history: HistoryCounts;
  publication?: Publication;
};

export function equal(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  const ak = Object.keys(a),
    bk = Object.keys(b);
  return (
    ak.length === bk.length &&
    ak.every(
      (key) =>
        Object.hasOwn(b, key) &&
        equal(
          (a as Record<string, unknown>)[key],
          (b as Record<string, unknown>)[key],
        ),
    )
  );
}
function content(node: Block) {
  const { position: _position, ...rest } = node;
  return rest;
}
export function diffFlows(before: Flow, after: Flow): Delta {
  const changes: Delta = [];
  const old = new Map(before.nodes.map((n) => [n.id, n]));
  const next = new Map(after.nodes.map((n) => [n.id, n]));
  for (const node of before.nodes)
    if (!next.has(node.id))
      changes.push({ entity: "node", id: node.id, before: node, after: null });
  for (const node of after.nodes) {
    const previous = old.get(node.id);
    if (!previous)
      changes.push({ entity: "node", id: node.id, before: null, after: node });
    else if (previous !== node) {
      for (const field of contentFields)
        if (!equal(previous[field] ?? null, node[field] ?? null))
          changes.push({
            entity: "field",
            id: node.id,
            field,
            before: previous[field] ?? null,
            after: node[field] ?? null,
          });
      if (!equal(previous.position, node.position))
        changes.push({
          entity: "position",
          id: node.id,
          before: previous.position,
          after: node.position,
        });
    }
  }
  const oldEdges = new Map(before.edges.map((e) => [e.id, e]));
  const newEdges = new Map(after.edges.map((e) => [e.id, e]));
  for (const edge of before.edges)
    if (!newEdges.has(edge.id))
      changes.push({ entity: "edge", id: edge.id, before: edge, after: null });
  for (const edge of after.edges)
    if (!equal(oldEdges.get(edge.id) ?? null, edge))
      changes.push({
        entity: "edge",
        id: edge.id,
        before: oldEdges.get(edge.id) ?? null,
        after: edge,
      });
  if (before.title !== after.title)
    changes.push({
      entity: "title",
      id: "title",
      before: before.title,
      after: after.title,
    });
  return changes;
}
export function reverseDelta(delta: Delta): Delta {
  return delta.map(
    (change) =>
      ({ ...change, before: change.after, after: change.before }) as Change,
  );
}
function changeKey(c: Change) {
  return `${c.entity}:${c.id}:${c.entity === "field" ? c.field : ""}`;
}
export function composeDeltas(first: Delta, second: Delta): Delta {
  const result = new Map(first.map((c) => [changeKey(c), c]));
  for (const change of second) {
    const key = changeKey(change),
      previous = result.get(key);
    result.set(
      key,
      previous ? ({ ...change, before: previous.before } as Change) : change,
    );
  }
  return [...result.values()].filter((c) => !equal(c.before, c.after));
}
export function applyDelta(flow: Flow, delta: Delta, check = true): Flow {
  const nodes = new Map(flow.nodes.map((n) => [n.id, n]));
  const edges = new Map(flow.edges.map((e) => [e.id, e]));
  let title = flow.title;
  for (const change of delta) {
    const node = nodes.get(change.id);
    if (change.entity === "node") {
      if (
        check &&
        !equal(
          node ? content(node) : null,
          change.before ? content(change.before) : null,
        )
      )
        throw new Error("CONFLICT");
      if (change.after) {
        if (change.after.id !== change.id) throw new Error("CONFLICT");
        nodes.set(change.id, {
          ...change.after,
          position: node?.position ?? change.after.position,
        });
      } else nodes.delete(change.id);
    } else if (change.entity === "field") {
      if (!node || (check && !equal(node[change.field] ?? null, change.before)))
        throw new Error("CONFLICT");
      const updated = { ...node } as Block & Record<string, unknown>;
      const fields = updated as Record<string, unknown>;
      if (change.after === null) delete fields[change.field];
      else fields[change.field] = structuredClone(change.after);
      nodes.set(change.id, updated);
    } else if (change.entity === "position") {
      if (!node || (check && !equal(node.position, change.before)))
        throw new Error("CONFLICT");
      nodes.set(change.id, { ...node, position: change.after });
    } else if (change.entity === "edge") {
      if (check && !equal(edges.get(change.id) ?? null, change.before))
        throw new Error("CONFLICT");
      if (change.after) {
        if (change.after.id !== change.id) throw new Error("CONFLICT");
        edges.set(change.id, change.after);
      } else edges.delete(change.id);
    } else {
      if (check && title !== change.before) throw new Error("CONFLICT");
      title = change.after;
    }
  }
  return {
    ...flow,
    title,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
  };
}
export function assertStructure(flow: Flow): void {
  flowSchema.parse(flow);
  const nodes = new Map(flow.nodes.map((n) => [n.id, n]));
  if (
    nodes.size !== flow.nodes.length ||
    flow.nodes.filter((n) => n.kind === "start").length !== 1
  )
    throw new Error("STRUCTURE");
  const outlets = new Set<string>(),
    ids = new Set<string>();
  for (const edge of flow.edges) {
    const source = nodes.get(edge.source),
      target = nodes.get(edge.target),
      outlet = `${edge.source}:${edge.sourceHandle}`;
    if (
      !source ||
      !target ||
      target.kind === "start" ||
      source.id === target.id ||
      !outputHandles(source).includes(edge.sourceHandle) ||
      outlets.has(outlet) ||
      ids.has(edge.id)
    )
      throw new Error("STRUCTURE");
    outlets.add(outlet);
    ids.add(edge.id);
  }
}
export function touchedBlocks(delta: Delta): string[] {
  const ids = new Set<string>();
  for (const change of delta) {
    if (
      change.entity === "field" ||
      change.entity === "position" ||
      change.entity === "node"
    )
      ids.add(change.id);
    if (change.entity === "edge")
      for (const edge of [change.before, change.after])
        if (edge) ids.add(edge.source);
  }
  return [...ids];
}
