import { formatEther, parseEther } from "ethers";

export function parseTotalEth(input) {
  if (!/^\d+(\.\d{1,18})?$/.test(input)) throw new Error("Enter a total ETH price with up to 18 decimals.");
  const wei = parseEther(input);
  if (wei <= 0n || wei >= 2n ** 256n) throw new Error("Total ETH price must be positive and fit on chain.");
  return wei;
}

export function showTotalEth(wei) {
  const formatted = formatEther(wei);
  if (wei > 0n && wei < 1_000_000_000_000n) return formatted + " ETH (" + wei + " wei)";
  return formatted + " ETH";
}

export function localChainTime(blockTimestamp, wallSeconds = Math.floor(Date.now() / 1000)) {
  return Math.max(blockTimestamp, wallSeconds);
}

export function deadlineFromLatest(blockTimestamp, durationSeconds, wallSeconds) {
  if (!Number.isSafeInteger(durationSeconds) || durationSeconds < 1) throw new Error("Duration must be a positive whole number of seconds.");
  return localChainTime(blockTimestamp, wallSeconds) + durationSeconds;
}
