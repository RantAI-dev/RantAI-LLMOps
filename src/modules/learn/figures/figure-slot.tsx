"use client";

import { Component, Suspense, lazy, useSyncExternalStore, type ComponentType, type LazyExoticComponent, type ReactNode } from "react";

import { FigureCaptionProvider } from "@/modules/learn/figures/figure-context";
import type { FigureId, FigureProps } from "@/modules/learn/figures/ids";
import { LOADERS } from "@/modules/learn/figures/registry";
import { STR } from "@/modules/learn/strings";

/** False while the server renders and during hydration, true afterwards: a figure is drawn in the browser only. */
const noop = () => () => {};
const useIsClient = () => useSyncExternalStore(noop, () => true, () => false);

/** One lazy component per figure, made once. React.lazy only fetches the chunk when the component is first rendered. */
const LAZY = Object.fromEntries((Object.keys(LOADERS) as FigureId[]).map((id) => [id, lazy(LOADERS[id])])) as Record<FigureId, LazyExoticComponent<ComponentType<FigureProps>>>;

function Skeleton({ id, height }: { id: FigureId; height: number }) {
  return <div aria-busy="true" data-figure-loading={id} style={{ height }} className="my-6 animate-pulse rounded-lg border border-border bg-surface-2/40" />;
}

class FigureBoundary extends Component<{ id: FigureId; height: number; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (this.state.failed) {
      return (
        <div
          role="alert"
          data-figure-error={this.props.id}
          style={{ minHeight: this.props.height }}
          className="my-6 flex items-center justify-center rounded-lg border border-border bg-card text-sm text-ink-soft"
        >
          {STR.figureError}
        </div>
      );
    }
    return this.props.children;
  }
}

/**
 * Where a lesson shows one of its interactive figures. Each figure is its own chunk, loaded only when the lesson uses it.
 * `height` is what the placeholder reserves (px); the lesson page, a server component, passes it so the table of heights
 * stays out of the browser bundle.
 */
export function FigureSlot({ id, height, caption, variant }: { id: FigureId; height: number; caption?: ReactNode; variant?: string }) {
  const client = useIsClient();
  const Fig = LAZY[id];
  const skeleton = <Skeleton id={id} height={height} />;
  return (
    <FigureBoundary id={id} height={height}>
      {client ? (
        <Suspense fallback={skeleton}>
          <FigureCaptionProvider caption={caption}>
            <Fig variant={variant} />
          </FigureCaptionProvider>
        </Suspense>
      ) : (
        skeleton
      )}
    </FigureBoundary>
  );
}
