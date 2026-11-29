// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SwarmAccessBase} from "./SwarmAccessBase.sol";
import {UAVRegistry} from "./UAVRegistry.sol";

/// @title RekeyEpochManager
/// @notice Publishes per-swarm rekeying epochs as commitments and accepts auth digests from authorized UAVs.
/// @dev The group key is generated and distributed off-chain; only keccak256(key || epoch) (a commitment)
///      and the sequential epoch number are public. Epoch history is emitted as `EpochCommitted` events
///      (no unbounded on-chain array). Membership is read from UAVRegistry via view calls to an
///      `immutable` trusted address (no reentrancy surface; no ETH handled).
contract RekeyEpochManager is SwarmAccessBase {
    struct SwarmEpoch {
        bytes32 keyCommitment;
        uint64 epoch;
        uint64 committedAt;
    }

    UAVRegistry public immutable registry;

    mapping(uint32 => SwarmEpoch) public swarmEpochs;
    mapping(uint32 => mapping(address => bytes32)) public lastAuthDigest;

    error ZeroCommitment();
    error SameCommitment();
    error NonSequentialEpoch(uint64 expected, uint64 got);
    error NoActiveMembers(uint32 swarmId);
    error NotAuthorizedMember(address caller, uint32 swarmId);
    error WrongEpoch(uint64 current, uint64 got);
    error DigestReplay();

    event EpochCommitted(uint32 indexed swarmId, uint64 indexed epoch, bytes32 keyCommitment, address indexed committer);
    event AuthDigestSubmitted(uint32 indexed swarmId, address indexed uav, uint64 epoch, bytes32 digest);

    constructor(address admin, UAVRegistry registry_) SwarmAccessBase(admin) {
        _requireNonZero(address(registry_));
        registry = registry_;
    }

    /// Gateway publishes epoch N+1. Replays and skips are rejected, so the sequence is gap-free and monotonic.
    function commitRekeyEpoch(uint32 swarmId, uint64 newEpoch, bytes32 keyCommitment)
        external onlyRole(GATEWAY_ROLE) whenNotPaused
    {
        if (keyCommitment == bytes32(0)) revert ZeroCommitment();
        SwarmEpoch storage s = swarmEpochs[swarmId];
        uint64 expected = s.epoch + 1;
        if (newEpoch != expected) revert NonSequentialEpoch(expected, newEpoch);
        if (keyCommitment == s.keyCommitment) revert SameCommitment();
        if (registry.activeCount(swarmId) == 0) revert NoActiveMembers(swarmId);

        s.epoch = newEpoch;
        s.keyCommitment = keyCommitment;
        s.committedAt = uint64(block.timestamp);
        emit EpochCommitted(swarmId, newEpoch, keyCommitment, msg.sender);
    }

    /// An authorized UAV proves it holds the current-epoch session key by publishing an HMAC-derived digest.
    /// Quarantined, revoked, expired or foreign-swarm UAVs are rejected.
    function submitAuthDigest(uint32 swarmId, uint64 epoch, bytes32 digest) external whenNotPaused {
        (bool authorized, uint32 uavSwarm) = registry.memberInfo(msg.sender);
        if (!authorized || uavSwarm != swarmId) revert NotAuthorizedMember(msg.sender, swarmId);
        uint64 current = swarmEpochs[swarmId].epoch;
        if (epoch != current) revert WrongEpoch(current, epoch);
        if (lastAuthDigest[swarmId][msg.sender] == digest) revert DigestReplay();
        lastAuthDigest[swarmId][msg.sender] = digest;
        emit AuthDigestSubmitted(swarmId, msg.sender, epoch, digest);
    }

    function currentEpoch(uint32 swarmId) external view returns (uint64) {
        return swarmEpochs[swarmId].epoch;
    }
}
