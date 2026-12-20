// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {QualityCertificate} from "../contracts/QualityCertificate.sol";
import {WarehouseReceipt, ICertificateRegistry} from "../contracts/WarehouseReceipt.sol";
import {SupplyChain, IEscrowStatus} from "../contracts/SupplyChain.sol";
import {MockEscrowStatus} from "../contracts/mocks/MockEscrowStatus.sol";
import {TestBase} from "./TestBase.sol";

contract SupplyChainTest is TestBase {
    QualityCertificate private certs;
    WarehouseReceipt private receipts;
    MockEscrowStatus private escrow;
    SupplyChain private chain;
    address private constant INSPECTOR = address(0xB1);
    address private constant MANAGER = address(0xB2);
    address private constant FARMER = address(0xB3);
    address private constant BUYER = address(0xB4);
    address private constant CARRIER = address(0xB5);
    address private constant CARRIER_2 = address(0xB6);
    address private constant STRANGER = address(0xB7);
    bytes32 private constant LOT = keccak256("lot");
    bytes32 private constant ORDER = keccak256("order");
    bytes32 private constant EVIDENCE = keccak256("evidence");
    bytes32 private constant PROOF = keccak256("proof-of-delivery.pdf");
    uint256 private receiptId;

    function setUp() public {
        certs = new QualityCertificate(address(this));
        certs.setInspector(INSPECTOR, true);
        receipts = new WarehouseReceipt(address(this), ICertificateRegistry(address(certs)));
        escrow = new MockEscrowStatus();
        chain = new SupplyChain(address(this), receipts, IEscrowStatus(address(escrow)));
        receipts.setManager(MANAGER, true);
        receipts.setOperator(address(chain), true);
        chain.setCarrier(CARRIER, true);
        chain.setCarrier(CARRIER_2, true);

        vm.prank(INSPECTOR);
        uint256 certId = certs.issue(LOT, keccak256("report"), uint64(block.timestamp + 30 days));
        vm.prank(MANAGER);
        receiptId = receipts.mint(FARMER, LOT, certId, 2400, keccak256("wh"));
        vm.prank(FARMER);
        receipts.reserve(receiptId, ORDER);
        escrow.setFunded(ORDER, true);
    }

    function create() private returns (uint256) {
        vm.prank(MANAGER);
        return chain.createShipment(ORDER, receiptId, CARRIER, BUYER);
    }

    function toInTransit(uint256 id) private {
        vm.prank(CARRIER);
        chain.collect(id, EVIDENCE);
        vm.prank(CARRIER);
        chain.recordCheckpoint(id, keccak256("hyderabad"));
    }

    function testHappyPathFromFundedOrderToAcceptedDelivery() public {
        uint256 id = create();
        SupplyChain.Shipment memory s = chain.getShipment(id);
        require(s.status == SupplyChain.Status.Assigned && s.lotRef == LOT && s.buyer == BUYER, "assigned");
        require(chain.shipmentOfOrder(ORDER) == id && !chain.isDeliveryAccepted(ORDER), "index");

        toInTransit(id);
        require(receipts.receipts(receiptId).status == WarehouseReceipt.Status.Redeemed, "receipt redeemed on collect");
        require(chain.getShipment(id).custodian == CARRIER, "custody");

        vm.prank(CARRIER);
        chain.submitDelivery(id, PROOF);
        require(chain.getShipment(id).proofHash == PROOF, "proof hash");
        vm.prank(BUYER);
        chain.acceptDelivery(id);
        require(chain.getShipment(id).status == SupplyChain.Status.Accepted, "accepted");
        require(chain.isDeliveryAccepted(ORDER), "escrow can read acceptance");
    }

    function testUnfundedOrMismatchedOrDuplicateShipmentsAreRejected() public {
        escrow.setFunded(ORDER, false);
        vm.prank(MANAGER);
        vm.expectRevert(SupplyChain.OrderNotFunded.selector);
        chain.createShipment(ORDER, receiptId, CARRIER, BUYER);
        escrow.setFunded(ORDER, true);

        vm.prank(STRANGER);
        vm.expectRevert(SupplyChain.Unauthorized.selector);
        chain.createShipment(ORDER, receiptId, CARRIER, BUYER);
        vm.prank(MANAGER);
        vm.expectRevert(SupplyChain.InvalidShipment.selector);
        chain.createShipment(ORDER, receiptId, STRANGER, BUYER); // not an authorized carrier
        vm.prank(MANAGER);
        vm.expectRevert(SupplyChain.InvalidShipment.selector);
        chain.createShipment(ORDER, receiptId, CARRIER, address(0));

        bytes32 other = keccak256("other order");
        escrow.setFunded(other, true);
        vm.prank(MANAGER);
        vm.expectRevert(SupplyChain.ReceiptNotReserved.selector);
        chain.createShipment(other, receiptId, CARRIER, BUYER); // receipt reserved for a different order

        create();
        vm.prank(MANAGER);
        vm.expectRevert(SupplyChain.ShipmentExists.selector);
        chain.createShipment(ORDER, receiptId, CARRIER, BUYER);
    }

    function testOnlyAdministratorManagesCarriers() public {
        vm.prank(MANAGER);
        vm.expectRevert(SupplyChain.Unauthorized.selector);
        chain.setCarrier(STRANGER, true);
        vm.expectRevert(SupplyChain.InvalidShipment.selector);
        chain.setCarrier(address(0), true);
    }

    function testOnlyAssignedCarrierCollectsAndTransitionsAreOrdered() public {
        uint256 id = create();
        vm.prank(CARRIER_2);
        vm.expectRevert(SupplyChain.Unauthorized.selector);
        chain.collect(id, EVIDENCE);
        vm.prank(CARRIER);
        vm.expectRevert(SupplyChain.InvalidTransition.selector);
        chain.submitDelivery(id, PROOF); // cannot deliver before collecting
        vm.prank(CARRIER);
        vm.expectRevert(SupplyChain.InvalidTransition.selector);
        chain.recordCheckpoint(id, keccak256("x"));

        vm.prank(CARRIER);
        chain.collect(id, EVIDENCE);
        vm.prank(CARRIER);
        vm.expectRevert(SupplyChain.InvalidTransition.selector);
        chain.collect(id, EVIDENCE);
        vm.prank(CARRIER);
        vm.expectRevert(SupplyChain.InvalidTransition.selector);
        chain.submitDelivery(id, PROOF); // still Collected, not InTransit
        vm.prank(STRANGER);
        vm.expectRevert(SupplyChain.Unauthorized.selector);
        chain.recordCheckpoint(id, keccak256("x"));
        vm.prank(CARRIER);
        vm.expectRevert(SupplyChain.InvalidShipment.selector);
        chain.recordCheckpoint(id, bytes32(0));
    }

    function testUnknownShipmentReverts() public {
        vm.prank(CARRIER);
        vm.expectRevert(SupplyChain.InvalidShipment.selector);
        chain.collect(42, EVIDENCE);
    }

    function testCustodyTransferNeedsBothParties() public {
        uint256 id = create();
        toInTransit(id);
        vm.prank(STRANGER);
        vm.expectRevert(SupplyChain.Unauthorized.selector);
        chain.proposeCustody(id, CARRIER_2, EVIDENCE);
        vm.prank(CARRIER);
        vm.expectRevert(SupplyChain.InvalidShipment.selector);
        chain.proposeCustody(id, STRANGER, EVIDENCE); // recipient must be an authorized carrier
        vm.prank(CARRIER);
        vm.expectRevert(SupplyChain.InvalidShipment.selector);
        chain.proposeCustody(id, CARRIER, EVIDENCE);

        vm.prank(CARRIER_2);
        vm.expectRevert(SupplyChain.NoPendingCustody.selector);
        chain.acceptCustody(id, EVIDENCE);
        vm.prank(CARRIER);
        chain.proposeCustody(id, CARRIER_2, EVIDENCE);
        vm.prank(CARRIER);
        vm.expectRevert(SupplyChain.CustodyPending.selector);
        chain.proposeCustody(id, CARRIER_2, keccak256("second"));
        vm.prank(CARRIER_2);
        vm.expectRevert(SupplyChain.InvalidShipment.selector);
        chain.acceptCustody(id, keccak256("wrong evidence"));
        vm.prank(CARRIER);
        vm.expectRevert(SupplyChain.CustodyPending.selector);
        chain.submitDelivery(id, PROOF);
        vm.prank(STRANGER);
        vm.expectRevert(SupplyChain.Unauthorized.selector);
        chain.acceptCustody(id, EVIDENCE);

        vm.prank(CARRIER_2);
        chain.acceptCustody(id, EVIDENCE);
        SupplyChain.Shipment memory s = chain.getShipment(id);
        require(s.custodian == CARRIER_2 && s.pendingCustodian == address(0), "handed over");
        vm.prank(CARRIER);
        vm.expectRevert(SupplyChain.Unauthorized.selector);
        chain.submitDelivery(id, PROOF); // previous custodian lost authority
        vm.prank(CARRIER_2);
        chain.submitDelivery(id, PROOF);
    }

    function testOnlyBuyerDecidesAndDecisionIsFinal() public {
        uint256 id = create();
        toInTransit(id);
        vm.prank(CARRIER);
        vm.expectRevert(SupplyChain.InvalidShipment.selector);
        chain.submitDelivery(id, bytes32(0));
        vm.prank(CARRIER);
        chain.submitDelivery(id, PROOF);

        vm.prank(CARRIER);
        vm.expectRevert(SupplyChain.Unauthorized.selector);
        chain.acceptDelivery(id);
        vm.prank(STRANGER);
        vm.expectRevert(SupplyChain.Unauthorized.selector);
        chain.disputeDelivery(id, keccak256("why"));
        vm.prank(BUYER);
        vm.expectRevert(SupplyChain.InvalidShipment.selector);
        chain.disputeDelivery(id, bytes32(0));

        vm.prank(BUYER);
        chain.acceptDelivery(id);
        vm.prank(BUYER);
        vm.expectRevert(SupplyChain.InvalidTransition.selector);
        chain.acceptDelivery(id);
        vm.prank(BUYER);
        vm.expectRevert(SupplyChain.InvalidTransition.selector);
        chain.disputeDelivery(id, keccak256("late"));
    }

    function testDisputeBlocksAcceptanceSignal() public {
        uint256 id = create();
        toInTransit(id);
        vm.prank(CARRIER);
        chain.submitDelivery(id, PROOF);
        vm.prank(BUYER);
        chain.disputeDelivery(id, keccak256("short weight"));
        require(chain.getShipment(id).status == SupplyChain.Status.Disputed, "disputed");
        require(!chain.isDeliveryAccepted(ORDER), "escrow must not release");
        vm.prank(BUYER);
        vm.expectRevert(SupplyChain.InvalidTransition.selector);
        chain.acceptDelivery(id);
    }
}
