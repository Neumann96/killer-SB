"use client";
import { createContext, useContext } from "react";
import type { Flow } from "@killer-sb/domain";
import type { BotList } from "./bot-connections";
type WorkspaceActions = {
  bots: BotList;
  botsLoading: boolean;
  botsError: string | null;
  refreshBots(): void;
  selectedBot: string | null;
  selectBot(id: string): void;
  receiveBots(data: BotList): void;
  notify(message: string): void;
  showTest(flow: Flow): void;
};
export const WorkspaceContext = createContext<WorkspaceActions | null>(null);
export function useWorkspace() {
  const value = useContext(WorkspaceContext);
  if (!value) throw new Error("Workspace layout is required");
  return value;
}
