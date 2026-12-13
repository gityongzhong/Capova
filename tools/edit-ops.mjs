import { chromium } from "playwright-core";

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

await page.goto("http://localhost:5177/", { waitUntil: "networkidle" });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(300);

const count = () => page.evaluate(() => document.querySelectorAll(".song").length);
console.log("初始曲谱数", await count());

// 编辑模式切歌：源码要跟着换
await page.click('[data-act="edit"]');
await page.waitForTimeout(250);
const srcBefore = await page.evaluate(() => document.querySelector(".ed-ta").value.slice(0, 30));
await page.click(".song:nth-child(3)");
await page.waitForTimeout(250);
const srcAfter = await page.evaluate(() => document.querySelector(".ed-ta").value.slice(0, 30));
console.log("切歌前", JSON.stringify(srcBefore), "-> 切歌后", JSON.stringify(srcAfter), "变了:", srcBefore !== srcAfter);

// Ctrl+S
await page.keyboard.press("Control+s");
await page.waitForTimeout(200);
console.log("保存提示:", await page.evaluate(() => document.querySelector("#toast").textContent));

// 打印 / 文件位置 已下线，工具栏不该再有这两个入口
console.log(
  "工具栏还有打印/文件位置:",
  await page.evaluate(
    () => !!document.querySelector('[data-act="print"], [data-act="reveal"]'),
  ),
);

// 新建 + 删除
await page.click("#newBtn");
await page.waitForTimeout(300);
const before = await count();
await page.evaluate(() => {
  window.confirm = () => true;
});
await page.click('[data-act="del"]');
await page.waitForTimeout(300);
const after = await count();
console.log("删除", before, "->", after, "当前处于编辑模式:", await page.evaluate(() => document.body.classList.contains("editing")));
await page.screenshot({ path: "tmp/e-after-del.png" });

// 全部删光 -> 空态
await page.evaluate(() => {
  window.confirm = () => true;
});
while ((await count()) > 0) {
  await page.click(".song");
  await page.waitForTimeout(120);
  if (!(await page.evaluate(() => document.body.classList.contains("editing")))) {
    await page.click('[data-act="edit"]');
    await page.waitForTimeout(150);
  }
  await page.click('[data-act="del"]');
  await page.waitForTimeout(220);
}
console.log("清空后:", await page.evaluate(() => document.querySelector("#title").textContent));
await page.screenshot({ path: "tmp/e-empty.png" });

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
await browser.close();
