import { ethers } from "ethers";
import fs from "node:fs";
import path from "node:path";

const RPC_URL = "http://127.0.0.1:8545";
const FUNDING_WINDOW = 86400;

async function main() {
    const provider = new ethers.JsonRpcProvider(RPC_URL);

    // Hardhat local node ka first unlocked development account
    const signer = await provider.getSigner(0);
    const admin = await signer.getAddress();

    console.log("Connected to local blockchain");
    console.log("Admin:", admin);
    console.log("Chain ID:", (await provider.getNetwork()).chainId.toString());

    const registryArtifact = JSON.parse(
        fs.readFileSync(
            "./artifacts/contracts/ParticipantRegistry.sol/ParticipantRegistry.json",
            "utf8"
        )
    );

    const marketplaceArtifact = JSON.parse(
        fs.readFileSync(
            "./artifacts/contracts/Marketplace.sol/Marketplace.json",
            "utf8"
        )
    );

    console.log("\nDeploying ParticipantRegistry...");

    const RegistryFactory = new ethers.ContractFactory(
        registryArtifact.abi,
        registryArtifact.bytecode,
        signer
    );

    const registry = await RegistryFactory.deploy(admin);
    await registry.waitForDeployment();

    const registryAddress = await registry.getAddress();
    console.log("ParticipantRegistry:", registryAddress);

    console.log("\nDeploying Marketplace...");

    const MarketplaceFactory = new ethers.ContractFactory(
        marketplaceArtifact.abi,
        marketplaceArtifact.bytecode,
        signer
    );

    const marketplace = await MarketplaceFactory.deploy(
        admin,
        registryAddress,
        FUNDING_WINDOW
    );

    await marketplace.waitForDeployment();

    const marketplaceAddress = await marketplace.getAddress();
    console.log("Marketplace:", marketplaceAddress);

    const deployment = {
        network: "localhost",
        chainId: Number((await provider.getNetwork()).chainId),
        deployedAt: new Date().toISOString(),
        admin,
        fundingWindow: FUNDING_WINDOW,
        contracts: {
            ParticipantRegistry: registryAddress,
            Marketplace: marketplaceAddress
        }
    };

    fs.writeFileSync(
        "./deployments/localhost.json",
        JSON.stringify(deployment, null, 2)
    );

    console.log("\nDeployment saved to deployments/localhost.json");
    console.log("\nDeployment completed successfully!");

    await provider.destroy();
}

main().catch((error) => {
    console.error("\nDeployment failed:", error);
    process.exitCode = 1;
});
