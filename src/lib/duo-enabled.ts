/**
 * Semantic Duo is an app for one project (the Nafs-Aql System 1 / System 2 web app inside LLMOps), not part
 * of the model workflow. It is on unless DUO_ENABLED is "false"/"0"/"off": a host that does not run the Duo
 * gateway turns it off and the menu and its pages go away. Read on the server at request time, so one image
 * serves both kinds of host.
 */
export function duoEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.DUO_ENABLED ?? "").trim().toLowerCase();
  return !(v === "false" || v === "0" || v === "off" || v === "no");
}
