// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {AccessControl} from "@openzeppelin/contracts/access/AccessControl.sol";
import {ParticipantRegistry} from "../contracts/ParticipantRegistry.sol";
import {Marketplace} from "../contracts/Marketplace.sol";
import {TestBase} from "./TestBase.sol";

contract Member1Test is TestBase {
    ParticipantRegistry private registry;
    Marketplace private market;

    address private constant FARMER = address(0xF1);
    address private constant BUYER = address(0xB1);
    address private constant BUYER2 = address(0xB2);
    address private constant INSPECTOR = address(0x12);
    address private constant STRANGER = address(0x99);

    bytes32 private constant BATCH = keccak256("BATCH-001");
    bytes32 private constant WHEAT = keccak256("WHEAT");
    bytes32 private constant CERT = keccak256("CERT-001");

    function setUp() public {
        registry = new ParticipantRegistry(address(this));
        market = new Marketplace(address(this), registry, 3600);

        registry.verifyParticipant(FARMER, registry.FARMER_ROLE());
        registry.verifyParticipant(BUYER, registry.BUYER_ROLE());
        registry.verifyParticipant(BUYER2, registry.BUYER_ROLE());
        registry.verifyParticipant(INSPECTOR, registry.INSPECTOR_ROLE());
    }

    function _listedLot() internal {
        vm.prank(FARMER);
        market.registerLot(BATCH, WHEAT, 1000, 2);

        vm.prank(INSPECTOR);
        market.verifyLot(BATCH, CERT);

        vm.prank(FARMER);
        market.listLot(BATCH, 50);
    }

    function testAdminCanVerifyAndRevokeParticipants() public {
        require(
            registry.isVerified(FARMER, registry.FARMER_ROLE()),
            "farmer should be verified"
        );

        registry.revokeParticipant(FARMER, registry.FARMER_ROLE());

        require(
            !registry.isVerified(FARMER, registry.FARMER_ROLE()),
            "farmer role should be revoked"
        );
    }

    function testOnlyAdminCanGrantRoles() public {
        bytes32 farmerRole = registry.FARMER_ROLE();

        vm.expectRevert();
        vm.prank(STRANGER);
        registry.verifyParticipant(STRANGER, farmerRole);

        vm.expectRevert(abi.encodeWithSelector(ParticipantRegistry.NotParticipantRole.selector, keccak256("INVALID_ROLE")));
        registry.verifyParticipant(STRANGER, keccak256("INVALID_ROLE"));
    }

    function testRejectsUnverifiedFarmerAndInvalidLots() public {
        vm.prank(STRANGER);
        vm.expectRevert();
        market.registerLot(BATCH, WHEAT, 100, 1);

        vm.prank(FARMER);
        vm.expectRevert(Marketplace.InvalidInput.selector);
        market.registerLot(BATCH, WHEAT, 0, 1);

        vm.prank(FARMER);
        vm.expectRevert(Marketplace.InvalidInput.selector);
        market.registerLot(BATCH, WHEAT, 100, 6);

        vm.prank(FARMER);
        market.registerLot(BATCH, WHEAT, 100, 2);

        vm.prank(FARMER);
        vm.expectRevert(Marketplace.DuplicateBatch.selector);
        market.registerLot(BATCH, WHEAT, 100, 2);
    }

    function testOnlyVerifiedInspectorCanVerifyLot() public {
        vm.prank(FARMER);
        market.registerLot(BATCH, WHEAT, 1000, 2);

        vm.prank(STRANGER);
        vm.expectRevert();
        market.verifyLot(BATCH, CERT);

        vm.prank(INSPECTOR);
        vm.expectRevert(Marketplace.InvalidInput.selector);
        market.verifyLot(BATCH, bytes32(0));

        vm.prank(INSPECTOR);
        market.verifyLot(BATCH, CERT);

        require(market.getLot(BATCH).verified, "lot should be verified");
    }

    function testCannotListUnverifiedLot() public {
        vm.prank(FARMER);
        market.registerLot(BATCH, WHEAT, 1000, 2);

        vm.prank(FARMER);
        vm.expectRevert(Marketplace.NotVerified.selector);
        market.listLot(BATCH, 50);
    }

    function testOnlyOneBuyerCanReserveLot() public {
        _listedLot();

        vm.prank(BUYER);
        market.reserveFixedPrice(BATCH);

        Marketplace.Lot memory lot = market.getLot(BATCH);

        require(
            lot.status == Marketplace.LotStatus.Reserved,
            "lot should be reserved"
        );
        require(lot.reservedFor == BUYER, "wrong buyer");

        vm.prank(BUYER2);
        vm.expectRevert();
        market.reserveFixedPrice(BATCH);
    }

    function testReservationExpiresAndCanBeReleased() public {
        _listedLot();

        vm.prank(BUYER);
        market.reserveFixedPrice(BATCH);

        vm.expectRevert(Marketplace.ReservationNotExpired.selector);
        market.releaseExpired(BATCH);

        vm.warp(block.timestamp + 3601);
        market.releaseExpired(BATCH);

        require(
            market.getLot(BATCH).status == Marketplace.LotStatus.Listed,
            "lot should return to listed"
        );

        vm.prank(BUYER2);
        market.reserveFixedPrice(BATCH);
    }

    function testOnlyAuthorizedReserverCanMarkLotSold() public {
        _listedLot();

        vm.prank(BUYER);
        market.reserveFixedPrice(BATCH);

        vm.prank(STRANGER);
        vm.expectRevert();
        market.markSold(BATCH);

        market.grantRole(market.RESERVER_ROLE(), address(this));
        market.markSold(BATCH);

        require(
            market.getLot(BATCH).status == Marketplace.LotStatus.Sold,
            "lot should be sold"
        );

        vm.prank(BUYER2);
        vm.expectRevert();
        market.reserveFixedPrice(BATCH);
    }

    function testReserveForRejectsUnverifiedBuyer() public {
        _listedLot();
        market.grantRole(market.RESERVER_ROLE(), address(this));

        vm.expectRevert(
            abi.encodeWithSelector(Marketplace.NotRole.selector, registry.BUYER_ROLE())
        );
        market.reserveFor(BATCH, STRANGER);
    }

    function testSellerCannotReserveOwnLot() public {
        _listedLot();
        registry.verifyParticipant(FARMER, registry.BUYER_ROLE());

        vm.expectRevert(Marketplace.SelfReservation.selector);
        vm.prank(FARMER);
        market.reserveFixedPrice(BATCH);
    }

    function testInspectorCannotReverifyListedLot() public {
        _listedLot();

        vm.expectRevert(
            abi.encodeWithSelector(Marketplace.WrongStatus.selector, Marketplace.LotStatus.Listed)
        );
        vm.prank(INSPECTOR);
        market.verifyLot(BATCH, keccak256("CERT-002"));
    }

    function testZeroFundingWindowIsRejected() public {
        vm.expectRevert(Marketplace.InvalidInput.selector);
        new Marketplace(address(this), registry, 0);

        vm.expectRevert(Marketplace.InvalidInput.selector);
        market.setFundingWindow(0);
    }
}


