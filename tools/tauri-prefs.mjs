// 真机（WebView2）验证设置：主题切换、字号、字体、持久化，最后恢复默认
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
  await page.waitForTimeout(400);
};

await pick("晚风");
console.log(`当前主题: ${await page.evaluate(() => document.documentElement.dataset.theme)}`);

await page.click("#setBtn");
await page.waitForTimeout(400);
console.log(
  `面板字体行: ${JSON.stringify(
    await page.evaluate(() =>
      [...document.querySelectorAll(".font-row")].map(
        (r) => `${r.dataset.font}${r.classList.contains("off") ? "(未装)" : ""}`,
      ),
    ),
  )}`,
);
await page.screenshot({ path: "tmp/tauri-set-panel.png" });

// 切浅色
await page.click('.theme-card[data-pick="light"]');
await page.waitForTimeout(500);
console.log(`切后主题: ${await page.evaluate(() => document.documentElement.dataset.theme)}`);
console.log(
  `底色: ${await page.evaluate(() => getComputedStyle(document.body).backgroundColor)}`,
);
await page.screenshot({ path: "tmp/tauri-set-light.png" });

// 字号 20 + 楷体
await page.evaluate(() => {
  const r = document.querySelector("[data-range]");
  r.value = "20";
  r.dispatchEvent(new Event("input", { bubbles: true }));
});
await page.waitForTimeout(300);
await page.click('.font-row[data-font="kai"]');
await page.waitForTimeout(400);
console.log(
  `谱面字号: ${await page.evaluate(() =>
    getComputedStyle(document.querySelector("#score")).getPropertyValue("--ly").trim(),
  )}`,
);
console.log(
  `歌词字体: ${await page.evaluate(() =>
    getComputedStyle(document.querySelector(".ly")).fontFamily,
  )}`,
);
await page.screenshot({ path: "tmp/tauri-set-kai.png" });

await page.keyboard.press("Escape");
await page.waitForTimeout(300);
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(900);
console.log(
  `重载后主题/字号: ${await page.evaluate(() => document.documentElement.dataset.theme)} / ` +
    `${await page.evaluate(() =>
      getComputedStyle(document.querySelector("#score")).getPropertyValue("--ly").trim(),
    )}`,
);
await page.screenshot({ path: "tmp/tauri-set-reload.png" });

// 恢复默认，别把用户的界面留在测试状态
await page.evaluate(() => localStorage.removeItem("tabdesk.prefs.v1"));
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(900);
console.log(
  `恢复后: ${await page.evaluate(() => document.documentElement.dataset.theme)} / ` +
    `${await page.evaluate(() =>
      getComputedStyle(document.querySelector("#score")).getPropertyValue("--ly").trim(),
    )}`,
);

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
await browser.close();
