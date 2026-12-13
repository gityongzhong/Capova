import { chromium } from "playwright-core";

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
await page.goto("http://localhost:5177/", { waitUntil: "networkidle" });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "networkidle" });
await page.click('[data-act="edit"]');
await page.waitForTimeout(300);
await page.click("#newBtn");
await page.waitForTimeout(300);

const probe = async (label) =>
  console.log(
    label,
    await page.evaluate(() => {
      const ta = document.querySelector(".ed-ta");
      return { s: ta.selectionStart, e: ta.selectionEnd, len: ta.value.length };
    }),
  );

await page.evaluate(() => {
  const ta = document.querySelector(".ed-ta");
  const i = ta.value.indexOf("在这里写第一句歌词");
  ta.setSelectionRange(i, i + 10);
  ta.focus();
});
await page.keyboard.type("月光落在旧琴弦上");
await page.waitForTimeout(100);
await probe("after-type");

await page.evaluate(() => {
  const ta = document.querySelector(".ed-ta");
  const i = ta.value.indexOf("月光");
  ta.setSelectionRange(i, i + 2);
  ta.focus();
});
await probe("after-select-moon");
await page.evaluate(() => document.body.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
await page.click('.chord-chip:text-is("C")');
await probe("after-chord");
console.log(
  "value:",
  await page.evaluate(() => document.querySelector(".ed-ta").value.split("\n").slice(6, 12)),
);

// 段落测试
await page.keyboard.press("Control+End");
await probe("ctrl-end");
await page.click('[data-sec="soc"]');
await probe("after-sec");
console.log(await page.evaluate(() => document.querySelector(".ed-ta").value));

await browser.close();
