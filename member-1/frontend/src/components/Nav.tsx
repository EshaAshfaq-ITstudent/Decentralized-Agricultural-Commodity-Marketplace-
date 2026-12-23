import { Link, NavLink } from "react-router-dom";
import { useAuth } from "../lib/auth";

export default function Nav() {
  const { user, logout } = useAuth();
  const cls = ({ isActive }: { isActive: boolean }) => `px-2 py-1 text-sm ${isActive ? "border-b-2 border-wheat font-medium" : "text-ink/70"}`;
  return (
    <header className="border-b border-line bg-white">
      <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
        <Link to="/" className="text-lg font-bold text-field">AgroTrust</Link>
        <nav aria-label="Main" className="flex items-center gap-3">
          <NavLink to="/" end className={cls}>Catalogue</NavLink>
          <NavLink to="/prices" className={cls}>Prices</NavLink>
          {user?.role === "FARMER" && <NavLink to="/farmer" className={cls}>My lots</NavLink>}
          {user ? <button className="btn-ghost" onClick={logout}>Sign out ({user.name})</button>
                : <NavLink to="/login" className="btn">Sign in</NavLink>}
        </nav>
      </div>
    </header>
  );
}
