/**
 * Edge machines: URL validation and the health probe. The probe runs from the server, so the URL is user input
 * that makes the server open a connection (SSRF). Only http(s) URLs with no credentials and no path are taken;
 * the machine's own host, the cloud metadata range and the stack's internal service names are refused. Private
 * LAN ranges (10/8, 172.16/12, 192.168/16) ARE allowed: that is where an edge machine lives. The probe only ever
 * sends GET /health and GET /v1/models, with short timeouts, and does not follow redirects.
 * EDGE_ALLOW_INTERNAL=true lifts the host checks (for testing against the stack's own Peregrine).
 */
import { lookup as dnsLookup } from "node:dns/promises";
import { isIP } from "node:net";

export type EdgeProbe = { at: number; ok: boolean; latencyMs: number | null; models: string[]; error?: string };

export const PROBE_TIMEOUT_MS = 3000;

export function edgeAllowInternal(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.EDGE_ALLOW_INTERNAL === "true";
}

/** Names of the stack's own services (compose service and container names) that a probe must never be pointed at. */
const INTERNAL_NAME_RE = /^(?:rantai-.*|ollama|peregrine(?:-.*)?|vllm.*|sglang.*|transformerlab.*|decision|deployer|frontend|backend|gateway|host\.docker\.internal|metadata\.google\.internal)$/;

function ipv4Octets(ip: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.every((n) => n <= 255) ? o : null;
}

function blockedV4(o: number[]): boolean {
  return o[0] === 127 || o[0] === 0 || (o[0] === 169 && o[1] === 254);
}

/** The 16 bytes of an IPv6 address, or null when it does not parse. Accepts a dotted IPv4 tail. */
function ipv6Bytes(ip: string): number[] | null {
  let s = ip.toLowerCase();
  const zone = s.indexOf("%");
  if (zone !== -1) s = s.slice(0, zone);
  const tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (tail) {
    const o = ipv4Octets(tail[1]);
    if (!o) return null;
    s = s.slice(0, tail.index) + ((o[0] << 8) | o[1]).toString(16) + ":" + ((o[2] << 8) | o[3]).toString(16);
  }
  const halves = s.split("::");
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(":") : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const fill = halves.length === 2 ? 8 - head.length - rest.length : 0;
  if (fill < 0 || (halves.length === 1 && head.length !== 8)) return null;
  const groups = [...head, ...Array<string>(fill).fill("0"), ...rest];
  if (groups.length !== 8) return null;
  const out: number[] = [];
  for (const g of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(g)) return null;
    const v = parseInt(g, 16);
    out.push(v >> 8, v & 255);
  }
  return out;
}

/** True when this IP literal is one the probe must not touch: loopback, unspecified, link-local, metadata. */
export function isBlockedIp(ip: string): boolean {
  const v4 = ipv4Octets(ip);
  if (v4) return blockedV4(v4);
  const b = ipv6Bytes(ip);
  if (!b) return true; // an address we cannot read is not one we vouch for
  const allZero = (from: number, to: number) => b.slice(from, to).every((x) => x === 0);
  if (allZero(0, 15) && (b[15] === 0 || b[15] === 1)) return true; // :: and ::1
  if (b[0] === 0xfe && (b[1] & 0xc0) === 0x80) return true; // fe80::/10 link-local
  if (allZero(0, 10) && b[10] === 0xff && b[11] === 0xff) return blockedV4(b.slice(12)); // ::ffff:a.b.c.d
  return false;
}

/** True when this host name (no port) is a name or address the probe must refuse. */
export function isBlockedHost(hostname: string): boolean {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!h) return true;
  if (h === "localhost" || h.endsWith(".localhost")) return true;
  if (isIP(h)) return isBlockedIp(h);
  return INTERNAL_NAME_RE.test(h);
}

export type EdgeUrlCheck = { ok: true; url: string } | { ok: false; error: string };

/** Validate a machine URL and return it normalised (`http://host:port`, no trailing slash). */
export function validateEdgeUrl(raw: unknown, opts: { allowInternal?: boolean } = {}): EdgeUrlCheck {
  const allowInternal = opts.allowInternal ?? edgeAllowInternal();
  if (typeof raw !== "string" || !raw.trim()) return { ok: false, error: "URL is required (for example http://192.168.1.20:8201)." };
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { ok: false, error: "That is not a valid URL. Use http://host:port." };
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return { ok: false, error: "Only http:// and https:// URLs are allowed." };
  if (u.username || u.password) return { ok: false, error: "Put no user name or password in the URL; use the token field instead." };
  if ((u.pathname !== "/" && u.pathname !== "") || u.search || u.hash) {
    return { ok: false, error: "Use only the address (http://host:port), without a path or query." };
  }
  if (!allowInternal && isBlockedHost(u.hostname)) {
    return { ok: false, error: "That address is this server or an internal service, not another machine. Use the machine's LAN address." };
  }
  return { ok: true, url: u.origin };
}

type LookupFn = (host: string) => Promise<Array<{ address: string }>>;

const defaultLookup: LookupFn = (host) => dnsLookup(host, { all: true });

/**
 * Probe a machine: GET /health must say {"status":"ok"}, then GET /v1/models lists what it serves. `fetchImpl`
 * and `lookup` are injectable for tests. Never throws: a failure is a probe with ok=false and a plain message.
 */
export async function probeEdge(
  url: string,
  token: string | undefined,
  deps: { fetchImpl?: typeof fetch; lookup?: LookupFn; allowInternal?: boolean; now?: () => number } = {}
): Promise<EdgeProbe> {
  const fetchImpl = deps.fetchImpl ?? fetch;
  const now = deps.now ?? Date.now;
  const allowInternal = deps.allowInternal ?? edgeAllowInternal();
  const at = now();
  const fail = (error: string, latencyMs: number | null = null): EdgeProbe => ({ at, ok: false, latencyMs, models: [], error });

  const checked = validateEdgeUrl(url, { allowInternal });
  if (!checked.ok) return fail(checked.error);

  const host = new URL(checked.url).hostname;
  if (!allowInternal && !isIP(host.replace(/^\[|\]$/g, ""))) {
    // A name can point anywhere: resolve it now and refuse one that lands on this server or a link-local address.
    try {
      const addrs = await (deps.lookup ?? defaultLookup)(host);
      if (addrs.length === 0) return fail("The host name does not resolve.");
      if (addrs.some((a) => isBlockedIp(a.address))) return fail("That name resolves to this server or an internal address.");
    } catch {
      return fail("The host name does not resolve.");
    }
  }

  const headers: Record<string, string> = { Accept: "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const get = (path: string) =>
    fetchImpl(checked.url + path, { headers, redirect: "manual", cache: "no-store", signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });

  const started = now();
  let health: Response;
  try {
    health = await get("/health");
  } catch (err) {
    const timedOut = err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
    return fail(timedOut ? `No answer within ${PROBE_TIMEOUT_MS / 1000} s.` : "Could not connect (is Peregrine running and the port open?).");
  }
  const latencyMs = Math.max(0, now() - started);
  if (health.status >= 300 && health.status < 400) return fail("The machine answered with a redirect; redirects are not followed.", latencyMs);
  if (!health.ok) return fail(`The machine answered HTTP ${health.status} on /health. Is this a Peregrine server?`, latencyMs);
  const body = (await health.json().catch(() => null)) as { status?: unknown } | null;
  if (body?.status !== "ok") return fail("/health did not answer {\"status\":\"ok\"}. Is this a Peregrine server?", latencyMs);

  let models: string[] = [];
  try {
    const res = await get("/v1/models");
    if (res.ok) {
      const json = (await res.json().catch(() => null)) as { data?: Array<{ id?: unknown }> } | null;
      models = (json?.data ?? []).map((m) => m.id).filter((id): id is string => typeof id === "string" && id.length > 0);
    }
  } catch {
    /* healthy but the model list did not come: still online */
  }
  return { at, ok: true, latencyMs, models };
}
