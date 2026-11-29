// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {Pausable} from "@openzeppelin/contracts/utils/Pausable.sol";

/// @title SwarmAccessBase
/// @notice Shared role model + emergency-stop behaviour for every swarm contract.
/// @dev Third-party: AccessControl and Pausable come from OpenZeppelin v5 (MIT).
///      The role taxonomy, pause policy and helpers are original project work.
///      Inherited by UAVRegistry and RekeyEpochManager (and the gas baselines) so
///      that access policy lives in exactly one place.
abstract contract SwarmAccessBase is AccessControl, Pausable {
    /// Human governance: reinstate/revoke UAVs and unpause.
    bytes32 public constant GOVERNOR_ROLE = keccak256("GOVERNOR_ROLE");
    /// Off-chain swarm gateway service: registers UAVs, proposes rekeys.
    bytes32 public constant GATEWAY_ROLE = keccak256("GATEWAY_ROLE");
    /// Can trigger the emergency pause (fast); only GOVERNOR can unpause (slow).
    bytes32 public constant PAUSER_ROLE = keccak256("PAUSER_ROLE");

    error ZeroAddress();

    constructor(address admin) {
        if (admin == address(0)) revert ZeroAddress();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        _grantRole(GOVERNOR_ROLE, admin);
        _grantRole(PAUSER_ROLE, admin);
    }

    function pause() external onlyRole(PAUSER_ROLE) {
        _pause();
    }

    function unpause() external onlyRole(GOVERNOR_ROLE) {
        _unpause();
    }

    function _requireNonZero(address a) internal pure {
        if (a == address(0)) revert ZeroAddress();
    }
}
