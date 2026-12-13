import { chromium } from "playwright-core";

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto("http://localhost:5177/", { waitUntil: "networkidle" });
await page.waitForTimeout(400);

const report = await page.evaluate(() => {
  const cols = Array.from(document.querySelectorAll(".score > .col"));
  const misaligned = Array.from(document.querySelectorAll(".ck")).filter((ck) => {
    const cd = ck.querySelector(".cd");
    if (!cd) return false;
    return Math.abs(cd.getBoundingClientRect().left - ck.getBoundingClientRect().left) > 0.6;
  }).length;
  const wrap = document.querySelector(".score-wrap");
  return {
    colHeights: cols.map((c) => Math.round(c.getBoundingClientRect().height)),
    blocksPerCol: cols.map((c) => c.querySelectorAll(".sec-block").length),
    misalignedChunks: misaligned,
    totalChunks: document.querySelectorAll(".ck").length,
    scoreHeight: Math.round(document.querySelector(".score").getBoundingClientRect().height),
    wrapHeight: Math.round(wrap.getBoundingClientRect().height),
    pageOverflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
  };
});
console.log(JSON.stringify(report, null, 2));
await browser.close();
