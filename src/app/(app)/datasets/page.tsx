import { Suspense } from "react";

import { DatasetsPage } from "@/modules/datasets";

export default function Page() {
  // The page keeps its tab in ?tab= (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense>
      <DatasetsPage />
    </Suspense>
  );
}
