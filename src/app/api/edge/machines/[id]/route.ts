import type { NextRequest } from "next/server";

import { guardApi } from "@/lib/auth";
import { readJsonObject } from "@/lib/api-json";
import { parseMachineFields } from "@/lib/edge-input";
import { removeMachine, updateMachine } from "@/lib/edge-machine-store";
import { DEMO_MODE, demoWriteBlocked } from "@/lib/demo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ID_RE = /^[A-Za-z0-9-]{1,64}$/;

/** Edit a machine: any of `{ name, url, notes, token }` (`token: null` removes it). */
export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  const { id } = await params;
  if (!ID_RE.test(id)) return Response.json({ error: "id is invalid" }, { status: 400 });
  const b = await readJsonObject(req);
  if (b instanceof Response) return b;
  const parsed = parseMachineFields(b, false);
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 });
  const machine = await updateMachine(id, parsed.fields);
  if (!machine) return Response.json({ error: "Machine not found" }, { status: 404 });
  return Response.json({ machine });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guardApi(req);
  if (denied) return denied;
  if (DEMO_MODE) return demoWriteBlocked();
  const { id } = await params;
  if (!ID_RE.test(id)) return Response.json({ error: "id is invalid" }, { status: 400 });
  await removeMachine(id);
  return Response.json({ ok: true });
}
