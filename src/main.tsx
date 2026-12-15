import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { LazyMotion, MotionConfig, domAnimation } from "motion/react";
import "@drivers/dialects/godot-nathan-hoad/index";
import {
  createGitHubOctokitDriver,
  createOctokitRestClient,
  registerGitHubOctokitDriver,
} from "@drivers/repositories/github-octokit/index";
import { registerLocalSoloDriver } from "@drivers/realtime/local-solo/index";
import { hydrateAccentFromStorage } from "./studio/theme/accents";
import "./index.css";
import { App } from "./App";

// Apply the persisted accent before first paint so the first render already
// wears it (tokens.css only carries the fallback defaults).
hydrateAccentFromStorage();

registerLocalSoloDriver(undefined, true);
registerGitHubOctokitDriver(
  createGitHubOctokitDriver(createOctokitRestClient),
  undefined,
  true
);

const RELOAD_GUARD_KEY = "mss_asset_reload_attempted";

function triggerStaleAssetReload(): void {
  try {
    if (window.sessionStorage.getItem(RELOAD_GUARD_KEY) === "1") return;
    window.sessionStorage.setItem(RELOAD_GUARD_KEY, "1");
  } catch {
    // Ignore sessionStorage restrictions
  }
  window.location.reload();
}

window.addEventListener("vite:preloadError", (event) => {
  event.preventDefault();
  triggerStaleAssetReload();
});

window.addEventListener(
  "error",
  (event) => {
    const target = event.target;
    if (target instanceof HTMLLinkElement && target.rel === "stylesheet") {
      if (target.href.includes("/assets/")) {
        triggerStaleAssetReload();
      }
    } else if (target instanceof HTMLScriptElement) {
      if (target.src.includes("/assets/")) {
        triggerStaleAssetReload();
      }
    }
  },
  true
);

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      {/*
        Motion system: domAnimation-only LazyMotion in `strict` mode (any
        accidental `motion.*` import throws instead of silently pulling the
        full 34 kB bundle) + user-level reduced-motion respect.
      */}
      <LazyMotion features={domAnimation} strict>
        <MotionConfig reducedMotion="user">
          <App />
        </MotionConfig>
      </LazyMotion>
    </StrictMode>
  );
  try {
    window.sessionStorage.removeItem(RELOAD_GUARD_KEY);
  } catch {
    // Ignore sessionStorage restrictions
  }
}
