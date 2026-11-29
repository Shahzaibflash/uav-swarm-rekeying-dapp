# UAVRegistry and RekeyEpochManager threat model

## Scope and security objectives

Protect swarm membership integrity, enforce monotonic epoch governance, prevent unauthorized/revoked devices from submitting current-epoch auth digests, and keep all operational secrets off-chain. Availability is best-effort: emergency pause intentionally halts writes, while the simulator and RPC are single-process demo dependencies.

## Assets

| Asset | Security need | Location |
|---|---|---|
| UAV status, swarm membership, validity | Integrity and availability | `UAVRegistry` storage |
| Epoch number and key commitment | Integrity, monotonicity | `RekeyEpochManager` storage and events |
| Enrollment secret, group key, session keys | Confidentiality and integrity | Simulator memory only |
| Role authority (governor, gateway, pauser) | Integrity | AccessControl role mappings; operator wallet |
| Audit trail (status transitions, epoch commits, reasons) | Integrity and retrievability | EVM event logs; external indexer may be needed |
| Authentication digests | Replay resistance and membership gating | Manager mapping and event log |

## Actors

- **Governor:** trusted human governance account; can reinstate/revoke UAVs and unpause.
- **Gateway:** off-chain service account; can register/quarantine UAVs and commit the next epoch.
- **Pauser:** emergency response role; can pause contract writes.
- **Active UAV:** submits an auth digest for its own current swarm and epoch.
- **Outsider / expired / quarantined / revoked UAV:** untrusted callers; must not gain authorization by calling directly.
- **Compromised gateway or cloned UAV:** adversary with a leaked gateway key or an impersonating node; the contract limits gateway powers, while simulated mutual authentication detects a node with mismatched secret.
- **RPC, wallet, and event indexer operators:** infrastructure dependencies. The chain verifies signed calls, but a compromised frontend/API can mislead users or withhold data.

## Trust boundaries

1. **Wallet/browser ↔ chain:** MetaMask signs calls. Role checks and state transitions are enforced by contracts, independent of frontend button disabling.
2. **Simulator/API ↔ chain:** gateway is trusted to perform authentication and propose the next epoch; contract roles constrain its on-chain authority. HTTP controls are local demo endpoints and are not production-authenticated.
3. **Manager ↔ registry:** immutable registry reference is assumed correct at deployment. Manager uses read-only registry calls for member authorization/count; no arbitrary external calls or ETH transfers occur.
4. **Chain ↔ off-chain secret store:** commitments and status data are public; HMAC secrets and derived keys remain only in simulator memory. A process compromise exposes them.
5. **Contract events ↔ indexer/UI:** logs are the historical record for events not retained in mappings. Indexers can be unavailable or incomplete; verify critical history from chain logs.

## Threats and mitigations

| ID | Threat | Mitigation | Automated evidence |
|---|---|---|---|
| T1 | Outsider registers/quarantines/reinstates/revokes or commits epoch | Role-gated entry points in shared `SwarmAccessBase`; manager commit requires `GATEWAY_ROLE` | `UAVRegistry` unauthorized tests; manager unauthorized commit test |
| T2 | Gateway escalates to governance or bypasses emergency pause policy | Gateway cannot reinstate, revoke, or unpause; governor and pauser are distinct permissions | Compromised gateway privilege-separation test |
| T3 | Quarantined, revoked, expired, or foreign-swarm UAV submits a digest | `memberInfo` checks Active and inclusive validity; manager verifies swarm and current epoch | Manager misuse tests; exact-validUntil and one-second-expired test |
| T4 | Epoch replay, rollback, or skipped epoch | Commit must equal current epoch + 1; zero/same commitments rejected | Replay, rollback, gap, and same-commitment tests |
| T5 | Auth digest replay | Last digest stored per swarm and sender; identical digest rejected | Digest replay test |
| T6 | Duplicate identity or invalid lifecycle transition | Non-None addresses cannot register again; explicit Active/Quarantined/Revoked transition rules; revocation terminal | Duplicate registration and revoked cannot reinstate/re-register tests |
| T7 | Swarm capacity / counter manipulation | Maximum 32 non-revoked members; checked state transition and bounded updates | Capacity and revocation-frees-slot test |
| T8 | Emergency response unavailable or unauthorized pause/unpause | PAUSER may pause; only GOVERNOR may unpause; `whenNotPaused` gates writes | Pause behavior and unauthorized action tests |
| T9 | Secret leakage through chain/API | Only identity/key commitments and auth digests are on-chain; secrets live in simulator memory; sanitizer allowlists snapshot fields; no private keys read by app | Sanitizer/GitHub tests; manual design constraint |
| T10 | Compromised gateway commits attacker-chosen epoch commitment | The contract enforces sequence and active membership but does not prove off-chain key distribution or quorum; operationally restrict gateway key and monitor event logs | Limitation: no cryptographic quorum in this implementation |
| T11 | Event/indexer loss hides history | Important transitions emit indexed events; reconstruct from canonical chain logs and independently validate block hashes | Event assertions in registration, quarantine, and epoch tests |
| T12 | Malicious or broken contract dependency | Registry reference is immutable and nonzero; deployment must verify addresses and code; no reentrancy-sensitive value transfer | Constructor zero-address test; deployment process remains trusted |

## Test summary

`npm test` currently passes 37 Hardhat tests. The contract suites cover normal registration, epoch commit, auth-digest submission, quarantine/reinstate/revoke; exact validity boundary and expired behavior; duplicate and terminal revocation; unauthorized privileged/pause calls; quarantined/revoked callers; and replay/non-sequential epochs. Other tests cover gas comparisons and GitHub error/snapshot sanitization.

## Known limitations

- This manager is sequential-epoch governance, **not** quorum voting. The gateway can commit a next epoch if the swarm has an active member. A production design should consider multisig or on-chain member quorum before accepting a commitment.
- The HMAC challenge-response is an in-process simulation, not a radio protocol or hardware-backed identity. It does not model packet loss, timing, secure boot, or physical capture robustly.
- The demo uses an unlocked local Hardhat node and fixed signer indexes. Never use local development accounts on a public network.
- The local simulator HTTP API has no authentication and is intended only for loopback demonstration.
- Keys are memory-only and disappear on restart; durable secure key management and authenticated distribution are out of scope.
- Event-only history needs a reliable indexer for convenient queries. State remains in contract storage, but prior reason hashes and epoch history are not enumerated by an on-chain array.
- No formal verification or independent security audit has been performed.
