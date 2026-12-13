import { chromium } from "playwright-core";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = browser.contexts()[0];
const page = ctx.pages().find((p) => !p.url().startsWith("devtools://")) ?? ctx.pages()[0];
console.log("URL:", page.url());

const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

await page.waitForTimeout(1200);

// 真实窗口尺寸
const size = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
console.log("视口:", JSON.stringify(size));

// 阅读态
await page.screenshot({ path: "tmp/tauri-1-read.png" });

// 编辑态
await page.click('[data-act="edit"]');
await page.waitForTimeout(600);
await page.screenshot({ path: "tmp/tauri-2-edit.png" });

// 打印 / 文件位置 已下线，真机上也不该留入口
const gone = await page.evaluate(
  () => !document.querySelector('[data-act="print"], [data-act="reveal"]'),
);
console.log("打印/文件位置按钮已移除:", gone);

// 验证 localStorage 是否写进了 exe 旁的数据目录
const stored = await page.evaluate(() => localStorage.getItem("tabdesk.docs.v1"));
console.log("localStorage 有数据:", !!stored, stored ? stored.length : 0);

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
await browser.close();
