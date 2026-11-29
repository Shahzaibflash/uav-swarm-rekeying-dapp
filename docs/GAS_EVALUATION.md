# Gas evaluation

Run `npm run gas` to deploy the preserved naïve baseline and current contracts in Hardhat and measure receipt `gasUsed` for `registerUAV`, `commitRekeyEpoch`, and `quarantineUAV`. The script uses identical signers, five UAVs, swarm 1, equivalent commitment inputs, first-use storage, validity at now + 30 days, Solidity 0.8.24, optimizer 200 runs, and the same operation order. Current generated output is in [GAS_REPORT.md](GAS_REPORT.md) and [gas-results.json](gas-results.json).

The baseline and optimized versions share OpenZeppelin-based role/pause inheritance, so that cost is held constant. The baseline is a deliberately storage-heavy implementation; it is for controlled comparison, not deployment. The measurement reflects first-write storage costs and is not a universal estimate for later warm or nonzero-to-nonzero writes.

Optimizations represented in the current contracts:

1. **Packed storage structs:** UAV identity commitment, validity, swarm id, and status fit into two slots; epoch state packs epoch and timestamp alongside the commitment. Narrow integer fields reduce storage, with explicit limits and lifecycle bounds.
2. **Events instead of unbounded history arrays:** lifecycle and epoch history is emitted in logs instead of pushing every record into permanent storage. This reduces write cost and state growth; event history needs off-chain indexing and cannot be queried by another contract as an array.
3. **Custom errors:** typed errors replace revert strings, reducing deployed bytecode and revert-data cost. Some older tooling may display selectors unless it has the ABI.
4. **Consolidated registry view:** `memberInfo()` returns authorization and swarm id together for manager checks. It reduces duplicate external-call overhead without changing the authorization rule.

See the row-by-row trade-offs in [GAS_REPORT.md](GAS_REPORT.md). Security checks (role, pause, sequential epoch, state-machine, and authorization) remain in place.
