# AgroTrust local wallet setup for teammates

Use this guide to connect to an existing AgroTrust development session on Windows, import the five demo wallets, and verify Inspector access. The wallets contain only test ETH. Each teammate needs their own running local session unless they already share the same machine. A loopback address such as 127.0.0.1 always points to the machine running Chrome.

## 1. Confirm the application is running

Open [Marketplace](http://127.0.0.1:5174/auctions). From the app repository root, the following checks the existing isolated demo without starting services:

~~~powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\Start-AgroTrust.ps1 -IsolatedDemo -CheckOnly
~~~

Use the active demo profile if the team started it with a different profile name. If the check fails, consult the [handover](member-2-handover.md) and [demo guide](member-2-final-demo.md) before taking recovery steps. Keep a running Hardhat process intact. The instructions below do not create records, fund wallets, or change contract permissions.

## 2. Set up Chrome and MetaMask

1. Click the Chrome profile icon, then **Add Chrome profile → Stay signed out**. Name the profile **AgroTrust Test**.
2. Install the [official MetaMask extension](https://metamask.com/download) in that profile. Open it and choose **Create a new wallet → Use Secret Recovery Phrase** to keep the test wallet separate from Google, Apple, or Telegram login. Complete the password and recovery steps privately, then click **Open wallet**.
3. In Windows, open **Settings → System → Clipboard**. Turn off clipboard history and device sync before copying keys. Keep passwords, recovery words, and private keys out of chats, screenshots, and GitHub. These standard Hardhat accounts are publicly reproducible. Use them only on the local test chain.

## 3. Add AgroTrust Local

In MetaMask, open **☰ → Networks → Add a custom network**. Enter the following and click **Save**:

| Field | Value |
| --- | --- |
| Network name | AgroTrust Local |
| Default RPC URL | `http://127.0.0.1:8545` |
| Chain ID | `31337` |
| Currency symbol | `ETH` |
| Block explorer URL | Leave blank |

A new Chrome profile has its own MetaMask installation and network settings.

## 4. Import the five wallets

| Label | Index | Public address |
| --- | ---: | --- |
| Farmer / Riverbend Growers | 3 | `0x90f79bf6eb2c4f870365e785982e1f101e93b906` |
| Buyer A / Crescent Flour Mill | 4 | `0x15d34aaf54267db7d7c367839aaf71a00a2c6a65` |
| Buyer B / Greenfield Feed Works | 6 | `0x976ea74026e726554db657fa54763abd0c3a0aa9` |
| Inspector | 2 | `0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc` |
| Admin | 0 | `0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266` |

Buyer A is the seeded forward bidder. Buyer B is the seeded reverse-auction requester. Inspector can review the queue and issue certificates when authorized by the active registry. Admin manages inspector authorization and does not automatically inherit Inspector access.

Open PowerShell at the app repository root. This assumes the existing workspace layout, with the contracts checkout in the sibling folder `agrotrust-contracts` and the installed frontend and Hardhat packages. Paste the block once per PowerShell session. It checks the running chain and the derived public address before copying one key. It prints only the public address and the current local balance.

~~~powershell
function Copy-AgroTrustDevKey {
    param([Parameter(Mandatory)][ValidateSet(0,2,3,4,6)][int]$Index)
    Push-Location .\frontend -ErrorAction Stop
    try {
        $result = @'
import { HDNodeWallet, formatEther } from "ethers";
import { EDR_NETWORK_MNEMONIC } from "../../agrotrust-contracts/node_modules/hardhat/dist/src/internal/builtin-plugins/network-manager/edr/edr-constants.js";

async function rpc(method, params = []) {
    const response = await fetch("http://127.0.0.1:8545", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: AbortSignal.timeout(5000)
    });
    const data = await response.json();
    if (!response.ok || data.error) throw new Error("Local RPC check failed.");
    return data.result;
}

const index = Number(process.argv[2]);
if (await rpc("eth_chainId") !== "0x7a69") throw new Error("Expected chain 31337.");
const accounts = await rpc("eth_accounts");
const wallet = HDNodeWallet.fromPhrase(EDR_NETWORK_MNEMONIC, "", "m/44'/60'/0'/0/" + index);
if (wallet.address.toLowerCase() !== accounts[index]?.toLowerCase()) {
    throw new Error("The derived address does not match the running node.");
}
const balance = formatEther(await rpc("eth_getBalance", [wallet.address, "latest"]));
process.stdout.write(JSON.stringify({ address: wallet.address, balance, key: wallet.privateKey }));
'@ | node --input-type=module - $Index

        if ($LASTEXITCODE -ne 0 -or !$result) { throw 'Verification failed. Clipboard was not changed.' }
        $wallet = $result | ConvertFrom-Json
        if ($wallet.key -notmatch '^0x[0-9a-fA-F]{64}$') { throw 'Invalid key. Clipboard was not changed.' }
        Set-Clipboard -Value $wallet.key
        Write-Host "$($wallet.address) | $($wallet.balance) test ETH | Key copied"
    } finally {
        Remove-Variable result,wallet -ErrorAction SilentlyContinue
        Pop-Location
    }
}
~~~

For each account, open **MetaMask account selector → Add wallet → Import an account → Private key**. Run just one command, paste directly into MetaMask, and click **Import**. Compare the imported public address with the table and rename it in **Account details**. Run the clipboard-clearing command immediately after pasting each key.

~~~powershell
Copy-AgroTrustDevKey 3  # Farmer
Copy-AgroTrustDevKey 4  # Buyer A
Copy-AgroTrustDevKey 6  # Buyer B
Copy-AgroTrustDevKey 2  # Inspector
Copy-AgroTrustDevKey 0  # Admin

Set-Clipboard -Value 'Cleared'
~~~

If PowerShell says the command is unrecognized, paste the function again in that terminal. If verification fails, stop and check the local node and account profile before pasting anything. MetaMask's **All default networks** portfolio may show zero ETH for public networks. The PowerShell balance is from AgroTrust Local.

## 5. Connect and switch the app to AgroTrust Local

1. In the same Chrome profile, type `http://127.0.0.1:5174/auctions` in Chrome's address bar. Open the MetaMask fox icon. If the site row shows **Not connected**, use **Connect** next to `127.0.0.1:5174` and confirm the intended test account.
2. In MetaMask's site row for `127.0.0.1:5174`, open the current network dropdown and select **AgroTrust Local**. If the app prompts to switch, confirm **AgroTrust Local**. The app header's **Local test network** text is a status indicator.
3. If needed, click **Connect MetaMask** again. Confirm that the header displays the intended wallet address and **Local test network**.

If the app displays **Wrong network** and the site switcher is unavailable, the verified fallback is to open the Chrome Console on the local Marketplace tab with **Ctrl+Shift+J** and type this single request by hand. Keep Chrome's paste protection enabled. Approve the MetaMask switch to AgroTrust Local if prompted.

~~~js
ethereum.request({method:"wallet_switchEthereumChain",params:[{chainId:"0x7a69"}]})
~~~

[MetaMask guide to per-site network switching](https://support.metamask.io/configure/networks/how-to-change-networks/)

## 6. Verify Inspector and an existing certificate

1. Select **Inspector** in MetaMask. In the site row for `127.0.0.1:5174`, click **Connect** if this account still shows **Not connected**. Confirm the site account and check the app header for the Inspector address.
2. Open **Inspector queue** in the app sidebar and sign the login message if prompted. If an old wallet is shown as signed in, use **Clear session** and sign again with Inspector.
3. Click the **Inspector queue** button beside **My requests** to load the records. Seeing records or an empty queue without an authorization error confirms access.
4. Open an existing **Certificate** link from a certified record and check **Verification status**. Certificate IDs vary by local session. Leave approvals, rejections, issuance, and revocation alone during this read-only check.

On December 4, 2026, the active demo had funded balances for all five addresses and the registry authorized Inspector #2. A browser session using MetaMask signed in as Inspector, loaded the queue, and opened Certificate #6. The certificate's status label was not separately recorded.
