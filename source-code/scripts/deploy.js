// Deploys to the local Hardhat node. Writes ONLY public addresses (no keys) to deployments/ and the frontend.
// Local layout of unlocked dev accounts: 0 admin/governor, 1 gateway (off-chain service), 4.. UAVs.
const { ethers, network } = require("hardhat");
const fs = require("fs");
const path = require("path");

async function main() {
  const [admin, gateway] = await ethers.getSigners();
  const registry = await (await ethers.getContractFactory("UAVRegistry")).deploy(admin.address);
  await registry.waitForDeployment();
  const manager = await (await ethers.getContractFactory("RekeyEpochManager")).deploy(
    admin.address, await registry.getAddress()
  );
  await manager.waitForDeployment();

  const G = await registry.GATEWAY_ROLE();
  await (await registry.grantRole(G, gateway.address)).wait();
  await (await manager.grantRole(G, gateway.address)).wait();

  const info = {
    network: network.name,
    chainId: Number((await ethers.provider.getNetwork()).chainId),
    admin: admin.address,
    gateway: gateway.address,
    UAVRegistry: await registry.getAddress(),
    RekeyEpochManager: await manager.getAddress(),
    deployedAt: new Date().toISOString(),
  };
  const root = path.join(__dirname, "..");
  fs.writeFileSync(path.join(root, "deployments", `${network.name}.json`), JSON.stringify(info, null, 2));
  fs.mkdirSync(path.join(root, "frontend", "src", "abi"), { recursive: true });
  fs.writeFileSync(path.join(root, "frontend", "src", "abi", "deployment.json"), JSON.stringify(info, null, 2));
  console.log(info);
  require("./export-abi");
}

main().catch((e) => { console.error(e); process.exit(1); });
