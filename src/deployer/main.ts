/** `node deployer/deployer.cjs` (also aliased as `deployer/duo-deployer.cjs`): see ./server.ts. */
import { createDeployerServer } from "./server";

const token = process.env.DEPLOYER_TOKEN || process.env.DUO_DEPLOYER_TOKEN || "";
if (token.length < 24) {
  console.error("DEPLOYER_TOKEN (or DUO_DEPLOYER_TOKEN) must be set (at least 24 characters)");
  process.exit(1);
}
const port = Number(process.env.PORT ?? 8097);
createDeployerServer(token).listen(port, "0.0.0.0", () => console.log(`rantai-deployer listening on :${port}`));
