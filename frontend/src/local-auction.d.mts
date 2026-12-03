export function parseTotalEth(input: string): bigint;
export function showTotalEth(wei: bigint): string;
export function localChainTime(blockTimestamp: number, wallSeconds?: number): number;
export function deadlineFromLatest(blockTimestamp: number, durationSeconds: number, wallSeconds?: number): number;
