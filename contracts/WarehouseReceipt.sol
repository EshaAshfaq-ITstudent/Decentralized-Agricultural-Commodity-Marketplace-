// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Read-only view of Member 2's QualityCertificate registry.
interface ICertificateRegistry {
    function certificates(uint256 id) external view returns (
        bytes32 lotRef, bytes32 reportHash, address issuer, uint64 issuedAt, uint64 expiresAt, bool revoked
    );
    function isValid(uint256 id) external view returns (bool);
}

interface IERC721Receiver {
    function onERC721Received(address operator, address from, uint256 tokenId, bytes calldata data) external returns (bytes4);
}

/// @title WarehouseReceipt (FR-28 to FR-31)
/// @notice ERC-721 compatible platform claim on one whole warehouse lot. It is NOT legal title.
/// Lifecycle: Active -> Reserved -> Redeemed. Transfers are only possible while Active.
/// A redeemed receipt is terminal, but a later cycle may mint a fresh receipt for the same lot once no
/// active or reserved receipt remains.
contract WarehouseReceipt {
    enum Status { None, Active, Reserved, Redeemed }

    struct Receipt {
        bytes32 lotRef;
        uint256 quantityKg;      // integer base unit: kilograms
        uint256 certificateId;   // QualityCertificate id the receipt relies on
        bytes32 warehouseRef;    // opaque off-chain warehouse/location reference
        bytes32 orderRef;        // set while Reserved
        Status status;
        uint64 issuedAt;
    }

    error Unauthorized();
    error InvalidReceipt();
    error InvalidCertificate();
    error LotAlreadyReceipted();
    error WrongStatus();
    error NotTransferable();
    error UnsafeRecipient();

    event ManagerUpdated(address indexed manager, bool authorized);
    event OperatorUpdated(address indexed operator, bool authorized);
    event ReceiptMinted(uint256 indexed id, bytes32 indexed lotRef, address indexed holder, uint256 quantityKg, uint256 certificateId, bytes32 warehouseRef);
    event ReceiptReserved(uint256 indexed id, bytes32 indexed orderRef, address indexed by);
    event ReceiptReleased(uint256 indexed id, bytes32 indexed orderRef, address indexed by);
    event ReceiptRedeemed(uint256 indexed id, bytes32 indexed lotRef, address indexed by);
    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);
    event Approval(address indexed owner, address indexed approved, uint256 indexed tokenId);
    event ApprovalForAll(address indexed owner, address indexed operator, bool approved);

    string public constant name = "AgroTrust Warehouse Receipt";
    string public constant symbol = "AGRW";

    address public immutable administrator;
    ICertificateRegistry public immutable registry;
    uint256 public receiptCount;
    mapping(address => bool) public managers;   // warehouse managers: mint and redeem
    mapping(address => bool) public operators;  // trusted contracts (SupplyChain, Marketplace): reserve, release, redeem
    mapping(uint256 => Receipt) private _receipts;
    mapping(bytes32 => uint256) public receiptOfLot;
    mapping(uint256 => address) private _owners;
    mapping(address => uint256) private _balances;
    mapping(uint256 => address) private _approved;
    mapping(address => mapping(address => bool)) private _approvedForAll;

    constructor(address admin, ICertificateRegistry certificateRegistry) {
        if (admin == address(0) || address(certificateRegistry) == address(0)) revert Unauthorized();
        administrator = admin;
        registry = certificateRegistry;
    }

    modifier onlyAdmin() { if (msg.sender != administrator) revert Unauthorized(); _; }
    modifier onlyManager() { if (!managers[msg.sender]) revert Unauthorized(); _; }

    function setManager(address manager, bool authorized) external onlyAdmin {
        if (manager == address(0)) revert Unauthorized();
        managers[manager] = authorized;
        emit ManagerUpdated(manager, authorized);
    }

    function setOperator(address operator, bool authorized) external onlyAdmin {
        if (operator == address(0)) revert Unauthorized();
        operators[operator] = authorized;
        emit OperatorUpdated(operator, authorized);
    }

    // ---- lifecycle -------------------------------------------------------------------

    function mint(address holder, bytes32 lotRef, uint256 certificateId, uint256 quantityKg, bytes32 warehouseRef)
        external onlyManager returns (uint256 id)
    {
        if (holder == address(0) || lotRef == bytes32(0) || quantityKg == 0 || warehouseRef == bytes32(0)) revert InvalidReceipt();
        uint256 existing = receiptOfLot[lotRef];
        if (existing != 0) {
            Status existingStatus = _receipts[existing].status;
            if (existingStatus == Status.Active || existingStatus == Status.Reserved) revert LotAlreadyReceipted();
        }
        (bytes32 certLot,,,,,) = registry.certificates(certificateId);
        if (certLot != lotRef || !registry.isValid(certificateId)) revert InvalidCertificate();

        id = ++receiptCount;
        receiptOfLot[lotRef] = id;
        _receipts[id] = Receipt(lotRef, quantityKg, certificateId, warehouseRef, bytes32(0), Status.Active, uint64(block.timestamp));
        _owners[id] = holder;
        _balances[holder] += 1;
        emit Transfer(address(0), holder, id);
        emit ReceiptMinted(id, lotRef, holder, quantityKg, certificateId, warehouseRef);
    }

    function reserve(uint256 id, bytes32 orderRef) external {
        Receipt storage r = _receipts[id];
        if (r.status != Status.Active) revert WrongStatus();
        if (orderRef == bytes32(0)) revert InvalidReceipt();
        if (!_isHolderOrApproved(msg.sender, id) && !operators[msg.sender]) revert Unauthorized();
        delete _approved[id];
        r.status = Status.Reserved;
        r.orderRef = orderRef;
        emit ReceiptReserved(id, orderRef, msg.sender);
    }

    function release(uint256 id) external {
        Receipt storage r = _receipts[id];
        if (r.status != Status.Reserved) revert WrongStatus();
        if (!_isHolderOrApproved(msg.sender, id) && !operators[msg.sender]) revert Unauthorized();
        bytes32 orderRef = r.orderRef;
        r.status = Status.Active;
        r.orderRef = bytes32(0);
        emit ReceiptReleased(id, orderRef, msg.sender);
    }

    /// @notice Goods physically leave storage. Terminal: a redeemed receipt can never be reused.
    function redeem(uint256 id) external {
        if (!managers[msg.sender] && !operators[msg.sender]) revert Unauthorized();
        Receipt storage r = _receipts[id];
        if (r.status != Status.Active && r.status != Status.Reserved) revert WrongStatus();
        delete _approved[id];
        r.status = Status.Redeemed;
        emit ReceiptRedeemed(id, r.lotRef, msg.sender);
    }

    // ---- views -----------------------------------------------------------------------

    function receipts(uint256 id) external view returns (Receipt memory) { return _receipts[id]; }

    /// @notice True when the receipt exists, is not redeemed, and its certificate is still valid.
    function isBackedByValidCertificate(uint256 id) external view returns (bool) {
        Receipt storage r = _receipts[id];
        return (r.status == Status.Active || r.status == Status.Reserved) && registry.isValid(r.certificateId);
    }

    // ---- ERC-721 ---------------------------------------------------------------------

    function supportsInterface(bytes4 i) external pure returns (bool) {
        return i == 0x80ac58cd || i == 0x01ffc9a7;
    }

    function balanceOf(address owner) external view returns (uint256) {
        if (owner == address(0)) revert InvalidReceipt();
        return _balances[owner];
    }

    function ownerOf(uint256 id) public view returns (address owner) {
        owner = _owners[id];
        if (owner == address(0)) revert InvalidReceipt();
    }

    function getApproved(uint256 id) external view returns (address) {
        ownerOf(id);
        return _approved[id];
    }

    function isApprovedForAll(address owner, address operator) external view returns (bool) {
        return _approvedForAll[owner][operator];
    }

    function approve(address to, uint256 id) external {
        address owner = ownerOf(id);
        if (msg.sender != owner && !_approvedForAll[owner][msg.sender]) revert Unauthorized();
        if (_receipts[id].status != Status.Active) revert NotTransferable();
        _approved[id] = to;
        emit Approval(owner, to, id);
    }

    function setApprovalForAll(address operator, bool approved) external {
        _approvedForAll[msg.sender][operator] = approved;
        emit ApprovalForAll(msg.sender, operator, approved);
    }

    function transferFrom(address from, address to, uint256 id) public {
        address owner = ownerOf(id);
        if (owner != from || to == address(0)) revert InvalidReceipt();
        if (!_isHolderOrApproved(msg.sender, id)) revert Unauthorized();
        // Reserved or redeemed receipts can never move: no double reservation, no reuse.
        if (_receipts[id].status != Status.Active) revert NotTransferable();
        delete _approved[id];
        _balances[from] -= 1;
        _balances[to] += 1;
        _owners[id] = to;
        emit Transfer(from, to, id);
    }

    function safeTransferFrom(address from, address to, uint256 id) external { safeTransferFrom(from, to, id, ""); }

    function safeTransferFrom(address from, address to, uint256 id, bytes memory data) public {
        transferFrom(from, to, id);
        if (to.code.length != 0) {
            try IERC721Receiver(to).onERC721Received(msg.sender, from, id, data) returns (bytes4 ret) {
                if (ret != IERC721Receiver.onERC721Received.selector) revert UnsafeRecipient();
            } catch { revert UnsafeRecipient(); }
        }
    }

    function _isHolderOrApproved(address who, uint256 id) private view returns (bool) {
        address owner = ownerOf(id);
        return who == owner || _approved[id] == who || _approvedForAll[owner][who];
    }
}
