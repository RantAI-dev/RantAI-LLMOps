import { Suspense } from "react";

import { TracesPage } from "@/modules/traces";

export default function Page() {
  return (
    <Suspense fallback={<div className="p-4 text-sm text-ink-soft">Loading monitoring…</div>}>
      <TracesPage />
    </Suspense>
  );
}
