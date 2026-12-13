// 真机（WebView2）里验证作词/作曲/制谱：写入、显示、持久化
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

const pick = async (name) => {
  await page.evaluate((n) => {
    const hit = [...document.querySelectorAll(".song")].find((b) => b.textContent.includes(n));
    hit?.click();
  }, name);
  await page.waitForTimeout(450);
};

await pick("成都");

const readCredits = () =>
  page.evaluate(() => {
    const c = document.querySelector("#credits");
    return { text: c.textContent.replace(/\s+/g, " ").trim(), hidden: c.hidden };
  });

console.log(`打开时: ${JSON.stringify(await readCredits())}`);

// 进编辑态，填三项
await page.click('[data-act="edit"]');
await page.waitForTimeout(350);
for (const [sel, val] of [
  ["#edLyricist", "何小河"],
  ["#edComposer", "周海"],
  ["#edBy", "谱台"],
]) {
  await page.fill(sel, val);
  await page.waitForTimeout(300);
}
await page.waitForTimeout(400);

const src = await page.evaluate(() => document.querySelector(".ed-ta").value);
console.log(`源码头部:\n${src.split("\n").slice(0, 8).join("\n")}`);
await page.screenshot({ path: "tmp/tauri-cr-edit.png" });

await page.click('[data-act="done"]');
await page.waitForTimeout(500);
console.log(`阅读态: ${JSON.stringify(await readCredits())}`);
await page.screenshot({ path: "tmp/tauri-cr-read.png" });

// 切走再切回 + 重载，确认落盘
await pick("画");
await page.waitForTimeout(300);
console.log(`切到画: ${JSON.stringify(await readCredits())}`);
await pick("成都");
console.log(`切回成都: ${JSON.stringify(await readCredits())}`);

await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(800);
await pick("成都");
console.log(`重载后: ${JSON.stringify(await readCredits())}`);
await page.screenshot({ path: "tmp/tauri-cr-final.png" });

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
await browser.close();
