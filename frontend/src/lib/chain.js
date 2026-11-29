import { BrowserProvider, Contract } from "ethers";
import registryAbi from "../abi/UAVRegistry.json";
import managerAbi from "../abi/RekeyEpochManager.json";
import deployment from "../abi/deployment.json";

export const OFFCHAIN_URL = import.meta.env.VITE_OFFCHAIN_URL || "http://localhost:8787";
export const SWARM_ID = 1;
export const STATUS = ["None", "Active", "Quarantined", "Revoked"];
export const deploymentInfo = deployment;

export async function connectWallet() {
  if (!window.ethereum) throw new Error("MetaMask not found. Install it and reload.");
  const provider = new BrowserProvider(window.ethereum);
  await provider.send("eth_requestAccounts", []);
  const net = await provider.getNetwork();
  if (Number(net.chainId) !== deployment.chainId) {
    const hex = "0x" + deployment.chainId.toString(16);
    try {
      await window.ethereum.request({ method: "wallet_switchEthereumChain", params: [{ chainId: hex }] });
    } catch (e) {
      if (e.code === 4902) {
        await window.ethereum.request({
          method: "wallet_addEthereumChain",
          params: [{ chainId: hex, chainName: "Hardhat Local", nativeCurrency: { name: "ETH", symbol: "ETH", decimals: 18 }, rpcUrls: ["http://127.0.0.1:8545"] }],
        });
      } else throw e;
    }
  }
  const fresh = new BrowserProvider(window.ethereum); // re-create after a chain switch
  const signer = await fresh.getSigner();
  const account = await signer.getAddress();
  const registry = new Contract(deployment.UAVRegistry, registryAbi, signer);
  const manager = new Contract(deployment.RekeyEpochManager, managerAbi, signer);
  return { provider: fresh, signer, account, registry, manager };
}

export async function loadRoles({ registry, manager, account }) {
  const [gov, gw, pauser, info, paused] = await Promise.all([
    registry.hasRole(await registry.GOVERNOR_ROLE(), account),
    registry.hasRole(await registry.GATEWAY_ROLE(), account),
    registry.hasRole(await registry.PAUSER_ROLE(), account),
    registry.getUAV(account),
    Promise.all([registry.paused(), manager.paused()]),
  ]);
  const uavStatus = Number(info.status);
  return { governor: gov, gateway: gw, pauser, uavStatus, uavSwarm: Number(info.swarmId), paused: paused[0] || paused[1] };
}

/** Human-readable revert reason from an ethers v6 error. */
export function reasonOf(e) {
  if (e?.code === "ACTION_REJECTED") return "Rejected in wallet";
  return e?.revert?.name || e?.reason || e?.shortMessage || e?.message || "Unknown error";
}
