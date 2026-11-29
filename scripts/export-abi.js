// Copies ABIs (no bytecode, no secrets) from Hardhat artifacts to the frontend + off-chain service.
const fs = require("fs");
const path = require("path");

const root = path.join(__dirname, "..");
const outDirs = [path.join(root, "frontend", "src", "abi"), path.join(root, "offchain", "abi")];
const contracts = [
  ["SwarmAccessBase.sol", "SwarmAccessBase"],
  ["UAVRegistry.sol", "UAVRegistry"],
  ["RekeyEpochManager.sol", "RekeyEpochManager"],
];

for (const dir of outDirs) fs.mkdirSync(dir, { recursive: true });
for (const [file, name] of contracts) {
  if (name === "SwarmAccessBase") continue; // abstract, no deployment
  const art = JSON.parse(fs.readFileSync(path.join(root, "artifacts", "contracts", file, `${name}.json`), "utf8"));
  for (const dir of outDirs) fs.writeFileSync(path.join(dir, `${name}.json`), JSON.stringify(art.abi, null, 2));
}
console.log("ABIs exported");
