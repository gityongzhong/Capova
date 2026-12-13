// 双栏分栏回归：跨栏拆段时行顺序不能乱（曾经把末行一路 append，导致右栏逆序）
// 跑法：先起 vite（默认 5177），再 node tools/layout-flow.mjs
import { chromium } from "playwright-core";

const url = process.env.APP_URL ?? "http://localhost:5177/";
const errors = [];
let fail = 0;

function ok(name, cond, extra = "") {
  if (cond) console.log(`ok   ${name}`);
  else {
    fail += 1;
    console.log(`FAIL ${name}  ${extra}`);
  }
}

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(url, { waitUntil: "networkidle" });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(500);

const lyrics = () =>
  page.$$eval(".score .ly", (els) =>
    els.map((e) => e.textContent.replace(/\u00A0/g, " ").trim()).filter(Boolean),
  );

const order = (list, seq) => {
  const at = seq.map((s) => list.findIndex((t) => t.includes(s)));
  return at.every((v, i) => v >= 0 && (i === 0 || v > at[i - 1])) ? at : null;
};

// --- 1. 四首示例谱都能排出来 -----------------------------------------------
const songs = await page.$$eval(".song", (els) => els.map((e) => e.textContent.trim()));
ok("列表里有四首赵雷", songs.length === 4, JSON.stringify(songs));

for (let i = 0; i < songs.length; i += 1) {
  await page.locator(".song").nth(i).click();
  await page.waitForTimeout(350);
  const n = (await page.$$(".score .ck")).length;
  ok(`第 ${i + 1} 首有内容`, n > 8, `chords=${n}`);
}

// --- 2. 双栏跨段拆行时保持原文顺序 ------------------------------------------
await page.locator(".song", { hasText: "理想" }).first().click();
await page.waitForTimeout(400);
let list = await lyrics();
const seq = ["又一个四季在轮回", "而我一无所获地坐在街头", "只有理想在支撑着那些麻木的血肉"];
ok("双栏：跨栏续段顺序正确", order(list, seq) !== null, JSON.stringify(list.slice(-6)));

const widths = await page.$$eval(".score > .col", (els) => els.map((e) => e.offsetHeight));
ok("双栏：两栏高度接近", widths.length === 2 && Math.abs(widths[0] - widths[1]) <= 40, JSON.stringify(widths));

// --- 3. 单栏也要顺序正确 -----------------------------------------------------
await page.click('[data-act="cols"]');
await page.waitForTimeout(400);
list = await lyrics();
ok("单栏：顺序正确", order(list, seq) !== null, JSON.stringify(list.slice(-6)));
const oneCol = await page.$(".score > .col");
ok("单栏：没有分栏容器", oneCol === null);

await page.click('[data-act="cols"]');
await page.waitForTimeout(400);
ok("切回双栏仍正确", order(await lyrics(), seq) !== null);

// --- 4. 打印入口已下线 -------------------------------------------------------
ok(
  "工具栏没有打印入口",
  (await page.$('[data-act="print"]')) === null,
);

ok("无页面报错", errors.length === 0, errors.join(" | "));

await page.screenshot({ path: "tmp/layout-lixiang.png" });
await browser.close();

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILED`);
process.exit(fail === 0 ? 0 : 1);
