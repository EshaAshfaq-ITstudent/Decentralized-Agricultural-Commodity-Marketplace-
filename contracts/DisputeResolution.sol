// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Escrow} from "./Escrow.sol";

/// @title DisputeResolution (Member 3): opens disputes, records evidence hashes and applies an arbitrator's decision.
/// @notice Evidence files stay off-chain; only Keccak-256 hashes are recorded. The administrator authorizes
///         arbitrators, mirroring QualityCertificate.setInspector. This contract must be Escrow.disputeResolver.
contract DisputeResolution {
    enum Status { None, Open, Resolved }

    struct Dispute {
        address openedBy;
        uint64 openedAt;
        uint64 resolvedAt;
        Status status;
        bytes32 openingEvidenceHash;
        bytes32 decisionEvidenceHash;
        uint256 buyerAmount;
        uint256 sellerAmount;
        address arbitrator;
        uint32 evidenceCount;
    }

    error Unauthorized();
    error InvalidAddress();
    error EmptyEvidence();
    error NotParty();
    error ArbitratorIsParty();
    error DisputeExists(uint256 orderId);
    error DisputeNotOpen(uint256 orderId);
    error InvalidSplit();

    event ArbitratorUpdated(address indexed arbitrator, bool authorized);
    event DisputeOpened(uint256 indexed orderId, address indexed openedBy, bytes32 evidenceHash);
    event EvidenceSubmitted(uint256 indexed orderId, address indexed submitter, bytes32 evidenceHash, uint32 index);
    event DisputeResolved(
        uint256 indexed orderId, address indexed arbitrator, uint256 buyerAmount, uint256 sellerAmount, bytes32 evidenceRef
    );

    address public immutable administrator;
    Escrow public immutable escrow;
    mapping(address => bool) public arbitrators;
    mapping(uint256 => Dispute) private disputes;

    constructor(Escrow escrow_, address admin) {
        if (address(escrow_) == address(0) || address(escrow_).code.length == 0 || admin == address(0)) {
            revert InvalidAddress();
        }
        escrow = escrow_;
        administrator = admin;
    }

    function setArbitrator(address arbitrator, bool authorized) external {
        if (msg.sender != administrator) revert Unauthorized();
        if (arbitrator == address(0)) revert InvalidAddress();
        arbitrators[arbitrator] = authorized;
        emit ArbitratorUpdated(arbitrator, authorized);
    }

    function getDispute(uint256 orderId) external view returns (Dispute memory) {
        return disputes[orderId];
    }

    /// @notice Buyer or seller opens the dispute; Escrow freezes ordinary settlement or reverts if not allowed.
    function openDispute(uint256 orderId, bytes32 evidenceHash) external {
        if (evidenceHash == bytes32(0)) revert EmptyEvidence();
        if (disputes[orderId].status != Status.None) revert DisputeExists(orderId);
        Escrow.Order memory order = escrow.getOrder(orderId);
        if (msg.sender != order.buyer && msg.sender != order.seller) revert NotParty();

        Dispute storage dispute = disputes[orderId];
        dispute.openedBy = msg.sender;
        dispute.openedAt = uint64(block.timestamp);
        dispute.status = Status.Open;
        dispute.openingEvidenceHash = evidenceHash;
        dispute.evidenceCount = 1;

        escrow.freezeForDispute(orderId);
        emit DisputeOpened(orderId, msg.sender, evidenceHash);
    }

    function submitEvidence(uint256 orderId, bytes32 evidenceHash) external {
        if (evidenceHash == bytes32(0)) revert EmptyEvidence();
        Dispute storage dispute = disputes[orderId];
        if (dispute.status != Status.Open) revert DisputeNotOpen(orderId);
        Escrow.Order memory order = escrow.getOrder(orderId);
        if (msg.sender != order.buyer && msg.sender != order.seller) revert NotParty();

        dispute.evidenceCount += 1;
        emit EvidenceSubmitted(orderId, msg.sender, evidenceHash, dispute.evidenceCount);
    }

    /// @notice An authorized arbitrator who is not a party decides the split. Unresolved cases stay frozen.
    function resolve(uint256 orderId, uint256 buyerAmount, bytes32 evidenceRef) external {
        if (!arbitrators[msg.sender]) revert Unauthorized();
        if (evidenceRef == bytes32(0)) revert EmptyEvidence();
        Dispute storage dispute = disputes[orderId];
        if (dispute.status != Status.Open) revert DisputeNotOpen(orderId);
        Escrow.Order memory order = escrow.getOrder(orderId);
        if (msg.sender == order.buyer || msg.sender == order.seller) revert ArbitratorIsParty();
        if (buyerAmount > order.price) revert InvalidSplit();
        uint256 sellerAmount = order.price - buyerAmount;

        dispute.status = Status.Resolved;
        dispute.resolvedAt = uint64(block.timestamp);
        dispute.decisionEvidenceHash = evidenceRef;
        dispute.buyerAmount = buyerAmount;
        dispute.sellerAmount = sellerAmount;
        dispute.arbitrator = msg.sender;

        escrow.settleDispute(orderId, buyerAmount, sellerAmount);
        emit DisputeResolved(orderId, msg.sender, buyerAmount, sellerAmount, evidenceRef);
    }
}
