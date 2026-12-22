// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ParticipantRegistry} from "./ParticipantRegistry.sol";

/// @title Marketplace (Member 1) - whole-lot registration, inspector verification, listing and stock reservation.
/// Baseline = whole lots (SRS section 4 business rules). Quantity in integer kg, price in integer token units per kg.
/// Integration: grant RESERVER_ROLE to Member 2's Auction contract and Member 3's Escrow so they can reserve/release/sell lots.
contract Marketplace is AccessControl {
    bytes32 public constant RESERVER_ROLE = keccak256("RESERVER_ROLE");

    enum LotStatus { None, Registered, Listed, Reserved, Sold, Withdrawn }

    struct Lot {
        address seller;
        bytes32 cropCode;
        uint256 quantity;
        uint8 grade;
        bool verified;
        bytes32 certificateHash;
        uint256 pricePerUnit;
        address reservedFor;
        uint64 reservedAt;
        LotStatus status;
    }

    ParticipantRegistry public immutable registry;
    uint64 public fundingWindow;
    mapping(bytes32 => Lot) private _lots;

    event LotRegistered(bytes32 indexed batchId, address indexed seller, bytes32 cropCode, uint256 quantity, uint8 grade);
    event LotVerified(bytes32 indexed batchId, address indexed inspector, bytes32 certificateHash);
    event LotListed(bytes32 indexed batchId, uint256 pricePerUnit);
    event LotDelisted(bytes32 indexed batchId);
    event LotReserved(bytes32 indexed batchId, address indexed buyer);
    event ReservationReleased(bytes32 indexed batchId);
    event LotSold(bytes32 indexed batchId, address indexed buyer);

    error NotRole(bytes32 role);
    error DuplicateBatch();
    error InvalidInput();
    error UnknownLot();
    error WrongStatus(LotStatus current);
    error NotSeller();
    error NotVerified();
    error ReservationNotExpired();
    error SelfReservation();

    constructor(address admin, ParticipantRegistry registry_, uint64 fundingWindow_) {
        if (fundingWindow_ == 0) revert InvalidInput();
        _grantRole(DEFAULT_ADMIN_ROLE, admin);
        registry = registry_;
        fundingWindow = fundingWindow_;
    }

    modifier onlyVerified(bytes32 role) {
        if (!registry.isVerified(msg.sender, role)) revert NotRole(role);
        _;
    }

    function getLot(bytes32 batchId) external view returns (Lot memory) {
        return _lots[batchId];
    }

    function setFundingWindow(uint64 seconds_) external onlyRole(DEFAULT_ADMIN_ROLE) {
        if (seconds_ == 0) revert InvalidInput();
        fundingWindow = seconds_;
    }

    function registerLot(bytes32 batchId, bytes32 cropCode, uint256 quantity, uint8 grade)
        external onlyVerified(registry.FARMER_ROLE())
    {
        if (quantity == 0 || grade == 0 || grade > 5 || batchId == bytes32(0)) revert InvalidInput();
        if (_lots[batchId].status != LotStatus.None) revert DuplicateBatch();
        _lots[batchId] = Lot(msg.sender, cropCode, quantity, grade, false, bytes32(0), 0, address(0), 0, LotStatus.Registered);
        emit LotRegistered(batchId, msg.sender, cropCode, quantity, grade);
    }

    /// Inspector verifies a lot and anchors the certificate hash (full flow lives in Member 2's QualityCertificate).
    function verifyLot(bytes32 batchId, bytes32 certificateHash) external onlyVerified(registry.INSPECTOR_ROLE()) {
        Lot storage l = _lots[batchId];
        if (l.status == LotStatus.None) revert UnknownLot();
        if (l.status != LotStatus.Registered) revert WrongStatus(l.status);
        if (certificateHash == bytes32(0)) revert InvalidInput();
        l.verified = true;
        l.certificateHash = certificateHash;
        emit LotVerified(batchId, msg.sender, certificateHash);
    }

    function listLot(bytes32 batchId, uint256 pricePerUnit) external {
        Lot storage l = _lots[batchId];
        if (l.status == LotStatus.None) revert UnknownLot();
        if (l.seller != msg.sender) revert NotSeller();
        if (!l.verified) revert NotVerified();
        if (l.status != LotStatus.Registered && l.status != LotStatus.Listed) revert WrongStatus(l.status);
        if (pricePerUnit == 0) revert InvalidInput();
        l.pricePerUnit = pricePerUnit;
        l.status = LotStatus.Listed;
        emit LotListed(batchId, pricePerUnit);
    }

    function delistLot(bytes32 batchId) external {
        Lot storage l = _lots[batchId];
        if (l.seller != msg.sender) revert NotSeller();
        if (l.status != LotStatus.Listed) revert WrongStatus(l.status);
        l.status = LotStatus.Registered;
        emit LotDelisted(batchId);
    }

    /// Fixed-price reservation (FR-04). Listed -> Reserved is atomic, so a lot can never be oversold.
    function reserveFixedPrice(bytes32 batchId) external onlyVerified(registry.BUYER_ROLE()) {
        _reserve(batchId, msg.sender);
    }

    function reserveFor(bytes32 batchId, address buyer) external onlyRole(RESERVER_ROLE) {
        _reserve(batchId, buyer);
    }

    function releaseReservation(bytes32 batchId) external onlyRole(RESERVER_ROLE) {
        _release(batchId);
    }

    /// Anyone may free a reservation that was not funded within the funding window.
    function releaseExpired(bytes32 batchId) external {
        Lot storage l = _lots[batchId];
        if (l.status != LotStatus.Reserved) revert WrongStatus(l.status);
        if (block.timestamp < uint256(l.reservedAt) + fundingWindow) revert ReservationNotExpired();
        _release(batchId);
    }

    function markSold(bytes32 batchId) external onlyRole(RESERVER_ROLE) {
        Lot storage l = _lots[batchId];
        if (l.status != LotStatus.Reserved) revert WrongStatus(l.status);
        l.status = LotStatus.Sold;
        emit LotSold(batchId, l.reservedFor);
    }

    function _reserve(bytes32 batchId, address buyer) internal {
        Lot storage l = _lots[batchId];
        if (l.status == LotStatus.None) revert UnknownLot();
        if (l.status != LotStatus.Listed) revert WrongStatus(l.status);
        if (!registry.isVerified(buyer, registry.BUYER_ROLE())) revert NotRole(registry.BUYER_ROLE());
        if (buyer == l.seller) revert SelfReservation();
        l.status = LotStatus.Reserved;
        l.reservedFor = buyer;
        l.reservedAt = uint64(block.timestamp);
        emit LotReserved(batchId, buyer);
    }

    function _release(bytes32 batchId) internal {
        Lot storage l = _lots[batchId];
        if (l.status != LotStatus.Reserved) revert WrongStatus(l.status);
        l.status = LotStatus.Listed;
        l.reservedFor = address(0);
        l.reservedAt = 0;
        emit ReservationReleased(batchId);
    }
}
