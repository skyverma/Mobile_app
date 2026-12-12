import { FileSpreadsheet, LayoutDashboard, LogOut, Mic, Package, Search, Smartphone } from "lucide-react";
import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { useAuth } from "../lib/auth";

const links = [
  { to: "/", label: "Home", icon: LayoutDashboard, end: true },
  { to: "/stock", label: "Stock", icon: Package, end: false },
  { to: "/sale", label: "New sale", icon: Mic, end: false },
  { to: "/emi", label: "EMI", icon: Smartphone, end: false },
  { to: "/customers", label: "Customers", icon: Search, end: false },
  { to: "/reports", label: "Reports", icon: FileSpreadsheet, end: false },
];

export function Shell() {
  const { shopName, logout, logoutAll } = useAuth();
  const navigate = useNavigate();

  async function signOut(all: boolean) {
    if (all) await logoutAll();
    else logout();
    navigate("/login");
  }

  return (
    <div className="min-h-screen md:grid md:grid-cols-[240px_1fr]">
      <aside className="hidden bg-trinity-navy text-white md:flex md:flex-col">
        <div className="px-5 py-6">
          <div className="mb-3 grid h-11 w-11 place-items-center rounded-2xl bg-trinity-yellow font-bold text-trinity-navy">D</div>
          <p className="text-lg font-bold">{shopName}</p>
          <p className="text-sm text-white/70">Owner desk</p>
        </div>
        <nav className="flex flex-1 flex-col gap-1 px-3">
          {links.map((link) => (
            <NavLink
              key={link.to}
              to={link.to}
              end={link.end}
              className={({ isActive }) =>
                `flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-semibold ${
                  isActive ? "bg-trinity-yellow text-trinity-ink" : "text-white/80 hover:bg-white/10"
                }`
              }
            >
              <link.icon size={18} />
              {link.label}
            </NavLink>
          ))}
        </nav>
        <div className="space-y-2 p-4">
          <button onClick={() => signOut(false)} className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-sm text-white/80 hover:bg-white/10">
            <LogOut size={16} /> Sign out
          </button>
          <button onClick={() => signOut(true)} className="w-full px-3 text-left text-xs text-white/50 hover:text-white">
            Sign out all devices
          </button>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="flex items-center justify-between border-b border-black/5 bg-white px-4 py-3 md:hidden">
          <div>
            <p className="text-xs font-semibold uppercase tracking-wide text-trinity-blue">DeZora</p>
            <p className="font-bold text-trinity-navy">{shopName}</p>
          </div>
          <button onClick={() => signOut(false)} className="rounded-full p-2 text-trinity-navy" aria-label="Sign out">
            <LogOut size={18} />
          </button>
        </header>
        <main className="mx-auto w-full max-w-5xl px-4 py-5 pb-24 md:px-8 md:py-8 md:pb-8">
          <Outlet />
        </main>
      </div>
      <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-6 border-t border-black/10 bg-white md:hidden">
        {links.map((link) => (
          <NavLink
            key={link.to}
            to={link.to}
            end={link.end}
            className={({ isActive }) =>
              `flex flex-col items-center gap-1 py-2 text-[11px] font-semibold ${isActive ? "text-trinity-navy" : "text-trinity-faint"}`
            }
          >
            <link.icon size={18} />
            {link.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
