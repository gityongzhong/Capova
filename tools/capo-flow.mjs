// 变调夹：{capo: N} / {变调夹: N品} 的解析、显示、编辑器输入、持久化
import { chromium } from "playwright-core";

const url = process.argv[2] ?? "http://localhost:5177/";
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

let fail = 0;
const ok = (name, cond, extra = "") => {
  if (!cond) fail += 1;
  console.log(`${cond ? "ok  " : "FAIL"} ${name}${extra ? `  ${extra}` : ""}`);
};

const chips = () => page.$$eval("#chips .chip", (els) => els.map((e) => e.textContent.trim()));
const capoChip = () =>
  page.evaluate(() => {
    const c = [...document.querySelectorAll("#chips .chip")].find((e) =>
      e.textContent.includes("变调夹"),
    );
    return c ? { text: c.textContent.trim(), title: c.getAttribute("title") ?? "" } : null;
  });
const source = () => page.$eval(".ed-ta", (t) => t.value);
const editing = () => page.evaluate(() => document.body.classList.contains("editing"));

await page.goto(url, { waitUntil: "networkidle" });
await page.evaluate(() => localStorage.removeItem("tabdesk.docs.v1"));
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(500);

// 1) 示例谱没写变调夹，就不该出现这个芯片
ok("默认没有变调夹芯片", (await capoChip()) === null, JSON.stringify(await chips()));

// 2) 编辑器里填「3」→ 源码出现 {capo: 3}，芯片跟着出现
if (!(await editing())) {
  await page.click('[data-act="edit"]');
  await page.waitForTimeout(300);
}
await page.fill("#edCapo", "3");
await page.waitForTimeout(450);
const src1 = await source();
ok("写进源码 {capo: 3}", /\{capo: 3\}/.test(src1), src1.split("\n").slice(0, 8).join(" | "));

const c1 = await capoChip();
ok("芯片显示「变调夹 3 品」", c1?.text === "变调夹 3 品", JSON.stringify(c1));
ok("提示里有实际发声音高", /实际发声音高/.test(c1?.title ?? ""), c1?.title ?? "");

// 3) 完成编辑后仍然显示
await page.click('[data-act="done"]');
await page.waitForTimeout(400);
ok("浏览态仍显示", (await capoChip())?.text === "变调夹 3 品");

// 4) 刷新后还在（存进 localStorage 的源码里）
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(600);
ok("刷新后仍在", (await capoChip())?.text === "变调夹 3 品");

// 5) 输入框清空 → 指令整条删掉
await page.click('[data-act="edit"]');
await page.waitForTimeout(300);
await page.fill("#edCapo", "");
await page.waitForTimeout(450);
ok("清空后源码里没有 {capo", !/\{capo/i.test(await source()));
ok("清空后芯片消失", (await capoChip()) === null);

// 6) 直接手写中文写法 {变调夹: 2品}
const SRC = `{title: 变调夹测试}
{artist: 测试}
{key: D}
{变调夹: 2品}

{csoc}
[D]第一句 [A]歌词
{ceoc}
`;
await page.fill(".ed-ta", SRC);
await page.waitForTimeout(500);
ok("认识 {变调夹: 2品}", (await capoChip())?.text === "变调夹 2 品");
const tip = (await capoChip())?.title ?? "";
ok("提示按 D 调手型、实际 E 调", /D 调手型/.test(tip) && /E 调/.test(tip), tip);

// 7) {capo: 0} 等于不用变调夹
await page.fill(".ed-ta", SRC.replace("{变调夹: 2品}", "{capo: 0}"));
await page.waitForTimeout(500);
ok("{capo: 0} 不显示", (await capoChip()) === null);

// 8) 离谱的数值夹到 12
await page.fill(".ed-ta", SRC.replace("{变调夹: 2品}", "{capo: 99}"));
await page.waitForTimeout(500);
ok("超过 12 夹到 12", (await capoChip())?.text === "变调夹 12 品", JSON.stringify(await capoChip()));

// 9) 转调后提示会跟着变（D 调 +2 = E 调手型，实际 F# 调）
await page.click('[data-act="done"]');
await page.waitForTimeout(300);
await page.click('[data-act="tr-up"]');
await page.click('[data-act="tr-up"]');
await page.waitForTimeout(300);
const tip2 = (await capoChip())?.title ?? "";
ok("转调后提示更新", /E 调手型/.test(tip2), tip2);

// 10) 分享图面板能正常打开（meta 里带了变调夹，画不出来就会报错）
await page.click('[data-act="shot"]');
await page.waitForTimeout(1800);
ok("分享图面板打开", (await page.$("[data-ratio]")) !== null);
await page.keyboard.press("Escape");
await page.waitForTimeout(300);

ok("无脚本错误", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(fail === 0 ? "ALL PASS" : `${fail} FAILED`);
process.exit(fail ? 1 : 0);
