import { ethers } from "ethers";
import fs from "node:fs";

const provider = new ethers.JsonRpcProvider("http://127.0.0.1:8545");

async function main() {
    const deployment = JSON.parse(
        fs.readFileSync("./deployments/localhost.json", "utf8")
    );

    const registryArtifact = JSON.parse(
        fs.readFileSync("./artifacts/contracts/ParticipantRegistry.sol/ParticipantRegistry.json", "utf8")
    );

    const marketplaceArtifact = JSON.parse(
        fs.readFileSync("./artifacts/contracts/Marketplace.sol/Marketplace.json", "utf8")
    );

    const registry = new ethers.Contract(
        deployment.contracts.ParticipantRegistry,
        registryArtifact.abi,
        provider
    );

    const marketplace = new ethers.Contract(
        deployment.contracts.Marketplace,
        marketplaceArtifact.abi,
        provider
    );

    const admin = deployment.admin;

    console.log("========== ON-CHAIN VERIFICATION ==========");

    const registryAdminRole = await registry.DEFAULT_ADMIN_ROLE();
    const marketplaceAdminRole = await marketplace.DEFAULT_ADMIN_ROLE();

    const registryAdmin = await registry.hasRole(registryAdminRole, admin);
    const marketplaceAdmin = await marketplace.hasRole(marketplaceAdminRole, admin);

    const linkedRegistry = await marketplace.registry();
    const fundingWindow = await marketplace.fundingWindow();

    console.log("\nParticipantRegistry");
    console.log("Address:", await registry.getAddress());
    console.log("Admin permission:", registryAdmin);

    console.log("\nMarketplace");
    console.log("Address:", await marketplace.getAddress());
    console.log("Admin permission:", marketplaceAdmin);
    console.log("Linked Registry:", linkedRegistry);
    console.log("Funding window:", fundingWindow.toString(), "seconds");

    console.log("\n========== RESULT ==========");

    const linkedCorrectly =
        linkedRegistry.toLowerCase() ===
        deployment.contracts.ParticipantRegistry.toLowerCase();

    console.log("Registry link correct:", linkedCorrectly);

    if (registryAdmin && marketplaceAdmin && linkedCorrectly &&
        fundingWindow === 86400n) {
        console.log("\nSUCCESS: Both contracts are configured correctly.");
    } else {
        console.log("\nWARNING: One or more checks failed.");
    }

    await provider.destroy();
}

main().catch((error) => {
    console.error("Verification failed:", error);
    process.exitCode = 1;
});
