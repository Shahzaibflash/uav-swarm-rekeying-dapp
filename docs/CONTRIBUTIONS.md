# Two-member contribution matrix (draft)

The allocation below is balanced by workstream and intentionally uses placeholders. Replace names and evidence with the two students' actual names and commit/demo evidence; do not present this draft as proof of historical authorship.

| Workstream | Member A (~50%) | Member B (~50%) | Shared evidence / defense |
|---|---|---|---|
| Design and threat model | Lifecycle, roles, trust boundaries, gas baseline design | Epoch/authentication flow, abuse cases, off-chain secret boundaries | Jointly explain why governance/audit is on-chain and fast authentication/keys remain off-chain |
| Contracts | `SwarmAccessBase`, `UAVRegistry`, storage packing and lifecycle events | `RekeyEpochManager`, epoch sequencing, digest checks and registry integration | Review each other's role boundaries and state transitions |
| Tests and gas | `UAVRegistry.test.js`, baseline fixture and registration/quarantine measurements | `RekeyEpochManager.test.js`, digest/epoch misuse cases, manager measurements | `GasOptimization.test.js`; reproduce `npm test` and `npm run gas` |
| Off-chain simulator | Five-node setup, HMAC mutual-auth model, local secret handling | Contract event listener, epoch key derivation, quarantine/rekey HTTP actions | Demo compromise flow and explain simulator limitations |
| Frontend | Wallet connection, role/state display, registration and lifecycle controls | Epoch commit, transaction feedback, live simulator state and status controls | Demonstrate MetaMask signing and explain role failures |
| Report and demo defense | Architecture diagrams, gas method/results, storage trade-offs | Security model, mitigations, tests, attribution and known limitations | Present balanced findings; fill names and evidence before submission |

**Reuse attribution:** OpenZeppelin Contracts v5 supplies `AccessControl` and `Pausable`; Hardhat/toolbox supplies the build/test environment; ethers.js, React, Vite, and dotenv are third-party libraries. They are not original student code. The role taxonomy/pause policy, UAV and epoch contract logic, baseline comparison, tests, simulator, API, frontend behavior, diagrams, and report text are project work. See [ATTRIBUTION.md](ATTRIBUTION.md) for the package-level list.
