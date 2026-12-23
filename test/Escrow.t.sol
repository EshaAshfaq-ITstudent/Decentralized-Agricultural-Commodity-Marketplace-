// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Escrow} from "../contracts/Escrow.sol";
import {EscrowBase, Rejecter, Reenterer} from "./EscrowBase.sol";

contract EscrowTest is EscrowBase {
    function setUp() public { _deploy(); }

    // ---- creation from auctions -------------------------------------------------

    function testForwardAuctionMapsCreatorToSellerAndLeaderToBuyer() public {
        uint256 id = _forwardOrder();
        Escrow.Order memory o = escrow.getOrder(id);
        require(o.seller == SELLER && o.buyer == BUYER, "forward parties");
        require(o.price == PRICE && o.lotRef == LOT, "price and lot");
        require(o.source == address(forward) && o.sourceId == 1, "source");
        require(o.status == Escrow.Status.Created, "created");
        require(o.fundingDeadline == block.timestamp + 2 days, "funding deadline");
        require(o.deliveryDeadline == o.fundingDeadline + 14 days, "delivery deadline");
    }

    function testReverseAuctionMapsCreatorToBuyerAndLeaderToSeller() public {
        bytes32 offered = keccak256("offered lot");
        hevm.prank(BUYER);
        uint256 id = reverse.create(keccak256("request"), uint64(block.timestamp + 1 hours), 5 ether);
        hevm.prank(SELLER);
        reverse.offer(id, PRICE, offered);
        hevm.warp(block.timestamp + 1 hours);
        reverse.finalize(id);
        uint256 orderId = escrow.createFromAuction(address(reverse), id);
        Escrow.Order memory o = escrow.getOrder(orderId);
        require(o.buyer == BUYER && o.seller == SELLER && o.lotRef == offered && o.price == PRICE, "reverse parties");
    }

    function testOrderIsCreatedOncePerAuction() public {
        _forwardOrder();
        hevm.expectRevert(abi.encodeWithSelector(Escrow.OrderExists.selector, 1));
        escrow.createFromAuction(address(forward), 1);
    }

    function testRejectsUntrustedSourceUnfinalizedAndEmptyAuctions() public {
        hevm.expectRevert(Escrow.SourceNotTrusted.selector);
        escrow.createFromAuction(STRANGER, 1);

        hevm.prank(SELLER);
        uint256 id = forward.create(LOT, uint64(block.timestamp + 1 hours), 1);
        hevm.prank(BUYER);
        forward.bid(id, PRICE);
        hevm.expectRevert(Escrow.AuctionNotSettled.selector); // still open
        escrow.createFromAuction(address(forward), id);

        hevm.prank(SELLER);
        uint256 empty = forward.create(LOT, uint64(block.timestamp + 1 hours), 1);
        hevm.warp(block.timestamp + 1 hours);
        forward.finalize(empty);
        hevm.expectRevert(Escrow.AuctionNotSettled.selector); // no bids, zero winner
        escrow.createFromAuction(address(forward), empty);

        hevm.expectRevert(Escrow.AuctionNotSettled.selector); // unknown id is Missing
        escrow.createFromAuction(address(forward), 99);
    }

    function testOnlyAdministratorConfiguresAndCreatesDirectOrders() public {
        hevm.prank(STRANGER);
        hevm.expectRevert(Escrow.Unauthorized.selector);
        escrow.setAuctionSource(address(forward), Escrow.Kind.None);
        hevm.prank(STRANGER);
        hevm.expectRevert(Escrow.Unauthorized.selector);
        escrow.setDeliveryReporter(STRANGER, true);
        hevm.prank(STRANGER);
        hevm.expectRevert(Escrow.Unauthorized.selector);
        escrow.setDisputeResolver(address(disputes));
        hevm.prank(STRANGER);
        hevm.expectRevert(Escrow.Unauthorized.selector);
        escrow.setTerms(1 days, 1 days, 1 days);
        hevm.prank(STRANGER);
        hevm.expectRevert(Escrow.Unauthorized.selector);
        escrow.createDirect(BUYER, SELLER, LOT, PRICE);

        uint256 id = escrow.createDirect(BUYER, SELLER, LOT, PRICE);
        require(escrow.getOrder(id).source == address(0), "direct order");
        hevm.expectRevert(Escrow.InvalidAddress.selector);
        escrow.createDirect(BUYER, BUYER, LOT, PRICE);
        hevm.expectRevert(Escrow.InvalidTerms.selector);
        escrow.createDirect(BUYER, SELLER, bytes32(0), PRICE);
        hevm.expectRevert(Escrow.InvalidTerms.selector);
        escrow.createDirect(BUYER, SELLER, LOT, 0);
    }

    function testTermsAreValidatedAndSnapshotted() public {
        hevm.expectRevert(Escrow.InvalidTerms.selector);
        escrow.setTerms(1 seconds, 1 days, 1 days);
        hevm.expectRevert(Escrow.InvalidTerms.selector);
        escrow.setTerms(1 days, 91 days, 1 days);
        uint256 id = escrow.createDirect(BUYER, SELLER, LOT, PRICE);
        escrow.setTerms(1 hours, 2 hours, 3 hours);
        require(escrow.getOrder(id).acceptanceWindow == 3 days, "open order keeps its terms");
        uint256 next = escrow.createDirect(BUYER, SELLER, keccak256("b"), PRICE);
        require(escrow.getOrder(next).acceptanceWindow == 3 hours, "new order uses new terms");
    }

    function testConstructorsRejectZeroAddresses() public {
        try new Escrow(address(0)) { revert("expected revert"); } catch {}
    }

    // ---- funding ----------------------------------------------------------------

    function testOnlyBuyerFundsExactAmountBeforeDeadline() public {
        uint256 id = _forwardOrder();
        hevm.prank(SELLER);
        hevm.expectRevert(Escrow.NotBuyer.selector);
        escrow.fund{value: PRICE}(id);
        hevm.prank(BUYER);
        hevm.expectRevert(Escrow.WrongAmount.selector);
        escrow.fund{value: PRICE - 1}(id);
        hevm.prank(BUYER);
        hevm.expectRevert(Escrow.WrongAmount.selector);
        escrow.fund{value: PRICE + 1}(id);
        hevm.prank(BUYER);
        escrow.fund{value: PRICE}(id);
        require(_status(id) == Escrow.Status.Funded, "funded");
        require(address(escrow).balance == PRICE && escrow.totalHeld() == PRICE, "locked");
        hevm.prank(BUYER);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.Funded));
        escrow.fund{value: PRICE}(id);
    }

    function testLateFundingAndUnknownOrdersAreRejected() public {
        uint256 id = _forwardOrder();
        hevm.warp(block.timestamp + 2 days + 1);
        hevm.prank(BUYER);
        hevm.expectRevert(Escrow.DeadlinePassed.selector);
        escrow.fund{value: PRICE}(id);
        hevm.prank(BUYER);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.None));
        escrow.fund{value: PRICE}(77);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.OrderNotFound.selector, 77));
        escrow.getOrder(77);
    }

    function testCancellationRules() public {
        uint256 id = _forwardOrder();
        hevm.prank(STRANGER);
        hevm.expectRevert(Escrow.Unauthorized.selector);
        escrow.cancelUnfunded(id);
        hevm.warp(block.timestamp + 2 days + 1);
        hevm.prank(STRANGER);
        escrow.cancelUnfunded(id);
        require(_status(id) == Escrow.Status.Cancelled, "anyone after deadline");
        hevm.prank(BUYER);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.Cancelled));
        escrow.fund{value: PRICE}(id);

        uint256 other = escrow.createDirect(BUYER, SELLER, LOT, PRICE);
        hevm.prank(SELLER);
        escrow.cancelUnfunded(other);
        uint256 funded = escrow.createDirect(BUYER, SELLER, keccak256("x"), PRICE);
        hevm.prank(BUYER);
        escrow.fund{value: PRICE}(funded);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.Funded));
        escrow.cancelUnfunded(funded);
    }

    // ---- delivery and settlement ----------------------------------------------------

    function testAcceptDeliveryCreditsSellerOnceAndSellerWithdraws() public {
        uint256 id = _delivered();
        hevm.prank(SELLER);
        hevm.expectRevert(Escrow.NotBuyer.selector);
        escrow.acceptDelivery(id);
        hevm.prank(BUYER);
        escrow.acceptDelivery(id);
        require(_status(id) == Escrow.Status.Released, "released");
        require(escrow.pending(SELLER) == PRICE, "credited");
        hevm.prank(BUYER);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.Released));
        escrow.acceptDelivery(id);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.Released));
        escrow.releaseAfterAcceptanceTimeout(id);

        uint256 before = SELLER.balance;
        hevm.prank(SELLER);
        escrow.withdraw();
        require(SELLER.balance == before + PRICE, "paid");
        require(address(escrow).balance == 0 && escrow.totalHeld() == 0, "empty");
        hevm.prank(SELLER);
        hevm.expectRevert(Escrow.NothingToWithdraw.selector);
        escrow.withdraw();
    }

    function testSellerCannotTakeFundsBeforeAcceptanceOrReportDelivery() public {
        uint256 id = _funded();
        hevm.prank(SELLER);
        hevm.expectRevert(Escrow.Unauthorized.selector);
        escrow.reportDelivery(id);
        hevm.prank(SELLER);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.Funded));
        escrow.acceptDelivery(id);
        hevm.prank(SELLER);
        hevm.expectRevert(Escrow.NothingToWithdraw.selector);
        escrow.withdraw();
        hevm.prank(REPORTER);
        escrow.reportDelivery(id);
        hevm.prank(REPORTER);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.Delivered));
        escrow.reportDelivery(id);
        hevm.prank(SELLER);
        hevm.expectRevert(Escrow.TooEarly.selector);
        escrow.releaseAfterAcceptanceTimeout(id);
    }

    function testSilentBuyerLosesToAcceptanceTimeout() public {
        uint256 id = _delivered();
        hevm.warp(block.timestamp + 3 days);
        hevm.expectRevert(Escrow.TooEarly.selector); // boundary: still inside the window
        escrow.releaseAfterAcceptanceTimeout(id);
        hevm.warp(block.timestamp + 1);
        hevm.prank(STRANGER);
        escrow.releaseAfterAcceptanceTimeout(id);
        require(escrow.pending(SELLER) == PRICE && _status(id) == Escrow.Status.Released, "seller credited");
    }

    function testBuyerRefundOnlyAfterDeliveryDeadlineAndNeverAfterDelivery() public {
        uint256 id = _funded();
        Escrow.Order memory o = escrow.getOrder(id);
        hevm.prank(BUYER);
        hevm.expectRevert(Escrow.TooEarly.selector);
        escrow.claimTimeoutRefund(id);
        hevm.warp(o.deliveryDeadline + 1);
        hevm.prank(SELLER);
        hevm.expectRevert(Escrow.NotBuyer.selector);
        escrow.claimTimeoutRefund(id);
        hevm.prank(BUYER);
        escrow.claimTimeoutRefund(id);
        require(_status(id) == Escrow.Status.Refunded && escrow.pending(BUYER) == PRICE, "refund credited");
        hevm.prank(BUYER);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.Refunded));
        escrow.claimTimeoutRefund(id);
        uint256 before = BUYER.balance;
        hevm.prank(BUYER);
        escrow.withdraw();
        require(BUYER.balance == before + PRICE, "refund paid");

        uint256 delivered = _deliveredDirect();
        hevm.warp(block.timestamp + 30 days);
        hevm.prank(BUYER);
        hevm.expectRevert(abi.encodeWithSelector(Escrow.WrongStatus.selector, Escrow.Status.Delivered));
        escrow.claimTimeoutRefund(delivered);
    }

    function _deliveredDirect() internal returns (uint256 id) {
        id = escrow.createDirect(BUYER, SELLER, keccak256("direct"), PRICE);
        hevm.prank(BUYER);
        escrow.fund{value: PRICE}(id);
        hevm.prank(REPORTER);
        escrow.reportDelivery(id);
    }

    // ---- ether safety ---------------------------------------------------------------

    function testStrayEtherIsRejected() public {
        (bool sent,) = address(escrow).call{value: 1}("");
        require(!sent, "no receive function");
    }

    function testRejectingSellerOnlyBlocksItsOwnWithdrawal() public {
        Rejecter bad = new Rejecter();
        uint256 id = escrow.createDirect(BUYER, address(bad), LOT, PRICE);
        hevm.prank(BUYER);
        escrow.fund{value: PRICE}(id);
        hevm.prank(REPORTER);
        escrow.reportDelivery(id);
        hevm.prank(BUYER);
        escrow.acceptDelivery(id);
        hevm.expectRevert(Escrow.WithdrawFailed.selector);
        bad.pull(escrow);
        require(escrow.pending(address(bad)) == PRICE, "credit preserved");

        uint256 other = _delivered(); // an unrelated order still settles normally
        hevm.prank(BUYER);
        escrow.acceptDelivery(other);
        hevm.prank(SELLER);
        escrow.withdraw();
    }

    function testWithdrawIsNotReentrant() public {
        Reenterer attacker = new Reenterer(escrow);
        uint256 id = escrow.createDirect(BUYER, address(attacker), LOT, PRICE);
        hevm.prank(BUYER);
        escrow.fund{value: PRICE}(id);
        hevm.prank(REPORTER);
        escrow.reportDelivery(id);
        hevm.prank(BUYER);
        escrow.acceptDelivery(id);
        hevm.expectRevert(Escrow.WithdrawFailed.selector); // inner call hits the guard, outer transfer fails
        attacker.pull();
        require(escrow.pending(address(attacker)) == PRICE && address(escrow).balance == PRICE, "state unchanged");
    }

    function testBalanceCoversTrackedFundsAcrossOrders() public {
        uint256 a = _forwardOrder();
        hevm.prank(BUYER);
        escrow.fund{value: PRICE}(a);
        uint256 b = escrow.createDirect(BUYER, SELLER, keccak256("b"), 2 ether);
        hevm.prank(BUYER);
        escrow.fund{value: 2 ether}(b);
        require(escrow.totalHeld() == 3 ether && address(escrow).balance == 3 ether, "two orders");
        hevm.prank(REPORTER);
        escrow.reportDelivery(a);
        hevm.prank(BUYER);
        escrow.acceptDelivery(a);
        hevm.prank(SELLER);
        escrow.withdraw();
        require(escrow.totalHeld() == 2 ether && address(escrow).balance == 2 ether, "one left");
    }
}
