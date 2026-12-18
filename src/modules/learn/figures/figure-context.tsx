"use client";

import { createContext, useContext, type ReactNode } from "react";

const CaptionContext = createContext<ReactNode>(undefined);

/** Carries a caption set by the lesson (typeset on the server) down to the `FigureFrame` of the figure it wraps. */
export function FigureCaptionProvider({ caption, children }: { caption?: ReactNode; children: ReactNode }) {
  return <CaptionContext.Provider value={caption}>{children}</CaptionContext.Provider>;
}

/** The caption the lesson supplied for the figure being drawn, or `undefined` (the figure then shows its own). */
export function useFigureCaption(): ReactNode {
  return useContext(CaptionContext);
}
