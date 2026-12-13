// 真机（WebView2）里验证指法图：渲染、转调联动、截图
import { chromium } from "playwright-core";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = browser.contexts()[0];
const page = ctx.pages().find((p) => !p.url().startsWith("devtools://")) ?? ctx.pages()[0];

const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

await page.waitForTimeout(1200);

// 切到一首有和弦的谱（上次测试可能停在空谱上）
await page.evaluate(() => {
  const hit = [...document.querySelectorAll(".song")].find((b) =>
    b.textContent.includes("晚风"),
  );
  hit?.click();
});
await page.waitForTimeout(600);

const names = () =>
  page.evaluate(() => [...document.querySelectorAll(".sh-item b")].map((b) => b.textContent));

const count = await page.evaluate(() => document.querySelectorAll(".sh-item svg").length);
console.log(`指法图数量: ${count}`);
console.log(`和弦: ${(await names()).join(",")}`);

await page.screenshot({ path: "tmp/tauri-sh-1.png" });

// 转调 +2，图应该整体换成新调的手型
await page.click('[data-act="tr-up"]');
await page.click('[data-act="tr-up"]');
await page.waitForTimeout(400);
console.log(`转调后: ${(await names()).join(",")}`);
await page.screenshot({ path: "tmp/tauri-sh-2.png" });

// 转回来
await page.click('[data-act="tr-down"]');
await page.click('[data-act="tr-down"]');
await page.waitForTimeout(300);

// 演出模式下应该隐藏，且不能留下空白条
await page.keyboard.press("F11");
await page.waitForTimeout(600);
const perfHidden = await page.evaluate(() => document.querySelector("#shapes")?.hidden);
console.log(`演出模式下指法图隐藏: ${perfHidden}`);
await page.screenshot({ path: "tmp/tauri-sh-perf.png" });
await page.keyboard.press("Escape");
await page.waitForTimeout(400);

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
await browser.close();
