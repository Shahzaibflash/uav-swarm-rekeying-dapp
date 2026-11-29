const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");

const SWARM = 1;
const DAY = 24 * 3600;
const h = (s) => ethers.keccak256(ethers.toUtf8Bytes(s));
const S = { None: 0, Active: 1, Quarantined: 2, Revoked: 3 };

async function deployFixture() {
  const [admin, gateway, outsider, ...uavs] = await ethers.getSigners();
  const registry = await (await ethers.getContractFactory("UAVRegistry")).deploy(admin.address);
  const manager = await (await ethers.getContractFactory("RekeyEpochManager")).deploy(admin.address, await registry.getAddress());
  const GATEWAY = await registry.GATEWAY_ROLE();
  await registry.grantRole(GATEWAY, gateway.address);
  await manager.grantRole(GATEWAY, gateway.address);
  return { admin, gateway, outsider, uavs, registry, manager };
}

/** 5 registered (Active) UAVs in SWARM, valid for 30 days. */
async function swarmFixture() {
  const base = await deployFixture();
  const validUntil = (await time.latest()) + 30 * DAY;
  const members = base.uavs.slice(0, 5);
  for (const u of members) await base.registry.connect(base.gateway).registerUAV(u.address, SWARM, h("id:" + u.address), validUntil);
  return { ...base, members, validUntil };
}

module.exports = { deployFixture, swarmFixture, h, S, SWARM, DAY };
