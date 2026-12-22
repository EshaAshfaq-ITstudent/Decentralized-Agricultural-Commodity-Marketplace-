// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";

/// @title ParticipantRegistry (Member 1) - verified wallet roles for AgroTrust (FR-01).
/// Only DEFAULT_ADMIN_ROLE can grant or revoke participant roles -> no role escalation.
contract ParticipantRegistry is AccessControl {
    bytes32 public constant FARMER_ROLE = keccak256("FARMER_ROLE");
    bytes32 public constant BUYER_ROLE = keccak256("BUYER_ROLE");
    bytes32 public constant INSPECTOR_ROLE = keccak256("INSPECTOR_ROLE");
    bytes32 public constant WAREHOUSE_ROLE = keccak256("WAREHOUSE_ROLE");
    bytes32 public constant CARRIER_ROLE = keccak256("CARRIER_ROLE");
    bytes32 public constant ARBITRATOR_ROLE = keccak256("ARBITRATOR_ROLE");

    event ParticipantVerified(address indexed account, bytes32 indexed role);
    event ParticipantRevoked(address indexed account, bytes32 indexed role);

    error NotParticipantRole(bytes32 role);

    constructor(address admin) {
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
    }

    function isParticipantRole(bytes32 role) public pure returns (bool) {
        return role == FARMER_ROLE || role == BUYER_ROLE || role == INSPECTOR_ROLE ||
            role == WAREHOUSE_ROLE || role == CARRIER_ROLE || role == ARBITRATOR_ROLE;
    }

    function verifyParticipant(address account, bytes32 role) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (!isParticipantRole(role)) revert NotParticipantRole(role);
        _grantRole(role, account);
        emit ParticipantVerified(account, role);
    }

    function revokeParticipant(address account, bytes32 role) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (!isParticipantRole(role)) revert NotParticipantRole(role);
        _revokeRole(role, account);
        emit ParticipantRevoked(account, role);
    }

    function isVerified(address account, bytes32 role) external view returns (bool) {
        return hasRole(role, account);
    }
}
