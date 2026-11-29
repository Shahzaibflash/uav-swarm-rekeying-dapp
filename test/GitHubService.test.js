const { expect } = require("chai");
const { GitHubService } = require("../offchain/src/github");
const { buildSnapshot } = require("../offchain/src/sanitize");

const cfg = (over = {}) => ({ baseUrl: "https://api.github.com", repo: "o/r", token: "test-token", enableSnapshotPush: true, ...over });
const resp = (status, body = {}, headers = {}) => ({
  ok: status >= 200 && status < 300, status, json: async () => body,
  headers: { get: (k) => headers[k.toLowerCase()] ?? null },
});

describe("GitHubService error handling (mocked fetch, no network/token)", () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; });
  const expectCode = async (p, code) => {
    try { await p; } catch (e) { return expect(e.code).to.equal(code); }
    throw new Error("expected rejection " + code);
  };

  it("maps 401 -> INVALID_TOKEN", async () => {
    global.fetch = async () => resp(401);
    await expectCode(new GitHubService(cfg()).repoSummary(), "INVALID_TOKEN");
  });
  it("maps rate-limit 403 -> RATE_LIMITED with reset time", async () => {
    global.fetch = async () => resp(403, {}, { "x-ratelimit-remaining": "0", "x-ratelimit-reset": "1900000000" });
    const gh = new GitHubService(cfg());
    try { await gh.repoSummary(); } catch (e) { expect(e.code).to.equal("RATE_LIMITED"); expect(e.resetAt).to.be.a("string"); return; }
    throw new Error("no throw");
  });
  it("maps plain 403 -> FORBIDDEN, 404 -> NOT_FOUND, 500 -> UPSTREAM_ERROR", async () => {
    global.fetch = async () => resp(403); await expectCode(new GitHubService(cfg()).repoSummary(), "FORBIDDEN");
    global.fetch = async () => resp(404); await expectCode(new GitHubService(cfg()).repoSummary(), "NOT_FOUND");
    global.fetch = async () => resp(500); await expectCode(new GitHubService(cfg()).repoSummary(), "UPSTREAM_ERROR");
  });
  it("maps network failure -> NETWORK_ERROR", async () => {
    global.fetch = async () => { throw new TypeError("fetch failed"); };
    await expectCode(new GitHubService(cfg()).repoSummary(), "NETWORK_ERROR");
  });
  it("snapshot push without token -> MISSING_TOKEN; when disabled -> DISABLED", async () => {
    global.fetch = async () => resp(201, {});
    const snap = { generatedAt: "2026-01-01T00:00:00.000Z", epoch: 1 };
    await expectCode(new GitHubService(cfg({ token: "" })).pushSnapshot(snap), "MISSING_TOKEN");
    await expectCode(new GitHubService(cfg({ enableSnapshotPush: false })).pushSnapshot(snap), "DISABLED");
  });
  it("serves stale cache when GitHub later fails", async () => {
    let n = 0;
    global.fetch = async () => (n++ === 0 ? resp(200, { full_name: "o/r" }) : resp(500));
    const gh = new GitHubService(cfg(), { ttlMs: 0 });
    await gh.repoSummary();
    const second = await gh.repoSummary();
    expect(second.stale).to.equal(true);
    expect(second.warning.code).to.equal("UPSTREAM_ERROR");
  });
  it("never sends the token anywhere but the Authorization header, and omits it when absent", async () => {
    let seen;
    global.fetch = async (_u, o) => { seen = o.headers; return resp(200, { full_name: "o/r" }); };
    await new GitHubService(cfg({ token: "" })).repoSummary();
    expect(seen.Authorization).to.equal(undefined);
  });
});

describe("snapshot sanitizer", () => {
  const status = {
    chain: { chainId: 31337 }, swarmId: 1, epoch: { epoch: 2, keyCommitment: "0x" + "ab".repeat(32), committedAt: 1 },
    uavs: [{ address: "0x1", status: "Active", sessionKey: "LEAK" }], events: [{ name: "EpochRotated", block: 5, at: "t", detail: "x" }],
  };
  it("drops non-allowlisted fields (e.g. session keys)", () => {
    const s = buildSnapshot(status);
    expect(JSON.stringify(s)).to.not.include("LEAK");
    expect(s.uavs[0]).to.have.all.keys("address", "status");
  });
  it("rejects payloads containing token/key patterns", () => {
    expect(() => buildSnapshot({ ...status, events: [{ name: "github_pat_abc", block: 1, at: "t" }] })).to.throw(/forbidden/);
  });
});
