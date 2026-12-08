import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { ReactNode } from "react";

import { duoEnabled } from "@/lib/duo-enabled";
import { DuoShell } from "@/modules/duo/components/duo-shell";

export default async function DuoLayout({ children }: { children: ReactNode }) {
  await connection();
  if (!duoEnabled()) notFound();
  return <DuoShell>{children}</DuoShell>;
}
