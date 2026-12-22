import { createContext, useContext, useState, ReactNode } from "react";
import { api } from "./api";

export type User = { id: number; email: string; name: string; role: string; verified: boolean };
type Ctx = { user: User | null; token: string | null; login: (e: string, p: string) => Promise<void>;
  register: (d: { email: string; name: string; password: string; role: string }) => Promise<void>; logout: () => void };
const AuthCtx = createContext<Ctx>(null!);
export const useAuth = () => useContext(AuthCtx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const saved = sessionStorage.getItem("agro");   // sessionStorage: cleared when the tab closes
  const init = saved ? JSON.parse(saved) : { user: null, token: null };
  const [state, setState] = useState<{ user: User | null; token: string | null }>(init);
  const set = (s: { user: User; token: string }) => { sessionStorage.setItem("agro", JSON.stringify(s)); setState(s); };
  const login = async (email: string, password: string) => set(await api("/auth/login", { method: "POST", body: JSON.stringify({ email, password }) }));
  const register = async (d: any) => set(await api("/auth/register", { method: "POST", body: JSON.stringify(d) }));
  const logout = () => { sessionStorage.removeItem("agro"); setState({ user: null, token: null }); };
  return <AuthCtx.Provider value={{ ...state, login, register, logout }}>{children}</AuthCtx.Provider>;
}
