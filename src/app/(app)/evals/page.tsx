import { Suspense } from "react";

import { EvalsPage } from "@/modules/evals";

export default function Page() {
  // The page keeps its tab in ?tab= (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense>
      <EvalsPage />
    </Suspense>
  );
}
