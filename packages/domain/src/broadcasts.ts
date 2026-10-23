import { z } from "zod";
import { attachmentSchema, blockSchema } from "./index";

export const broadcastStates = [
  "draft",
  "scheduled",
  "processing",
  "sent",
  "stopped",
  "error",
] as const;
export type BroadcastState = (typeof broadcastStates)[number];
export const broadcastInputSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    text: z.string().max(32768),
    textFormat: z.enum(["plain", "html"]).optional(),
    attachment: attachmentSchema.nullable().optional(),
    buttons: blockSchema.shape.buttons.optional(),
    botIds: z
      .array(z.string().min(1).max(120))
      .max(100)
      .transform((ids) => [...new Set(ids)]),
    scheduledAt: z.number().int().min(0).max(8640000000000000).nullable(),
  })
  .strict();
export type BroadcastInput = z.input<typeof broadcastInputSchema>;
export const broadcastFromBlockSchema = z
  .object({
    documentId: z.string().min(1).max(120),
    blockId: z.string().min(1).max(120),
    revision: z.number().int().nonnegative(),
    requestId: z.string().uuid(),
  })
  .strict();
export type BroadcastSource = {
  documentId: string;
  blockId: string;
  documentTitle: string;
  blockTitle: string;
  revision: number;
};
export type Broadcast = BroadcastInput & {
  source: BroadcastSource | null;
  id: string;
  revision: number;
  state: BroadcastState;
  createdAt: number;
  updatedAt: number;
  author: string;
  recipientCount: number | null;
  delivery: {
    startedAt: number | null;
    finishedAt: number | null;
    preparing: boolean;
    sent: number;
    failed: number;
    skipped: number;
    unknown: number;
    error: string | null;
  } | null;
};
export type BroadcastList = {
  items: Broadcast[];
  nextCursor: string | null;
  counts: Record<BroadcastState | "all", number>;
};
export const broadcastLabels: Record<BroadcastState, string> = {
  draft: "Черновик",
  scheduled: "Запланирована",
  processing: "В процессе",
  sent: "Отправлена",
  stopped: "Остановлена",
  error: "Ошибка отправки",
};
