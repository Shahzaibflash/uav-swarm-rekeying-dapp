// Allowlist sanitizer: only public, on-chain-derivable audit data may leave the process.
// Secrets (identity secrets, group/session keys, telemetry, tokens) are never even in the input shape.

const FORBIDDEN = [/github_pat_/i, /ghp_[A-Za-z0-9]/, /-----BEGIN/, /private.?key/i, /seed.?phrase/i, /mnemonic/i, /session.?key/i, /group.?key/i, /telemetry/i, /secret/i];

function assertNoSecrets(obj) {
  const text = JSON.stringify(obj);
  for (const re of FORBIDDEN) {
    if (re.test(text)) throw new Error(`Snapshot rejected: matched forbidden pattern ${re}`);
  }
}

function buildSnapshot(status) {
  const snap = {
    generatedAt: new Date().toISOString(),
    chainId: status.chain.chainId,
    swarmId: status.swarmId,
    epoch: status.epoch.epoch,
    keyCommitment: status.epoch.keyCommitment, // public hash only
    committedAt: status.epoch.committedAt,
    activeCount: status.uavs.filter((u) => u.status === "Active").length,
    uavs: status.uavs.map((u) => ({ address: u.address, status: u.status })),
    recentEvents: status.events.slice(0, 20).map((e) => ({ name: e.name, block: e.block, at: e.at })),
  };
  assertNoSecrets(snap);
  return snap;
}

module.exports = { buildSnapshot, assertNoSecrets };
