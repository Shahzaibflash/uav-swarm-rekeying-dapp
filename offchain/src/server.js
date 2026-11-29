// Off-chain service: swarm simulator control, live status, and GitHub sync. Plain Node http (no extra deps).
const http = require("http");
const cfg = require("./config");
const { SwarmSimulator } = require("./swarm");
const { GitHubService, GitHubError, HTTP_FOR } = require("./github");
const { buildSnapshot } = require("./sanitize");

const sim = new SwarmSimulator(cfg);
const gh = new GitHubService(cfg.github);

function send(res, code, body) {
  res.writeHead(code, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": cfg.frontendOrigin,
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
  });
  res.end(JSON.stringify(body));
}

async function readJson(req) {
  let raw = "";
  for await (const c of req) { raw += c; if (raw.length > 10_000) throw new Error("body too large"); }
  return raw ? JSON.parse(raw) : {};
}

const routes = {
  "GET /health": async () => ({ ok: true, simulatorReady: sim.ready, simulatorError: sim.error, github: gh.health() }),
  "GET /status": async () => sim.status(),
  "POST /sim/bootstrap": async () => { await sim.bootstrap(); return { ok: true }; },
  "POST /sim/rekey": async () => { await sim.rekey(); return { ok: true }; },
  "POST /sim/compromise": async (req) => { const b = await readJson(req); await sim.compromise(b.address); return { ok: true }; },
  "POST /sim/clear-compromise": async (req) => { const b = await readJson(req); await sim.clearCompromise(b.address); return { ok: true }; },
  "GET /github/repo": async () => gh.repoSummary(),
  "GET /github/commits": async () => gh.commits(5),
  "GET /github/releases": async () => gh.releases(5),
  "POST /github/snapshot": async () => {
    const snap = buildSnapshot(await sim.status());
    return { ok: true, ...(await gh.pushSnapshot(snap)) };
  },
};

const server = http.createServer(async (req, res) => {
  if (req.method === "OPTIONS") return send(res, 204, {});
  const handler = routes[`${req.method} ${req.url.split("?")[0]}`];
  if (!handler) return send(res, 404, { error: { code: "NOT_FOUND", message: "Unknown route" } });
  try {
    send(res, 200, await handler(req));
  } catch (e) {
    if (e instanceof GitHubError) {
      return send(res, HTTP_FOR[e.code] || 502, { error: { code: e.code, message: e.message, resetAt: e.resetAt, retryAfter: e.retryAfter } });
    }
    console.error("[offchain]", e.shortMessage || e.message); // never log tokens: they are not in any error text
    send(res, 500, { error: { code: "INTERNAL", message: e.shortMessage || e.message } });
  }
});

sim.init().then(() => {
  if (sim.error) console.warn("[offchain] simulator not ready:", sim.error);
  if (!cfg.github.token) console.warn("[offchain] GITHUB_TOKEN not set: GitHub reads are unauthenticated (low rate limit); writes disabled.");
  server.listen(cfg.port, () => console.log(`[offchain] listening on http://localhost:${cfg.port}`));
});
