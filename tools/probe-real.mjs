import { chromium } from "playwright-core";

const port = process.env.CDP_PORT ?? "9224";
const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
const ctx = browser.contexts()[0];
const page = ctx.pages().find((p) => !p.url().startsWith("devtools://")) ?? ctx.pages()[0];
await page.waitForTimeout(1200);
const titles = await page.$$eval(".song-name", (els) => els.map((e) => e.textContent));
const count = await page.$eval("#count", (e) => e.textContent).catch(() => "?");
console.log("列表", titles.length, "首：", titles.join(" | "), "｜", count);
await page.screenshot({ path: "tmp/real-library.png" });
await browser.close();
