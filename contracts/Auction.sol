// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

abstract contract Auction {
    enum Status { Missing, Open, Cancelled, Finalized }

    struct Listing {
        address creator;
        bytes32 subjectRef;
        uint64 closesAt;
        Status status;
        uint256 priceLimit;
        address leader;
        uint256 leadingPrice;
        bytes32 leadingLotRef;
    }

    error InvalidTerms();
    error AuctionNotOpen();
    error AuctionEnded();
    error AuctionStillRunning();
    error CreatorCannotBid();
    error InvalidPrice();
    error NotCreator();
    error AuctionHasBids();

    event AuctionCreated(uint256 indexed id, address indexed creator, bytes32 indexed subjectRef, uint64 closesAt, uint256 priceLimit);
    event BidAccepted(uint256 indexed id, address indexed bidder, bytes32 indexed lotRef, uint256 price);
    event AuctionCancelled(uint256 indexed id);
    event AuctionFinalized(uint256 indexed id, address indexed winner, bytes32 indexed lotRef, uint256 price);

    uint256 public auctionCount;
    mapping(uint256 => Listing) private listings;

    function create(bytes32 subjectRef, uint64 closesAt, uint256 priceLimit) external returns (uint256 id) {
        if (subjectRef == bytes32(0) || closesAt <= block.timestamp || priceLimit == 0) revert InvalidTerms();

        id = ++auctionCount;
        Listing storage listing = listings[id];
        listing.creator = msg.sender;
        listing.subjectRef = subjectRef;
        listing.closesAt = closesAt;
        listing.status = Status.Open;
        listing.priceLimit = priceLimit;
        emit AuctionCreated(id, msg.sender, subjectRef, closesAt, priceLimit);
    }

    function getAuction(uint256 id) external view returns (Listing memory) {
        return listings[id];
    }

    function cancel(uint256 id) external {
        Listing storage listing = _requireOpen(id);
        if (msg.sender != listing.creator) revert NotCreator();
        if (block.timestamp >= listing.closesAt) revert AuctionEnded();
        if (listing.leader != address(0)) revert AuctionHasBids();

        listing.status = Status.Cancelled;
        emit AuctionCancelled(id);
    }

    function finalize(uint256 id) external {
        Listing storage listing = _requireOpen(id);
        if (block.timestamp < listing.closesAt) revert AuctionStillRunning();

        listing.status = Status.Finalized;
        emit AuctionFinalized(id, listing.leader, listing.leadingLotRef, listing.leadingPrice);
    }

    function _acceptBid(uint256 id, uint256 price, bytes32 lotRef) internal {
        Listing storage listing = _requireOpen(id);
        if (block.timestamp >= listing.closesAt) revert AuctionEnded();
        if (msg.sender == listing.creator) revert CreatorCannotBid();
        if (!_validPrice(listing, price)) revert InvalidPrice();

        bytes32 offeredLot = _offeredLot(listing, lotRef);
        listing.leader = msg.sender;
        listing.leadingPrice = price;
        listing.leadingLotRef = offeredLot;
        emit BidAccepted(id, msg.sender, offeredLot, price);
    }

    function _requireOpen(uint256 id) private view returns (Listing storage listing) {
        listing = listings[id];
        if (listing.status != Status.Open) revert AuctionNotOpen();
    }

    function _validPrice(Listing storage listing, uint256 price) internal view virtual returns (bool);
    function _offeredLot(Listing storage listing, bytes32 lotRef) internal view virtual returns (bytes32);
}
