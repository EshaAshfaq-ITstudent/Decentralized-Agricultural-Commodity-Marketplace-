import { FormEvent, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";

export default function Login() {
  const { login, register } = useAuth(); const nav = useNavigate();
  const [mode, setMode] = useState<"login" | "register">("login");
  const [f, setF] = useState({ email: "", password: "", name: "", role: "FARMER" });
  const [err, setErr] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault(); setErr("");
    try { mode === "login" ? await login(f.email, f.password) : await register(f); nav("/"); }
    catch (x: any) { setErr(x.message); }
  }
  const set = (k: string) => (e: any) => setF({ ...f, [k]: e.target.value });
  return (
    <form onSubmit={submit} className="mx-auto max-w-sm space-y-4 rounded border border-line bg-white p-6">
      <h1 className="text-xl font-bold">{mode === "login" ? "Sign in" : "Create account"}</h1>
      {mode === "register" && <>
        <label className="block text-sm">Full name<input className="field-input mt-1" value={f.name} onChange={set("name")} required /></label>
        <label className="block text-sm">I am a<select className="field-input mt-1" value={f.role} onChange={set("role")}>
          {["FARMER", "BUYER", "INSPECTOR", "WAREHOUSE", "CARRIER"].map((r) => <option key={r}>{r}</option>)}</select></label></>}
      <label className="block text-sm">Email<input type="email" className="field-input mt-1" value={f.email} onChange={set("email")} required /></label>
      <label className="block text-sm">Password<input type="password" minLength={8} className="field-input mt-1" value={f.password} onChange={set("password")} required /></label>
      {err && <p role="alert" className="text-sm text-red-700">{err}</p>}
      <button className="btn w-full">{mode === "login" ? "Sign in" : "Create account"}</button>
      <button type="button" className="text-sm underline" onClick={() => setMode(mode === "login" ? "register" : "login")}>
        {mode === "login" ? "New here? Create an account" : "Have an account? Sign in"}</button>
      {mode === "register" && <p className="text-xs text-ink/60">An admin must verify your account before you can trade.</p>}
    </form>);
}
