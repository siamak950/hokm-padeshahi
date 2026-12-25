import { chromium } from "playwright";

const url = "https://hokm-padeshahi-api.afshino950.workers.dev/";
const browser = await chromium.launch({ headless: true, args: ["--no-sandbox"] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true });
const errors = [];
page.on("pageerror", error => errors.push(error.message));
try {
  const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
  if (!response || response.status() !== 200) throw new Error("Game page did not return HTTP 200");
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
    mockSocket: String(window.WebSocket).includes("class{constructor"),
    lobbyConnector: typeof window.hkLobby,
    api: window.HK_API
  }));
  if (runtime.mockServer !== "undefined") throw new Error("Demo server leaked into production page");
  if (runtime.lobbyConnector !== "function") throw new Error("Online lobby connector did not initialize");
  if (runtime.api !== "https://hokm-padeshahi-api.afshino950.workers.dev") throw new Error("API endpoint is incorrect");
  if (errors.length) throw new Error("Browser JavaScript errors: " + errors.join(" | "));
  console.log(JSON.stringify({ ok: true, http: response.status(), loginVisible: true, onlineConnector: true, demoServerRemoved: true, pageErrors: errors.length }));
} finally {
  await browser.close();
}
