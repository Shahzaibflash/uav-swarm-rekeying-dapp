# Multi-UAV Swarm Mutual Authentication & Dynamic Rekeying Governance DApp

Hardhat (Solidity) + off-chain swarm simulator/event listener (Node) + React/Vite/ethers.js/MetaMask frontend, with GitHub API sync.

| Doc | Content |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Diagrams, on/off-chain data map, **GitHub trust boundary & failure handling** |
| [docs/SECURITY.md](docs/SECURITY.md) | Threat model, mitigations, tests, limitations |
| [docs/GAS_EVALUATION.md](docs/GAS_EVALUATION.md) | Baseline vs optimized gas, methodology, trade-offs |
| [docs/ATTRIBUTION.md](docs/ATTRIBUTION.md) | Third-party vs original work |
| [docs/CONTRIBUTIONS.md](docs/CONTRIBUTIONS.md) | 2-member contribution matrix |

## Contracts
* `SwarmAccessBase` (abstract: OpenZeppelin `AccessControl` + `Pausable`, roles Governor/Gateway/Pauser)
* `UAVRegistry is SwarmAccessBase` - UAV lifecycle (None -> Active <-> Quarantined; Active/Quarantined -> Revoked)
* `RekeyEpochManager is SwarmAccessBase` - sequential epoch commitments and authorized auth digests; calls `UAVRegistry` for membership

## Setup (reproducible, local)
```bash
npm install
npm --prefix frontend install
cp .env.example .env        # then edit .env (git-ignored)
npm test                    # 37 automated tests
npm run gas                 # real before/after gas -> docs/GAS_REPORT.md
```

## Run the demo (4 terminals)
```bash
npm run node               # 1. local chain
npm run deploy:local       # 2. deploy + export ABIs/addresses (public data only)
npm run offchain           # 3. simulator + listener + GitHub service on :8787
npm run frontend           # 4. UI on http://localhost:5173
```
In MetaMask add the Hardhat network (RPC `http://127.0.0.1:8545`, chain 31337). The app offers to switch/add it.
The simulator uses unlocked local signers at indexes 3-7; account #0 is Governor/Pauser and #1 is Gateway. The UI never imports or stores development private keys. These accounts are for the local Hardhat chain only and must never be used on a public network.

Suggested demo: (1) *Enroll & authenticate swarm* -> five UAVs register after simulated mutual authentication. (2) Simulator creates a group key in memory, commits epoch 1, derives per-UAV session keys locally, and submits auth digests. (3) *Simulate compromise* on a UAV -> heartbeat authentication fails, the gateway quarantines it, and the swarm rekeys without distributing a session key to that node. (4) Use the operator form to register, quarantine, reinstate, or revoke an address, and commit a next-epoch bytes32 commitment. (5) An unauthorized action shows a revert in the transaction feed. (6) Governor/pauser demonstrates pause and unpause. (7) GitHub panel shows repository/commit data and sanitized snapshot controls.

The epoch manager enforces sequential commits and membership checks; it does not implement quorum voting. The simulator is a local demonstration and its HTTP control routes should not be exposed to an untrusted network.

## GitHub API integration
Set in `.env` (never commit): `GITHUB_TOKEN=<fine-grained PAT>`; repo is `Shahzaibflash/uav-swarm-rekeying-dapp`. The token is read only by `offchain/src/github.js`.
Endpoints: `GET /github/repo|commits|releases`, `POST /github/snapshot` (opt-in via `GITHUB_ENABLE_SNAPSHOT_PUSH=true`, writes a sanitized snapshot to `reports/snapshots/`).
Errors (missing/invalid token, rate limit, forbidden, not found, network) are typed and shown in the UI; see ARCHITECTURE.md.

## Secrets policy
Keys, session keys, seed phrases, telemetry and tokens never go on-chain or into git. `.env` is git-ignored; `.env.example` has no values; `VITE_*` vars hold public config only.
If a token is ever pasted into chat, a ticket or a commit, **revoke it immediately** and create a new one.
