// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {SwarmAccessBase} from "../SwarmAccessBase.sol";

/// @dev PRE-OPTIMIZATION BASELINE - for gas measurement only, never deploy.
///      Same behaviour as UAVRegistry / RekeyEpochManager for the three measured operations
///      (registerUAV, quarantineUAV, commitRekeyEpoch), written the "obvious" way:
///      revert strings, one uint256 mapping per field, unbounded history arrays in storage.
///      Both share SwarmAccessBase so measured differences come only from the optimizations.
contract NaiveRegistry is SwarmAccessBase {
    struct Incident { address uav; uint256 at; bytes32 reason; }

    mapping(address => uint256) public status; // 0 none, 1 active, 2 quarantined, 3 revoked
    mapping(address => uint256) public swarmOf;
    mapping(address => uint256) public validUntil;
    mapping(address => bytes32) public commitment;
    mapping(uint256 => uint256) public memberCount;
    mapping(uint256 => uint256) public activeCount;
    address[] public allUAVs; // unbounded enumeration
    Incident[] public incidents; // unbounded history

    constructor(address admin) SwarmAccessBase(admin) {}

    function registerUAV(address uav, uint256 swarmId, bytes32 c, uint256 validUntil_)
        external onlyRole(GATEWAY_ROLE) whenNotPaused
    {
        require(uav != address(0), "zero address");
        require(c != bytes32(0), "zero commitment");
        require(validUntil_ > block.timestamp, "invalid validity");
        require(status[uav] == 0, "already registered");
        require(memberCount[swarmId] < 32, "swarm full");
        status[uav] = 1;
        swarmOf[uav] = swarmId;
        validUntil[uav] = validUntil_;
        commitment[uav] = c;
        memberCount[swarmId] = memberCount[swarmId] + 1;
        activeCount[swarmId] = activeCount[swarmId] + 1;
        allUAVs.push(uav);
    }

    function quarantineUAV(address uav, bytes32 reason) external onlyRole(GATEWAY_ROLE) whenNotPaused {
        require(status[uav] != 0, "unknown uav");
        require(status[uav] == 1, "not active");
        status[uav] = 2;
        activeCount[swarmOf[uav]] = activeCount[swarmOf[uav]] - 1;
        incidents.push(Incident(uav, block.timestamp, reason));
    }
}

contract NaiveRekeyManager is SwarmAccessBase {
    struct EpochRecord { uint256 swarmId; uint256 epoch; bytes32 commitment; uint256 at; address committer; }

    NaiveRegistry public registry;
    mapping(uint256 => uint256) public epoch;
    mapping(uint256 => bytes32) public epochCommitment;
    mapping(uint256 => uint256) public committedAt;
    EpochRecord[] public history; // unbounded on-chain history

    constructor(address admin, NaiveRegistry r) SwarmAccessBase(admin) {
        registry = r;
    }

    function commitRekeyEpoch(uint256 swarmId, uint256 newEpoch, bytes32 c)
        external onlyRole(GATEWAY_ROLE) whenNotPaused
    {
        require(c != bytes32(0), "zero commitment");
        require(newEpoch == epoch[swarmId] + 1, "non-sequential epoch");
        require(c != epochCommitment[swarmId], "same commitment");
        require(registry.activeCount(swarmId) > 0, "no active members");
        epoch[swarmId] = newEpoch;
        epochCommitment[swarmId] = c;
        committedAt[swarmId] = block.timestamp;
        history.push(EpochRecord(swarmId, newEpoch, c, block.timestamp, msg.sender));
    }
}
