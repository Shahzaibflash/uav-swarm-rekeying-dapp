import { useCallback, useEffect, useState } from "react";
import { ethers } from "ethers";
import { connectWallet, loadRoles, reasonOf, STATUS, SWARM_ID, deploymentInfo } from "./lib/chain";
import { api } from "./lib/api";
import { useTx } from "./lib/useTx";

const short = (a) => (a ? `${a.slice(0, 6)}…${a.slice(-4)}` : "");

function Pill({ v }) { return <span className={`pill ${v}`}>{v}</span>; }

function TxFeed({ txs }) {
  return (
    <section className="card" aria-live="polite">
      <h2>Transactions</h2>
      {txs.length === 0 && <p className="muted">No transactions yet.</p>}
      <ul className="log">
        {txs.map((t) => (
          <li key={t.id}>
            <div className="row"><Pill v={t.state} /><strong>{t.label}</strong><span className="muted">{t.at}</span></div>
            {t.hash && <div className="mono muted">{t.hash}</div>}
            {t.state === "confirmed" && <div className="muted">block {t.block} · gas {t.gas}</div>}
            {t.state === "reverted" && <div style={{ color: "var(--bad)" }}>Reverted: {t.error}</div>}
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function App() {
  const [w, setW] = useState(null); // wallet {account, registry, manager,...}
  const [roles, setRoles] = useState(null);
  const [live, setLive] = useState(null);
  const [offErr, setOffErr] = useState(null);
  const [gh, setGh] = useState({});
  const [err, setErr] = useState(null);
  const [target, setTarget] = useState("");
  const [validDays, setValidDays] = useState("30");
  const [epochCommitment, setEpochCommitment] = useState("");
  const { txs, run } = useTx();

  const connect = async () => {
    setErr(null);
    try {
      const c = await connectWallet();
      setW(c);
      setRoles(await loadRoles(c));
    } catch (e) { setErr(reasonOf(e)); }
  };

  const refresh = useCallback(async () => {
    const r = await api("/status");
    if (!r.ok) { setOffErr(r.error); setLive(null); } else if (r.data.ready === false) { setOffErr({ code: "NOT_READY", message: r.data.error }); setLive(null); } else { setOffErr(null); setLive(r.data); }
    if (w) setRoles(await loadRoles(w).catch(() => null));
  }, [w]);

  useEffect(() => { refresh(); const t = setInterval(refresh, 3000); return () => clearInterval(t); }, [refresh]);

  useEffect(() => {
    if (!window.ethereum) return;
    const reload = () => window.location.reload();
    window.ethereum.on?.("accountsChanged", reload);
    window.ethereum.on?.("chainChanged", reload);
    return () => { window.ethereum.removeListener?.("accountsChanged", reload); window.ethereum.removeListener?.("chainChanged", reload); };
  }, []);

  const loadGh = async () => {
    const [repo, commits, releases] = await Promise.all([api("/github/repo"), api("/github/commits"), api("/github/releases")]);
    setGh({ repo, commits, releases });
  };
  useEffect(() => { loadGh(); }, []);

  const tx = (label, fn) => run(label, fn).then(refresh);
  const validTarget = ethers.isAddress(target);
  const addr = target;

  return (
    <main>
      <header>
        <div>
          <h1>UAV Swarm Rekeying Governance</h1>
          <span className="muted">Registry {short(deploymentInfo.UAVRegistry)} · Manager {short(deploymentInfo.RekeyEpochManager)} · chain {deploymentInfo.chainId}</span>
        </div>
        <div className="row">
          {w ? <span className="pill Active">{short(w.account)}</span> : <button onClick={connect}>Connect MetaMask</button>}
        </div>
      </header>

      {err && <div className="banner bad" role="alert">{err}</div>}
      {roles?.paused && <div className="banner bad" role="alert">Emergency pause is ACTIVE: state-changing calls will revert.</div>}

      {w && roles && (
        <section className="card">
          <h2>Your role</h2>
          <div className="row">
            {roles.governor && <Pill v="Active" />}{roles.governor && <span>Governor</span>}
            {roles.gateway && <><Pill v="Active" /><span>Gateway</span></>}
            {roles.pauser && <><Pill v="Active" /><span>Pauser</span></>}
            {roles.uavStatus > 0 && <><Pill v={STATUS[roles.uavStatus]} /><span>UAV in swarm {roles.uavSwarm}</span></>}
            {!roles.governor && !roles.gateway && !roles.pauser && roles.uavStatus === 0 && <span className="muted">Observer (no privileges). Actions below are disabled.</span>}
          </div>
        </section>
      )}

      <div className="grid">
        <section className="card">
          <h2>Live swarm status <span className="muted">(off-chain service + chain)</span></h2>
          {offErr && <div className="banner" role="alert">{offErr.message}</div>}
          {live && (
            <>
              <div className="row"><strong>Epoch {live.epoch.epoch}</strong><span className="muted">block {live.chain.block} · active {live.activeCount}</span></div>
              <div className="mono muted">commitment {live.epoch.keyCommitment}</div>
              <p className="muted">Epoch history is available from contract events.</p>
              <div className="row">
                <button className="secondary" onClick={() => api("/sim/bootstrap", "POST").then(refresh)}>Enroll &amp; authenticate swarm</button>
                <button className="secondary" onClick={() => api("/sim/rekey", "POST").then(refresh)}>Simulate rekey</button>
              </div>
            </>
          )}
        </section>

        <section className="card">
          <h2>Actions</h2>
          <div className="row" style={{ marginBottom: 8 }}>
            <input aria-label="UAV address" placeholder="UAV address 0x…" value={target} onChange={(e) => setTarget(e.target.value.trim())} style={{ flex: 1 }} />
            <input aria-label="Validity days" type="number" min="1" value={validDays} onChange={(e) => setValidDays(e.target.value)} style={{ width: 110 }} />
          </div>
          <div className="row">
            <button disabled={!w || !roles?.gateway || !validTarget || Number(validDays) < 1} title="Gateway only"
              onClick={() => tx("registerUAV", () => w.registry.registerUAV(addr, SWARM_ID, ethers.keccak256(ethers.toUtf8Bytes("id:" + addr)), Math.floor(Date.now() / 1000) + Number(validDays) * 86400))}>Register</button>
            <button className="danger" disabled={!w || !roles?.gateway || !validTarget} onClick={() => tx("quarantineUAV", () => w.registry.quarantineUAV(addr, ethers.keccak256(ethers.toUtf8Bytes("operator quarantine"))))}>Quarantine</button>
            <button disabled={!w || !roles?.governor || !validTarget} onClick={() => tx("reinstateUAV", () => w.registry.reinstateUAV(addr))}>Reinstate</button>
            <button className="danger" disabled={!w || !roles?.governor || !validTarget} onClick={() => tx("revokeUAV", () => w.registry.revokeUAV(addr, ethers.keccak256(ethers.toUtf8Bytes("operator revocation"))))}>Revoke</button>
          </div>
          <hr style={{ borderColor: "var(--line)" }} />
          <div className="row" style={{ marginBottom: 8 }}>
            <input aria-label="Epoch commitment" placeholder="Key commitment 0x… (bytes32)" value={epochCommitment} onChange={(e) => setEpochCommitment(e.target.value.trim())} style={{ flex: 1 }} />
            <button disabled={!w || !roles?.gateway || !/^0x[0-9a-fA-F]{64}$/.test(epochCommitment)} onClick={async () => {
              const current = await w.manager.currentEpoch(SWARM_ID);
              await tx("commitRekeyEpoch", () => w.manager.commitRekeyEpoch(SWARM_ID, current + 1n, epochCommitment));
            }}>Commit next epoch</button>
          </div>
          <div className="row">
            <button className="danger" disabled={!w || !roles?.pauser} title="Pauser role" onClick={async () => { await tx("pause registry", () => w.registry.pause()); await tx("pause manager", () => w.manager.pause()); }}>Emergency pause</button>
            <button disabled={!w || !roles?.governor} title="Governor role" onClick={async () => { await tx("unpause registry", () => w.registry.unpause()); await tx("unpause manager", () => w.manager.unpause()); }}>Unpause</button>
          </div>
          {!w && <p className="muted">Connect a wallet to enable role-based actions.</p>}
        </section>
      </div>

      {live && (
        <section className="card scroll">
          <h2>UAVs</h2>
          <table>
            <thead><tr><th>Address</th><th>On-chain status</th><th>Mutual auth</th><th>Session epoch</th><th></th></tr></thead>
            <tbody>
              {live.uavs.map((u) => (
                <tr key={u.address}>
                  <td className="mono">{u.address}</td>
                  <td><Pill v={u.status} /></td>
                  <td>{u.authOk === null ? <span className="muted">—</span> : u.authOk ? <Pill v="confirmed" /> : <Pill v="reverted" />}</td>
                  <td>{u.sessionEpoch}</td>
                  <td><button className="secondary" onClick={() => api(u.compromised ? "/sim/clear-compromise" : "/sim/compromise", "POST", { address: u.address }).then(refresh)}>{u.compromised ? "Clear compromise" : "Simulate compromise"}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <div className="grid">
        <TxFeed txs={txs} />
        <section className="card">
          <h2>Off-chain event log</h2>
          <ul className="log">
            {(live?.events || []).map((e, i) => (
              <li key={i}><strong>{e.name}</strong> <span className="muted">{e.detail}</span></li>
            ))}
            {!live && <li className="muted">Waiting for off-chain service…</li>}
          </ul>
        </section>
      </div>

      <section className="card">
        <h2>GitHub sync <span className="muted">(via off-chain service; token never reaches the browser)</span></h2>
        {["repo", "commits", "releases"].map((k) => gh[k] && !gh[k].ok && (
          <div key={k} className="banner" role="alert">{k}: {gh[k].error.code} — {gh[k].error.message}{gh[k].error.resetAt ? ` (resets ${gh[k].error.resetAt})` : ""}</div>
        ))}
        {gh.repo?.ok && (
          <p>
            <a href={gh.repo.data.data.htmlUrl} target="_blank" rel="noreferrer">{gh.repo.data.data.fullName}</a>{" "}
            <span className="muted">branch {gh.repo.data.data.defaultBranch} · pushed {gh.repo.data.data.pushedAt}</span>
            {gh.repo.data.stale && <> <Pill v="Suspended" /> <span className="muted">stale (GitHub unavailable)</span></>}
          </p>
        )}
        {gh.commits?.ok && <ul className="log">{gh.commits.data.data.map((c) => <li key={c.sha}><span className="mono">{c.sha}</span> {c.message} <span className="muted">— {c.author}</span></li>)}</ul>}
        {gh.releases?.ok && gh.releases.data.data.length === 0 && <p className="muted">No releases yet.</p>}
        <div className="row" style={{ marginTop: 8 }}>
          <button className="secondary" onClick={loadGh}>Refresh</button>
          <button className="secondary" onClick={async () => { const r = await api("/github/snapshot", "POST"); setGh((g) => ({ ...g, snap: r })); }}>Push sanitized audit snapshot</button>
          {gh.snap && (gh.snap.ok ? <span style={{ color: "var(--ok)" }}>Saved {gh.snap.data.path}</span> : <span style={{ color: "var(--bad)" }}>{gh.snap.error.code}: {gh.snap.error.message}</span>)}
        </div>
      </section>
    </main>
  );
}
