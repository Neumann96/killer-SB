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

export function matchesStartTrigger(triggers: string, text: string): boolean {
  const input = normalizeStartInput(text);
  // /stop always opts out, even if accidentally listed as a start condition.
  if (!input || input === "/stop") return false;
  const payload = /^\/start\s+(.+)$/s.exec(input)?.[1].trim();
  return parseStartTriggers(triggers).some((value) => {
    const trigger = normalizeStartInput(value);
    return (
      input === trigger ||
      // Preserve the existing /start behavior for every deep-link parameter.
      (trigger === "/start" && payload !== undefined) ||
      // A bare tag also matches the parameter received from ?start=tag.
      (!trigger.startsWith("/") && payload === trigger)
    );
  });
}
