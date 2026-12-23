import { describe, expect, it } from "vitest";
import { cacheBust } from "./cache-bust.js";

describe("cacheBust", () => {
  it("appends ?v=<timestamp> to a bare URL", () => {
    expect(cacheBust("/data/foo.json")).toMatch(/^\/data\/foo\.json\?v=\d+$/);
  });

  it("appends with & when the URL already has a query string", () => {
    expect(cacheBust("/data/foo.json?a=1")).toMatch(
      /^\/data\/foo\.json\?a=1&v=\d+$/,
    );
  });

  it("stamps the current clock so each page load gets a distinct URL", () => {
    const v = Number(cacheBust("/x").split("v=")[1]);
    expect(Math.abs(v - Date.now())).toBeLessThan(5000);
  });

  it("keys on the given deploy version instead of the clock when provided", () => {
    // Stable between deploys → the browser cache can serve the artifact.
    expect(cacheBust("/data/foo.json", "777")).toBe("/data/foo.json?v=777");
  });
});
