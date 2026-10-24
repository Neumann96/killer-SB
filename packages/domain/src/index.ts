import { z } from "zod";
import { isTelegramUrlTemplate, parseTelegramText } from "./telegram-text";
import { validateCode } from "./code";
import {
  normalizeStartInput,
  parseStartTriggers,
  startTriggerInputs,
} from "./start-triggers";
export {
  findStartBlock,
  matchesStartTrigger,
  normalizeStartInput,
  parseStartTriggers,
} from "./start-triggers";

export const blockKindSchema = z.enum([
  "start",
  "message",
  "condition",
  "delay",
  "action",
]);
export type BlockKind = z.infer<typeof blockKindSchema>;
export const delayUnits = ["seconds", "minutes", "hours", "days"] as const;
export type DelayUnit = (typeof delayUnits)[number];
export const delayUnitLabels: Record<DelayUnit, string> = {
  seconds: "Секунды",
  minutes: "Минуты",
  hours: "Часы",
  days: "Дни",
};
const delayUnitMs: Record<DelayUnit, number> = {
  seconds: 1000,
  minutes: 60000,
  hours: 3600000,
  days: 86400000,
};
const maxDelayMs = 7 * 86400000;
export function maxDelayValue(unit: DelayUnit): number {
  return maxDelayMs / delayUnitMs[unit];
}
export const delaySchema = z
  .object({
    value: z.number().int().min(1).max(604800),
    unit: z.enum(delayUnits),
  })
  .refine((delay) => delay.value <= maxDelayValue(delay.unit), {
    message: "Максимальная задержка — 7 дней.",
  });
export type Delay = z.infer<typeof delaySchema>;
export const mediaKinds = ["image", "video", "audio", "file"] as const;
export type MediaKind = (typeof mediaKinds)[number];
export const mediaMaxBytes: Record<MediaKind, number> = {
  image: 10 * 1024 * 1024,
  video: 50 * 1024 * 1024,
  audio: 50 * 1024 * 1024,
  file: 50 * 1024 * 1024,
};
export const attachmentSchema = z.object({
  kind: z.enum(mediaKinds),
  url: z.string().max(2048),
  mediaId: z.string().uuid().optional(),
  name: z.string().max(180).optional(),
  size: z.number().int().positive().optional(),
  mimeType: z.string().max(100).optional(),
});
export type Attachment = z.infer<typeof attachmentSchema>;
export const buttonStyles = ["success", "danger", "primary"] as const;
export type ButtonStyle = (typeof buttonStyles)[number];
export const buttonStyleLabels: Record<ButtonStyle, string> = {
  success: "Зелёный",
  danger: "Красный",
  primary: "Синий",
};
// Flowbot's authoring limit. Telegram independently validates each unsplit send.
export const messageTextLimit = 5000;
export const blockSchema = z.object({
  id: z.string().min(1),
  kind: blockKindSchema,
  accent: z.enum(["rose", "violet", "mint", "amber", "slate"]).optional(),
  position: z.object({ x: z.number().finite(), y: z.number().finite() }),
  title: z.string().max(100),
  text: z.string().max(32768),
  textFormat: z.enum(["plain", "html"]).optional(),
  code: z.string().max(32768).optional(),
  attachment: attachmentSchema.nullable().optional(),
  buttons: z
    .array(
      z.object({
        id: z.string().min(1),
        label: z.string().max(64),
        action: z.enum(["transition", "url"]).optional(),
        url: z.string().max(2048).optional(),
        style: z.enum(buttonStyles).optional(),
      }),
    )
    .max(8),
  delayMinutes: z.number().int().min(1).max(10080),
  delay: delaySchema.optional(),
  tag: z.string().max(80),
});
export type Block = z.infer<typeof blockSchema>;
export type FlowButton = Block["buttons"][number];
export function transitionButtons(block: Block): FlowButton[] {
  return block.buttons.filter((button) => button.action !== "url");
}
export function getDelay(block: Block): Delay {
  // Older drafts and immutable publications store minutes only.
  return block.delay ?? { value: block.delayMinutes, unit: "minutes" };
}
export function delayDurationMs(block: Block): number {
  const delay = getDelay(block);
  return delay.value * delayUnitMs[delay.unit];
}
export function formatDelay(block: Block): string {
  const { value, unit } = getDelay(block);
  const forms: Record<DelayUnit, readonly string[]> = {
    seconds: ["секунда", "секунды", "секунд"],
    minutes: ["минута", "минуты", "минут"],
    hours: ["час", "часа", "часов"],
    days: ["день", "дня", "дней"],
  };
  const last = value % 10;
  const plural =
    value % 100 >= 11 && value % 100 <= 14
      ? 2
      : last === 1
        ? 0
        : last >= 2 && last <= 4
          ? 1
          : 2;
  return `${value} ${forms[unit][plural]}`;
}
export const flowSchema = z.object({
  schemaVersion: z.literal(1),
  id: z.string().min(1),
  title: z.string().min(1).max(100),
  nodes: z.array(blockSchema).max(2000),
  edges: z
    .array(
      z.object({
        id: z.string().min(1),
        source: z.string(),
        target: z.string(),
        sourceHandle: z.string(),
      }),
    )
    .max(6000),
});
export type Flow = z.infer<typeof flowSchema>;
export type FlowEdge = Flow["edges"][number];
export const publicationSchema = z.object({
  number: z.number().int().positive(),
  createdAt: z.string().datetime(),
  flow: flowSchema,
});
export type Publication = z.infer<typeof publicationSchema>;
export const savedProjectSchema = z.object({
  schemaVersion: z.literal(1),
  flow: flowSchema,
  publication: publicationSchema.nullable(),
});

export const sheetSchema = z.object({
  id: z.string().min(1),
  flow: flowSchema,
  publication: publicationSchema.nullable(),
});
export const workspaceSchema = z.object({
  schemaVersion: z.literal(2),
  activeSheetId: z.string(),
  sheets: z.array(sheetSchema).min(1).max(50),
});
export type Sheet = z.infer<typeof sheetSchema>;
export type SavedWorkspace = z.infer<typeof workspaceSchema>;

export function readWorkspace(value: unknown): SavedWorkspace {
  const result = workspaceSchema.safeParse(value);
  if (result.success) {
    if (
      !result.data.sheets.some(
        (sheet) => sheet.id === result.data.activeSheetId,
      )
    )
      throw new Error("Не найден активный лист");
    if (
      new Set(result.data.sheets.map((sheet) => sheet.id)).size !==
      result.data.sheets.length
    )
      throw new Error("Повторяются листы");
    return result.data;
  }
  const legacy = savedProjectSchema.parse(value);
  return {
    schemaVersion: 2,
    activeSheetId: legacy.flow.id,
    sheets: [
      {
        id: legacy.flow.id,
        flow: legacy.flow,
        publication: legacy.publication,
      },
    ],
  };
}

export function emptyFlow(id: string, title: string): Flow {
  return {
    schemaVersion: 1,
    id,
    title,
    nodes: [createBlock("start", `${id}-start`, { x: 100, y: 160 })],
    edges: [],
  };
}

export const kindLabels: Record<BlockKind, string> = {
  start: "Старт",
  message: "Сообщение",
  condition: "Условие",
  delay: "Задержка",
  action: "Действие",
};

export function createBlock(
  kind: BlockKind,
  id: string,
  position: Block["position"],
): Block {
  return {
    id,
    kind,
    position,
    title: kind === "message" ? "Новое сообщение" : kindLabels[kind],
    text: kind === "start" ? "/start" : "",
    buttons: [],
    delayMinutes: 30,
    tag: kind === "action" || kind === "condition" ? "интерес" : "",
  };
}

export const demoFlow: Flow = {
  schemaVersion: 1,
  id: "welcome-flow",
  title: "Знакомство с продуктом",
  nodes: [
    {
      ...createBlock("start", "start", { x: 0, y: 210 }),
      title: "Вход в воронку",
      text: "/start",
    },
    {
      ...createBlock("message", "welcome", { x: 270, y: 135 }),
      title: "Первое знакомство",
      text: "Привет, #{name}!\n\nЗдорово, что ты с нами. Здесь поможем выбрать подходящий формат обучения.\n\nС чего начнём?",
      buttons: [
        { id: "courses", label: "Посмотреть программы" },
        { id: "price", label: "Узнать стоимость" },
      ],
    },
    {
      ...createBlock("message", "courses", { x: 650, y: 0 }),
      title: "Знакомим с программами",
      text: "Обучение в удобном темпе, практика и поддержка куратора.\n\nСкоро расскажем о каждой программе подробнее.",
    },
    {
      ...createBlock("message", "price", { x: 650, y: 365 }),
      title: "Рассказываем о стоимости",
      text: "Стоимость зависит от программы и формата. Оставим твою заявку — поможем подобрать подходящий вариант.",
    },
    {
      ...createBlock("delay", "delay", { x: 1020, y: 40 }),
      title: "Дать время подумать",
      delayMinutes: 30,
    },
    {
      ...createBlock("action", "tag", { x: 1020, y: 385 }),
      title: "Отметить интерес",
      tag: "интерес к обучению",
    },
  ],
  edges: [
    { id: "e-start", source: "start", target: "welcome", sourceHandle: "next" },
    {
      id: "e-courses",
      source: "welcome",
      target: "courses",
      sourceHandle: "courses",
    },
    {
      id: "e-price",
      source: "welcome",
      target: "price",
      sourceHandle: "price",
    },
    { id: "e-delay", source: "courses", target: "delay", sourceHandle: "next" },
    { id: "e-tag", source: "delay", target: "tag", sourceHandle: "next" },
    { id: "e-price-tag", source: "price", target: "tag", sourceHandle: "next" },
  ],
};

export function outputHandles(block: Block): string[] {
  if (block.kind === "message" && transitionButtons(block).length)
    return transitionButtons(block).map((button) => button.id);
  if (block.kind === "condition") return ["yes", "no"];
  return ["next"];
}

export type ValidationIssue = { nodeId?: string; message: string };

export function validateFlow(flow: Flow): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const parsed = flowSchema.safeParse(flow);
  if (!parsed.success)
    return [
      {
        message:
          "Не удалось прочитать структуру сценария. Проверьте поля блоков.",
      },
    ];
  const starts = flow.nodes.filter((node) => node.kind === "start");
  if (!starts.length)
    issues.push({
      message: "Добавьте хотя бы один стартовый блок.",
    });
  const startInputs = new Map<string, Block>();
  for (const start of starts) {
    for (const input of startTriggerInputs(start.text)) {
      const previous = startInputs.get(input);
      if (previous && previous.id !== start.id)
        issues.push({
          nodeId: start.id,
          message: `«${start.title}»: условие «${input}» уже задано в старте «${previous.title}».`,
        });
      else startInputs.set(input, start);
    }
  }
  const ids = new Set<string>();
  const edgeIds = new Set<string>();
  const outputs = new Set<string>();
  for (const node of flow.nodes) {
    if (ids.has(node.id))
      issues.push({
        nodeId: node.id,
        message: "Повторяется идентификатор блока.",
      });
    ids.add(node.id);
    if (node.code?.trim()) {
      const error = validateCode(node.code);
      if (error) issues.push({ nodeId: node.id, message: error });
    }
    if (!node.title.trim())
      issues.push({ nodeId: node.id, message: "Укажите название блока." });
    const content = parseTelegramText(
      node.text,
      node.kind === "message" ? node.textFormat : "plain",
    );
    if (content.error)
      issues.push({
        nodeId: node.id,
        message: `«${node.title}»: ${content.error}`,
      });
    if (node.kind === "message" && !content.error) {
      const limit = messageTextLimit;
      if (content.text.length > limit)
        issues.push({
          nodeId: node.id,
          message: `«${node.title}»: максимум ${limit} символов после форматирования${node.attachment ? " в подписи вложения" : " в сообщении"}.`,
        });
      if (!content.text.trim() && !node.attachment?.url && !node.code?.trim())
        issues.push({
          nodeId: node.id,
          message: `«${node.title}»: добавьте текст сообщения.`,
        });
    }
    if (
      (node.kind === "start" ||
        (node.kind === "message" &&
          !node.attachment?.url &&
          (!node.code?.trim() || node.buttons.length > 0))) &&
      (node.kind === "start"
        ? !parseStartTriggers(node.text).length
        : !node.text.trim())
    ) {
      issues.push({
        nodeId: node.id,
        message: `«${node.title}»: добавьте ${node.kind === "start" ? "команду входа" : "текст сообщения"}.`,
      });
    }
    if (
      node.kind === "start" &&
      parseStartTriggers(node.text).some(
        (value) => normalizeStartInput(value) === "/stop",
      )
    ) {
      issues.push({
        nodeId: node.id,
        message:
          "Команда /stop зарезервирована для остановки бота. Уберите её из условий запуска.",
      });
    }
    if (node.attachment) {
      try {
        if (node.attachment.mediaId) {
          if (node.attachment.url !== `/api/media/${node.attachment.mediaId}`)
            throw new Error();
        } else {
          const url = new URL(node.attachment.url);
          if (url.protocol !== "https:") throw new Error();
        }
      } catch {
        issues.push({
          nodeId: node.id,
          message: `«${node.title}»: загрузите вложение или укажите HTTPS-ссылку.`,
        });
      }
    }
    if (
      (node.kind === "condition" || node.kind === "action") &&
      !node.tag.trim()
    ) {
      issues.push({
        nodeId: node.id,
        message: `«${node.title}»: укажите метку.`,
      });
    }
    const buttonIds = new Set<string>();
    for (const button of node.buttons) {
      if (buttonIds.has(button.id))
        issues.push({
          nodeId: node.id,
          message: "Повторяется идентификатор кнопки.",
        });
      buttonIds.add(button.id);
      if (
        button.action === "url" &&
        !isTelegramUrlTemplate(button.url?.trim() ?? "")
      )
        issues.push({
          nodeId: node.id,
          message: `«${node.title}»: у кнопки «${button.label}» укажите ссылку http://, https://, tg:// или переменную #{ссылка}.`,
        });
      if (!button.label.trim())
        issues.push({
          nodeId: node.id,
          message: `«${node.title}»: подпишите кнопку.`,
        });
    }
  }
  for (const edge of flow.edges) {
    const source = flow.nodes.find((node) => node.id === edge.source);
    const target = flow.nodes.find((node) => node.id === edge.target);
    if (edgeIds.has(edge.id))
      issues.push({ message: "Повторяется идентификатор перехода." });
    edgeIds.add(edge.id);
    if (!source || !target) {
      issues.push({ message: "Есть переход к удалённому блоку." });
      continue;
    }
    if (target.kind === "start")
      issues.push({
        nodeId: target.id,
        message: "Переход не может возвращаться в стартовый блок.",
      });
    if (!outputHandles(source).includes(edge.sourceHandle))
      issues.push({
        nodeId: source.id,
        message: "Переход привязан к удалённой кнопке.",
      });
    const key = `${edge.source}:${edge.sourceHandle}`;
    if (outputs.has(key))
      issues.push({
        nodeId: source.id,
        message: "У одного выхода может быть только один следующий блок.",
      });
    outputs.add(key);
  }
  for (const node of flow.nodes) {
    const required =
      node.kind === "start" ||
      node.kind === "condition" ||
      (node.kind === "message" && transitionButtons(node).length > 0);
    if (required)
      for (const handle of outputHandles(node)) {
        if (!outputs.has(`${node.id}:${handle}`)) {
          const outlet =
            handle === "next"
              ? "выход"
              : node.kind === "condition"
                ? `ветку «${handle === "yes" ? "Да" : "Нет"}»`
                : `кнопку «${node.buttons.find((button) => button.id === handle)?.label ?? handle}»`;
          issues.push({
            nodeId: node.id,
            message: `«${node.title}»: соедините ${outlet} со следующим блоком.`,
          });
        }
      }
  }
  if (starts.length) {
    const reachable = new Set<string>();
    const pending = starts.map((start) => start.id);
    while (pending.length) {
      const id = pending.pop()!;
      if (reachable.has(id)) continue;
      reachable.add(id);
      for (const edge of flow.edges)
        if (edge.source === id) pending.push(edge.target);
    }
    for (const node of flow.nodes)
      if (!reachable.has(node.id)) {
        issues.push({
          nodeId: node.id,
          message: `«${node.title}»: блок не связан со стартом.`,
        });
      }
  }
  return issues;
}

export function nextBlock(
  flow: Flow,
  nodeId: string,
  handle = "next",
): Block | undefined {
  const edge = flow.edges.find(
    (item) => item.source === nodeId && item.sourceHandle === handle,
  );
  return edge ? flow.nodes.find((node) => node.id === edge.target) : undefined;
}

export function publishFlow(
  flow: Flow,
  previous: Publication | null,
  now = new Date(),
): Publication {
  const issues = validateFlow(flow);
  if (issues.length)
    throw new Error(issues.map((issue) => issue.message).join("\n"));
  return {
    number: (previous?.number ?? 0) + 1,
    createdAt: now.toISOString(),
    flow: structuredClone(flow),
  };
}
