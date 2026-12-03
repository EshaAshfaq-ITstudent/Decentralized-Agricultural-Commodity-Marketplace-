// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

contract QualityCertificate {
    struct Certificate {
        bytes32 lotRef;
        bytes32 reportHash;
        address issuer;
        uint64 issuedAt;
        uint64 expiresAt;
        bool revoked;
    }

    error Unauthorized();
    error InvalidInspector();
    error InvalidCertificate();
    error CertificateAlreadyRevoked();

    event InspectorUpdated(address indexed inspector, bool authorized);
    event CertificateIssued(uint256 indexed id, bytes32 indexed lotRef, address indexed issuer, bytes32 reportHash, uint64 expiresAt);
    event CertificateRevoked(uint256 indexed id, address indexed revokedBy);

    address public immutable administrator;
    uint256 public certificateCount;
    mapping(address => bool) public inspectors;
    mapping(uint256 => Certificate) public certificates;

    constructor(address admin) {
        if (admin == address(0)) revert Unauthorized();
        administrator = admin;
    }

    function setInspector(address inspector, bool authorized) external {
        if (msg.sender != administrator) revert Unauthorized();
        if (inspector == address(0)) revert InvalidInspector();

        inspectors[inspector] = authorized;
        emit InspectorUpdated(inspector, authorized);
    }

    function issue(bytes32 lotRef, bytes32 reportHash, uint64 expiresAt) external returns (uint256 id) {
        if (!inspectors[msg.sender]) revert Unauthorized();
        if (lotRef == bytes32(0) || reportHash == bytes32(0) || expiresAt <= block.timestamp) {
            revert InvalidCertificate();
        }

        id = ++certificateCount;
        certificates[id] = Certificate(lotRef, reportHash, msg.sender, uint64(block.timestamp), expiresAt, false);
        emit CertificateIssued(id, lotRef, msg.sender, reportHash, expiresAt);
    }

    function revoke(uint256 id) external {
        Certificate storage certificate = certificates[id];
        if (certificate.issuer == address(0)) revert InvalidCertificate();
        if (msg.sender != administrator && !(msg.sender == certificate.issuer && inspectors[msg.sender])) {
            revert Unauthorized();
        }
        if (certificate.revoked) revert CertificateAlreadyRevoked();

        certificate.revoked = true;
        emit CertificateRevoked(id, msg.sender);
    }

    function isValid(uint256 id) external view returns (bool) {
        Certificate storage certificate = certificates[id];
        return certificate.issuer != address(0) && !certificate.revoked && block.timestamp < certificate.expiresAt;
    }
}
