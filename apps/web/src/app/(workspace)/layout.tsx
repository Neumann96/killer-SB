import type { ReactNode } from "react";
import { AccountWorkspace } from "@/components/account-workspace";
export default function WorkspaceLayout({ children }: { children: ReactNode }) {
  return <AccountWorkspace>{children}</AccountWorkspace>;
}
