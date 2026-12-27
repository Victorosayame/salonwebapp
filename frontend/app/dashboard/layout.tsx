import type { Metadata } from "next";
import type { ReactNode } from "react";
import { AccountShell } from "../auth-ui/account";

export const metadata: Metadata = { robots: { index: false, follow: false } };

export default function Layout({ children }: { children: ReactNode }) {
  return <AccountShell>{children}</AccountShell>;
}
