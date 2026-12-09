/** Validation of an edge machine's editable fields (shared by the add and edit routes). */
import { validateEdgeUrl } from "@/lib/edge-probe";

export type MachineFields = { name?: string; url?: string; notes?: string; token?: string | null };

/** Fields of a create (`requireAll`) or edit body, or the error to answer 400 with. */
export function parseMachineFields(b: Record<string, unknown>, requireAll: boolean): { ok: true; fields: MachineFields } | { ok: false; error: string } {
  const fields: MachineFields = {};
  if (b.name !== undefined || requireAll) {
    const name = typeof b.name === "string" ? b.name.trim() : "";
    if (!name || name.length > 80) return { ok: false, error: "Name is required (up to 80 characters)." };
    fields.name = name;
  }
  if (b.url !== undefined || requireAll) {
    const checked = validateEdgeUrl(b.url);
    if (!checked.ok) return { ok: false, error: checked.error };
    fields.url = checked.url;
  }
  if (b.notes !== undefined) {
    if (typeof b.notes !== "string" || b.notes.length > 500) return { ok: false, error: "Notes can be up to 500 characters." };
    fields.notes = b.notes.trim();
  } else if (requireAll) {
    fields.notes = "";
  }
  if (b.token !== undefined) {
    if (b.token === null || b.token === "") fields.token = null;
    else if (typeof b.token !== "string" || !/^[\x21-\x7e]{1,512}$/.test(b.token)) {
      return { ok: false, error: "The token must be 1–512 printable characters without spaces." };
    } else fields.token = b.token;
  }
  return { ok: true, fields };
}
