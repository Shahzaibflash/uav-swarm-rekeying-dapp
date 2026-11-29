const { expect } = require("chai");
const { ethers } = require("hardhat");
const { loadFixture } = require("@nomicfoundation/hardhat-toolbox/network-helpers");
const { deployFixture, swarmFixture, h, SWARM } = require("./helpers/fixture");

describe("RekeyEpochManager", () => {
  describe("normal workflows", () => {
    it("commits sequential epochs and emits EpochCommitted", async () => {
      const { manager, gateway } = await loadFixture(swarmFixture);
      await expect(manager.connect(gateway).commitRekeyEpoch(SWARM, 1, h("k1")))
        .to.emit(manager, "EpochCommitted").withArgs(SWARM, 1, h("k1"), gateway.address);
      await manager.connect(gateway).commitRekeyEpoch(SWARM, 2, h("k2"));
      const s = await manager.swarmEpochs(SWARM);
      expect(s.epoch).to.equal(2);
      expect(s.keyCommitment).to.equal(h("k2"));
    });

    it("an authorized UAV submits an auth digest for the current epoch", async () => {
      const { manager, gateway, members } = await loadFixture(swarmFixture);
      await manager.connect(gateway).commitRekeyEpoch(SWARM, 1, h("k1"));
      await expect(manager.connect(members[0]).submitAuthDigest(SWARM, 1, h("d1")))
        .to.emit(manager, "AuthDigestSubmitted").withArgs(SWARM, members[0].address, 1, h("d1"));
      expect(await manager.lastAuthDigest(SWARM, members[0].address)).to.equal(h("d1"));
    });

    it("quarantined UAV is reinstated by governance and may submit digests again", async () => {
      const { manager, registry, gateway, admin, members } = await loadFixture(swarmFixture);
      await manager.connect(gateway).commitRekeyEpoch(SWARM, 1, h("k1"));
      await registry.connect(gateway).quarantineUAV(members[0].address, h("q"));
      await registry.connect(admin).reinstateUAV(members[0].address);
      await manager.connect(members[0]).submitAuthDigest(SWARM, 1, h("d1"));
    });
  });

  describe("boundary cases", () => {
    it("first epoch must be exactly 1; epoch 0 and 2 are rejected", async () => {
      const { manager, gateway } = await loadFixture(swarmFixture);
      await expect(manager.connect(gateway).commitRekeyEpoch(SWARM, 0, h("k"))).to.be.revertedWithCustomError(manager, "NonSequentialEpoch").withArgs(1, 0);
      await expect(manager.connect(gateway).commitRekeyEpoch(SWARM, 2, h("k"))).to.be.revertedWithCustomError(manager, "NonSequentialEpoch").withArgs(1, 2);
    });

    it("swarms keep independent epoch counters", async () => {
      const { manager, registry, gateway, uavs } = await loadFixture(swarmFixture);
      const vu = (await ethers.provider.getBlock("latest")).timestamp + 1000;
      await registry.connect(gateway).registerUAV(uavs[8].address, 2, h("o"), vu);
      await manager.connect(gateway).commitRekeyEpoch(SWARM, 1, h("k1"));
      await manager.connect(gateway).commitRekeyEpoch(2, 1, h("k1-other"));
      expect(await manager.currentEpoch(2)).to.equal(1);
    });

    it("rejects zero commitment, zero registry, and swarms with no active members", async () => {
      const { manager, registry, admin, gateway } = await loadFixture(swarmFixture);
      await expect(manager.connect(gateway).commitRekeyEpoch(SWARM, 1, ethers.ZeroHash)).to.be.revertedWithCustomError(manager, "ZeroCommitment");
      await expect(manager.connect(gateway).commitRekeyEpoch(77, 1, h("k"))).to.be.revertedWithCustomError(manager, "NoActiveMembers");
      const F = await ethers.getContractFactory("RekeyEpochManager");
      await expect(F.deploy(admin.address, ethers.ZeroAddress)).to.be.revertedWithCustomError(F, "ZeroAddress");
    });
  });

  describe("negative / misuse", () => {
    it("MISUSE 1 - unauthorized caller cannot commit epochs or pause/unpause", async () => {
      const { manager, outsider, members, admin } = await loadFixture(swarmFixture);
      const a = (p) => expect(p).to.be.revertedWithCustomError(manager, "AccessControlUnauthorizedAccount");
      await a(manager.connect(outsider).commitRekeyEpoch(SWARM, 1, h("k")));
      await a(manager.connect(members[0]).commitRekeyEpoch(SWARM, 1, h("k"))); // even a UAV cannot
      await a(manager.connect(outsider).pause());
      await manager.connect(admin).pause();
      await a(manager.connect(outsider).unpause());
    });

    it("MISUSE 2 - quarantined, revoked and expired UAVs cannot submit auth digests", async () => {
      const { manager, registry, gateway, admin, members, validUntil } = await loadFixture(swarmFixture);
      await manager.connect(gateway).commitRekeyEpoch(SWARM, 1, h("k1"));
      await registry.connect(gateway).quarantineUAV(members[0].address, h("q"));
      await registry.connect(admin).revokeUAV(members[1].address, h("r"));
      const bad = (s) => expect(manager.connect(s).submitAuthDigest(SWARM, 1, h("d"))).to.be.revertedWithCustomError(manager, "NotAuthorizedMember");
      await bad(members[0]);
      await bad(members[1]);
      await ethers.provider.send("evm_setNextBlockTimestamp", [validUntil + 1]);
      await bad(members[2]);
    });

    it("MISUSE 3a - epoch replay (re-committing the same epoch) is rejected", async () => {
      const { manager, gateway } = await loadFixture(swarmFixture);
      await manager.connect(gateway).commitRekeyEpoch(SWARM, 1, h("k1"));
      await expect(manager.connect(gateway).commitRekeyEpoch(SWARM, 1, h("k1"))).to.be.revertedWithCustomError(manager, "NonSequentialEpoch").withArgs(2, 1);
      await expect(manager.connect(gateway).commitRekeyEpoch(SWARM, 1, h("other"))).to.be.revertedWithCustomError(manager, "NonSequentialEpoch");
    });

    it("MISUSE 3b - non-sequential epoch jumps and rollbacks are rejected", async () => {
      const { manager, gateway } = await loadFixture(swarmFixture);
      await manager.connect(gateway).commitRekeyEpoch(SWARM, 1, h("k1"));
      await manager.connect(gateway).commitRekeyEpoch(SWARM, 2, h("k2"));
      await expect(manager.connect(gateway).commitRekeyEpoch(SWARM, 4, h("k4"))).to.be.revertedWithCustomError(manager, "NonSequentialEpoch").withArgs(3, 4);
      await expect(manager.connect(gateway).commitRekeyEpoch(SWARM, 1, h("k1b"))).to.be.revertedWithCustomError(manager, "NonSequentialEpoch");
    });

    it("rejects the same key commitment reused for the next epoch", async () => {
      const { manager, gateway } = await loadFixture(swarmFixture);
      await manager.connect(gateway).commitRekeyEpoch(SWARM, 1, h("k1"));
      await expect(manager.connect(gateway).commitRekeyEpoch(SWARM, 2, h("k1"))).to.be.revertedWithCustomError(manager, "SameCommitment");
    });

    it("auth digest: wrong/stale epoch, replayed digest, and cross-swarm UAV are rejected", async () => {
      const { manager, registry, gateway, members, uavs } = await loadFixture(swarmFixture);
      await manager.connect(gateway).commitRekeyEpoch(SWARM, 1, h("k1"));
      await manager.connect(members[0]).submitAuthDigest(SWARM, 1, h("d1"));
      await expect(manager.connect(members[0]).submitAuthDigest(SWARM, 1, h("d1"))).to.be.revertedWithCustomError(manager, "DigestReplay");
      await manager.connect(gateway).commitRekeyEpoch(SWARM, 2, h("k2"));
      await expect(manager.connect(members[0]).submitAuthDigest(SWARM, 1, h("d2"))).to.be.revertedWithCustomError(manager, "WrongEpoch").withArgs(2, 1);
      // UAV of another swarm cannot submit for SWARM
      const vu = (await ethers.provider.getBlock("latest")).timestamp + 1000;
      await registry.connect(gateway).registerUAV(uavs[8].address, 2, h("o"), vu);
      await expect(manager.connect(uavs[8]).submitAuthDigest(SWARM, 2, h("d3"))).to.be.revertedWithCustomError(manager, "NotAuthorizedMember");
    });

    it("pause halts commits and digests", async () => {
      const { manager, gateway, admin, members } = await loadFixture(swarmFixture);
      await manager.connect(gateway).commitRekeyEpoch(SWARM, 1, h("k1"));
      await manager.connect(admin).pause();
      await expect(manager.connect(gateway).commitRekeyEpoch(SWARM, 2, h("k2"))).to.be.revertedWithCustomError(manager, "EnforcedPause");
      await expect(manager.connect(members[0]).submitAuthDigest(SWARM, 1, h("d"))).to.be.revertedWithCustomError(manager, "EnforcedPause");
    });
  });
});
