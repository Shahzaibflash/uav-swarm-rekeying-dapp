const path = require("path");
require("dotenv").config({ path: path.join(__dirname, "..", "..", ".env") });

module.exports = {
  rpcUrl: process.env.RPC_URL || "http://127.0.0.1:8545",
  port: Number(process.env.OFFCHAIN_PORT || 8787),
  frontendOrigin: process.env.FRONTEND_ORIGIN || "http://localhost:5173",
  swarmId: 1,
  heartbeatMs: 5000,
  github: {
    baseUrl: process.env.GITHUB_API_BASE_URL || "https://api.github.com",
    repo: process.env.GITHUB_REPO_OWNER_AND_NAME || "Shahzaibflash/uav-swarm-rekeying-dapp",
    token: process.env.GITHUB_TOKEN || "", // read from env ONLY; never logged, never sent to the browser
    enableSnapshotPush: process.env.GITHUB_ENABLE_SNAPSHOT_PUSH === "true",
  },
  deploymentFile: path.join(__dirname, "..", "..", "deployments", "localhost.json"),
};
