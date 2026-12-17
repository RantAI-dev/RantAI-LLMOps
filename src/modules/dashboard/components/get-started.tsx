"use client";

import { ArrowRight, ChevronDown, ChevronUp, MessageSquareMore, Radio, Sparkles } from "lucide-react";
import Link from "next/link";
import { useSyncExternalStore, type ReactNode } from "react";

import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

// Whether the block is folded is remembered in this browser. Absent = expanded.
const KEY = "llmops.dashboard.getStarted";
const EVENT = "llmops-get-started";

const readCollapsed = () => {
  try {
    return window.localStorage.getItem(KEY) === "collapsed";
  } catch {
    return false;
  }
};
const writeCollapsed = (collapsed: boolean) => {
  try {
    if (collapsed) window.localStorage.setItem(KEY, "collapsed");
    else window.localStorage.removeItem(KEY);
  } catch {
    /* private mode: the choice is not remembered */
  }
  window.dispatchEvent(new Event(EVENT));
};
const subscribe = (cb: () => void) => {
  window.addEventListener("storage", cb);
  window.addEventListener(EVENT, cb);
  return () => {
    window.removeEventListener("storage", cb);
    window.removeEventListener(EVENT, cb);
  };
};

const CARDS: Array<{
  title: string;
  description: string;
  action: string;
  href: string;
  icon: ReactNode;
  iconBg: string;
  iconColor: string;
}> = [
  {
    title: "Try a model",
    description: "Chat with a model that is serving now, or compare two or three side by side.",
    action: "Open Playground",
    href: "/playground",
    icon: <MessageSquareMore className="size-4" />,
    iconBg: "bg-info-soft",
    iconColor: "text-info-bright",
  },
  {
    title: "Train a model",
    description: "Fine-tune a base model on your own dataset with LoRA, then check it in Evaluate.",
    action: "Start fine-tuning",
    href: "/finetune",
    icon: <Sparkles className="size-4" />,
    iconBg: "bg-purple-soft",
    iconColor: "text-purple-bright",
  },
  {
    title: "Deploy a model",
    description: "Serve a model on vLLM, SGLang or Ollama and call it through an OpenAI-compatible API.",
    action: "Go to Deploy",
    href: "/deploy",
    icon: <Radio className="size-4" />,
    iconBg: "bg-success-soft",
    iconColor: "text-success-bright",
  },
];

const LEARN: Array<[string, string]> = [
  ["Prepare a dataset", "/datasets"],
  ["Compare base vs fine-tune", "/evals?tab=retention"],
  ["Compare models side by side", "/playground?tab=compare"],
  ["Serve via the API gateway", "/deploy?tab=access"],
  ["Try speech", "/playground?tab=speech"],
  ["Run on CPU or edge", "/deploy?tab=edge"],
];

/**
 * First-run guidance at the top of the Dashboard: three places to start and six short reads. Static (no
 * request), always shown, and foldable. A visitor who folded it may see it expanded for one frame on load.
 */
export function GetStarted() {
  const collapsed = useSyncExternalStore(subscribe, readCollapsed, () => false);

  if (collapsed) {
    return (
      <section
        aria-labelledby="get-started-heading"
        className="flex items-center justify-between rounded-lg border border-border bg-surface-2 px-3 py-2"
      >
        <div className="flex items-center gap-3">
          <h2 id="get-started-heading" className="text-base font-semibold leading-6 text-primary">
            Get started
          </h2>
          <span className="text-sm text-ink-soft">Try, train or deploy a model.</span>
        </div>
        <Button type="button" variant="ghost" size="sm" aria-expanded="false" aria-controls="get-started-body" onClick={() => writeCollapsed(false)}>
          Show <ChevronDown aria-hidden />
        </Button>
      </section>
    );
  }

  return (
    <section aria-labelledby="get-started-heading" className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 id="get-started-heading" className="text-base font-semibold leading-6 text-primary">
          Get started
        </h2>
        <Button type="button" variant="ghost" size="sm" aria-expanded="true" aria-controls="get-started-body" onClick={() => writeCollapsed(true)}>
          Hide <ChevronUp aria-hidden />
        </Button>
      </div>
      <div id="get-started-body" className="space-y-3">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {CARDS.map((c) => (
            <Card key={c.title} className="shadow-[0_1px_2px_rgba(0,0,0,0.1)]">
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between gap-2">
                  <CardTitle className="font-medium text-primary">{c.title}</CardTitle>
                  <div className={cn("rounded p-1", c.iconBg)}>
                    <span className={c.iconColor}>{c.icon}</span>
                  </div>
                </div>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm leading-5 text-ink-soft">{c.description}</p>
                <Link href={c.href} className={buttonVariants({ size: "sm" })}>
                  {c.action}
                </Link>
              </CardContent>
            </Card>
          ))}
        </div>
        <nav aria-label="Learn" className="flex flex-wrap items-center gap-2">
          <span className="text-[13px] font-medium text-ink-soft">Learn</span>
          {LEARN.map(([label, href]) => (
            <Link
              key={href}
              href={href}
              className="inline-flex items-center gap-1 rounded-full border border-hairline px-3 py-1 text-[13px] text-ink hover:bg-surface-2"
            >
              {label} <ArrowRight className="size-3" aria-hidden />
            </Link>
          ))}
        </nav>
      </div>
    </section>
  );
}
