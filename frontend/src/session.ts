const key = "agrotrust-local-session";
type Session = { token: string; account: string; expiresAt: number };

export function readSession(): Session | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(key) ?? "null");
    if (saved && typeof saved.token === "string" && typeof saved.account === "string" && saved.expiresAt > Date.now()) return saved;
    sessionStorage.removeItem(key);
  } catch { return undefined; }
}

export function saveSession(session?: Session) {
  try {
    if (session) sessionStorage.setItem(key, JSON.stringify(session));
    else sessionStorage.removeItem(key);
  } catch {
    // A browser that blocks storage can still use the current in-memory session.
  }
}
