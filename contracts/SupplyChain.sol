// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {WarehouseReceipt} from "./WarehouseReceipt.sol";

/// @notice Member 3's Escrow must expose this view (a mock is provided for local work).
interface IEscrowStatus {
    function isFunded(bytes32 orderRef) external view returns (bool);
}

/// @title SupplyChain (FR-33 to FR-38)
/// @notice Shipment lifecycle and signed custody events for one funded order and one whole lot.
/// Shipment: Assigned -> Collected -> InTransit -> Delivered -> Accepted | Disputed.
/// Evidence stays off-chain; only 32-byte hashes are recorded. QR codes identify records, they do not
/// authenticate physical goods.
contract SupplyChain {
    enum Status { None, Assigned, Collected, InTransit, Delivered, Accepted, Disputed }

    struct Shipment {
        bytes32 orderRef;
        bytes32 lotRef;
        uint256 receiptId;
        address buyer;
        address carrier;           // assigned carrier
        address custodian;         // current holder of the goods
        address pendingCustodian;  // proposed recipient, zero when none
        bytes32 pendingCustodyEvidenceHash;
        Status status;
        bytes32 proofHash;         // Keccak-256 of the proof-of-delivery file
        uint64 createdAt;
        uint64 updatedAt;
    }

    error Unauthorized();
    error InvalidShipment();
    error OrderNotFunded();
    error ReceiptNotReserved();
    error ShipmentExists();
    error InvalidTransition();
    error CustodyPending();
    error NoPendingCustody();

    event CarrierUpdated(address indexed carrier, bool authorized);
    event ShipmentCreated(uint256 indexed id, bytes32 indexed orderRef, bytes32 indexed lotRef, uint256 receiptId, address carrier, address buyer);
    event CheckpointRecorded(uint256 indexed id, Status indexed status, address indexed by, bytes32 checkpointRef);
    event CustodyProposed(uint256 indexed id, address indexed from, address indexed to, bytes32 evidenceHash);
    event CustodyTransferred(uint256 indexed id, address indexed from, address indexed to, bytes32 evidenceHash);
    event DeliverySubmitted(uint256 indexed id, address indexed by, bytes32 proofHash);
    event DeliveryAccepted(uint256 indexed id, address indexed buyer);
    event DeliveryDisputed(uint256 indexed id, address indexed buyer, bytes32 reasonHash);

    address public immutable administrator;
    WarehouseReceipt public immutable receipts;
    IEscrowStatus public immutable escrow;
    uint256 public shipmentCount;
    mapping(address => bool) public carriers;
    mapping(uint256 => Shipment) private _shipments;
    mapping(bytes32 => uint256) public shipmentOfOrder;

    constructor(address admin, WarehouseReceipt receiptContract, IEscrowStatus escrowStatus) {
        if (admin == address(0) || address(receiptContract) == address(0) || address(escrowStatus) == address(0)) revert Unauthorized();
        administrator = admin;
        receipts = receiptContract;
        escrow = escrowStatus;
    }

    function setCarrier(address carrier, bool authorized) external {
        if (msg.sender != administrator) revert Unauthorized();
        if (carrier == address(0)) revert InvalidShipment();
        carriers[carrier] = authorized;
        emit CarrierUpdated(carrier, authorized);
    }

    // ---- creation (warehouse manager) ------------------------------------------------

    function createShipment(bytes32 orderRef, uint256 receiptId, address carrier, address buyer) external returns (uint256 id) {
        if (!receipts.managers(msg.sender)) revert Unauthorized();
        if (orderRef == bytes32(0) || buyer == address(0) || !carriers[carrier]) revert InvalidShipment();
        if (!escrow.isFunded(orderRef)) revert OrderNotFunded(); // FR-33: unfunded orders cannot be dispatched
        if (shipmentOfOrder[orderRef] != 0) revert ShipmentExists();
        WarehouseReceipt.Receipt memory r = receipts.receipts(receiptId);
        if (r.status != WarehouseReceipt.Status.Reserved || r.orderRef != orderRef) revert ReceiptNotReserved();

        id = ++shipmentCount;
        shipmentOfOrder[orderRef] = id;
        _shipments[id] = Shipment(orderRef, r.lotRef, receiptId, buyer, carrier, address(0), address(0), bytes32(0),
            Status.Assigned, bytes32(0), uint64(block.timestamp), uint64(block.timestamp));
        emit ShipmentCreated(id, orderRef, r.lotRef, receiptId, carrier, buyer);
        emit CheckpointRecorded(id, Status.Assigned, msg.sender, bytes32(0));
    }

    // ---- carrier flow ----------------------------------------------------------------

    /// @notice Carrier takes the goods. This redeems the receipt (goods leave storage).
    function collect(uint256 id, bytes32 evidenceHash) external {
        Shipment storage s = _require(id, Status.Assigned);
        if (msg.sender != s.carrier || !carriers[msg.sender]) revert Unauthorized();
        s.custodian = msg.sender;
        _move(s, id, Status.Collected, evidenceHash);
        receipts.redeem(s.receiptId);
        emit CustodyTransferred(id, address(0), msg.sender, evidenceHash);
    }

    function recordCheckpoint(uint256 id, bytes32 checkpointRef) external {
        Shipment storage s = _shipments[id];
        if (s.status != Status.Collected && s.status != Status.InTransit) revert InvalidTransition();
        if (msg.sender != s.custodian) revert Unauthorized();
        if (checkpointRef == bytes32(0)) revert InvalidShipment();
        _move(s, id, Status.InTransit, checkpointRef);
    }

    function proposeCustody(uint256 id, address to, bytes32 evidenceHash) external {
        Shipment storage s = _shipments[id];
        if (s.status != Status.Collected && s.status != Status.InTransit) revert InvalidTransition();
        if (msg.sender != s.custodian) revert Unauthorized();
        if (s.pendingCustodian != address(0)) revert CustodyPending();
        if (!carriers[to] || to == msg.sender || evidenceHash == bytes32(0)) revert InvalidShipment();
        s.pendingCustodian = to;
        s.pendingCustodyEvidenceHash = evidenceHash;
        s.updatedAt = uint64(block.timestamp);
        emit CustodyProposed(id, msg.sender, to, evidenceHash);
    }

    /// @notice The receiving carrier confirms; unrelated wallets can never confirm custody (FR-35).
    function acceptCustody(uint256 id, bytes32 evidenceHash) external {
        Shipment storage s = _shipments[id];
        if (s.pendingCustodian == address(0)) revert NoPendingCustody();
        if (msg.sender != s.pendingCustodian) revert Unauthorized();
        if (evidenceHash != s.pendingCustodyEvidenceHash) revert InvalidShipment();
        address from = s.custodian;
        s.custodian = msg.sender;
        s.pendingCustodian = address(0);
        s.pendingCustodyEvidenceHash = bytes32(0);
        s.updatedAt = uint64(block.timestamp);
        emit CustodyTransferred(id, from, msg.sender, evidenceHash);
    }

    function cancelCustody(uint256 id) external {
        Shipment storage s = _shipments[id];
        if (msg.sender != s.custodian) revert Unauthorized();
        if (s.pendingCustodian == address(0)) revert NoPendingCustody();
        s.pendingCustodian = address(0);
        s.pendingCustodyEvidenceHash = bytes32(0);
        s.updatedAt = uint64(block.timestamp);
    }

    function submitDelivery(uint256 id, bytes32 proofHash) external {
        Shipment storage s = _require(id, Status.InTransit);
        if (msg.sender != s.custodian) revert Unauthorized();
        if (s.pendingCustodian != address(0)) revert CustodyPending();
        if (proofHash == bytes32(0)) revert InvalidShipment();
        s.proofHash = proofHash;
        _move(s, id, Status.Delivered, proofHash);
        emit DeliverySubmitted(id, msg.sender, proofHash);
    }

    // ---- buyer decision --------------------------------------------------------------

    function acceptDelivery(uint256 id) external {
        Shipment storage s = _require(id, Status.Delivered);
        if (msg.sender != s.buyer) revert Unauthorized();
        _move(s, id, Status.Accepted, bytes32(0));
        emit DeliveryAccepted(id, msg.sender);
    }

    function disputeDelivery(uint256 id, bytes32 reasonHash) external {
        Shipment storage s = _require(id, Status.Delivered);
        if (msg.sender != s.buyer) revert Unauthorized();
        if (reasonHash == bytes32(0)) revert InvalidShipment();
        _move(s, id, Status.Disputed, reasonHash);
        emit DeliveryDisputed(id, msg.sender, reasonHash);
    }

    // ---- views -----------------------------------------------------------------------

    function getShipment(uint256 id) external view returns (Shipment memory) { return _shipments[id]; }

    /// @notice For Escrow (Member 3): true only after the authorized buyer accepted this order's delivery.
    function isDeliveryAccepted(bytes32 orderRef) external view returns (bool) {
        return _shipments[shipmentOfOrder[orderRef]].status == Status.Accepted;
    }

    // ---- internals -------------------------------------------------------------------

    function _require(uint256 id, Status expected) private view returns (Shipment storage s) {
        s = _shipments[id];
        if (s.status == Status.None) revert InvalidShipment();
        if (s.status != expected) revert InvalidTransition();
    }

    function _move(Shipment storage s, uint256 id, Status next, bytes32 ref) private {
        s.status = next;
        s.updatedAt = uint64(block.timestamp);
        emit CheckpointRecorded(id, next, msg.sender, ref);
    }
}
