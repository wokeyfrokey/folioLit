import { describe, expect, it } from "vitest";
import worker, { type Env } from "../src/worker";

function createEnv(
  assetsFetch: (request: Request) => Promise<Response>,
  overrides: Partial<Env> = {}
): Env {
  return {
    ASSETS: { fetch: assetsFetch },
    GITHUB_CLIENT_ID: "test_client_id",
    GITHUB_CLIENT_SECRET: "test_client_secret",
    ...overrides,
  };
}

describe("Cloudflare Worker /assets/* safeguard", () => {
  it("passes through 200 text/css for valid /assets/* requests", async () => {
    const env = createEnv(async () =>
      new Response("body { color: #000; }", {
        status: 200,
        headers: {
          "Content-Type": "text/css; charset=utf-8",
          "Cache-Control": "public, max-age=31536000, immutable",
        },
      })
    );

    const res = await worker.fetch(
      new Request("https://foliolit.example.dev/assets/index-CHxichWQ.css"),
      env
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/css");
    expect(await res.text()).toContain("body { color: #000; }");
  });

  it("returns 404 text/plain with Cache-Control: no-store when ASSETS returns 404 for stale hash", async () => {
    const env = createEnv(async () => new Response("Not Found", { status: 404 }));

    const res = await worker.fetch(
      new Request("https://foliolit.example.dev/assets/index-OLDHASH.css"),
      env
    );

    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
    expect(await res.text()).toBe("Asset not found");
  });

  it("returns 404 text/plain instead of SPA-rewritten 200 text/html for stale /assets/* hash", async () => {
    const env = createEnv(
      async () =>
        new Response("<!doctype html><html></html>", {
          status: 200,
          headers: { "Content-Type": "text/html; charset=utf-8" },
        })
    );

    const res = await worker.fetch(
      new Request("https://foliolit.example.dev/assets/index-OLDHASH.css"),
      env
    );

    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(res.headers.get("cache-control")).toBe("no-store");
  });

  it("preserves /api/github/config JSON response", async () => {
    const env = createEnv(async () => new Response("unused", { status: 500 }));

    const res = await worker.fetch(
      new Request("https://foliolit.example.dev/api/github/config"),
      env
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("application/json");
    const json = (await res.json()) as { oauthEnabled: boolean };
    expect(json.oauthEnabled).toBe(true);
  });
});
