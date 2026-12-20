// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {QualityCertificate} from "../contracts/QualityCertificate.sol";
import {WarehouseReceipt, ICertificateRegistry} from "../contracts/WarehouseReceipt.sol";
import {TestBase} from "./TestBase.sol";

contract WarehouseReceiptTest is TestBase {
    QualityCertificate private certs;
    WarehouseReceipt private receipts;
    address private constant INSPECTOR = address(0xA1);
    address private constant MANAGER = address(0xA2);
    address private constant FARMER = address(0xA3);
    address private constant BUYER = address(0xA4);
    address private constant STRANGER = address(0xA5);
    address private constant OPERATOR = address(0xA6);
    bytes32 private constant LOT = keccak256("lot-1");
    bytes32 private constant LOT_2 = keccak256("lot-2");
    bytes32 private constant WAREHOUSE = keccak256("karachi-wh-7");
    bytes32 private constant ORDER = keccak256("order-1");
    uint256 private certId;

    function setUp() public {
        certs = new QualityCertificate(address(this));
        certs.setInspector(INSPECTOR, true);
        receipts = new WarehouseReceipt(address(this), ICertificateRegistry(address(certs)));
        receipts.setManager(MANAGER, true);
        receipts.setOperator(OPERATOR, true);
        vm.prank(INSPECTOR);
        certId = certs.issue(LOT, keccak256("report"), uint64(block.timestamp + 30 days));
    }

    function mintReceipt() private returns (uint256) {
        vm.prank(MANAGER);
        return receipts.mint(FARMER, LOT, certId, 2400, WAREHOUSE);
    }

    function testMintStoresReceiptAndFollowsErc721() public {
        uint256 id = mintReceipt();
        WarehouseReceipt.Receipt memory r = receipts.receipts(id);
        require(r.lotRef == LOT && r.quantityKg == 2400 && r.certificateId == certId, "data");
        require(r.status == WarehouseReceipt.Status.Active && r.orderRef == bytes32(0), "status");
        require(receipts.ownerOf(id) == FARMER && receipts.balanceOf(FARMER) == 1, "owner");
        require(receipts.receiptOfLot(LOT) == id, "lot index");
        require(receipts.supportsInterface(0x80ac58cd) && receipts.supportsInterface(0x01ffc9a7), "erc165");
        require(receipts.isBackedByValidCertificate(id), "backed");
    }

    function testOnlyManagersMintAndOnlyAdminGrantsRoles() public {
        vm.prank(STRANGER);
        vm.expectRevert(WarehouseReceipt.Unauthorized.selector);
        receipts.mint(FARMER, LOT, certId, 1, WAREHOUSE);
        vm.prank(MANAGER);
        vm.expectRevert(WarehouseReceipt.Unauthorized.selector);
        receipts.setManager(STRANGER, true);
        vm.prank(MANAGER);
        vm.expectRevert(WarehouseReceipt.Unauthorized.selector);
        receipts.setOperator(STRANGER, true);
    }

    function testMintRejectsIncompleteDataAndUnverifiedLots() public {
        vm.prank(MANAGER);
        vm.expectRevert(WarehouseReceipt.InvalidReceipt.selector);
        receipts.mint(address(0), LOT, certId, 1, WAREHOUSE);
        vm.prank(MANAGER);
        vm.expectRevert(WarehouseReceipt.InvalidReceipt.selector);
        receipts.mint(FARMER, bytes32(0), certId, 1, WAREHOUSE);
        vm.prank(MANAGER);
        vm.expectRevert(WarehouseReceipt.InvalidReceipt.selector);
        receipts.mint(FARMER, LOT, certId, 0, WAREHOUSE);
        vm.prank(MANAGER);
        vm.expectRevert(WarehouseReceipt.InvalidReceipt.selector);
        receipts.mint(FARMER, LOT, certId, 1, bytes32(0));
        vm.prank(MANAGER);
        vm.expectRevert(WarehouseReceipt.InvalidCertificate.selector);
        receipts.mint(FARMER, LOT_2, certId, 1, WAREHOUSE);
        vm.prank(MANAGER);
        vm.expectRevert(WarehouseReceipt.InvalidCertificate.selector);
        receipts.mint(FARMER, LOT, certId + 7, 1, WAREHOUSE);
    }

    function testRevokedOrExpiredCertificateBlocksMintAndFlagsReceipt() public {
        uint256 id = mintReceipt();
        vm.warp(block.timestamp + 31 days);
        require(!receipts.isBackedByValidCertificate(id), "expired certificate");

        vm.prank(INSPECTOR);
        uint256 fresh = certs.issue(LOT_2, keccak256("r2"), uint64(block.timestamp + 1 days));
        certs.revoke(fresh);
        vm.prank(MANAGER);
        vm.expectRevert(WarehouseReceipt.InvalidCertificate.selector);
        receipts.mint(FARMER, LOT_2, fresh, 5, WAREHOUSE);
    }

    function testSecondReceiptForSameLotIsRejectedUntilRedemption() public {
        uint256 id = mintReceipt();
        vm.prank(MANAGER);
        vm.expectRevert(WarehouseReceipt.LotAlreadyReceipted.selector);
        receipts.mint(BUYER, LOT, certId, 10, WAREHOUSE);
        vm.prank(MANAGER);
        receipts.redeem(id);
        vm.prank(MANAGER);
        uint256 replacement = receipts.mint(BUYER, LOT, certId, 10, WAREHOUSE);
        require(replacement != id && receipts.receiptOfLot(LOT) == replacement, "redeemed lot can be reissued");
    }

    function testHolderTransfersWhileActiveButNotWhileReserved() public {
        uint256 id = mintReceipt();
        vm.prank(STRANGER);
        vm.expectRevert(WarehouseReceipt.Unauthorized.selector);
        receipts.transferFrom(FARMER, STRANGER, id);

        vm.prank(FARMER);
        receipts.approve(BUYER, id);
        vm.prank(BUYER);
        receipts.transferFrom(FARMER, BUYER, id);
        require(receipts.ownerOf(id) == BUYER && receipts.balanceOf(FARMER) == 0, "moved");
        require(receipts.getApproved(id) == address(0), "approval cleared");

        vm.prank(BUYER);
        receipts.reserve(id, ORDER);
        vm.prank(BUYER);
        vm.expectRevert(WarehouseReceipt.NotTransferable.selector);
        receipts.transferFrom(BUYER, FARMER, id);
        vm.prank(BUYER);
        vm.expectRevert(WarehouseReceipt.NotTransferable.selector);
        receipts.approve(FARMER, id);
    }

    function testReserveReleaseAndDoubleReservationFails() public {
        uint256 id = mintReceipt();
        vm.prank(STRANGER);
        vm.expectRevert(WarehouseReceipt.Unauthorized.selector);
        receipts.reserve(id, ORDER);
        vm.prank(FARMER);
        vm.expectRevert(WarehouseReceipt.InvalidReceipt.selector);
        receipts.reserve(id, bytes32(0));

        vm.prank(FARMER);
        receipts.reserve(id, ORDER);
        require(receipts.receipts(id).status == WarehouseReceipt.Status.Reserved, "reserved");
        require(receipts.receipts(id).orderRef == ORDER, "order");
        vm.prank(OPERATOR);
        vm.expectRevert(WarehouseReceipt.WrongStatus.selector);
        receipts.reserve(id, keccak256("another order"));

        vm.prank(STRANGER);
        vm.expectRevert(WarehouseReceipt.Unauthorized.selector);
        receipts.release(id);
        vm.prank(FARMER);
        receipts.release(id);
        require(receipts.receipts(id).status == WarehouseReceipt.Status.Active, "released");
        vm.prank(FARMER);
        vm.expectRevert(WarehouseReceipt.WrongStatus.selector);
        receipts.release(id);
    }

    function testOperatorContractCanReserveAndRedeem() public {
        uint256 id = mintReceipt();
        vm.prank(OPERATOR);
        receipts.reserve(id, ORDER);
        vm.prank(OPERATOR);
        receipts.redeem(id);
        require(receipts.receipts(id).status == WarehouseReceipt.Status.Redeemed, "redeemed");
    }

    function testRedeemedReceiptCannotBeReusedOrMoved() public {
        uint256 id = mintReceipt();
        vm.prank(FARMER);
        vm.expectRevert(WarehouseReceipt.Unauthorized.selector);
        receipts.redeem(id);
        vm.prank(MANAGER);
        receipts.redeem(id);
        vm.prank(MANAGER);
        vm.expectRevert(WarehouseReceipt.WrongStatus.selector);
        receipts.redeem(id);
        vm.prank(FARMER);
        vm.expectRevert(WarehouseReceipt.WrongStatus.selector);
        receipts.reserve(id, ORDER);
        vm.prank(FARMER);
        vm.expectRevert(WarehouseReceipt.NotTransferable.selector);
        receipts.transferFrom(FARMER, BUYER, id);
        require(!receipts.isBackedByValidCertificate(id), "no longer backed");
    }

    function testSafeTransferRejectsContractsThatCannotReceive() public {
        uint256 id = mintReceipt();
        vm.prank(FARMER);
        vm.expectRevert(WarehouseReceipt.UnsafeRecipient.selector);
        receipts.safeTransferFrom(FARMER, address(this), id);
        vm.prank(FARMER);
        receipts.safeTransferFrom(FARMER, BUYER, id);
        require(receipts.ownerOf(id) == BUYER, "plain wallet receives");
    }

    function testUnknownReceiptReverts() public {
        vm.expectRevert(WarehouseReceipt.InvalidReceipt.selector);
        receipts.ownerOf(99);
    }
}
