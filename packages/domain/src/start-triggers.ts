/** Keep the stored text compatible with single-trigger drafts/publications. */
export function parseStartTriggers(text: string): string[] {
  return [
    ...new Set(
      text
        .split(";")
        .map((value) => value.trim())
        .filter(Boolean),
    ),
  ];
}

export function normalizeStartInput(text: string): string {
  return text.trim().replace(/^\/(\w+)@\w+(?=\s|$)/, "/$1");
}

function startMatchPriority(triggers: string, text: string): number {
  const input = normalizeStartInput(text);
  // /stop always opts out, even if accidentally listed as a start condition.
  if (!input || input === "/stop") return 0;
  const payload = /^\/start\s+(.+)$/s.exec(input)?.[1].trim();
  let priority = 0;
  for (const value of parseStartTriggers(triggers)) {
    const trigger = normalizeStartInput(value);
    if (
      input === trigger ||
      // A bare tag also matches the parameter received from ?start=tag.
      (!trigger.startsWith("/") && payload === trigger)
    )
      return 2;
    // Preserve generic /start, but let a specific entry on the sheet win.
    if (trigger === "/start" && payload !== undefined) priority = 1;
  }
  return priority;
}

export function matchesStartTrigger(triggers: string, text: string): boolean {
  return startMatchPriority(triggers, text) > 0;
}

/** Unique concrete inputs for publication checks; wildcard /start is fallback. */
export function startTriggerInputs(text: string): string[] {
  return [
    ...new Set(
      parseStartTriggers(text).flatMap((value) => {
        const trigger = normalizeStartInput(value);
        const payload = /^\/start\s+(.+)$/s.exec(trigger)?.[1].trim();
        return trigger.startsWith("/")
          ? [payload === undefined ? trigger : `/start ${payload}`]
          : [trigger, `/start ${trigger}`];
      }),
    ),
  ];
}

export function findStartBlock<T extends { kind: string; text: string }>(
  nodes: readonly T[],
  input: string,
): T | undefined {
  let selected: T | undefined;
  let highest = 0;
  let ambiguous = false;
  for (const node of nodes) {
    if (node.kind !== "start") continue;
    const priority = startMatchPriority(node.text, input);
    if (priority > highest) {
      selected = node;
      highest = priority;
      ambiguous = false;
    } else if (priority && priority === highest) {
      ambiguous = true;
    }
  }
  // An unpublished ambiguous draft must not silently pick a different branch.
  return ambiguous ? undefined : selected;
}
