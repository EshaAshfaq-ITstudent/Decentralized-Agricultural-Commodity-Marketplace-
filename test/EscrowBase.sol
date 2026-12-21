// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ForwardAuction} from "../contracts/ForwardAuction.sol";
import {ReverseAuction} from "../contracts/ReverseAuction.sol";
import {Escrow} from "../contracts/Escrow.sol";
import {DisputeResolution} from "../contracts/DisputeResolution.sol";

interface EscrowVm {
    function prank(address sender) external;
    function warp(uint256 timestamp) external;
    function deal(address account, uint256 amount) external;
    function expectRevert(bytes4 selector) external;
    function expectRevert(bytes calldata data) external;
}

contract Rejecter {
    receive() external payable { revert("no ether"); }
    function fund(Escrow escrow, uint256 orderId) external payable { escrow.fund{value: msg.value}(orderId); }
    function pull(Escrow escrow) external { escrow.withdraw(); }
}

contract Reenterer {
    Escrow private escrow;
    bool public attempted;
    constructor(Escrow target) { escrow = target; }
    function fund(uint256 orderId) external payable { escrow.fund{value: msg.value}(orderId); }
    function pull() external { escrow.withdraw(); }
    receive() external payable { attempted = true; escrow.withdraw(); }
}

abstract contract EscrowBase {
    EscrowVm internal constant hevm = EscrowVm(address(uint160(uint256(keccak256("hevm cheat code")))));
    address internal constant BUYER = address(0xB1);
    address internal constant SELLER = address(0xA1);
    address internal constant STRANGER = address(0xC1);
    address internal constant REPORTER = address(0xD1);
    address internal constant ARBITRATOR = address(0xE1);
    bytes32 internal constant LOT = keccak256("lot");
    bytes32 internal constant EVIDENCE = keccak256("evidence");
    uint256 internal constant PRICE = 1 ether;

    ForwardAuction internal forward;
    ReverseAuction internal reverse;
    Escrow internal escrow;
    DisputeResolution internal disputes;

    function _deploy() internal {
        forward = new ForwardAuction();
        reverse = new ReverseAuction();
        escrow = new Escrow(address(this));
        disputes = new DisputeResolution(escrow, address(this));
        escrow.setAuctionSource(address(forward), Escrow.Kind.Forward);
        escrow.setAuctionSource(address(reverse), Escrow.Kind.Reverse);
        escrow.setDisputeResolver(address(disputes));
        escrow.setDeliveryReporter(REPORTER, true);
        disputes.setArbitrator(ARBITRATOR, true);
        hevm.deal(BUYER, 100 ether);
        hevm.deal(SELLER, 1 ether);
    }

    /// Forward auction: this test contract is the seller creator? No: SELLER creates, BUYER wins at PRICE.
    function _forwardOrder() internal returns (uint256 orderId) {
        hevm.prank(SELLER);
        uint256 id = forward.create(LOT, uint64(block.timestamp + 1 hours), 1);
        hevm.prank(BUYER);
        forward.bid(id, PRICE);
        hevm.warp(block.timestamp + 1 hours);
        forward.finalize(id);
        orderId = escrow.createFromAuction(address(forward), id);
    }

    function _funded() internal returns (uint256 orderId) {
        orderId = _forwardOrder();
        hevm.prank(BUYER);
        escrow.fund{value: PRICE}(orderId);
    }

    function _delivered() internal returns (uint256 orderId) {
        orderId = _funded();
        hevm.prank(REPORTER);
        escrow.reportDelivery(orderId);
    }

    function _status(uint256 orderId) internal view returns (Escrow.Status) {
        return escrow.statusOf(orderId);
    }
}
