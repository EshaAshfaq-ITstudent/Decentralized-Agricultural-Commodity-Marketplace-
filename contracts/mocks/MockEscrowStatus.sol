// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice LOCAL/TEST ONLY stand-in for Member 3's Escrow until it is integrated.
/// Anyone can flag an order as funded. Never deploy this outside a development chain.
contract MockEscrowStatus {
    mapping(bytes32 => bool) public isFunded;
    function setFunded(bytes32 orderRef, bool funded) external { isFunded[orderRef] = funded; }
}
