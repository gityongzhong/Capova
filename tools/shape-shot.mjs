// 放大截取和弦指法图带，用来核对每一个手型画得对不对
import { chromium } from "playwright-core";

const url = process.argv[2] ?? "http://localhost:5177/";
const out = process.argv[3] ?? "tmp/shapes-zoom.png";

const browser = await chromium.launch({
  executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  args: ["--no-sandbox"],
});
const page = await browser.newPage({
  viewport: { width: 1280, height: 840 },
  deviceScaleFactor: 3,
});
await page.goto(url, { waitUntil: "networkidle" });
await page.waitForTimeout(400);

const el = await page.$(".shapes");
if (!el) {
  console.error("没有找到 .shapes");
  await browser.close();
  process.exit(1);
}
await el.screenshot({ path: out });

// 顺带把每个和弦的手型数据打出来，便于逐条核对
const info = await page.evaluate(() => {
  const items = [...document.querySelectorAll(".sh-item")];
  return items.map((it) => {
    const name = it.querySelector("b")?.textContent ?? "";
    const dots = [...it.querySelectorAll("svg circle")].map(
      (c) => `${c.getAttribute("cx")},${c.getAttribute("cy")}`,
    );
    const xs = [...it.querySelectorAll("svg g")].length;
    return `${name}: 按点${it.querySelectorAll("svg circle[fill]").length} 空弦圈${dots.length - it.querySelectorAll("svg circle[fill]").length} 叉${xs}`;
  });
});
console.log(info.join("\n"));
console.log(`WROTE ${out}`);
await browser.close();
