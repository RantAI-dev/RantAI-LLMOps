import { Suspense } from "react";

import { ServePage } from "@/modules/serve";

export default function Page() {
  // The page keeps its tab in ?tab= (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense>
      <ServePage />
    </Suspense>
  );
}
