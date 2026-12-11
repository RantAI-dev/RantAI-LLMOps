import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { readJsonObject } from "@/lib/api-json";
import { parseMachineFields } from "@/lib/edge-input";
import { createMachine, listMachines, MAX_MACHINES } from "@/lib/edge-machine-store";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** The registered edge machines (oldest first). A machine's token is never returned: only `hasToken`. */
export async function GET(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  return Response.json({ machines: await listMachines() });
}

/** Register a machine: `{ name, url, notes?, token? }`. The URL must be another machine (see edge-probe.ts). */
export async function POST(req: NextRequest) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  const b = await readJsonObject(req);
  if (b instanceof Response) return b;
  const parsed = parseMachineFields(b, true);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
  if ((await listMachines()).length >= MAX_MACHINES) {
    return Response.json({ error: `At most ${MAX_MACHINES} machines can be registered. Remove one first.` }, { status: 409 });
  }
  const { name, url, notes, token } = parsed.fields;
  const machine = await createMachine({ name: name as string, url: url as string, notes: notes ?? "", ...(token ? { token } : {}) });
  return Response.json({ machine }, { status: 201 });
}
