import { chromium } from "playwright-core";

const url = process.argv[2] ?? "http://localhost:5177/";
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

const selectRange = (from, to, anchor = "") =>
  page.evaluate(
    ([f, t, a]) => {
      const ta = document.querySelector(".ed-ta");
      const base = a ? ta.value.indexOf(a) + a.length : 0;
      const i = ta.value.indexOf(f, base);
      ta.setSelectionRange(i, i + t.length);
      ta.focus();
    },
    [from, to, anchor],
  );

await page.goto(url, { waitUntil: "networkidle" });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(400);

// 进入编辑
await page.click('[data-act="edit"]');
await page.waitForTimeout(350);
await page.screenshot({ path: "tmp/e-open.png" });

// 新建一首空谱
await page.click("#newBtn");
await page.waitForTimeout(350);

// 改标题
await selectRange("未命名", "未命名");
await page.keyboard.type("月光的练习曲", { delay: 20 });
await page.waitForTimeout(150);

// 写第一句
await selectRange("在这里写第一句歌词", "在这里写第一句歌词");
await page.keyboard.type("月光落在旧琴弦上", { delay: 15 });
await page.waitForTimeout(150);
await selectRange("月光", "月光", "{start_of_verse");
await page.click('.chord-chip:text-is("C")');

// 第二句
await page.keyboard.press("Control+End");
await page.keyboard.press("Enter");
await page.keyboard.type("像一句没说完的话", { delay: 12 });
await page.waitForTimeout(150);
await selectRange("像一句", "像一句", "{end_of_verse");
await page.click('.chord-chip:text-is("Am")');
await page.waitForTimeout(250);
await page.screenshot({ path: "tmp/e-write.png" });

// 加副歌
await page.keyboard.press("Control+End");
await page.click('[data-sec="soc"]');
await page.waitForTimeout(200);
await page.keyboard.type("我把这一夜唱完", { delay: 10 });
await page.waitForTimeout(150);
await selectRange("我把这一夜", "我把这一夜", "{soc:");
await page.click('.chord-chip:text-is("F")');
await page.waitForTimeout(300);
await page.screenshot({ path: "tmp/e-section.png" });

const source = await page.evaluate(() => document.querySelector(".ed-ta").value);
console.log("---SOURCE---");
console.log(source);

// 回阅读模式
await page.click('[data-act="done"]');
await page.waitForTimeout(400);
await page.screenshot({ path: "tmp/e-read.png" });

// 重载验证持久化
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(400);
const first = await page.evaluate(() => document.querySelector(".song .song-name").textContent);
const hasChord = await page.evaluate(() => document.querySelectorAll(".score .cd").length);
console.log("---AFTER_RELOAD---", first, "chords:", hasChord);

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
await browser.close();
