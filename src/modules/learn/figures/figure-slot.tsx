"use client";

import { Component, type ReactNode } from "react";

import { FigureCaptionProvider } from "@/modules/learn/figures/figure-context";
import { FIGURES } from "@/modules/learn/figures/registry";
import type { FigureId } from "@/modules/learn/figures/ids";
import { FIGURE_HEIGHTS } from "@/modules/learn/figures/ids";
import { STR } from "@/modules/learn/strings";

class FigureBoundary extends Component<{ id: FigureId; children: ReactNode }, { failed: boolean }> {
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
          style={{ minHeight: FIGURE_HEIGHTS[this.props.id] }}
          className="my-6 flex items-center justify-center rounded-lg border border-border bg-card text-sm text-ink-soft"
        >
          {STR.figureError}
        </div>
      );
    }
    return this.props.children;
  }
}

/** Where a lesson shows one of its interactive figures. Each figure is its own chunk, loaded only when the lesson uses it. */
export function FigureSlot({ id, caption, variant }: { id: FigureId; caption?: ReactNode; variant?: string }) {
  const Fig = FIGURES[id];
  return (
    <FigureBoundary id={id}>
      <FigureCaptionProvider caption={caption}>
        <Fig variant={variant} />
      </FigureCaptionProvider>
    </FigureBoundary>
  );
}
