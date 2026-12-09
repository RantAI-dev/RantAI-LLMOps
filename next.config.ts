import type { NextConfig } from "next";
import path from "path";
import { fileURLToPath } from "url";

const projectRoot = path.dirname(fileURLToPath(import.meta.url));

// Content-Security-Policy tuned for a Next.js App Router app.
// - 'unsafe-inline' in style-src is required: Next injects inline <style> for
//   its CSS and next/font emits inline style attributes.
// - script-src keeps 'unsafe-inline' for pragmatism (Next inlines a small
//   bootstrap/flight payload). The stricter future step is a nonce-based CSP
//   (generate a per-request nonce in middleware and drop 'unsafe-inline') —
//   deferred here to avoid breaking hydration on this build.
// - DEVELOPMENT ONLY relaxations (never sent in production, so prod stays strict):
//   * 'unsafe-eval' in script-src — React dev mode uses eval() for Fast Refresh
//     and debugging (React never uses eval() in production).
//   * ws:/wss: in connect-src — Next's dev HMR runs over a WebSocket.
// - connect-src allows the Hugging Face Hub for the in-app model/dataset browser.
const isProd = process.env.NODE_ENV === "production";
const scriptSrc = isProd
  ? "script-src 'self' 'unsafe-inline'"
  : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";
const connectSrc = isProd
  ? "connect-src 'self' https://huggingface.co"
  : "connect-src 'self' https://huggingface.co ws: wss:";
const contentSecurityPolicy = [
  "default-src 'self'",
  "img-src 'self' data: https:",
  "style-src 'self' 'unsafe-inline'",
  scriptSrc,
  connectSrc,
  "font-src 'self' data:",
  // Audio players: a same-origin file, a recording or a converted clip held in the page (blob:), a data: clip of a dataset preview.
  "media-src 'self' blob: data:",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
];

const nextConfig: NextConfig = {
  experimental: {
    // proxy.ts runs on every request and Next buffers the body for it: past this limit the body is
    // silently cut ("only the first 10 MB will be available"), which truncated every dataset upload
    // over 10 MB. Set above the 100 MB dataset limit (MAX_DATASET_BYTES) plus multipart overhead.
    proxyClientMaxBodySize: "110mb",
  },
  // `standalone` is for the self-hosted Docker image. On Vercel (the demo target)
  // we want the platform's native output, so only emit standalone in Docker builds.
  ...(process.env.DOCKER_BUILD === "1" && { output: "standalone" as const }),
  // Turbopack disabled in Docker builds (DOCKER_BUILD=1) — standalone output not generated with turbopack+NFT warning
  ...(process.env.DOCKER_BUILD !== "1" && {
    turbopack: {
      root: projectRoot,
    },
  }),
  // Menus renamed or folded into another page (Dec 2026): old links and bookmarks keep working.
  async redirects() {
    const to = (source: string, destination: string) => ({ source, destination, permanent: false });
    return [
      to("/interact", "/playground"),
      to("/tasks", "/jobs"),
      to("/traces", "/monitoring"),
      to("/serve", "/deploy"),
      to("/compute", "/deploy?tab=hardware"),
      to("/hub", "/models?tab=huggingface"),
      to("/generations", "/evals?tab=side-by-side"),
      // Removed Dec 2026: Notes and the Fine-tune "Full pipeline" tab (old Workflows) were barely used.
      to("/workflows", "/finetune"),
      to("/notes", "/dashboard"),
    ];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: securityHeaders,
      },
    ];
  },
};

export default nextConfig;
