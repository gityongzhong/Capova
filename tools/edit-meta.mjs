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

const ta = () => page.evaluate(() => document.querySelector(".ed-ta").value);

await page.goto("http://localhost:5177/", { waitUntil: "networkidle" });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(300);

await page.click("#newBtn");
await page.waitForTimeout(350);

// 标题输入框
console.log("新谱标题框已聚焦:", await page.evaluate(() => document.activeElement?.id));
await page.keyboard.type("月光的练习曲", { delay: 15 });
await page.waitForTimeout(400);
console.log("标题写回:", (await ta()).split("\n")[0]);

await page.fill("#edArtist", "自己写的");
await page.waitForTimeout(400);
console.log("歌手写回:", (await ta()).split("\n")[1]);

// 改调
await page.selectOption(".key-sel", "G");
await page.waitForTimeout(350);
const src = await ta();
console.log("调性写回:", src.split("\n").find((l) => l.startsWith("{key")));
const chips = await page.evaluate(() =>
  Array.from(document.querySelectorAll(".ed-chord-row:first-child .chord-chip")).map((b) => b.textContent),
);
console.log("和弦面板(C->G):", chips.join(" "));

// 写词 + 和弦 + 撤销
await page.evaluate(() => {
  const t = document.querySelector(".ed-ta");
  const i = t.value.indexOf("在这里写第一句歌词");
  t.setSelectionRange(i, i + 10);
  t.focus();
});
await page.keyboard.type("月光落在旧琴弦上", { delay: 15 });
await page.waitForTimeout(200);
await page.evaluate(() => {
  const t = document.querySelector(".ed-ta");
  const i = t.value.indexOf("月光落在");
  t.setSelectionRange(i, i + 2);
  t.focus();
});
await page.click('.chord-chip:text-is("G")');
await page.waitForTimeout(250);
console.log("插入后:", (await ta()).split("\n")[7]);

await page.keyboard.press("Control+z");
await page.waitForTimeout(250);
console.log("撤销一次:", (await ta()).split("\n")[7]);
await page.keyboard.press("Control+z");
await page.waitForTimeout(250);
console.log("再撤销:", (await ta()).split("\n")[7]);

// 重新插入和弦，截图
await page.evaluate(() => {
  const t = document.querySelector(".ed-ta");
  const i = t.value.indexOf("月光落在");
  t.setSelectionRange(i, i + 2);
  t.focus();
});
await page.click('.chord-chip:text-is("G")');
await page.waitForTimeout(300);
await page.screenshot({ path: "tmp/e-meta.png" });

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
await browser.close();
