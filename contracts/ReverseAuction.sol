// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Auction} from "./Auction.sol";

contract ReverseAuction is Auction {
    error MissingLot();

    function offer(uint256 id, uint256 price, bytes32 lotRef) external {
        _acceptBid(id, price, lotRef);
    }

    function _validPrice(Listing storage listing, uint256 price) internal view override returns (bool) {
        return price > 0 && price <= listing.priceLimit
            && (listing.leader == address(0) || price < listing.leadingPrice);
    }

    function _offeredLot(Listing storage, bytes32 lotRef) internal pure override returns (bytes32) {
        if (lotRef == bytes32(0)) revert MissingLot();
        return lotRef;
    }
}
