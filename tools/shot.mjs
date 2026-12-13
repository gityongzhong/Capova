import { chromium } from "playwright-core";

const url = process.argv[2] ?? "http://localhost:5177/";
const out = process.argv[3] ?? "tmp/shot.png";
const perf = process.argv[4] === "perf";

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

await page.goto(url, { waitUntil: "networkidle" });
await page.waitForTimeout(500);

if (perf) {
  await page.keyboard.press("F11");
  await page.waitForTimeout(300);
}

await page.screenshot({ path: out });
console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
await browser.close();
