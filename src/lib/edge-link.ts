/**
 * Signed, expiring download links for a fine-tune's GGUF export, so another machine can `curl` it without a
 * login cookie. The link carries tag, quant and an expiry; the signature is an HMAC-SHA256 over `tag|quant|exp`
 * under a server secret. Server-only (node:crypto).
 *
 * Secret: EDGE_LINK_SECRET, else derived from AUTH_SECRET (the secret the login session already uses), so a
 * stack that has the gate configured needs nothing more. With neither set, only a non-production run (local dev)
 * gets a fixed development secret; production refuses to sign.
 */
import { createHmac, timingSafeEqual } from "node:crypto";

import { isExportQuant, isFineTuneTag, type ExportQuant } from "@/lib/export-names";

export const LINK_TTL_SECONDS = 60 * 60;

export function linkSecret(env: NodeJS.ProcessEnv = process.env): string | null {
  const explicit = env.EDGE_LINK_SECRET?.trim();
  if (explicit) return explicit;
  const auth = env.AUTH_SECRET?.trim();
  if (auth) return createHmac("sha256", auth).update("rantai-edge-link-v1").digest("hex");
  if (env.NODE_ENV === "production") return null;
  return "rantai-edge-link-dev-secret";
}

function mac(secret: string, tag: string, quant: string, exp: number): Buffer {
  return createHmac("sha256", secret).update(`${tag}|${quant}|${exp}`).digest();
}

export type LinkParts = { tag: string; quant: ExportQuant; exp: number; sig: string };

/** Sign a link for `tag`/`quant` that stops working `ttlSeconds` after `nowMs`. */
export function signExportLink(
  input: { tag: string; quant: string },
  secret: string,
  nowMs = Date.now(),
  ttlSeconds = LINK_TTL_SECONDS
): LinkParts {
  if (!isFineTuneTag(input.tag)) throw new Error("Not a fine-tune export tag");
  if (!isExportQuant(input.quant)) throw new Error("Not an export quant");
  const exp = Math.floor(nowMs / 1000) + ttlSeconds;
  return { tag: input.tag, quant: input.quant, exp, sig: mac(secret, input.tag, input.quant, exp).toString("base64url") };
}

export type LinkCheck = { ok: true; tag: string; quant: ExportQuant } | { ok: false; reason: "malformed" | "expired" | "invalid" };

/**
 * Check a link's parts as they arrive in the query string. Malformed input, a wrong signature and an expired
 * link are all refused; the signature is compared in constant time.
 */
export function verifyExportLink(
  q: { tag: unknown; quant: unknown; exp: unknown; sig: unknown },
  secret: string,
  nowMs = Date.now()
): LinkCheck {
  const { tag, quant, sig } = q;
  const exp = typeof q.exp === "string" && /^\d{1,12}$/.test(q.exp) ? Number(q.exp) : typeof q.exp === "number" ? q.exp : NaN;
  if (!isFineTuneTag(tag) || !isExportQuant(quant) || !Number.isSafeInteger(exp) || typeof sig !== "string" || !/^[A-Za-z0-9_-]{20,100}$/.test(sig)) {
    return { ok: false, reason: "malformed" };
  }
  const given = Buffer.from(sig, "base64url");
  const want = mac(secret, tag, quant, exp);
  // Check the signature before the expiry so an expired link and a forged one look the same to a prober.
  if (given.length !== want.length || !timingSafeEqual(given, want)) return { ok: false, reason: "invalid" };
  if (exp * 1000 <= nowMs) return { ok: false, reason: "expired" };
  return { ok: true, tag, quant };
}

/** The path and query a signed link points at (the caller puts its own origin in front). */
export function exportLinkPath(p: LinkParts): string {
  const qs = new URLSearchParams({ tag: p.tag, quant: p.quant, exp: String(p.exp), sig: p.sig });
  return `/api/edge/artifacts/download?${qs.toString()}`;
}

/**
 * The origin a machine outside this stack can reach LLMOps at: PUBLIC_BASE_URL when set, else the host the
 * request came in on (behind a proxy, what the browser used).
 */
export function publicOrigin(req: Request, env: NodeJS.ProcessEnv = process.env): string | null {
  const configured = env.PUBLIC_BASE_URL?.trim();
  const raw = configured || (() => {
    const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
    if (!host) return "";
    const proto = (req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", "")).split(",")[0].trim();
    return `${proto}://${host.split(",")[0].trim()}`;
  })();
  try {
    const u = new URL(raw);
    if (u.protocol !== "http:" && u.protocol !== "https:") return null;
    return u.origin;
  } catch {
    return null;
  }
}
