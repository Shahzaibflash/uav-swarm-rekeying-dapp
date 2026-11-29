// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SwarmAccessBase} from "./SwarmAccessBase.sol";

/// @title UAVRegistry
/// @notice On-chain identity + lifecycle of every UAV in a swarm.
/// @dev Only a 32-byte identity *commitment* is stored; keys/secrets/telemetry never touch the chain.
///
///      Lifecycle:  None -> Active <-> Quarantined ;  Active|Quarantined -> Revoked (terminal)
///      A UAV is *authorized* iff Active and block.timestamp <= validUntil (inclusive).
///
///      Gas design (measured in docs/GAS_REPORT.md):
///        1. UAV struct packs into 2 slots (commitment | validUntil, swarmId, status)
///        2. history is emitted as events (UAVRegistered / UAVStatusChanged), not stored in arrays
///        3. custom errors instead of revert strings
contract UAVRegistry is SwarmAccessBase {
    enum Status { None, Active, Quarantined, Revoked }

    struct UAV {
        bytes32 identityCommitment;
        uint64 validUntil;
        uint32 swarmId;
        Status status;
    }

    uint32 public constant MAX_SWARM_SIZE = 32;

    mapping(address => UAV) private _uavs;
    mapping(uint32 => uint32) public swarmMemberCount; // non-revoked members
    mapping(uint32 => uint32) public activeCount; // Active members

    error AlreadyRegistered(address uav);
    error UnknownUAV(address uav);
    error InvalidTransition(Status from, Status to);
    error SwarmFull(uint32 swarmId);
    error ZeroCommitment();
    error InvalidValidity(uint64 validUntil);
    error Expired(uint64 validUntil);

    event UAVRegistered(address indexed uav, uint32 indexed swarmId, bytes32 identityCommitment, uint64 validUntil);
    event UAVStatusChanged(address indexed uav, uint32 indexed swarmId, Status from, Status to, bytes32 reason);

    constructor(address admin) SwarmAccessBase(admin) {}

    // ---------------------------------------------------------------- writes

    /// Operator/gateway enrols a UAV after off-chain mutual authentication succeeded.
    function registerUAV(address uav, uint32 swarmId, bytes32 identityCommitment, uint64 validUntil)
        external onlyRole(GATEWAY_ROLE) whenNotPaused
    {
        _requireNonZero(uav);
        if (identityCommitment == bytes32(0)) revert ZeroCommitment();
        if (validUntil <= block.timestamp) revert InvalidValidity(validUntil);
        if (_uavs[uav].status != Status.None) revert AlreadyRegistered(uav);
        if (swarmMemberCount[swarmId] >= MAX_SWARM_SIZE) revert SwarmFull(swarmId);

        _uavs[uav] = UAV(identityCommitment, validUntil, swarmId, Status.Active);
        unchecked {
            swarmMemberCount[swarmId]++; // bounded by MAX_SWARM_SIZE
            activeCount[swarmId]++;
        }
        emit UAVRegistered(uav, swarmId, identityCommitment, validUntil);
        emit UAVStatusChanged(uav, swarmId, Status.None, Status.Active, bytes32(0));
    }

    /// Active -> Quarantined. `reason` is an opaque hash of the off-chain incident report.
    function quarantineUAV(address uav, bytes32 reason) external onlyRole(GATEWAY_ROLE) whenNotPaused {
        UAV storage u = _uavs[uav];
        Status from = u.status;
        if (from == Status.None) revert UnknownUAV(uav);
        if (from != Status.Active) revert InvalidTransition(from, Status.Quarantined);
        u.status = Status.Quarantined;
        uint32 swarmId = u.swarmId;
        unchecked {
            activeCount[swarmId]--; // was Active, so > 0
        }
        emit UAVStatusChanged(uav, swarmId, from, Status.Quarantined, reason);
    }

    /// Quarantined -> Active. Governance only (a compromised gateway cannot un-quarantine).
    function reinstateUAV(address uav) external onlyRole(GOVERNOR_ROLE) whenNotPaused {
        UAV storage u = _uavs[uav];
        Status from = u.status;
        if (from == Status.None) revert UnknownUAV(uav);
        if (from != Status.Quarantined) revert InvalidTransition(from, Status.Active);
        if (u.validUntil < block.timestamp) revert Expired(u.validUntil);
        u.status = Status.Active;
        uint32 swarmId = u.swarmId;
        unchecked {
            activeCount[swarmId]++;
        }
        emit UAVStatusChanged(uav, swarmId, from, Status.Active, bytes32(0));
    }

    /// Active|Quarantined -> Revoked (terminal; never re-registrable). Governance only.
    function revokeUAV(address uav, bytes32 reason) external onlyRole(GOVERNOR_ROLE) whenNotPaused {
        UAV storage u = _uavs[uav];
        Status from = u.status;
        if (from == Status.None) revert UnknownUAV(uav);
        if (from == Status.Revoked) revert InvalidTransition(from, Status.Revoked);
        u.status = Status.Revoked;
        uint32 swarmId = u.swarmId;
        unchecked {
            if (from == Status.Active) activeCount[swarmId]--;
            swarmMemberCount[swarmId]--;
        }
        emit UAVStatusChanged(uav, swarmId, from, Status.Revoked, reason);
    }

    // ----------------------------------------------------------------- views

    function getUAV(address uav) external view returns (UAV memory) {
        return _uavs[uav];
    }

    /// Active and not past validUntil (validUntil itself is still valid).
    function isAuthorized(address uav) external view returns (bool) {
        UAV storage u = _uavs[uav];
        return u.status == Status.Active && block.timestamp <= u.validUntil;
    }

    /// One call for the manager (instead of isAuthorized + swarmOf).
    function memberInfo(address uav) external view returns (bool authorized, uint32 swarmId) {
        UAV storage u = _uavs[uav];
        return (u.status == Status.Active && block.timestamp <= u.validUntil, u.swarmId);
    }
}
