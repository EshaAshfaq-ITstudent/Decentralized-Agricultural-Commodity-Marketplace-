import { ethers } from "ethers";
import fs from "node:fs";

const RPC_URL = "http://127.0.0.1:8545";

async function main() {
    const provider = new ethers.JsonRpcProvider(RPC_URL);

    const deployment = JSON.parse(
        fs.readFileSync("./deployments/localhost.json", "utf8")
    );

    const registryArtifact = JSON.parse(
        fs.readFileSync("./artifacts/contracts/ParticipantRegistry.sol/ParticipantRegistry.json", "utf8")
    );

    const marketplaceArtifact = JSON.parse(
        fs.readFileSync("./artifacts/contracts/Marketplace.sol/Marketplace.json", "utf8")
    );

    const network = await provider.getNetwork();

    if (network.chainId !== 31337n) {
        throw new Error("Wrong network. Expected local Hardhat chain 31337.");
    }

    const registryAddress = deployment.contracts.ParticipantRegistry;
    const marketplaceAddress = deployment.contracts.Marketplace;

    if (
        await provider.getCode(registryAddress) === "0x" ||
        await provider.getCode(marketplaceAddress) === "0x"
    ) {
        throw new Error("Contract code not found. Check deployment and node.");
    }

    const admin = await provider.getSigner(0);
    const farmer = await provider.getSigner(1);
    const inspector = await provider.getSigner(2);
    const buyer = await provider.getSigner(3);

    const adminAddress = await admin.getAddress();
    const farmerAddress = await farmer.getAddress();
    const inspectorAddress = await inspector.getAddress();
    const buyerAddress = await buyer.getAddress();

    const registry = new ethers.Contract(
        registryAddress,
        registryArtifact.abi,
        admin
    );

    const marketplace = new ethers.Contract(
        marketplaceAddress,
        marketplaceArtifact.abi,
        admin
    );

    async function confirm(label, tx) {
        const receipt = await tx.wait();
        console.log("SUCCESS:", label);
        console.log("Transaction:", receipt.hash);
    }

    console.log("\n========== AGROTRUST WORKFLOW ==========");
    console.log("Admin:", adminAddress);
    console.log("Farmer:", farmerAddress);
    console.log("Inspector:", inspectorAddress);
    console.log("Buyer:", buyerAddress);

    // 1. Verify participants
    console.log("\nSTEP 1: Admin verifies participants");

    await confirm(
        "Farmer verified",
        await registry.verifyParticipant(
            farmerAddress,
            await registry.FARMER_ROLE()
        )
    );

    await confirm(
        "Inspector verified",
        await registry.verifyParticipant(
            inspectorAddress,
            await registry.INSPECTOR_ROLE()
        )
    );

    await confirm(
        "Buyer verified",
        await registry.verifyParticipant(
            buyerAddress,
            await registry.BUYER_ROLE()
        )
    );

    // Generate unique demo identifiers
    const batchId = ethers.keccak256(
        ethers.toUtf8Bytes("AGROTRUST-DEMO-" + Date.now())
    );

    const cropCode = ethers.encodeBytes32String("WHEAT");
    const certificateHash = ethers.keccak256(
        ethers.toUtf8Bytes("AGROTRUST-DEMO-CERTIFICATE-" + Date.now())
    );

    // 2. Farmer registers a lot
    console.log("\nSTEP 2: Farmer registers wheat lot");

    const farmerMarketplace = marketplace.connect(farmer);

    await confirm(
        "Wheat lot registered",
        await farmerMarketplace.registerLot(
            batchId,
            cropCode,
            1000,
            1
        )
    );

    // 3. Inspector verifies lot
    console.log("\nSTEP 3: Inspector verifies lot");

    const inspectorMarketplace = marketplace.connect(inspector);

    await confirm(
        "Wheat lot inspected and verified",
        await inspectorMarketplace.verifyLot(
            batchId,
            certificateHash
        )
    );

    // 4. Farmer lists lot
    console.log("\nSTEP 4: Farmer lists lot");

    await confirm(
        "Wheat lot listed at 250 token units per kg",
        await farmerMarketplace.listLot(batchId, 250)
    );

    // 5. Buyer reserves lot
    console.log("\nSTEP 5: Buyer reserves lot");

    const buyerMarketplace = marketplace.connect(buyer);

    await confirm(
        "Buyer reserved wheat lot",
        await buyerMarketplace.reserveFixedPrice(batchId)
    );

    // 6. Read final state
    console.log("\nSTEP 6: Verify final lot state");

    const lot = await marketplace.getLot(batchId);

    console.log("Batch ID:", batchId);
    console.log("Seller:", lot.seller);
    console.log("Crop code:", ethers.decodeBytes32String(lot.cropCode));
    console.log("Quantity:", lot.quantity.toString(), "kg");
    console.log("Grade:", lot.grade.toString());
    console.log("Verified:", lot.verified);
    console.log("Certificate hash:", lot.certificateHash);
    console.log("Price per kg:", lot.pricePerUnit.toString());
    console.log("Reserved for:", lot.reservedFor);
    console.log("Status:", lot.status.toString(), "(3 = Reserved)");

    if (
        lot.seller.toLowerCase() !== farmerAddress.toLowerCase() ||
        lot.reservedFor.toLowerCase() !== buyerAddress.toLowerCase() ||
        lot.verified !== true ||
        lot.status !== 3n
    ) {
        throw new Error("Final workflow verification failed.");
    }

    console.log("\nSUCCESS: Complete farmer-to-buyer workflow passed!");

    await provider.destroy();
}

main().catch((error) => {
    console.error("\nWORKFLOW FAILED:", error);
    process.exitCode = 1;
});
