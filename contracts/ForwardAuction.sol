// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Auction} from "./Auction.sol";

contract ForwardAuction is Auction {
    function bid(uint256 id, uint256 price) external {
        _acceptBid(id, price, bytes32(0));
    }

    function _validPrice(Listing storage listing, uint256 price) internal view override returns (bool) {
        return price >= listing.priceLimit && price > listing.leadingPrice;
    }

    function _offeredLot(Listing storage listing, bytes32) internal view override returns (bytes32) {
        return listing.subjectRef;
    }
}
