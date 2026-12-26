import { createRequire } from "node:module";
const require = createRequire(new URL("../node-api/package.json", import.meta.url));
const { chromium } = require("playwright");

const url = process.env.HOKM_TEST_URL;
if (!url) throw new Error("Set HOKM_TEST_URL to the deployed Node.js game URL before running this smoke test.");
const expectedApi = new URL(url).origin;
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
try {
  const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  if (!response || response.status() !== 200) throw new Error("Node-hosted game page did not return HTTP 200");
  await page.waitForTimeout(1500);
  const entry = await page.locator("#klogin").evaluate(el => ({
    visible: !!el && getComputedStyle(el).visibility !== "hidden" && getComputedStyle(el).display !== "none",
    hasForm: !!el.shadowRoot?.querySelector("#lg"),
    hasUser: !!el.shadowRoot?.querySelector("#u"),
    hasPassword: !!el.shadowRoot?.querySelector("#pw")
  }));
  if (!entry.visible || !entry.hasForm || !entry.hasUser || !entry.hasPassword) throw new Error("Persian login overlay or its fields are not visible");
  const runtime = await page.evaluate(() => ({
    mockServer: typeof window.hkSrv,
    lobbyConnector: typeof window.hkLobby,
    api: window.HK_API
  }));
  if (runtime.mockServer !== "undefined") throw new Error("Demo server leaked into the production page");
  if (runtime.lobbyConnector !== "function") throw new Error("Online lobby connector did not initialize");
  if (runtime.api !== expectedApi) throw new Error("Game API is not using the Node.js origin");
  if (errors.length) throw new Error("Browser JavaScript errors: " + errors.join(" | "));
  console.log(JSON.stringify({ ok: true, http: response.status(), loginVisible: true, nodeApiOrigin: expectedApi, pageErrors: errors.length }));
} finally {
  await browser.close();
}
