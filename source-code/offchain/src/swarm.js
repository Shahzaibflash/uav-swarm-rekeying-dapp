// Lightweight off-chain UAV swarm simulator + gateway + on-chain event listener.
// ALL secrets (enrollment secrets, group keys, session keys) live only in this process's memory.
// On-chain we publish: identity commitments, key commitments (hashes), epoch numbers, statuses, auth digests.
const crypto = require("crypto");
const fs = require("fs");
const { ethers } = require("ethers");

const registryAbi = require("../abi/UAVRegistry.json");
const managerAbi = require("../abi/RekeyEpochManager.json");

const STATUS = ["None", "Active", "Quarantined", "Revoked"];
const hmac = (key, ...parts) => crypto.createHmac("sha256", key).update(Buffer.concat(parts.map((p) => Buffer.from(p)))).digest();
const eq = (a, b) => a.length === b.length && crypto.timingSafeEqual(a, b);
const epochBytes = (n) => ethers.toBeHex(n, 8);

class SwarmSimulator {
  constructor(cfg) {
    this.cfg = cfg;
    this.events = []; // newest first, capped
    this.uavs = new Map(); // address -> {signer, secret, sessionKey, sessionEpoch, authOk, lastAuthAt, compromised}
    this.pendingKey = null; // key for the epoch being committed (memory only)
    this.timer = null;
    this.busy = false;
    this.ready = false;
    this.error = null;
  }

  async init() {
    if (!fs.existsSync(this.cfg.deploymentFile)) {
      this.error = "No deployment found. Run `npm run node` then `npm run deploy:local`.";
      return;
    }
    this.dep = JSON.parse(fs.readFileSync(this.cfg.deploymentFile, "utf8"));
    this.provider = new ethers.JsonRpcProvider(this.cfg.rpcUrl, undefined, { staticNetwork: false });
    try {
      await this.provider.getBlockNumber();
    } catch {
      this.error = `Cannot reach RPC at ${this.cfg.rpcUrl}.`;
      return;
    }
    // Hardhat's dev node unlocks these accounts: no private keys or mnemonics are handled by this code.
    this.gateway = await this.provider.getSigner(1);
    const signers = await Promise.all([3, 4, 5, 6, 7].map((i) => this.provider.getSigner(i)));
    this.registry = new ethers.Contract(this.dep.UAVRegistry, registryAbi, this.gateway);
    this.manager = new ethers.Contract(this.dep.RekeyEpochManager, managerAbi, this.gateway);
    for (const s of signers) {
      this.uavs.set(s.address, { signer: s, secret: crypto.randomBytes(32), sessionKey: null, sessionEpoch: 0, authOk: null, lastAuthAt: null, compromised: false });
    }
    this._listen();
    this.ready = true;
    this.timer = setInterval(() => this.heartbeat().catch((e) => this._log("HeartbeatError", e.shortMessage || e.message)), this.cfg.heartbeatMs);
  }

  _log(name, detail, block) {
    this.events.unshift({ name, detail, block: block ?? null, at: new Date().toISOString() });
    this.events.length = Math.min(this.events.length, 200);
  }

  /** Listens to UAVStatusChanged and EpochCommitted (plus the other registry/manager events). */
  _listen() {
    this.registry.on("UAVStatusChanged", (uav, swarmId, from, to, reason, ev) =>
      this._log("UAVStatusChanged", `${uav} ${STATUS[from]} -> ${STATUS[to]}`, ev.log?.blockNumber));
    this.registry.on("UAVRegistered", (uav, swarmId, c, vu, ev) => this._log("UAVRegistered", `${uav} swarm ${swarmId}`, ev.log?.blockNumber));
    this.manager.on("EpochCommitted", (swarmId, epoch, commitment, committer, ev) => {
      // Observation only. Key derivation happens in rekey() right after the commit confirms, so a delayed
      // (polled) event can never race with a newer pending key.
      this._log("EpochCommitted", `swarm ${swarmId} epoch ${epoch}`, ev.log?.blockNumber);
    });
    this.manager.on("AuthDigestSubmitted", (swarmId, uav, epoch, digest, ev) =>
      this._log("AuthDigestSubmitted", `${uav} epoch ${epoch}`, ev.log?.blockNumber));
  }

  /** On EpochCommitted: verify the on-chain commitment matches our local key, then derive per-UAV session keys off-chain. */
  async _applyEpoch(epoch) {
    if (!this.pendingKey) return;
    const commitment = (await this.manager.swarmEpochs(this.cfg.swarmId)).keyCommitment; // read back from chain
    const expected = ethers.keccak256(ethers.concat([this.pendingKey, epochBytes(epoch)]));
    if (expected !== commitment) {
      this._log("CommitmentMismatch", `epoch ${epoch}: local key does not match on-chain commitment`);
      return;
    }
    const groupKey = this.pendingKey;
    this.pendingKey = null;
    for (const [addr, u] of this.uavs) {
      const info = await this.registry.getUAV(addr);
      if (Number(info.status) !== 1) { u.sessionKey = null; continue; } // quarantined/revoked UAVs receive NO new key
      u.sessionKey = Buffer.from(crypto.hkdfSync("sha256", groupKey, Buffer.alloc(0), `epoch-${epoch}|${addr}`, 32));
      u.sessionEpoch = epoch;
    }
    this._log("KeysDistributed", `epoch ${epoch}: session keys derived off-chain (never published)`);
  }

  /** Challenge-response mutual authentication: both sides prove knowledge of the enrollment secret via HMAC. */
  mutualAuth(uav) {
    const gwSecret = uav.secret;
    const uavSecret = uav.compromised ? crypto.randomBytes(32) : uav.secret; // a compromised/cloned node lacks the real secret
    const ng = crypto.randomBytes(16), nu = crypto.randomBytes(16);
    if (!eq(hmac(uavSecret, "U", ng, nu), hmac(gwSecret, "U", ng, nu))) return false; // gateway verifies UAV
    return eq(hmac(gwSecret, "G", nu, ng), hmac(uavSecret, "G", nu, ng)); // UAV verifies gateway
  }

  /** Enroll UAVs that pass mutual auth, then commit epoch 1 if none exists. */
  async bootstrap() {
    this._assertReady();
    const validUntil = Math.floor(Date.now() / 1000) + 24 * 3600;
    const latest = (await this.provider.getBlock("latest")).timestamp;
    for (const [addr, u] of this.uavs) {
      if (Number((await this.registry.getUAV(addr)).status) !== 0) continue;
      if (!this.mutualAuth(u)) { this._log("AuthFailed", `${addr} failed enrollment auth`); continue; }
      const commitment = ethers.keccak256(hmac(u.secret, "identity", addr)); // hash of a derived value, not the secret
      await (await this.registry.registerUAV(addr, this.cfg.swarmId, commitment, Math.max(validUntil, latest + 24 * 3600))).wait();
      u.authOk = true; u.lastAuthAt = new Date().toISOString();
    }
    if (Number((await this.manager.swarmEpochs(this.cfg.swarmId)).epoch) === 0) await this.rekey();
  }

  /** Dynamic group rekey: fresh group key off-chain, commit keccak(key||epoch), UAVs then submit auth digests. */
  async rekey() {
    this._assertReady();
    const sid = this.cfg.swarmId;
    const next = Number((await this.manager.swarmEpochs(sid)).epoch) + 1;
    this.pendingKey = crypto.randomBytes(32);
    const commitment = ethers.keccak256(ethers.concat([this.pendingKey, epochBytes(next)]));
    await (await this.manager.commitRekeyEpoch(sid, next, commitment)).wait();
    await this._applyEpoch(next);
    await this.submitDigests(next);
  }

  /** Each authorized UAV proves possession of its epoch session key by publishing HMAC(sessionKey, epoch). */
  async submitDigests(epoch) {
    for (const [addr, u] of this.uavs) {
      if (!u.sessionKey || u.sessionEpoch !== epoch) continue;
      if (!(await this.registry.isAuthorized(addr))) continue;
      const digest = ethers.hexlify(hmac(u.sessionKey, "auth", epochBytes(epoch)));
      try { await (await this.manager.connect(u.signer).submitAuthDigest(this.cfg.swarmId, epoch, digest)).wait(); }
      catch (e) { this._log("DigestRejected", `${addr}: ${e.revert?.name || e.shortMessage || e.message}`); }
    }
  }

  /** Simulated node compromise: the node starts failing auth; the gateway detects it, quarantines on-chain and rekeys. */
  async compromise(addr) {
    this._assertReady();
    const u = this.uavs.get(addr);
    if (!u) throw new Error("unknown UAV");
    u.compromised = true;
    this._log("CompromiseInjected", addr);
    await this._detectAndQuarantine(addr, u);
  }

  async _detectAndQuarantine(addr, u) {
    const info = await this.registry.getUAV(addr);
    if (Number(info.status) !== 1) return;
    if (this.mutualAuth(u)) { u.authOk = true; return; }
    u.authOk = false; u.sessionKey = null;
    this._log("AuthFailed", `${addr} failed mutual auth -> quarantine`);
    const reason = ethers.keccak256(ethers.toUtf8Bytes(`auth-failure:${addr}:${Date.now()}`));
    await (await this.registry.quarantineUAV(addr, reason)).wait();
    await this.rekey(); // exclude the quarantined node from the new epoch
  }

  /** Clear the simulated compromise flag (governance still has to reinstate on-chain via the UI). */
  async clearCompromise(addr) {
    const u = this.uavs.get(addr);
    if (!u) throw new Error("unknown UAV");
    u.compromised = false;
    this._log("CompromiseCleared", addr);
  }

  async heartbeat() {
    if (!this.ready || this.busy) return;
    this.busy = true;
    try {
      for (const [addr, u] of this.uavs) {
        if (Number((await this.registry.getUAV(addr)).status) !== 1) continue;
        u.lastAuthAt = new Date().toISOString();
        await this._detectAndQuarantine(addr, u);
      }
    } finally { this.busy = false; }
  }

  async status() {
    if (!this.ready) return { ready: false, error: this.error };
    const sid = this.cfg.swarmId;
    const [net, block, ep, active] = await Promise.all([
      this.provider.getNetwork(), this.provider.getBlockNumber(), this.manager.swarmEpochs(sid), this.registry.activeCount(sid),
    ]);
    const uavs = [];
    for (const [addr, u] of this.uavs) {
      const info = await this.registry.getUAV(addr);
      uavs.push({
        address: addr, status: STATUS[Number(info.status)], validUntil: Number(info.validUntil), authOk: u.authOk,
        lastAuthAt: u.lastAuthAt, sessionEpoch: u.sessionEpoch, hasSessionKey: Boolean(u.sessionKey), compromised: u.compromised,
      });
    }
    return {
      ready: true, swarmId: sid, chain: { chainId: Number(net.chainId), block }, activeCount: Number(active),
      epoch: { epoch: Number(ep.epoch), keyCommitment: ep.keyCommitment, committedAt: Number(ep.committedAt) },
      contracts: { UAVRegistry: this.dep.UAVRegistry, RekeyEpochManager: this.dep.RekeyEpochManager },
      uavs, events: this.events.slice(0, 50),
    };
  }

  _assertReady() {
    if (!this.ready) throw new Error(this.error || "Simulator not ready");
  }
}

module.exports = { SwarmSimulator };
