# Technical report draft: UAV swarm authentication and rekey governance

## 1. Architecture and data placement

The system uses the EVM contracts as the shared governance and audit layer. A Node.js simulator models challenge-response authentication, keeps secrets in process memory, derives session keys off-chain, and listens for registry and epoch events. The React/Vite app connects an operator's wallet through MetaMask and calls contracts through ethers.js; it also reads simulator state over HTTP.

Blockchain fits membership governance because multiple operators can verify the current UAV lifecycle state and epoch commitment against one tamper-evident record. It is not suitable for challenge-response traffic, private keys, group/session keys, or telemetry: transaction latency and public execution make those both costly and unsafe. Fast authentication and key distribution therefore remain off-chain; only commitments, state transitions, and non-secret authentication digests are recorded on-chain.

| Data | Placement | Reason |
|---|---|---|
| UAV address, swarm id, status, validity, identity commitment | Chain (`UAVRegistry`) | Shared lifecycle and authorization state; commitment does not reveal enrollment secret |
| Current epoch, key commitment, commit timestamp | Chain (`RekeyEpochManager`) | Auditable monotonic governance checkpoint |
| Status/epoch history and incident reason hashes | Event logs | Durable chain audit; indexers can reconstruct history without unbounded contract storage |
| Enrollment secrets, group key, derived session keys, challenges/nonces | Simulator process memory | Confidentiality and low-latency authentication; never sent to the chain or browser |
| Sensor/flight telemetry | Outside this prototype | Not needed for governance; privacy and transaction cost |
| Operator signing key | MetaMask | Local wallet approval; app never reads or stores private keys/mnemonics |
| Optional GitHub token | Off-chain `.env` only | Never sent to Vite/browser or returned by HTTP API |

### System and trust boundaries

```mermaid
flowchart LR
  OP[Operator] -->|review and approve| MM[MetaMask]
  MM -->|signed transaction| RPC[Hardhat / EVM]
  UI[React + Vite + ethers.js] -->|wallet requests| MM
  UI -->|HTTP status and compromise controls| API[Node HTTP API]
  SIM[5-node swarm simulator\nHMAC challenge-response\nkeys in memory] -->|gateway transactions| RPC
  RPC -->|UAVStatusChanged\nEpochCommitted| LISTENER[Event listener]
  LISTENER --> SIM
  RPC --> REG[UAVRegistry]
  RPC --> MGR[RekeyEpochManager]
  MGR -->|immutable view calls\nmemberInfo / activeCount| REG
  subgraph T1[Wallet trust boundary]
    UI
    MM
  end
  subgraph T2[Off-chain trust boundary]
    API
    SIM
    LISTENER
  end
  subgraph T3[Public chain boundary]
    RPC
    REG
    MGR
  end
```

### Inheritance and contract interaction

```mermaid
classDiagram
  class AccessControl
  class Pausable
  class SwarmAccessBase {
    <<abstract>>
    GOVERNOR_ROLE
    GATEWAY_ROLE
    PAUSER_ROLE
    pause()
    unpause()
  }
  class UAVRegistry {
    registerUAV()
    quarantineUAV()
    reinstateUAV()
    revokeUAV()
    memberInfo()
    activeCount()
  }
  class RekeyEpochManager {
    commitRekeyEpoch()
    submitAuthDigest()
    currentEpoch()
  }
  AccessControl <|-- SwarmAccessBase
  Pausable <|-- SwarmAccessBase
  SwarmAccessBase <|-- UAVRegistry
  SwarmAccessBase <|-- RekeyEpochManager
  RekeyEpochManager --> UAVRegistry : immutable registry view calls
```

`SwarmAccessBase` centralizes OpenZeppelin AccessControl/Pausable use and the project role policy. The gateway registers, quarantines, and commits epochs; a governor reinstates or revokes; a pauser can stop writes, and only a governor can resume them. The manager composes the registry through an immutable address and asks it whether an auth-digest caller is an active, unexpired member of the requested swarm.

### Authentication and rekey flow

```mermaid
sequenceDiagram
  participant O as Operator/MetaMask
  participant R as UAVRegistry
  participant S as Off-chain simulator
  participant E as RekeyEpochManager
  O->>R: registerUAV(address, swarm, identity commitment, validUntil)
  S->>S: mutual HMAC challenge-response
  S->>S: generate group key and per-UAV session keys in memory
  S->>E: commit epoch N+1 with hash(key || epoch)
  E-->>S: EpochCommitted event
  S->>S: verify commitment; derive session keys for Active UAVs only
  loop each active authorized UAV
    S->>E: submitAuthDigest(swarm, epoch, HMAC(session key, epoch))
  end
  O->>R: quarantine / reinstate / revoke lifecycle action
  R-->>S: UAVStatusChanged event
  S->>S: update local view and exclude quarantined/revoked UAVs on next rekey
```

## 2. Gas evaluation

The baseline and optimized contracts are run by `npm run gas` with the same signers, five simulated members, swarm 1, commitment values, fresh storage slots, 30-day validity, Solidity 0.8.24, optimizer 200 runs, and Hardhat's in-process network. The script records transaction receipt `gasUsed`; the same operation order is used for both variants. Results are generated in [GAS_REPORT.md](GAS_REPORT.md) and [gas-results.json](gas-results.json).

The baseline deliberately uses separate `uint256` mappings and pushes enumeration/history records into storage arrays. The optimized contracts use a packed UAV struct, packed epoch struct, bounded counters, typed custom errors, and event logs in place of unbounded history arrays. `memberInfo` also returns authorization and swarm id in one registry view call. OpenZeppelin's inherited role/pause checks are shared between variants; project contract behavior and storage layout are original work.

| Operation | Baseline Gas | Optimized Gas | % Change | Trade-offs |
|---|---:|---:|---:|---|
| `registerUAV` | 205,256 | 121,754 | -40.68% | Two-slot packed record and no enumeration-array push. Narrow fields reduce storage; readers need event indexing for full member enumeration. |
| `commitRekeyEpoch` | 231,885 | 79,375 | -65.77% | Packed epoch state and event-only history avoid unbounded storage growth. Historical reads rely on logs/indexing; the sequential-epoch check remains. |
| `quarantineUAV` | 128,454 | 39,996 | -68.86% | Status event replaces the baseline incident-array write. Lower storage growth; the reason hash is retrievable from logs, and lifecycle checks remain. |

Custom errors make revert data compact and typed but may be less readable in older tooling without the ABI. The largest reductions come from avoiding new storage slots and array appends on successful transactions; successful-path gas does not directly benefit from custom errors.

## 3. Threat model, tests, and limitations

See [SECURITY.md](SECURITY.md) for assets, actors, trust boundaries, threats, mitigations, test mapping, and known limitations. Current automated coverage includes 37 Hardhat tests; `npm test` is the reproducible command. Tests include role bypass attempts, pause misuse, lifecycle boundary times, digest rejection for quarantined/revoked/expired members, and epoch replay/non-sequential commits.

## 4. Contributions and attribution

The balanced two-member allocation and third-party attribution are in [CONTRIBUTIONS.md](CONTRIBUTIONS.md) and [ATTRIBUTION.md](ATTRIBUTION.md). Replace Member A/B placeholders with actual names and evidence before submission; allocation is a draft, not a claim of historical authorship.
