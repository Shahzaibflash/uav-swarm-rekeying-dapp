const { expect } = require("chai");
const { ethers } = require("hardhat");

const h = (s) => ethers.keccak256(ethers.toUtf8Bytes(s));
const gas = async (tx) => Number((await (await tx).wait()).gasUsed);

// Regression guard: with identical inputs the optimized contracts must stay cheaper than the baseline.
describe("Gas optimization regression (optimized < baseline, identical inputs)", () => {
  it("registerUAV, commitRekeyEpoch and quarantineUAV are each cheaper", async () => {
    const [admin, gw, a, b] = await ethers.getSigners();
    const vu = (await ethers.provider.getBlock("latest")).timestamp + 100000;
    const nr = await (await ethers.getContractFactory("NaiveRegistry")).deploy(admin.address);
    const nm = await (await ethers.getContractFactory("NaiveRekeyManager")).deploy(admin.address, await nr.getAddress());
    const r = await (await ethers.getContractFactory("UAVRegistry")).deploy(admin.address);
    const m = await (await ethers.getContractFactory("RekeyEpochManager")).deploy(admin.address, await r.getAddress());
    const G = await r.GATEWAY_ROLE();
    for (const c of [nr, nm, r, m]) await c.grantRole(G, gw.address);

    const reg = [await gas(nr.connect(gw).registerUAV(a.address, 1, h("a"), vu)), await gas(r.connect(gw).registerUAV(a.address, 1, h("a"), vu))];
    await nr.connect(gw).registerUAV(b.address, 1, h("b"), vu);
    await r.connect(gw).registerUAV(b.address, 1, h("b"), vu);
    const com = [await gas(nm.connect(gw).commitRekeyEpoch(1, 1, h("k"))), await gas(m.connect(gw).commitRekeyEpoch(1, 1, h("k")))];
    const q = [await gas(nr.connect(gw).quarantineUAV(a.address, h("q"))), await gas(r.connect(gw).quarantineUAV(a.address, h("q")))];
    for (const [base, opt] of [reg, com, q]) expect(opt).to.be.lessThan(base);
  });
});
