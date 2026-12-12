import { Navigate, Route, Routes } from "react-router-dom";
import { Shell } from "./components/Shell";
import { useAuth } from "./lib/auth";
import { CustomersPage } from "./pages/Customers";
import { DashboardPage } from "./pages/Dashboard";
import { EmiPage } from "./pages/Emi";
import { LoginPage } from "./pages/Login";
import { ReportsPage } from "./pages/Reports";
import { SalePage } from "./pages/Sale";
import { StockPage } from "./pages/Stock";

function RequireAuth() {
  const { ready, token } = useAuth();
  if (!ready) {
    return <div className="grid min-h-screen place-items-center text-trinity-muted">Opening the shop…</div>;
  }
  if (!token) return <Navigate to="/login" replace />;
  return <Shell />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/login" element={<LoginPage />} />
      <Route element={<RequireAuth />}>
        <Route path="/" element={<DashboardPage />} />
        <Route path="/stock" element={<StockPage />} />
        <Route path="/sale" element={<SalePage />} />
        <Route path="/emi" element={<EmiPage />} />
        <Route path="/customers" element={<CustomersPage />} />
        <Route path="/reports" element={<ReportsPage />} />
      </Route>
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
