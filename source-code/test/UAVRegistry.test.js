const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture, time } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { deployFixture, swarmFixture, h, S, SWARM, DAY } = require("./helpers/fixture");

const denied = (c) => c.revertedWithCustomError; // doc helper (unused)

describe("UAVRegistry", () => {
  describe("normal workflows", () => {
    it("registers a UAV as Active and emits both events", async () => {
      const { registry, gateway, uavs } = await loadFixture(deployFixture);
      const vu = (await time.latest()) + DAY;
      await expect(registry.connect(gateway).registerUAV(uavs[0].address, SWARM, h("a"), vu))
        .to.emit(registry, "UAVRegistered").withArgs(uavs[0].address, SWARM, h("a"), vu)
        .and.to.emit(registry, "UAVStatusChanged").withArgs(uavs[0].address, SWARM, S.None, S.Active, ethers.ZeroHash);
      expect((await registry.getUAV(uavs[0].address)).status).to.equal(S.Active);
      expect(await registry.activeCount(SWARM)).to.equal(1);
      expect(await registry.isAuthorized(uavs[0].address)).to.equal(true);
    });

    it("quarantine -> reinstate -> revoke keeps counters consistent", async () => {
      const { registry, admin, gateway, members } = await loadFixture(swarmFixture);
      const u = members[0].address;
      await expect(registry.connect(gateway).quarantineUAV(u, h("anomaly")))
        .to.emit(registry, "UAVStatusChanged").withArgs(u, SWARM, S.Active, S.Quarantined, h("anomaly"));
      expect(await registry.activeCount(SWARM)).to.equal(4);
      expect(await registry.isAuthorized(u)).to.equal(false);
      await registry.connect(admin).reinstateUAV(u);
      expect(await registry.activeCount(SWARM)).to.equal(5);
      await registry.connect(admin).revokeUAV(u, h("end of life"));
      expect(await registry.activeCount(SWARM)).to.equal(4);
      expect(await registry.swarmMemberCount(SWARM)).to.equal(4);
    });

    it("revoking a quarantined UAV does not double-decrement activeCount", async () => {
      const { registry, admin, gateway, members } = await loadFixture(swarmFixture);
      await registry.connect(gateway).quarantineUAV(members[0].address, h("x"));
      await registry.connect(admin).revokeUAV(members[0].address, h("y"));
      expect(await registry.activeCount(SWARM)).to.equal(4);
      expect(await registry.swarmMemberCount(SWARM)).to.equal(4);
    });
  });

  describe("boundary cases", () => {
    it("validUntil must be strictly in the future at registration", async () => {
      const { registry, gateway, uavs } = await loadFixture(deployFixture);
      const t = (await time.latest()) + 100;
      await time.setNextBlockTimestamp(t);
      await expect(registry.connect(gateway).registerUAV(uavs[0].address, SWARM, h("a"), t))
        .to.be.revertedWithCustomError(registry, "InvalidValidity");
      await registry.connect(gateway).registerUAV(uavs[0].address, SWARM, h("a"), t + 1 + 1); // next block ts = t+1
    });

    it("authorization holds at exactly validUntil and fails one second later", async () => {
      const { registry, manager, gateway, uavs } = await loadFixture(deployFixture);
      const vu = (await time.latest()) + 1000;
      await registry.connect(gateway).registerUAV(uavs[0].address, SWARM, h("a"), vu);
      await manager.connect(gateway).commitRekeyEpoch(SWARM, 1, h("k1"));
      await time.setNextBlockTimestamp(vu); // exact boundary: still valid
      await manager.connect(uavs[0]).submitAuthDigest(SWARM, 1, h("d1"));
      await time.setNextBlockTimestamp(vu + 1); // expired
      await expect(manager.connect(uavs[0]).submitAuthDigest(SWARM, 1, h("d2")))
        .to.be.revertedWithCustomError(manager, "NotAuthorizedMember");
    });

    it("duplicate registration is rejected", async () => {
      const { registry, gateway, members, validUntil } = await loadFixture(swarmFixture);
      await expect(registry.connect(gateway).registerUAV(members[0].address, SWARM, h("again"), validUntil))
        .to.be.revertedWithCustomError(registry, "AlreadyRegistered");
    });

    it("revoked UAV cannot be reinstated, re-registered, or quarantined", async () => {
      const { registry, admin, gateway, members, validUntil } = await loadFixture(swarmFixture);
      const u = members[0].address;
      await registry.connect(admin).revokeUAV(u, h("r"));
      await expect(registry.connect(admin).reinstateUAV(u)).to.be.revertedWithCustomError(registry, "InvalidTransition");
      await expect(registry.connect(gateway).registerUAV(u, SWARM, h("n"), validUntil)).to.be.revertedWithCustomError(registry, "AlreadyRegistered");
      await expect(registry.connect(gateway).quarantineUAV(u, h("q"))).to.be.revertedWithCustomError(registry, "InvalidTransition");
      await expect(registry.connect(admin).revokeUAV(u, h("r2"))).to.be.revertedWithCustomError(registry, "InvalidTransition");
    });

    it("cannot reinstate a quarantined UAV whose validity has expired", async () => {
      const { registry, admin, gateway, members, validUntil } = await loadFixture(swarmFixture);
      await registry.connect(gateway).quarantineUAV(members[0].address, h("q"));
      await time.increaseTo(validUntil + 1);
      await expect(registry.connect(admin).reinstateUAV(members[0].address)).to.be.revertedWithCustomError(registry, "Expired");
    });

    it("enforces MAX_SWARM_SIZE per swarm, and revocation frees a slot", async () => {
      const { registry, admin, gateway } = await loadFixture(deployFixture);
      const vu = (await time.latest()) + DAY;
      const first = ethers.Wallet.createRandom().address;
      await registry.connect(gateway).registerUAV(first, 9, h("f"), vu);
      for (let i = 1; i < 32; i++) await registry.connect(gateway).registerUAV(ethers.Wallet.createRandom().address, 9, h("x" + i), vu);
      await expect(registry.connect(gateway).registerUAV(ethers.Wallet.createRandom().address, 9, h("y"), vu)).to.be.revertedWithCustomError(registry, "SwarmFull");
      await registry.connect(admin).revokeUAV(first, h("r"));
      await registry.connect(gateway).registerUAV(ethers.Wallet.createRandom().address, 9, h("z"), vu);
    });
  });

  describe("negative / misuse: unauthorized callers", () => {
    it("outsider cannot register, quarantine, reinstate, revoke, pause or unpause", async () => {
      const { registry, outsider, members, validUntil } = await loadFixture(swarmFixture);
      const a = (p) => expect(p).to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
      const x = registry.connect(outsider);
      await a(x.registerUAV(ethers.Wallet.createRandom().address, SWARM, h("a"), validUntil));
      await a(x.quarantineUAV(members[0].address, h("q")));
      await a(x.reinstateUAV(members[0].address));
      await a(x.revokeUAV(members[0].address, h("r")));
      await a(x.pause());
      await a(x.unpause());
    });

    it("compromised gateway cannot reinstate, revoke or unpause (privilege separation)", async () => {
      const { registry, gateway, admin, members } = await loadFixture(swarmFixture);
      await registry.connect(gateway).quarantineUAV(members[0].address, h("q"));
      const a = (p) => expect(p).to.be.revertedWithCustomError(registry, "AccessControlUnauthorizedAccount");
      await a(registry.connect(gateway).reinstateUAV(members[0].address));
      await a(registry.connect(gateway).revokeUAV(members[0].address, h("r")));
      await registry.connect(admin).pause();
      await a(registry.connect(gateway).unpause());
    });
  });

  describe("pause and input validation", () => {
    it("pause blocks every state change until governor unpauses", async () => {
      const { registry, admin, gateway, members, validUntil } = await loadFixture(swarmFixture);
      await registry.connect(admin).pause();
      const p = (x) => expect(x).to.be.revertedWithCustomError(registry, "EnforcedPause");
      await p(registry.connect(gateway).registerUAV(ethers.Wallet.createRandom().address, SWARM, h("a"), validUntil));
      await p(registry.connect(gateway).quarantineUAV(members[0].address, h("q")));
      await p(registry.connect(admin).revokeUAV(members[0].address, h("r")));
      await registry.connect(admin).unpause();
      await registry.connect(gateway).quarantineUAV(members[0].address, h("q"));
    });

    it("rejects zero address/commitment, unknown UAV, and zero admin", async () => {
      const { registry, gateway, admin, outsider, validUntil } = await loadFixture(swarmFixture);
      await expect(registry.connect(gateway).registerUAV(ethers.ZeroAddress, SWARM, h("a"), validUntil)).to.be.revertedWithCustomError(registry, "ZeroAddress");
      await expect(registry.connect(gateway).registerUAV(outsider.address, SWARM, ethers.ZeroHash, validUntil)).to.be.revertedWithCustomError(registry, "ZeroCommitment");
      await expect(registry.connect(gateway).quarantineUAV(outsider.address, h("q"))).to.be.revertedWithCustomError(registry, "UnknownUAV");
      await expect(registry.connect(admin).reinstateUAV(outsider.address)).to.be.revertedWithCustomError(registry, "UnknownUAV");
      const F = await ethers.getContractFactory("UAVRegistry");
      await expect(F.deploy(ethers.ZeroAddress)).to.be.revertedWithCustomError(F, "ZeroAddress");
    });

    it("cannot quarantine twice or reinstate an Active UAV", async () => {
      const { registry, admin, gateway, members } = await loadFixture(swarmFixture);
      await expect(registry.connect(admin).reinstateUAV(members[0].address)).to.be.revertedWithCustomError(registry, "InvalidTransition");
      await registry.connect(gateway).quarantineUAV(members[0].address, h("q"));
      await expect(registry.connect(gateway).quarantineUAV(members[0].address, h("q"))).to.be.revertedWithCustomError(registry, "InvalidTransition");
    });
  });
});
