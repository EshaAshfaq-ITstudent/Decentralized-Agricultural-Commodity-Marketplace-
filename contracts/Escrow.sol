// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Auction} from "./Auction.sol";

/// @title Escrow (Member 3): native test-ETH escrow for finalized auction outcomes and approved fixed-price orders.
/// @notice Prices are total integer wei, as in ForwardAuction and ReverseAuction. The contract is authoritative
///         for locked balances. Payouts are credited and then pulled with withdraw(), so a seller or buyer
///         contract that rejects ETH can never block settlement of another order.
contract Escrow {
    enum Status { None, Created, Funded, Delivered, Disputed, Released, Refunded, Cancelled, Resolved }
    enum Kind { None, Forward, Reverse }

    struct Order {
        address buyer;
        address seller;
        uint256 price;
        bytes32 lotRef;
        address source;      // auction contract, or address(0) for an administrator-approved direct order
        uint256 sourceId;    // auction ID, or 0
        uint64 fundingDeadline;
        uint64 deliveryDeadline;
        uint64 acceptanceWindow;
        uint64 acceptanceDeadline; // set when delivery is reported
        Status status;
    }

    uint64 public constant MIN_WINDOW = 1 minutes;
    uint64 public constant MAX_WINDOW = 90 days;

    error Unauthorized();
    error InvalidAddress();
    error InvalidTerms();
    error SourceNotTrusted();
    error AuctionNotSettled();
    error OrderExists(uint256 orderId);
    error OrderNotFound(uint256 orderId);
    error WrongStatus(Status current);
    error NotBuyer();
    error WrongAmount();
    error DeadlinePassed();
    error TooEarly();
    error InvalidSplit();
    error NothingToWithdraw();
    error WithdrawFailed();
    error Reentrancy();

    event SourceUpdated(address indexed source, Kind kind);
    event DeliveryReporterUpdated(address indexed reporter, bool authorized);
    event DisputeResolverUpdated(address indexed resolver);
    event TermsUpdated(uint64 fundingWindow, uint64 deliveryWindow, uint64 acceptanceWindow);
    event EscrowCreated(
        uint256 indexed orderId, address indexed buyer, address indexed seller, address source, uint256 sourceId,
        bytes32 lotRef, uint256 price, uint64 fundingDeadline, uint64 deliveryDeadline
    );
    event EscrowFunded(uint256 indexed orderId, address indexed buyer, uint256 amount);
    event DeliveryReported(uint256 indexed orderId, address indexed reporter, uint64 acceptanceDeadline);
    event FundsReleased(uint256 indexed orderId, address indexed seller, uint256 amount, address indexed actor);
    event FundsRefunded(uint256 indexed orderId, address indexed buyer, uint256 amount, address indexed actor);
    event EscrowCancelled(uint256 indexed orderId, address indexed actor);
    event DisputeFrozen(uint256 indexed orderId, address indexed actor);
    event DisputeSettled(uint256 indexed orderId, uint256 buyerAmount, uint256 sellerAmount, address indexed actor);
    event Withdrawn(address indexed account, uint256 amount);

    address public immutable administrator;
    address public disputeResolver;
    uint64 public fundingWindow = 2 days;
    uint64 public deliveryWindow = 14 days;
    uint64 public acceptanceWindow = 3 days;
    uint256 public orderCount;
    /// @notice Funds held by this contract for open orders plus credited, not yet withdrawn payouts. Always <= balance.
    uint256 public totalHeld;

    mapping(address => Kind) public sources;
    mapping(address => bool) public deliveryReporters;
    mapping(address => uint256) public pending;
    mapping(uint256 => Order) private orders;
    mapping(bytes32 => uint256) public orderBySource;
    bool private locked;

    constructor(address admin) {
        if (admin == address(0)) revert InvalidAddress();
        administrator = admin;
    }

    modifier onlyAdministrator() {
        if (msg.sender != administrator) revert Unauthorized();
        _;
    }

    modifier nonReentrant() {
        if (locked) revert Reentrancy();
        locked = true;
        _;
        locked = false;
    }

    // ------------------------------------------------------------------ configuration

    /// @notice Trust an auction contract and say which side the creator is on. Kind.None removes it.
    function setAuctionSource(address source, Kind kind) external onlyAdministrator {
        if (source == address(0) || source.code.length == 0) revert InvalidAddress();
        sources[source] = kind;
        emit SourceUpdated(source, kind);
    }

    function setDeliveryReporter(address reporter, bool authorized) external onlyAdministrator {
        if (reporter == address(0)) revert InvalidAddress();
        deliveryReporters[reporter] = authorized;
        emit DeliveryReporterUpdated(reporter, authorized);
    }

    function setDisputeResolver(address resolver) external onlyAdministrator {
        if (resolver == address(0) || resolver.code.length == 0) revert InvalidAddress();
        disputeResolver = resolver;
        emit DisputeResolverUpdated(resolver);
    }

    /// @notice Windows are snapshotted into each order when it is created; changing them never alters open orders.
    function setTerms(uint64 funding, uint64 delivery, uint64 acceptance) external onlyAdministrator {
        if (!_validWindow(funding) || !_validWindow(delivery) || !_validWindow(acceptance)) revert InvalidTerms();
        fundingWindow = funding;
        deliveryWindow = delivery;
        acceptanceWindow = acceptance;
        emit TermsUpdated(funding, delivery, acceptance);
    }

    // ------------------------------------------------------------------ views

    function getOrder(uint256 orderId) external view returns (Order memory order) {
        order = orders[orderId];
        if (order.status == Status.None) revert OrderNotFound(orderId);
    }

    function statusOf(uint256 orderId) external view returns (Status) {
        return orders[orderId].status;
    }

    // ------------------------------------------------------------------ order creation

    /// @notice Create an order from a finalized auction on a trusted contract. Anyone may call, once per auction.
    /// Forward: creator is the seller and the leader is the buyer. Reverse: creator is the buyer and the leader the seller.
    function createFromAuction(address source, uint256 auctionId) external returns (uint256 orderId) {
        Kind kind = sources[source];
        if (kind == Kind.None) revert SourceNotTrusted();
        bytes32 key = keccak256(abi.encode(source, auctionId));
        if (orderBySource[key] != 0) revert OrderExists(orderBySource[key]);

        Auction.Listing memory listing = Auction(source).getAuction(auctionId);
        if (listing.status != Auction.Status.Finalized || listing.leader == address(0) || listing.leadingPrice == 0) {
            revert AuctionNotSettled();
        }
        (address buyer, address seller) = kind == Kind.Forward
            ? (listing.leader, listing.creator) : (listing.creator, listing.leader);

        orderId = _create(buyer, seller, listing.leadingLotRef, listing.leadingPrice, source, auctionId);
        orderBySource[key] = orderId;
    }

    /// @notice Administrator records an approved fixed-price order (FR-04). The price is total wei.
    function createDirect(address buyer, address seller, bytes32 lotRef, uint256 price)
        external onlyAdministrator returns (uint256 orderId)
    {
        if (buyer == address(0) || seller == address(0) || buyer == seller) revert InvalidAddress();
        if (lotRef == bytes32(0) || price == 0) revert InvalidTerms();
        orderId = _create(buyer, seller, lotRef, price, address(0), 0);
    }

    function _create(address buyer, address seller, bytes32 lotRef, uint256 price, address source, uint256 sourceId)
        private returns (uint256 orderId)
    {
        orderId = ++orderCount;
        Order storage order = orders[orderId];
        order.buyer = buyer;
        order.seller = seller;
        order.price = price;
        order.lotRef = lotRef;
        order.source = source;
        order.sourceId = sourceId;
        order.fundingDeadline = uint64(block.timestamp) + fundingWindow;
        order.deliveryDeadline = order.fundingDeadline + deliveryWindow;
        order.acceptanceWindow = acceptanceWindow;
        order.status = Status.Created;
        emit EscrowCreated(orderId, buyer, seller, source, sourceId, lotRef, price, order.fundingDeadline, order.deliveryDeadline);
    }

    // ------------------------------------------------------------------ funding

    /// @notice Only the agreed buyer can fund, with the exact price, before the funding deadline.
    function fund(uint256 orderId) external payable {
        Order storage order = _require(orderId, Status.Created);
        if (msg.sender != order.buyer) revert NotBuyer();
        if (msg.value != order.price) revert WrongAmount();
        if (block.timestamp > order.fundingDeadline) revert DeadlinePassed();

        order.status = Status.Funded;
        totalHeld += msg.value;
        emit EscrowFunded(orderId, msg.sender, msg.value);
    }

    /// @notice Cancel an unfunded order. The parties or administrator any time; anyone after the funding deadline.
    function cancelUnfunded(uint256 orderId) external {
        Order storage order = _require(orderId, Status.Created);
        if (block.timestamp <= order.fundingDeadline
            && msg.sender != order.buyer && msg.sender != order.seller && msg.sender != administrator) {
            revert Unauthorized();
        }
        order.status = Status.Cancelled;
        emit EscrowCancelled(orderId, msg.sender);
    }

    // ------------------------------------------------------------------ delivery and settlement

    /// @notice A trusted reporter (logistics contract or service wallet) records delivery evidence and opens the
    ///         buyer's acceptance window. Reporting never releases funds.
    function reportDelivery(uint256 orderId) external {
        if (!deliveryReporters[msg.sender]) revert Unauthorized();
        Order storage order = _require(orderId, Status.Funded);
        order.status = Status.Delivered;
        order.acceptanceDeadline = uint64(block.timestamp) + order.acceptanceWindow;
        emit DeliveryReported(orderId, msg.sender, order.acceptanceDeadline);
    }

    /// @notice Buyer accepts delivery; the price is credited to the seller exactly once.
    function acceptDelivery(uint256 orderId) external {
        Order storage order = _require(orderId, Status.Delivered);
        if (msg.sender != order.buyer) revert NotBuyer();
        _release(orderId, order);
    }

    /// @notice Documented timeout: the buyer stayed silent through the acceptance window, so the seller is credited.
    function releaseAfterAcceptanceTimeout(uint256 orderId) external {
        Order storage order = _require(orderId, Status.Delivered);
        if (block.timestamp <= order.acceptanceDeadline) revert TooEarly();
        _release(orderId, order);
    }

    /// @notice Documented timeout: nothing was reported by the delivery deadline, so the buyer is credited a refund.
    function claimTimeoutRefund(uint256 orderId) external {
        Order storage order = _require(orderId, Status.Funded);
        if (msg.sender != order.buyer) revert NotBuyer();
        if (block.timestamp <= order.deliveryDeadline) revert TooEarly();

        order.status = Status.Refunded;
        pending[order.buyer] += order.price;
        emit FundsRefunded(orderId, order.buyer, order.price, msg.sender);
    }

    // ------------------------------------------------------------------ disputes (FR-17, FR-18)

    /// @notice Freeze ordinary settlement. Only the dispute contract may call. Allowed while funded, or while
    ///         delivered and still inside the acceptance window.
    function freezeForDispute(uint256 orderId) external {
        if (msg.sender != disputeResolver) revert Unauthorized();
        Order storage order = orders[orderId];
        bool allowed = order.status == Status.Funded
            || (order.status == Status.Delivered && block.timestamp <= order.acceptanceDeadline);
        if (!allowed) revert WrongStatus(order.status);
        order.status = Status.Disputed;
        emit DisputeFrozen(orderId, msg.sender);
    }

    /// @notice Credit a frozen order according to the arbitrator's decision. The split must equal the locked price.
    function settleDispute(uint256 orderId, uint256 buyerAmount, uint256 sellerAmount) external {
        if (msg.sender != disputeResolver) revert Unauthorized();
        Order storage order = _require(orderId, Status.Disputed);
        if (buyerAmount + sellerAmount != order.price) revert InvalidSplit();

        order.status = Status.Resolved;
        pending[order.buyer] += buyerAmount;
        pending[order.seller] += sellerAmount;
        emit DisputeSettled(orderId, buyerAmount, sellerAmount, msg.sender);
    }

    // ------------------------------------------------------------------ withdrawal

    /// @notice Pull credited funds. The balance is zeroed before the transfer.
    function withdraw() external nonReentrant {
        uint256 amount = pending[msg.sender];
        if (amount == 0) revert NothingToWithdraw();
        pending[msg.sender] = 0;
        totalHeld -= amount;
        (bool sent,) = msg.sender.call{value: amount}("");
        if (!sent) revert WithdrawFailed();
        emit Withdrawn(msg.sender, amount);
    }

    // ------------------------------------------------------------------ internals

    function _release(uint256 orderId, Order storage order) private {
        order.status = Status.Released;
        pending[order.seller] += order.price;
        emit FundsReleased(orderId, order.seller, order.price, msg.sender);
    }

    function _require(uint256 orderId, Status expected) private view returns (Order storage order) {
        order = orders[orderId];
        if (order.status != expected) revert WrongStatus(order.status);
    }

    function _validWindow(uint64 value) private pure returns (bool) {
        return value >= MIN_WINDOW && value <= MAX_WINDOW;
    }
}
