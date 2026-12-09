import { Suspense } from "react";

import { PlaygroundPage } from "@/modules/playground/components/playground-page";

export default function Page() {
  // The page keeps its tab in ?tab= (useSearchParams), which needs a Suspense boundary.
  return (
    <Suspense>
      <PlaygroundPage />
    </Suspense>
  );
}
