import { chromium } from "playwright-core";

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
await page.goto("http://localhost:5177/", { waitUntil: "networkidle" });
await page.waitForTimeout(400);

await page.click('.tools button[data-act="tr-up"]');
await page.click('.tools button[data-act="tr-up"]');
await page.waitForTimeout(200);
await page.screenshot({ path: "tmp/s-transpose.png" });

await page.click(".chips .chip.act");
await page.waitForTimeout(200);
await page.screenshot({ path: "tmp/s-degree.png" });

await page.click('.tools button[data-act="cols"]');
await page.waitForTimeout(300);
await page.screenshot({ path: "tmp/s-single.png" });
await page.click('.tools button[data-act="cols"]');
await page.waitForTimeout(300);

await page.keyboard.press("F11");
await page.waitForTimeout(350);
await page.screenshot({ path: "tmp/s-perf.png" });
await page.keyboard.press("Escape");
await page.waitForTimeout(300);

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
await browser.close();
