import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@drivers/dialects/godot-nathan-hoad/index";
import {
  createGitHubOctokitDriver,
  createOctokitRestClient,
  registerGitHubOctokitDriver,
} from "@drivers/repositories/github-octokit/index";
import { registerLocalSoloDriver } from "@drivers/realtime/local-solo/index";
import "./index.css";
import { App } from "./App";

registerLocalSoloDriver(undefined, true);
registerGitHubOctokitDriver(
  createGitHubOctokitDriver(createOctokitRestClient),
  undefined,
  true
);

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}
