import { z } from "zod";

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
    text: z.string().max(4096),
    botIds: z
      .array(z.string().min(1).max(120))
      .max(100)
      .transform((ids) => [...new Set(ids)]),
    scheduledAt: z.number().int().min(0).max(8640000000000000).nullable(),
  })
  .strict();
export type BroadcastInput = z.input<typeof broadcastInputSchema>;
export type Broadcast = BroadcastInput & {
  id: string;
  revision: number;
  state: BroadcastState;
  createdAt: number;
  updatedAt: number;
  author: string;
  recipientCount: number | null;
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
