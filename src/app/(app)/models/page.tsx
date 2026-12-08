import { Suspense } from "react";

import { ModelsPage } from "@/modules/model-registry";

export default function Page() {
  // The page keeps its tab in ?tab= (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense>
      <ModelsPage />
    </Suspense>
  );
}
