// GitHub REST client for the OFF-CHAIN service only. The token never reaches the browser or the chain.
// Every failure is mapped to a typed GitHubError so the API/UI can show a precise, non-leaky message.

class GitHubError extends Error {
  constructor(code, message, extra = {}) {
    super(message);
    this.name = "GitHubError";
    this.code = code; // MISSING_TOKEN | INVALID_TOKEN | RATE_LIMITED | FORBIDDEN | NOT_FOUND | NETWORK_ERROR | UPSTREAM_ERROR | DISABLED
    Object.assign(this, extra); // status, resetAt, retryAfter
  }
}

const HTTP_FOR = {
  MISSING_TOKEN: 401, INVALID_TOKEN: 401, RATE_LIMITED: 429, FORBIDDEN: 403,
  NOT_FOUND: 404, NETWORK_ERROR: 502, UPSTREAM_ERROR: 502, DISABLED: 403,
};

class GitHubService {
  constructor({ baseUrl, repo, token, enableSnapshotPush }, { ttlMs = 30_000, timeoutMs = 8_000 } = {}) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.repo = repo;
    this.token = token;
    this.enableSnapshotPush = enableSnapshotPush;
    this.ttlMs = ttlMs;
    this.timeoutMs = timeoutMs;
    this.cache = new Map(); // path -> {at, data}
    this.lastRate = null;
  }

  /** Non-secret info for the UI. */
  health() {
    return { tokenConfigured: Boolean(this.token), repo: this.repo, snapshotPushEnabled: this.enableSnapshotPush, rate: this.lastRate };
  }

  async request(path, { method = "GET", body, requireToken = false } = {}) {
    if (requireToken && !this.token) {
      throw new GitHubError("MISSING_TOKEN", "GITHUB_TOKEN is not set in the off-chain service environment.");
    }
    const headers = { Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "uav-swarm-dapp" };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (body) headers["Content-Type"] = "application/json";

    let res;
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method, headers, body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      const timeout = e?.name === "TimeoutError" || e?.name === "AbortError";
      throw new GitHubError("NETWORK_ERROR", timeout ? "GitHub API request timed out." : "Could not reach the GitHub API.");
    }

    const remaining = res.headers.get("x-ratelimit-remaining");
    const reset = res.headers.get("x-ratelimit-reset");
    if (remaining !== null) {
      this.lastRate = { remaining: Number(remaining), resetAt: reset ? new Date(Number(reset) * 1000).toISOString() : null };
    }
    if (res.ok) return res.status === 204 ? null : res.json();

    const retryAfter = res.headers.get("retry-after");
    if (res.status === 401) throw new GitHubError("INVALID_TOKEN", "GitHub rejected the token (expired, revoked or invalid).", { status: 401 });
    if ((res.status === 403 || res.status === 429) && (remaining === "0" || retryAfter)) {
      throw new GitHubError("RATE_LIMITED", "GitHub API rate limit reached.", { status: res.status, resetAt: this.lastRate?.resetAt, retryAfter });
    }
    if (res.status === 403) throw new GitHubError("FORBIDDEN", "Token lacks permission for this operation.", { status: 403 });
    if (res.status === 404) throw new GitHubError("NOT_FOUND", "Repository or resource not found (or token cannot see it).", { status: 404 });
    throw new GitHubError("UPSTREAM_ERROR", `GitHub API error (HTTP ${res.status}).`, { status: res.status });
  }

  /** GET with short TTL cache; on failure serve stale data (flagged) instead of breaking the UI. */
  async cachedGet(path) {
    const hit = this.cache.get(path);
    if (hit && Date.now() - hit.at < this.ttlMs) return { data: hit.data, stale: false };
    try {
      const data = await this.request(path);
      this.cache.set(path, { at: Date.now(), data });
      return { data, stale: false };
    } catch (e) {
      if (hit) return { data: hit.data, stale: true, warning: { code: e.code, message: e.message } };
      throw e;
    }
  }

  async repoSummary() {
    const { data, stale, warning } = await this.cachedGet(`/repos/${this.repo}`);
    return {
      stale, warning,
      data: {
        fullName: data.full_name, description: data.description, defaultBranch: data.default_branch,
        private: data.private, stars: data.stargazers_count, openIssues: data.open_issues_count,
        pushedAt: data.pushed_at, htmlUrl: data.html_url,
      },
    };
  }

  async commits(limit = 5) {
    const { data, stale, warning } = await this.cachedGet(`/repos/${this.repo}/commits?per_page=${limit}`);
    return {
      stale, warning,
      data: data.map((c) => ({ sha: c.sha.slice(0, 7), message: c.commit.message.split("\n")[0], author: c.commit.author?.name, date: c.commit.author?.date, url: c.html_url })),
    };
  }

  async releases(limit = 5) {
    const { data, stale, warning } = await this.cachedGet(`/repos/${this.repo}/releases?per_page=${limit}`);
    return { stale, warning, data: data.map((r) => ({ tag: r.tag_name, name: r.name, publishedAt: r.published_at, url: r.html_url })) };
  }

  /** Commit a SANITIZED audit snapshot to reports/snapshots/. Needs Contents:write + explicit opt-in. */
  async pushSnapshot(snapshot) {
    if (!this.enableSnapshotPush) throw new GitHubError("DISABLED", "Snapshot push is disabled (set GITHUB_ENABLE_SNAPSHOT_PUSH=true).");
    const filePath = `reports/snapshots/snapshot-${snapshot.generatedAt.replace(/[:.]/g, "-")}.json`;
    const content = Buffer.from(JSON.stringify(snapshot, null, 2)).toString("base64");
    const res = await this.request(`/repos/${this.repo}/contents/${filePath}`, {
      method: "PUT", requireToken: true,
      body: { message: `chore(audit): swarm snapshot epoch ${snapshot.epoch}`, content },
    });
    return { path: filePath, commitUrl: res?.commit?.html_url };
  }
}

module.exports = { GitHubService, GitHubError, HTTP_FOR };
