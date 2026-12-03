// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {QualityCertificate} from "../contracts/QualityCertificate.sol";
import {TestBase} from "./TestBase.sol";

contract QualityCertificateTest is TestBase {
    QualityCertificate private registry;
    address private constant INSPECTOR = address(0xA1);
    address private constant OTHER = address(0xA2);
    bytes32 private constant LOT = keccak256("lot");
    bytes32 private constant REPORT = keccak256("report");
    uint64 private expiry;

    function setUp() public {
        registry = new QualityCertificate(address(this));
        registry.setInspector(INSPECTOR, true);
        expiry = uint64(block.timestamp + 1 days);
    }

    function testCertificateStoresReportAndExpiresAtBoundary() public {
        uint256 id = issue();
        (bytes32 lot, bytes32 report, address issuer, uint64 issuedAt, uint64 expiresAt, bool revoked) =
            registry.certificates(id);
        require(lot == LOT && report == REPORT && issuer == INSPECTOR, "provenance");
        require(issuedAt == block.timestamp && expiresAt == expiry && !revoked, "lifecycle");
        require(registry.isValid(id), "valid on issue");
        require(!registry.isValid(id + 1), "unknown certificate");
        vm.warp(expiry);
        require(!registry.isValid(id), "expired");
    }

    function testIssuanceRequiresInspectorAndCompleteFutureDatedData() public {
        vm.prank(OTHER);
        vm.expectRevert(QualityCertificate.Unauthorized.selector);
        registry.setInspector(OTHER, true);
        vm.prank(OTHER);
        vm.expectRevert(QualityCertificate.Unauthorized.selector);
        registry.issue(LOT, REPORT, expiry);
        vm.prank(INSPECTOR);
        vm.expectRevert(QualityCertificate.InvalidCertificate.selector);
        registry.issue(bytes32(0), REPORT, expiry);
        vm.prank(INSPECTOR);
        vm.expectRevert(QualityCertificate.InvalidCertificate.selector);
        registry.issue(LOT, bytes32(0), expiry);
        vm.prank(INSPECTOR);
        vm.expectRevert(QualityCertificate.InvalidCertificate.selector);
        registry.issue(LOT, REPORT, uint64(block.timestamp));
    }

    function testOnlyAdministratorOrActiveIssuerCanRevoke() public {
        uint256 id = issue();
        registry.setInspector(OTHER, true);
        vm.prank(OTHER);
        vm.expectRevert(QualityCertificate.Unauthorized.selector);
        registry.revoke(id);
        vm.prank(INSPECTOR);
        registry.revoke(id);
        require(!registry.isValid(id), "revoked");
        vm.expectRevert(QualityCertificate.CertificateAlreadyRevoked.selector);
        registry.revoke(id);
    }

    function testInspectorRemovalPreservesExistingRecordUntilExplicitRevocation() public {
        uint256 id = issue();
        registry.setInspector(INSPECTOR, false);
        require(registry.isValid(id), "historical authorization");
        vm.prank(INSPECTOR);
        vm.expectRevert(QualityCertificate.Unauthorized.selector);
        registry.issue(LOT, REPORT, expiry);
        vm.prank(INSPECTOR);
        vm.expectRevert(QualityCertificate.Unauthorized.selector);
        registry.revoke(id);
        registry.revoke(id);
        require(!registry.isValid(id), "admin revocation");
    }

    function issue() private returns (uint256) {
        vm.prank(INSPECTOR);
        return registry.issue(LOT, REPORT, expiry);
    }
}
