import { Suspense } from "react";

import { FinetunePage } from "@/modules/finetune";

export default function Page() {
  // The page keeps its tab in ?tab= (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense>
      <FinetunePage />
    </Suspense>
  );
}
