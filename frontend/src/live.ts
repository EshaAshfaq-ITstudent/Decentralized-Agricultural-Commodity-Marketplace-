import { useEffect, useRef, useState } from "react";
import { rpc } from "./chain";

export type ChainClock = { now: number; block: number; ready: boolean };

/**
 * Live chain clock. Polls the latest block number and the PENDING block timestamp, which is exactly the time
 * the next transaction will be stamped with (this stays correct after a local time jump). Between polls the
 * clock ticks every second so countdowns move smoothly. Polling pauses while the tab is hidden.
 */
export function useChainClock(pollMs = 2000): ChainClock {
  const [state, setState] = useState({ block: 0, pending: 0, fetchedAt: 0, ready: false });
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000));
  const alive = useRef(true);

  useEffect(() => {
    alive.current = true;
    async function poll() {
      if (document.hidden) return;
      try {
        const [block, pending] = await Promise.all([rpc.getBlockNumber(), rpc.send("eth_getBlockByNumber", ["pending", false])]);
        const stamp = pending?.timestamp ? Number(BigInt(pending.timestamp)) : Math.floor(Date.now() / 1000);
        if (alive.current) setState({ block, pending: stamp, fetchedAt: Date.now(), ready: true });
      } catch { if (alive.current) setState((current) => ({ ...current, ready: false })); }
    }
    void poll();
    const timer = window.setInterval(poll, pollMs);
    const visible = () => { if (!document.hidden) void poll(); };
    document.addEventListener("visibilitychange", visible);
    return () => { alive.current = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", visible); };
  }, [pollMs]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Math.floor(Date.now() / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const chainNow = state.ready ? state.pending + Math.max(0, Math.floor((Date.now() - state.fetchedAt) / 1000)) : now;
  void now; // the one-second tick re-renders this hook so chainNow advances
  return { now: chainNow, block: state.block, ready: state.ready };
}

/** Re-run a loader whenever `key` changes (for example block number plus wallet). Never overlaps two runs and never misses the last change. */
export function useRefreshOnBlock(key: string | number, load: () => Promise<void>, enabled = true) {
  const running = useRef(false);
  const latest = useRef(load);
  const wanted = useRef(key);
  latest.current = load;
  wanted.current = key;
  useEffect(() => {
    if (!enabled || running.current) return;
    const run = async () => {
      running.current = true;
      let used = wanted.current;
      try {
        do { used = wanted.current; await latest.current().catch(() => undefined); } while (used !== wanted.current);
      } finally { running.current = false; }
    };
    void run();
  }, [key, enabled]);
}
