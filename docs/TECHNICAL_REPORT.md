## 1. The problem

A UAV swarm needs two things that pull in opposite directions. Drones have to authenticate each other quickly, and the group key has to change whenever a drone is lost or suspected. But the people who run the swarm (an operator, a regulator, a partner fleet) also need a record of who was allowed in and when the key changed, and none of them wants to rely on someone else's database for it.

We split the work along that line. Authentication and key handling stay off-chain, where they are fast and private. The chain holds only what several parties must agree on: which UAVs are members, what state each one is in, and which key epoch is current.

The prototype is a Hardhat project with two main contracts, a Node.js swarm simulator, and a React front end that talks to MetaMask. It is a simulation. There is no radio link and no hardware identity.

## 2. What lives where

We settled the placement before writing any Solidity, because it decides most of the rest.

| Data | Where | Why |
|---|---|---|
| UAV address, swarm id, status, `validUntil`, identity commitment | `UAVRegistry` storage | Every party has to read the same membership and authorization state. The commitment is a hash, so it does not reveal the enrollment secret. |
| Current epoch number, key commitment, commit time | `RekeyEpochManager` storage | A checkpoint anyone can audit. The epoch can only go up by one. |
| Status changes, epoch history, incident reason hashes | Event logs | Cheaper than arrays. An indexer can rebuild the full history. |
| Enrollment secrets, group key, session keys, challenge nonces | Simulator memory | They must stay private, and authentication has to answer faster than a block. |
| Operator signing key | MetaMask | The app never sees a private key or mnemonic. |
| GitHub token | `.env` on the off-chain host | It is not sent to the browser, not returned by the API, and not logged. |
| Telemetry | Not handled | Governance does not need it, and it would be private and expensive on-chain. |

Figure 1 shows the three trust boundaries: the browser and wallet, the off-chain service, and the chain.

[[fig:arch|Figure 1. Components and trust boundaries.]]

## 3. Contracts

There are three contracts, plus a deliberately wasteful copy used only for gas measurement.

`SwarmAccessBase` is abstract. It extends OpenZeppelin's `AccessControl` and `Pausable` and defines three roles. The governor can reinstate or revoke a UAV and can unpause. The gateway registers UAVs, quarantines them, and commits epochs. The pauser can stop all writes, but only the governor can restart them. We wanted a leaked gateway key to be unable to undo a quarantine or lift a pause, so those powers sit on a different role.

`UAVRegistry` and `RekeyEpochManager` both inherit from it, so the role and pause rules are written once. The manager does not inherit from the registry. It holds the registry's address as an `immutable` and makes read-only calls to it, because the manager needs to ask "is this caller an active member?" and has no reason to be a registry itself.

[[fig:inherit|Figure 2. Inheritance and the one cross-contract dependency.]]

**Registry.** A UAV moves through `None → Active ⇄ Quarantined`, and either of the last two can go to `Revoked`, which is final. A UAV counts as authorized only while it is `Active` and `block.timestamp <= validUntil`. The boundary is inclusive on purpose: a digest submitted in the block stamped exactly `validUntil` is accepted, and one second later it is not. Reinstating a quarantined UAV whose validity has already run out reverts with `Expired`. A swarm holds at most 32 non-revoked members.

**Epoch manager.** `commitRekeyEpoch(swarm, epoch, commitment)` accepts only `current + 1`. A replay, a skipped number, or a rollback reverts with `NonSequentialEpoch`. It also rejects a zero commitment, a commitment equal to the current one, and a swarm with no active members. `submitAuthDigest` lets an authorized UAV publish a digest for the current epoch. It checks the registry, the swarm id, the epoch, and that the digest differs from that UAV's last one.

Our first version had the swarm vote on every rekey, with a quorum of active members. We dropped it for the simpler gateway-commit model. That makes the gateway more powerful than it was, and we list the consequence in section 9.

## 4. The simulator

The simulator runs five UAVs against a local Hardhat node. Their wallets are unlocked dev accounts 3 to 7, and the gateway is account 1, so the code never touches a private key.

Mutual authentication is an HMAC challenge-response over a secret shared at enrollment. Each side sends a random nonce and proves it knows the secret. A UAV marked as compromised answers with a random secret instead of the real one, so it fails. Every 5 seconds the gateway re-authenticates each active UAV. A failure triggers `quarantineUAV` on-chain and then a rekey.

A rekey works like this:

1. The gateway generates a fresh group key in memory.
2. It commits `keccak256(groupKey ‖ epoch)` through `commitRekeyEpoch`.
3. It reads the commitment back from the chain and checks it against its own key.
4. It derives one session key per active UAV with HKDF-SHA256. Quarantined and revoked UAVs get none.
5. Each active UAV submits `HMAC(sessionKey, "auth" ‖ epoch)` as its digest.

[[fig:flow|Figure 3. Authentication and rekey flow, including the compromise path.]]

The simulator also listens for `UAVStatusChanged` and `EpochCommitted`, and shows them in the live event log. Its HTTP API has `/status`, `/sim/bootstrap`, `/sim/rekey`, `/sim/compromise` and `/sim/clear-compromise`.

**A bug we hit.** In the first version, key derivation ran inside the `EpochCommitted` event handler. ethers delivers events by polling, so when two rekeys followed each other quickly (enroll, then compromise), the first epoch's event arrived after the second key had replaced the pending one. The log showed `CommitmentMismatch`, and epoch 1 never got its session keys. We moved derivation to run right after the commit transaction confirms, reading the commitment from the contract. The listener now only logs. After the change, the same run produced no mismatches and 9 accepted digests.

## 5. The front end

The React app connects through MetaMask and switches to, or adds, the local chain. It reads the connected account's roles from the contracts and disables the buttons that account could not use. Contract rules still apply when a button is enabled by mistake. The operator can register a UAV with a validity period, quarantine, reinstate, and revoke, commit the next epoch from a bytes32 commitment, and pause or unpause. Every transaction appears in a feed as pending, then confirmed with block and gas, or reverted with the decoded error name. A separate panel shows the simulator's live status, the UAV table, and the event log, and polls every 3 seconds.

A GitHub panel shows repository details and recent commits, fetched by the off-chain service. Failures such as a missing token, an invalid token, or a rate limit are shown as typed messages. The snapshot push, which commits a sanitized status file to the repository, is off by default.

## 6. Gas evaluation

**6.1 Method.** We kept the first, plain implementation as `source-code/contracts/baseline/NaiveSwarm.sol` and measured it first. It uses revert strings, one `uint256` mapping per field, and arrays that grow with every registration, quarantine, and epoch. Then we optimized the real contracts and ran both through one script (`npm run gas`). Both variants use the same signers, the same five UAVs in swarm 1, the same commitments, a 30-day validity, fresh storage slots, Solidity 0.8.24 with the optimizer at 200 runs, and Hardhat's in-process network. Both inherit the same `SwarmAccessBase`, so role and pause checks cost the same in each. The numbers are `gasUsed` from the transaction receipts.

**6.2 Results.**

| Operation | Baseline gas | Optimized gas | Change | Trade-offs |
|---|---:|---:|---:|---|
| `registerUAV` | 205,256 | 121,754 | -40.68% | Two-slot packed record and no list push. Readability: narrower integer types. Storage: the member list exists only in events, so an indexer is needed. Security: same checks. |
| `commitRekeyEpoch` | 231,885 | 79,375 | -65.77% | Packed epoch state and event-only history. Storage stays constant per swarm. History needs logs and other contracts cannot read it. The sequential-epoch check stays. |
| `quarantineUAV` | 128,454 | 39,996 | -68.86% | A status event replaces the incident array write. The reason hash can be read only from logs. The lifecycle check stays. |

**6.3 The four changes.**

- **Packed structs.** A UAV record fits in two slots (commitment, then `validUntil`, swarm id and status together). The baseline used four. The epoch record packs the same way.
- **Events instead of history arrays.** The baseline appended to a global UAV list, an incident list, and an epoch history. The optimized contracts emit events. Each appended record writes several new storage slots, so we expect this change to be the largest share of the saving. We did not measure the four changes separately.
- **Custom errors.** They shrink the bytecode and give the front end an error name to show. They do not make successful calls cheaper.
- **One call for membership.** `memberInfo` returns the authorization flag and the swarm id together, so the manager makes one external call instead of two.

**6.4 What it costs.** The full member list and the history exist only in event logs, so something has to index them, and other contracts cannot read them. The packed fields have fixed limits, such as the 32-member cap. These are first-write costs. A later write to a slot that is already non-zero would show smaller savings.

## 7. Security: threat model

The contracts guard swarm membership, the epoch sequence, and which devices may publish digests. Everything secret is kept off-chain. Availability is best effort: the emergency pause halts writes on purpose, and the simulator and the RPC node are single-process demo dependencies.

**7.1 Assets.**

| Asset | What it needs | Where it is |
|---|---|---|
| UAV status, swarm membership, validity | Integrity, availability | `UAVRegistry` storage |
| Epoch number and key commitment | Integrity, monotonic order | `RekeyEpochManager` storage and events |
| Enrollment secrets, group key, session keys | Confidentiality, integrity | Simulator memory only |
| Governor, gateway, and pauser authority | Integrity | Role mappings and the operator wallets |
| Audit trail (status changes, epoch commits, reasons) | Integrity, retrievability | Event logs, possibly an external indexer |
| Authentication digests | Replay resistance, membership gating | Manager mapping and event log |

**7.2 Actors.**

- **Governor:** trusted human account. Reinstates or revokes UAVs and unpauses.
- **Gateway:** the off-chain service account. Registers and quarantines UAVs and commits the next epoch.
- **Pauser:** emergency role that can pause writes.
- **Active UAV:** submits a digest for its own swarm and the current epoch.
- **Outsider, expired, quarantined, or revoked UAV:** untrusted callers who must not gain authorization by calling directly.
- **Compromised gateway or cloned UAV:** an attacker with a leaked gateway key or an impersonating node. The contracts limit what the gateway can do, and the simulated mutual authentication catches a node with the wrong secret.
- **RPC, wallet, and indexer operators:** infrastructure we depend on. The chain checks signed calls, but a compromised front end or API can mislead users or hold back data.

**7.3 Trust boundaries.**

1. Wallet and browser to chain. MetaMask signs the call, and the contracts enforce roles and transitions whatever the page shows.
2. Simulator and API to chain. The gateway is trusted to authenticate UAVs and propose epochs, and its on-chain power is limited by roles. The HTTP controls are demo endpoints with no authentication.
3. Manager to registry. The registry address is fixed at deployment and assumed correct. The manager only makes read calls, with no ETH transfers.
4. Chain to the off-chain secret store. Commitments and statuses are public. Secrets stay in simulator memory, and a compromise of that process exposes them.
5. Events to indexer and UI. Logs are the only record of history that is not kept in mappings. An indexer can be down or incomplete, so important history should be checked against chain logs.

**7.4 Threats and mitigations.**

| ID | Threat | Mitigation | Evidence |
|---|---|---|---|
| T1 | Outsider registers, quarantines, reinstates, revokes, or commits an epoch | Role-gated functions in `SwarmAccessBase`; epoch commits need the gateway role | Unauthorized-caller tests on both contracts |
| T2 | Gateway takes over governance or lifts a pause | Gateway cannot reinstate, revoke, or unpause; governor and pauser are separate | Privilege-separation test |
| T3 | Quarantined, revoked, expired, or other-swarm UAV submits a digest | `memberInfo` checks Active and inclusive validity; the manager checks swarm and epoch | Misuse tests and the `validUntil` boundary test |
| T4 | Epoch replay, rollback, or skip | New epoch must equal current + 1; zero and unchanged commitments rejected | Replay, rollback, gap, and same-commitment tests |
| T5 | Digest replay | The last digest per swarm and sender is stored; an identical one is rejected | Digest replay test |
| T6 | Duplicate identity or illegal lifecycle step | A registered address cannot register again; explicit transition rules; revocation is final | Duplicate-registration and revoked-UAV tests |
| T7 | Swarm capacity or counter abuse | At most 32 non-revoked members; counters change only through checked transitions | Capacity test and the revocation-frees-a-slot test |
| T8 | Pause or unpause by the wrong party | Pauser can pause, only the governor can unpause, `whenNotPaused` gates writes | Pause and unauthorized-action tests |
| T9 | Secrets reaching the chain, the API, or GitHub | Only commitments and digests go on-chain; snapshots pass an allowlist and a pattern filter; no key is read by the app | Sanitizer and GitHub tests |
| T10 | Compromised gateway commits an attacker's commitment | The contract enforces order and active membership but does not prove members received the key. Restrict the gateway key and watch the logs | Open limitation: no quorum in this version |
| T11 | Lost or incomplete event history | Transitions emit indexed events; history can be rebuilt from chain logs | Event assertions in the registration, quarantine, and epoch tests |
| T12 | Wrong or malicious dependency | Registry address is immutable and non-zero; no value transfers, so no reentrancy exposure | Constructor zero-address test |

## 8. Testing

`npm test` runs 37 tests.

| Suite | Tests | Covers |
|---|---:|---|
| `UAVRegistry` | 14 | Lifecycle, counters, duplicate registration, revoked UAV cannot return, expired reinstatement, the 32-member cap, unauthorized callers, pause |
| `RekeyEpochManager` | 13 | Sequential epochs, digests, `validUntil` boundary, epoch replay and skips, quarantined and revoked callers, pause |
| GitHub service | 7 | Missing and invalid token, rate limit, network failure, stale cache, token handling |
| Snapshot sanitizer | 2 | Unlisted fields dropped, token patterns rejected |
| Gas regression | 1 | Each optimized operation stays cheaper than the baseline |

We also ran the whole stack by hand: a local node, the contracts, the simulator, enrollment, a simulated compromise, and a rekey. The front end builds against the current ABI. We have not driven it through MetaMask in a browser yet.

## 9. Known limitations

- **The gateway is trusted more than before.** It can commit any commitment as the next epoch as long as one member is active. The contracts do not check that members actually received a key. A production design would need a multisig gateway or member quorum.
- **Authentication is simulated.** The HMAC exchange runs inside one process. It does not model packet loss, timing, secure boot, or a captured drone.
- **Keys vanish on restart.** The simulator keeps them in memory only, with no durable storage or authenticated distribution.
- **The simulator API has no authentication.** It is meant for the loopback interface only.
- **History needs an indexer.** Epoch and status history are in logs, not in arrays.
- **Dev accounts.** The demo uses unlocked Hardhat accounts, which must not be used on a public network.
- **No audit.** The contracts have had no formal verification or outside review.

## 10. Who did what, and what we reused

The team is Muhammad Shahzaib and Lutfaan Shahzad. Each of us owns one contract with its tests, and we split the simulator, front end, and report evenly. We review each other's contracts and run `npm test` and `npm run gas` before the demo.

| Workstream | Muhammad Shahzaib | Lutfaan Shahzad |
|---|---|---|
| Design and threat model | Lifecycle, roles, trust boundaries, gas baseline design | Epoch and authentication flow, abuse cases, secret boundaries |
| Contracts | `SwarmAccessBase`, `UAVRegistry`, storage packing, lifecycle events | `RekeyEpochManager`, epoch sequencing, digest checks, registry integration |
| Tests and gas | `UAVRegistry.test.js`, baseline contracts, registration and quarantine measurements | `RekeyEpochManager.test.js`, digest and epoch misuse cases, manager measurement |
| Simulator | Five-node setup, HMAC authentication, local secret handling | Event listener, epoch key derivation, quarantine and rekey API |
| Front end | Wallet connection, role display, register and lifecycle controls | Epoch commit, transaction feed, live simulator view |
| Report and demo | Architecture figures, gas method and results | Security model, tests, attribution, limitations |

**Third-party code.** OpenZeppelin Contracts v5 provides `AccessControl` and `Pausable`. Hardhat and its toolbox provide the build, test, and local node. ethers.js, React, Vite, and dotenv are used as libraries. None of it is our work, and we did not copy or modify any of it. The role design, the contract logic, the baseline contracts, the tests, the simulator, the API, the front end, the figures, and this text are ours.
