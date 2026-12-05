import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { api } from "./api";

const TOKEN_KEY = "dezora_token";
const REMEMBER_KEY = "dezora_remember";
const IDLE_MS = 30 * 60 * 1000;

type AuthState = {
  ready: boolean;
  token: string;
  username: string;
  shopName: string;
  login: (username: string, password: string, remember: boolean) => Promise<void>;
  logout: () => void;
  logoutAll: () => Promise<void>;
};

const AuthContext = createContext<AuthState | null>(null);

function readToken() {
  return localStorage.getItem(TOKEN_KEY) || sessionStorage.getItem(TOKEN_KEY) || "";
}

function writeToken(token: string, remember: boolean) {
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
  localStorage.setItem(REMEMBER_KEY, remember ? "1" : "0");
  (remember ? localStorage : sessionStorage).setItem(TOKEN_KEY, token);
}

function clearToken() {
  localStorage.removeItem(TOKEN_KEY);
  sessionStorage.removeItem(TOKEN_KEY);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [token, setToken] = useState("");
  const [username, setUsername] = useState("");
  const [shopName, setShopName] = useState("DeZora Mobile");
  const lastActivity = useRef(Date.now());
  const lastRefresh = useRef(0);

  useEffect(() => {
    const existing = readToken();
    if (!existing) {
      setReady(true);
      return;
    }
    api<{ username: string; shop_name: string }>("/api/auth/me", {}, existing)
      .then((me) => {
        setToken(existing);
        setUsername(me.username);
        setShopName(me.shop_name);
      })
      .catch(() => clearToken())
      .finally(() => setReady(true));
  }, []);

  useEffect(() => {
    if (!token) return;
    lastActivity.current = Date.now();
    const mark = () => {
      lastActivity.current = Date.now();
      if (Date.now() - lastRefresh.current > 60_000) {
        lastRefresh.current = Date.now();
        api<{ access_token: string }>("/api/auth/refresh", { method: "POST" }, token)
          .then((fresh) => {
            const remember = localStorage.getItem(REMEMBER_KEY) === "1";
            writeToken(fresh.access_token, remember);
            setToken(fresh.access_token);
          })
          .catch(() => {
            clearToken();
            setToken("");
          });
      }
    };
    const idle = window.setInterval(() => {
      if (Date.now() - lastActivity.current > IDLE_MS) {
        clearToken();
        setToken("");
      }
    }, 15000);
    window.addEventListener("pointerdown", mark);
    window.addEventListener("keydown", mark);
    return () => {
      window.clearInterval(idle);
      window.removeEventListener("pointerdown", mark);
      window.removeEventListener("keydown", mark);
    };
  }, [token]);

  const value = useMemo<AuthState>(
    () => ({
      ready,
      token,
      username,
      shopName,
      async login(name, password, remember) {
        const result = await api<{ access_token: string; username: string; shop_name: string }>(
          "/api/auth/login",
          { method: "POST", body: JSON.stringify({ username: name, password }) },
        );
        writeToken(result.access_token, remember);
        setToken(result.access_token);
        setUsername(result.username);
        setShopName(result.shop_name);
      },
      logout() {
        clearToken();
        setToken("");
      },
      async logoutAll() {
        await api("/api/auth/logout-all", { method: "POST" }, token);
        clearToken();
        setToken("");
      },
    }),
    [ready, token, username, shopName],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error("AuthProvider missing");
  return value;
}
