import { chromium } from "playwright-core";

const w = Number(process.argv[2] ?? 1280);
const h = Number(process.argv[3] ?? 840);
const out = process.argv[4] ?? "tmp/e-1280.png";

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: w, height: h } });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

await page.goto("http://localhost:5177/", { waitUntil: "networkidle" });
await page.waitForTimeout(300);
// 用第一首示例谱进编辑，看真实长谱在两栏里的表现
await page.click('[data-act="edit"]');
await page.waitForTimeout(400);
await page.screenshot({ path: out });

const box = await page.evaluate(() => {
  const ta = document.querySelector(".ed-scroll");
  const prev = document.querySelector(".ed-prev");
  return {
    editor: Math.round(ta.getBoundingClientRect().width),
    preview: Math.round(prev.getBoundingClientRect().width),
    overflowX: document.querySelector(".ed-pane").scrollWidth > document.querySelector(".ed-pane").clientWidth,
  };
});
console.log(w + "x" + h, JSON.stringify(box));
console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
await browser.close();
