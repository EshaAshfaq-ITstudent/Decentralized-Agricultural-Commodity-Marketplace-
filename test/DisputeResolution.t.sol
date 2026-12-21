// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Escrow} from "../contracts/Escrow.sol";
import {DisputeResolution} from "../contracts/DisputeResolution.sol";
import {EscrowBase} from "./EscrowBase.sol";

contract DisputeResolutionTest is EscrowBase {
    bytes32 private constant RULING = keccak256("ruling");

    function setUp() public { _deploy(); }

    function testBuyerOpensDisputeAndOrdinarySettlementFreezes() public {
        uint256 id = _funded();
        hevm.prank(BUYER);
        disputes.openDispute(id, EVIDENCE);
        require(_status(id) == Escrow.Status.Disputed, "frozen");
        DisputeResolution.Dispute memory d = disputes.getDispute(id);
        require(d.status == DisputeResolution.Status.Open && d.openedBy == BUYER && d.evidenceCount == 1, "recorded");
        hevm.prank(BUYER);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.Disputed));
        escrow.acceptDelivery(id);
        hevm.prank(REPORTER);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.Disputed));
        escrow.reportDelivery(id);
        hevm.warp(block.timestamp + 90 days);
        hevm.prank(BUYER);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.Disputed));
        escrow.claimTimeoutRefund(id);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.Disputed));
        escrow.releaseAfterAcceptanceTimeout(id);
    }

    function testDisputeOnDeliveredOrderOnlyInsideAcceptanceWindow() public {
        uint256 id = _delivered();
        hevm.warp(block.timestamp + 3 days + 1);
        hevm.prank(BUYER);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.Delivered));
        disputes.openDispute(id, EVIDENCE);
    }

    function testOpeningRules() public {
        uint256 id = _forwardOrder(); // unfunded
        hevm.prank(BUYER);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.Created));
        disputes.openDispute(id, EVIDENCE);
        hevm.prank(BUYER);
        escrow.fund{value: PRICE}(id);
        hevm.prank(STRANGER);
        hevm.expectRevert(DisputeResolution.NotParty.selector);
        disputes.openDispute(id, EVIDENCE);
        hevm.prank(SELLER);
        hevm.expectRevert(DisputeResolution.EmptyEvidence.selector);
        disputes.openDispute(id, bytes32(0));
        hevm.expectRevert(abi.encodeWithSelector(Escrow.OrderNotFound.selector, 50));
        disputes.openDispute(50, EVIDENCE);
        hevm.prank(SELLER);
        disputes.openDispute(id, EVIDENCE);
        hevm.prank(BUYER);
        hevm.expectRevert(abi.encodeWithSelector(DisputeResolution.DisputeExists.selector, id));
        disputes.openDispute(id, EVIDENCE);
    }

    function testEscrowHooksAreOnlyForTheDisputeContract() public {
        uint256 id = _funded();
        hevm.prank(BUYER);
        hevm.expectRevert(Escrow.Unauthorized.selector);
        escrow.freezeForDispute(id);
        hevm.prank(ARBITRATOR);
        hevm.expectRevert(Escrow.Unauthorized.selector);
        escrow.settleDispute(id, PRICE, 0);
    }

    function testEvidenceCanBeAddedOnlyByPartiesWhileOpen() public {
        uint256 id = _funded();
        hevm.prank(BUYER);
        hevm.expectRevert(abi.encodeWithSelector(DisputeResolution.DisputeNotOpen.selector, id));
        disputes.submitEvidence(id, EVIDENCE);
        hevm.prank(BUYER);
        disputes.openDispute(id, EVIDENCE);
        hevm.prank(SELLER);
        disputes.submitEvidence(id, keccak256("reply"));
        require(disputes.getDispute(id).evidenceCount == 2, "counted");
        hevm.prank(STRANGER);
        hevm.expectRevert(DisputeResolution.NotParty.selector);
        disputes.submitEvidence(id, keccak256("x"));
        hevm.prank(SELLER);
        hevm.expectRevert(DisputeResolution.EmptyEvidence.selector);
        disputes.submitEvidence(id, bytes32(0));
        hevm.prank(ARBITRATOR);
        disputes.resolve(id, PRICE, RULING);
        hevm.prank(BUYER);
        hevm.expectRevert(abi.encodeWithSelector(DisputeResolution.DisputeNotOpen.selector, id));
        disputes.submitEvidence(id, keccak256("late"));
    }

    function testArbitratorRefundsBuyerInFull() public {
        uint256 id = _funded();
        hevm.prank(SELLER);
        disputes.openDispute(id, EVIDENCE);
        hevm.prank(ARBITRATOR);
        disputes.resolve(id, PRICE, RULING);
        require(_status(id) == Escrow.Status.Resolved, "resolved");
        require(escrow.pending(BUYER) == PRICE && escrow.pending(SELLER) == 0, "buyer credited");
        DisputeResolution.Dispute memory d = disputes.getDispute(id);
        require(d.arbitrator == ARBITRATOR && d.decisionEvidenceHash == RULING && d.buyerAmount == PRICE, "decision recorded");
        uint256 before = BUYER.balance;
        hevm.prank(BUYER);
        escrow.withdraw();
        require(BUYER.balance == before + PRICE && address(escrow).balance == 0, "paid");
    }

    function testSplitAlwaysEqualsLockedPrice() public {
        uint256 id = _delivered();
        hevm.prank(BUYER);
        disputes.openDispute(id, EVIDENCE);
        hevm.prank(ARBITRATOR);
        disputes.resolve(id, PRICE / 4, RULING);
        require(escrow.pending(BUYER) == PRICE / 4 && escrow.pending(SELLER) == PRICE - PRICE / 4, "split");
        require(escrow.pending(BUYER) + escrow.pending(SELLER) == PRICE, "sums to price");
    }

    function testArbitratorPaysSellerInFull() public {
        uint256 id = _delivered();
        hevm.prank(BUYER);
        disputes.openDispute(id, EVIDENCE);
        hevm.prank(ARBITRATOR);
        disputes.resolve(id, 0, RULING);
        require(escrow.pending(SELLER) == PRICE && escrow.pending(BUYER) == 0, "seller credited");
    }

    function testResolutionGuards() public {
        uint256 id = _funded();
        hevm.prank(BUYER);
        disputes.openDispute(id, EVIDENCE);
        hevm.prank(STRANGER);
        hevm.expectRevert(DisputeResolution.Unauthorized.selector);
        disputes.resolve(id, 0, RULING);
        hevm.prank(BUYER);
        hevm.expectRevert(DisputeResolution.Unauthorized.selector);
        disputes.resolve(id, 0, RULING);
        hevm.prank(ARBITRATOR);
        hevm.expectRevert(DisputeResolution.InvalidSplit.selector);
        disputes.resolve(id, PRICE + 1, RULING);
        hevm.prank(ARBITRATOR);
        hevm.expectRevert(DisputeResolution.EmptyEvidence.selector);
        disputes.resolve(id, 0, bytes32(0));
        hevm.prank(ARBITRATOR);
        hevm.expectRevert(abi.encodeWithSelector(DisputeResolution.DisputeNotOpen.selector, 12));
        disputes.resolve(12, 0, RULING);
        hevm.prank(ARBITRATOR);
        disputes.resolve(id, 0, RULING);
        hevm.prank(ARBITRATOR);
        hevm.expectRevert(abi.encodeWithSelector(DisputeResolution.DisputeNotOpen.selector, id));
        disputes.resolve(id, PRICE, RULING);
    }

    function testArbitratorWhoIsAPartyCannotDecideAndRemovalRevokesAuthority() public {
        uint256 id = escrow.createDirect(ARBITRATOR, SELLER, LOT, PRICE);
        hevm.deal(ARBITRATOR, 2 ether);
        hevm.prank(ARBITRATOR);
        escrow.fund{value: PRICE}(id);
        hevm.prank(ARBITRATOR);
        disputes.openDispute(id, EVIDENCE);
        hevm.prank(ARBITRATOR);
        hevm.expectRevert(DisputeResolution.ArbitratorIsParty.selector);
        disputes.resolve(id, PRICE, RULING);

        disputes.setArbitrator(ARBITRATOR, false);
        hevm.prank(ARBITRATOR);
        hevm.expectRevert(DisputeResolution.Unauthorized.selector);
        disputes.resolve(id, 0, RULING);
    }

    function testOnlyAdministratorManagesArbitrators() public {
        hevm.prank(STRANGER);
        hevm.expectRevert(DisputeResolution.Unauthorized.selector);
        disputes.setArbitrator(STRANGER, true);
        hevm.expectRevert(DisputeResolution.InvalidAddress.selector);
        disputes.setArbitrator(address(0), true);
    }

    function testUnresolvedDisputeStaysFrozen() public {
        uint256 id = _delivered();
        hevm.prank(SELLER);
        disputes.openDispute(id, EVIDENCE);
        hevm.warp(block.timestamp + 365 days);
        require(_status(id) == Escrow.Status.Disputed && address(escrow).balance == PRICE, "still frozen and funded");
    }
}
