import { useRef, useState } from "react";
import { signer } from "./chain";
import { readSession, saveSession } from "./session";

/** Wallet-signed session for the Member API (same session store the other workspace pages use). */
export function useApi() {
  const [saved, setSaved] = useState(readSession);
  const session = saved?.token ?? "";
  // The token is also kept in a ref so a request made right after signIn() uses the new token, not the previous render's.
  const token = useRef(session);
  token.current = session || token.current;

  async function request<T>(path: string, method = "GET", body?: object | Uint8Array, contentType?: string): Promise<T> {
    const response = await fetch("/member-api" + path, {
      method,
      headers: { ...(token.current ? { Authorization: "Bearer " + token.current } : {}),
        ...(contentType ? { "Content-Type": contentType } : body && !(body instanceof Uint8Array) ? { "Content-Type": "application/json" } : {}) },
      body: body instanceof Uint8Array ? (body as BodyInit) : body ? JSON.stringify(body) : undefined,
    });
    const result = await response.json().catch(() => null);
    if (response.status === 401 && token.current) { token.current = ""; saveSession(); setSaved(undefined); }
    if (!response.ok || result === null) throw new Error(result?.error || "Member API unavailable. Start the backend service.");
    return result as T;
  }

  async function signIn() {
    const connected = await signer();
    const walletAddress = await connected.getAddress();
    const call = async (path: string, body: object) => {
      const response = await fetch("/member-api" + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result) throw new Error(result?.error || "Member API unavailable. Start the backend service.");
      return result;
    };
    const { message } = await call("/auth/challenge", { wallet: walletAddress });
    const signature = await connected.signMessage(message);
    const { token: issued, expiresIn } = await call("/auth/session", { wallet: walletAddress, signature });
    token.current = issued;
    const current = { token: issued, account: walletAddress, expiresAt: Date.now() + expiresIn * 1000 };
    saveSession(current);
    setSaved(current);
  }

  const signOut = () => { token.current = ""; saveSession(); setSaved(undefined); };
  return { session, account: saved?.account ?? "", request, signIn, signOut };
}
