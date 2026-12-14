import React, { createContext, useContext, useEffect, useState } from "react";
import "./tokens.css";
import {
  applyAccent,
  getAccent,
  loadAccent,
  saveAccent,
  type AccentId,
} from "./accents";

export type StudioTheme = "daylight-paper" | "warm-cream" | "soft-slate";

interface ThemeContextValue {
  theme: StudioTheme;
  setTheme: (theme: StudioTheme) => void;
  accent: AccentId;
  setAccent: (accent: AccentId) => void;
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<StudioTheme>("daylight-paper");
  // Hydrate from the localStorage mirror so a reload keeps the chosen accent
  // (main.tsx also applies it pre-paint; this keeps React state in sync).
  const [accent, setAccent] = useState<AccentId>(() =>
    getAccent(loadAccent()).id
  );

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", theme);
  }, [theme]);

  // Live preview: recolor the CSS custom properties immediately, then persist.
  useEffect(() => {
    applyAccent(accent);
    saveAccent(accent);
  }, [accent]);

  return (
    <ThemeContext.Provider value={{ theme, setTheme, accent, setAccent }}>
      {children}
    </ThemeContext.Provider>
  );
}

export function useStudioTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useStudioTheme must be used within a ThemeProvider.");
  }
  return ctx;
}
