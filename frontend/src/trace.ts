/* Live request tracing: observes the app's real fetch calls (API, RPC, data files).
   Only method, host, path, status and duration are kept. Never headers, bodies or query strings. */
export type Target = "chain" | "api" | "web";
export type Hop = { id: number; at: number; target: Target; label: string; host: string; status?: number; ms?: number; ok?: boolean };
export type Trace = { hops: Hop[]; total: number; failed: number; pending: number };

let state: Trace = { hops: [], total: 0, failed: 0, pending: 0 };
let nextId = 0;
const listeners = new Set<() => void>();
const publish = (next: Trace) => { state = next; listeners.forEach((listener) => listener()); };
export const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
export const snapshot = () => state;

/** JSON-RPC method names only, so a chain call reads as "eth_blockNumber" instead of "POST /". */
function rpcMethods(body: unknown) {
  try {
    const text = typeof body === "string" ? body : body instanceof Uint8Array ? new TextDecoder().decode(body) : "";
    const parsed = JSON.parse(text);
    const names = [...new Set((Array.isArray(parsed) ? parsed : [parsed]).map((call) => call?.method).filter((name) => typeof name === "string"))];
    return names.join(", ");
  } catch { return ""; }
}

function describe(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(input instanceof Request ? input.url : String(input), location.href);
  const method = (init?.method ?? (input instanceof Request ? input.method : "GET")).toUpperCase();
  const rpc = url.port === "8545" ? rpcMethods(init?.body) : "";
  const target: Target = url.port === "8545" ? "chain" : /^\/(member|quality|risk|price|delivery)[-\w]*api\//.test(url.pathname) ? "api" : "web";
  return { target, host: url.host, label: rpc || method + " " + url.pathname };
}

const original = window.fetch.bind(window);
window.fetch = async (input, init) => {
  let hop: Hop;
  try { hop = { id: ++nextId, at: Date.now(), ...describe(input, init) }; } catch { return original(input, init); }
  const started = performance.now();
  publish({ ...state, hops: [hop, ...state.hops].slice(0, 40), total: state.total + 1, pending: state.pending + 1 });
  const finish = (status: number, ok: boolean) => publish({ ...state, pending: state.pending - 1, failed: state.failed + (ok ? 0 : 1),
    hops: state.hops.map((item) => item.id === hop.id ? { ...item, status, ok, ms: Math.round(performance.now() - started) } : item) });
  try {
    const response = await original(input, init);
    finish(response.status, response.ok);
    return response;
  } catch (error) {
    finish(0, false);
    throw error;
  }
};
