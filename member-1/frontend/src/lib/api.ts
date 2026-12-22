const BASE = import.meta.env.VITE_API_URL ?? "http://localhost:4000";
export async function api<T = any>(path: string, opts: RequestInit & { token?: string | null } = {}): Promise<T> {
  const { token, ...rest } = opts;
  const res = await fetch(BASE + path, {
    ...rest,
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(rest.headers ?? {}) },
  });
  if (res.status === 204) return undefined as T;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  return body;
}
