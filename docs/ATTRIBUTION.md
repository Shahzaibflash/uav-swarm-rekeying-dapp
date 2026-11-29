# Attribution: third-party vs original work

## Third-party (not our work)
| Library | Use | License |
|---|---|---|
| OpenZeppelin Contracts v5 (`AccessControl`, `Pausable`) | Inherited by `SwarmAccessBase` | MIT |
| Hardhat + `@nomicfoundation/hardhat-toolbox` (ethers, chai matchers, network-helpers, gas reporter) | Build, test, local node | MIT |
| ethers.js v6 | Off-chain service + frontend | MIT |
| React 18, Vite 5, `@vitejs/plugin-react` | Frontend | MIT |
| dotenv | Env loading | BSD-2-Clause |
| GitHub REST API | Repo sync (called with Node's built-in `fetch`; no GitHub SDK) | n/a |

No OpenZeppelin code is copied or modified; it is imported from `node_modules`.

## Original project work
* `contracts/SwarmAccessBase.sol` (role taxonomy, pause policy), `UAVRegistry.sol`, `RekeyEpochManager.sol`, `contracts/baseline/NaiveSwarm.sol`
* `test/**`, `scripts/**` (deploy, ABI export, gas benchmark)
* `offchain/src/**` (simulator, mutual-auth model, listener, GitHub client, sanitizer, HTTP API)
* `frontend/src/**` (wallet flow, role views, tx feedback, live status, GitHub panel)
* `docs/**`

AI assistance: the code skeleton was drafted with an AI coding assistant and reviewed, run and adapted by the team; every member must be able to explain the parts they own (see CONTRIBUTIONS.md).
