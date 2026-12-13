import { chromium } from "playwright-core";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = browser.contexts()[0];
const page = ctx.pages().find((p) => !p.url().startsWith("devtools://")) ?? ctx.pages()[0];

const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

await page.waitForTimeout(1500);

const stored = await page.evaluate(() => localStorage.getItem("tabdesk.docs.v1"));
console.log("启动后 localStorage 有数据:", !!stored, stored ? stored.length : 0);

// 新建一首，走完整链路
await page.click("#newBtn");
await page.waitForTimeout(500);
await page.keyboard.type("我的第一首", { delay: 18 });
await page.waitForTimeout(400);
await page.screenshot({ path: "tmp/tauri-3-new.png" });

// 写词 + 和弦
await page.evaluate(() => {
  const t = document.querySelector(".ed-ta");
  const i = t.value.indexOf("在这里写第一句歌词");
  t.setSelectionRange(i, i + 10);
  t.focus();
});
await page.keyboard.type("这一句我自己写的", { delay: 12 });
await page.waitForTimeout(200);
await page.evaluate(() => {
  const t = document.querySelector(".ed-ta");
  const i = t.value.indexOf("这一句");
  t.setSelectionRange(i, i + 3);
  t.focus();
});
await page.click('.chord-chip:text-is("C")');
await page.waitForTimeout(400);
await page.screenshot({ path: "tmp/tauri-4-write.png" });

// 落盘检查（等防抖）
await page.waitForTimeout(1100);

// 删除确认是否可用
await page.evaluate(() => (window.confirm = () => true));
await page.click('[data-act="del"]');
await page.waitForTimeout(500);
console.log("删除后曲谱数:", await page.evaluate(() => document.querySelectorAll(".song").length));

const after = await page.evaluate(() => localStorage.getItem("tabdesk.docs.v1"));
console.log("删除后 localStorage 长度:", after ? after.length : 0);

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
await browser.close();
