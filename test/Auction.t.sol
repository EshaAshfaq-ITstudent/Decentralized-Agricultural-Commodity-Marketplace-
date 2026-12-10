// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Auction} from "../contracts/Auction.sol";
import {ForwardAuction} from "../contracts/ForwardAuction.sol";
import {ReverseAuction} from "../contracts/ReverseAuction.sol";
import {Vm, TestBase} from "./TestBase.sol";

contract AuctionTest is TestBase {
    ForwardAuction private forward;
    ReverseAuction private reverse;
    address private constant BUYER = address(0xB1);
    address private constant SECOND_BUYER = address(0xB2);
    bytes32 private constant LOT = keccak256("lot");
    bytes32 private constant OTHER_LOT = keccak256("another lot");
    bytes32 private constant REQUEST = keccak256("request");
    uint64 private deadline;

    function setUp() public {
        forward = new ForwardAuction();
        reverse = new ReverseAuction();
        deadline = uint64(block.timestamp + 1 hours);
    }

    function testForwardSelectsHighestAtDeadline() public {
        uint256 id = forward.create(LOT, deadline, 100);
        vm.prank(BUYER);
        forward.bid(id, 100);
        vm.prank(SECOND_BUYER);
        forward.bid(id, 150);

        vm.warp(deadline);
        vm.prank(BUYER);
        forward.finalize(id);
        Auction.Listing memory listing = forward.getAuction(id);
        require(listing.status == Auction.Status.Finalized, "finalized");
        require(listing.leader == SECOND_BUYER && listing.leadingPrice == 150, "highest bid");
        require(listing.leadingLotRef == LOT, "lot reference");
        vm.expectRevert(Auction.AuctionNotOpen.selector);
        forward.finalize(id);
    }

    function testRejectsInvalidCreationSelfBidBelowFloorAndEqualBid() public {
        vm.expectRevert(Auction.InvalidTerms.selector);
        forward.create(LOT, uint64(block.timestamp), 100);
        vm.expectRevert(Auction.InvalidTerms.selector);
        forward.create(bytes32(0), deadline, 100);
        vm.expectRevert(Auction.InvalidTerms.selector);
        forward.create(LOT, deadline, 0);

        uint256 id = forward.create(LOT, deadline, 100);
        vm.expectRevert(Auction.CreatorCannotBid.selector);
        forward.bid(id, 100);
        vm.prank(BUYER);
        vm.expectRevert(Auction.InvalidPrice.selector);
        forward.bid(id, 99);
        vm.prank(BUYER);
        forward.bid(id, 100);
        vm.prank(SECOND_BUYER);
        vm.expectRevert(Auction.InvalidPrice.selector);
        forward.bid(id, 100);
    }

    function testAllowsOnlyCreatorToCancelBeforeBids() public {
        uint256 id = forward.create(LOT, deadline, 100);
        vm.prank(BUYER);
        vm.expectRevert(Auction.NotCreator.selector);
        forward.cancel(id);
        forward.cancel(id);
        require(forward.getAuction(id).status == Auction.Status.Cancelled, "cancelled");
        vm.prank(BUYER);
        vm.expectRevert(Auction.AuctionNotOpen.selector);
        forward.bid(id, 100);
    }

    function testCannotFinalizeEarlyCancelAfterBidOrBidAtDeadline() public {
        uint256 id = forward.create(LOT, deadline, 100);
        vm.expectRevert(Auction.AuctionStillRunning.selector);
        forward.finalize(id);
        vm.prank(BUYER);
        forward.bid(id, 100);
        vm.expectRevert(Auction.AuctionHasBids.selector);
        forward.cancel(id);
        vm.warp(deadline);
        vm.prank(SECOND_BUYER);
        vm.expectRevert(Auction.AuctionEnded.selector);
        forward.bid(id, 110);
    }

    function testFinalizesEmptyAuctionWithoutWinnerAndKeepsAuctionsIndependent() public {
        uint256 first = forward.create(LOT, deadline, 100);
        uint256 second = forward.create(OTHER_LOT, deadline, 200);
        vm.prank(BUYER);
        forward.bid(second, 200);

        vm.warp(deadline);
        vm.expectRevert(Auction.AuctionEnded.selector);
        forward.cancel(first);
        forward.finalize(first);
        Auction.Listing memory empty = forward.getAuction(first);
        require(empty.status == Auction.Status.Finalized && empty.leader == address(0), "no winner");
        require(empty.leadingPrice == 0 && empty.leadingLotRef == bytes32(0), "empty result");
        require(forward.getAuction(second).leader == BUYER, "independent bids");
        require(forward.getAuction(second + 1).status == Auction.Status.Missing, "missing status");

        vm.expectRevert(Auction.AuctionNotOpen.selector);
        forward.finalize(second + 1);
    }

    function testReverseSelectsLowestAndPreservesOfferedLot() public {
        uint256 id = reverse.create(REQUEST, deadline, 100);
        vm.prank(BUYER);
        reverse.offer(id, 100, LOT);
        vm.prank(SECOND_BUYER);
        reverse.offer(id, 90, OTHER_LOT);

        vm.warp(deadline);
        reverse.finalize(id);
        Auction.Listing memory listing = reverse.getAuction(id);
        require(listing.subjectRef == REQUEST, "request reference");
        require(listing.leader == SECOND_BUYER && listing.leadingPrice == 90, "lowest offer");
        require(listing.leadingLotRef == OTHER_LOT, "supplier lot");
    }

    function testReverseRejectsZeroOverCeilingMissingLotAndNonImprovingOffer() public {
        uint256 id = reverse.create(REQUEST, deadline, 100);
        vm.prank(BUYER);
        vm.expectRevert(Auction.InvalidPrice.selector);
        reverse.offer(id, 0, LOT);
        vm.prank(BUYER);
        vm.expectRevert(Auction.InvalidPrice.selector);
        reverse.offer(id, 101, LOT);
        vm.prank(BUYER);
        vm.expectRevert(ReverseAuction.MissingLot.selector);
        reverse.offer(id, 100, bytes32(0));
        vm.prank(BUYER);
        reverse.offer(id, 80, LOT);
        vm.prank(SECOND_BUYER);
        vm.expectRevert(Auction.InvalidPrice.selector);
        reverse.offer(id, 80, OTHER_LOT);
        vm.prank(SECOND_BUYER);
        vm.expectRevert(Auction.InvalidPrice.selector);
        reverse.offer(id, 90, OTHER_LOT);
    }
}
