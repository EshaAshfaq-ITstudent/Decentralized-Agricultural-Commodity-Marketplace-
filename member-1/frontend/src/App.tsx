import { Routes, Route, Navigate } from "react-router-dom";
import Nav from "./components/Nav";
import Catalogue from "./pages/Catalogue";
import Prices from "./pages/Prices";
import Login from "./pages/Login";
import FarmerDashboard from "./pages/FarmerDashboard";
import { useAuth } from "./lib/auth";

function FarmerOnly({ children }: { children: JSX.Element }) {
  const { user } = useAuth();
  return user?.role === "FARMER" ? children : <Navigate to="/login" replace />;
}

export default function App() {
  return (<><Nav /><main className="mx-auto max-w-6xl px-4 py-6">
    <Routes>
      <Route path="/" element={<Catalogue />} />
      <Route path="/prices" element={<Prices />} />
      <Route path="/login" element={<Login />} />
      <Route path="/farmer" element={<FarmerOnly><FarmerDashboard /></FarmerOnly>} />
    </Routes></main></>);
}
