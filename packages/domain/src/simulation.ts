import {
  formatDelay,
  nextBlock,
  transitionButtons,
  type Flow,
  type Block,
} from "./index";
import { renderMessageText, type TextFormat } from "./telegram-text";

export type SimulationEntry = {
  type: "message" | "system" | "user";
  text: string;
  nodeId?: string;
  attachment?: Block["attachment"];
  textFormat?: TextFormat;
  buttons?: Block["buttons"];
};
export type Simulation = {
  entries: SimulationEntry[];
  waiting: { nodeId: string; kind: "buttons" | "delay" } | null;
  tags: string[];
  steps: number;
  ended: boolean;
};

function walk(
  flow: Flow,
  nodeId: string | undefined,
  previous: Simulation,
): Simulation {
  const state: Simulation = {
    ...previous,
    entries: [...previous.entries],
    tags: [...previous.tags],
    waiting: null,
  };
  let node = flow.nodes.find((item) => item.id === nodeId);
  let budget = 0;
  while (node && state.steps < 100 && budget < 40) {
    state.steps++;
    budget++;
    if (node.kind === "message") {
      state.entries.push({
        type: "message",
        nodeId: node.id,
        attachment: node.attachment,
        textFormat: node.textFormat,
        buttons: node.buttons,
        text: renderMessageText(node.text, node.textFormat, {
          first_name: "Александр",
          username: "alex_demo",
        }),
      });
      if (transitionButtons(node).length) {
        state.waiting = { nodeId: node.id, kind: "buttons" };
        return state;
      }
    } else if (node.kind === "delay") {
      state.entries.push({
        type: "system",
        nodeId: node.id,
        text: `Пауза ${formatDelay(node)}`,
      });
      state.waiting = { nodeId: node.id, kind: "delay" };
      return state;
    } else if (node.kind === "action") {
      if (!state.tags.includes(node.tag)) state.tags.push(node.tag);
      state.entries.push({
        type: "system",
        nodeId: node.id,
        text: `Добавлена метка: ${node.tag}`,
      });
    } else if (node.kind === "condition") {
      const passed = state.tags.includes(node.tag);
      state.entries.push({
        type: "system",
        nodeId: node.id,
        text: `«${node.tag}»: ${passed ? "есть" : "нет"} → ${passed ? "Да" : "Нет"}`,
      });
      node = nextBlock(flow, node.id, passed ? "yes" : "no");
      continue;
    } else
      state.entries.push({
        type: "system",
        nodeId: node.id,
        text: `Старт по команде ${node.text}`,
      });
    node = nextBlock(flow, node.id);
  }
  state.ended = true;
  state.entries.push({
    type: "system",
    text: node
      ? "Тест остановлен: слишком много повторяющихся шагов. Проверьте цикл."
      : "Ветка завершена",
  });
  return state;
}

export function startSimulation(flow: Flow): Simulation {
  return walk(flow, flow.nodes.find((node) => node.kind === "start")?.id, {
    entries: [],
    waiting: null,
    tags: [],
    steps: 0,
    ended: false,
  });
}

export function continueSimulation(
  flow: Flow,
  previous: Simulation,
  handle?: string,
): Simulation {
  if (!previous.waiting || previous.ended) return previous;
  const node = flow.nodes.find((item) => item.id === previous.waiting!.nodeId);
  if (!node) return previous;
  const button = node.buttons.find((item) => item.id === handle);
  if (
    previous.waiting.kind === "buttons" &&
    (!button || button.action === "url")
  )
    return previous;
  const entry: SimulationEntry =
    previous.waiting.kind === "delay"
      ? { type: "system", text: "Ожидание пропущено в тесте" }
      : { type: "user", text: button!.label };
  return walk(
    flow,
    nextBlock(
      flow,
      node.id,
      previous.waiting.kind === "delay" ? "next" : handle,
    )?.id,
    { ...previous, entries: [...previous.entries, entry] },
  );
}
