import raw from "@/modules/learn/figures/data/models.json";
import { parseCatalog } from "@/modules/learn/lib/catalog";

/** The catalogue snapshot (Dec 2026), parsed once. Only the G figures import this, so the table stays out of the shared chunk. */
export const CATALOG = parseCatalog(raw);
export const MODELS = CATALOG.models;
export const modelById = (id: string) => MODELS.find((m) => m.id === id);
