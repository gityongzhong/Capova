// 设置：主题 / 字号 / 字体的应用、联动与持久化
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

const fail = [];
const ok = (name, cond, extra = "") => {
  console.log(`${cond ? "✓" : "✗"} ${name}${extra ? `  ${extra}` : ""}`);
  if (!cond) fail.push(name);
};

const cs = (sel, prop) =>
  page.evaluate(
    ([s, p]) => getComputedStyle(document.querySelector(s)).getPropertyValue(p).trim(),
    [sel, prop],
  );

await page.goto(url, { waitUntil: "networkidle" });
await page.evaluate(() => {
  localStorage.removeItem("tabdesk.prefs.v1");
});
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(500);

ok("默认晴蓝", (await page.evaluate(() => document.documentElement.dataset.theme)) === "apple");
const darkBg = await cs("body", "background-color");
ok("晴蓝底色", darkBg === "rgb(251, 251, 253)", darkBg);

// --- 打开设置 ---
await page.click("#setBtn");
await page.waitForTimeout(300);
ok("面板打开", await page.evaluate(() => !document.querySelector(".modal").hidden));
ok("四张主题卡", (await page.evaluate(() => document.querySelectorAll(".theme-card").length)) === 4);
ok(
  "主题卡顺序：深 / 浅 / 纸 / 晴蓝",
  (await page.$$eval(".theme-card", (els) => els.map((e) => e.dataset.pick).join(","))) ===
    "dark,light,paper,apple",
);
ok(
  "当前主题卡高亮",
  (await page.evaluate(() => document.querySelector(".theme-card.on")?.dataset.pick)) === "apple",
);
ok(
  "第四张卡叫「晴蓝」（两个字，不提苹果）",
  (await page.evaluate(
    () => document.querySelector('.theme-card[data-pick="apple"] span')?.textContent,
  )) === "晴蓝",
);
await page.screenshot({ path: "tmp/set-dark.png" });

// --- 切浅色 ---
await page.click('.theme-card[data-pick="light"]');
await page.waitForTimeout(400);
ok("切到浅色", (await page.evaluate(() => document.documentElement.dataset.theme)) === "light");
const lightBg = await cs("body", "background-color");
ok("底色真的变了", lightBg !== darkBg, `${darkBg} -> ${lightBg}`);
const lyLight = await cs(".ly", "color");
ok("歌词墨色变深", lyLight === "rgb(31, 30, 26)", lyLight);
const topLight = await cs(".topbar", "background-color");
ok("顶栏跟着变", topLight === "rgb(244, 243, 237)", topLight);
await page.screenshot({ path: "tmp/set-light.png" });

// --- 字号 ---
const setRange = async (v) => {
  await page.evaluate((val) => {
    const r = document.querySelector("[data-range]");
    r.value = String(val);
    r.dispatchEvent(new Event("input", { bubbles: true }));
  }, v);
  await page.waitForTimeout(250);
};
await setRange(22);
ok("字号写进谱面", (await cs("#score", "--ly")) === "22px", await cs("#score", "--ly"));
ok("面板显示数值", (await page.evaluate(() => document.querySelector("[data-val]").textContent)) === "22 px");
const prevSize = await cs(".set-preview", "font-size");
ok("预览同步放大", prevSize === "22px", prevSize);

// --- 字体 ---
const lyFonts = await page.evaluate(() =>
  [...document.querySelectorAll("[data-ly] .font-row")].map((r) => ({
    id: r.dataset.font,
    off: r.classList.contains("off"),
  })),
);
console.log("  可选歌词字体:", JSON.stringify(lyFonts));
const kai = lyFonts.find((f) => f.id === "kai");
ok("楷体可选（本机已装）", kai && !kai.off);
if (kai) {
  await page.click('.font-row[data-font="kai"]');
  await page.waitForTimeout(300);
  const lyFamily = await cs(".ly", "font-family");
  ok("歌词字体换成楷体", /KaiTi|Kai/i.test(lyFamily), lyFamily.slice(0, 46));
}

// 三款手写：行楷 / 舒体 / 霞鹜文楷，本机都装了就别灰着
for (const [id, name] of [
  ["huiwen", "汇文明朝体"],
  ["xingkai", "华文行楷"],
  ["shuti", "方正舒体"],
  ["wenkai", "霞鹜文楷"],
]) {
  const f = lyFonts.find((x) => x.id === id);
  ok(`${name}可选（本机已装）`, !!f && !f.off);
}
await page.click('.font-row[data-font="xingkai"]');
await page.waitForTimeout(300);
const handFamily = await cs(".ly", "font-family");
ok("歌词字体换到行楷", /STXingkai|行楷/i.test(handFamily), handFamily.slice(0, 46));

// 页眉那一片（曲名 / 歌手 / 作词作曲 / 调性与曲风药丸）也算谱面文字，一起换；
// 右边那排工具按钮是界面，不跟着换
const headFaces = await page.evaluate(() => {
  const g = (s) => {
    const el = document.querySelector(s);
    return el ? getComputedStyle(el).fontFamily : "(无)";
  };
  return {
    h1: g(".head h1"),
    sub: g(".title-line p"),
    credits: g(".credits"),
    chip: g(".chips .chip"),
    btn: g(".tools .btn"),
  };
});
ok("曲名跟着歌词字体", /STXingkai|行楷/i.test(headFaces.h1), headFaces.h1.slice(0, 40));
ok("歌手名跟着歌词字体", /STXingkai|行楷/i.test(headFaces.sub), headFaces.sub.slice(0, 40));
ok("作词作曲跟着歌词字体", /STXingkai|行楷/i.test(headFaces.credits), headFaces.credits.slice(0, 40));
ok("属性药丸跟着歌词字体", /STXingkai|行楷/i.test(headFaces.chip), headFaces.chip.slice(0, 40));
ok("工具按钮仍是界面字体", !/STXingkai|行楷/i.test(headFaces.btn), headFaces.btn.slice(0, 40));

// --- 界面字体 ---
// 浏览器跑的是兜底清单（桌面版才是全量系统清单），这里验交互与落盘
const uiRows = await page.$$eval("[data-ui] .font-row", (els) =>
  els.map((e) => ({ id: e.dataset.font, name: e.querySelector("b").textContent })),
);
console.log("  界面字体:", JSON.stringify(uiRows));
ok("界面字体含系统默认", uiRows[0]?.id === "system" && uiRows[0]?.name === "系统默认");
ok("界面字体列表非空", uiRows.length >= 2, `rows=${uiRows.length}`);
// 搜索过滤
await page.fill("[data-ui-search]", "宋");
await page.waitForTimeout(150);
const vis = await page.$$eval("[data-ui] .font-row:not([hidden])", (els) =>
  els.map((e) => e.dataset.font),
);
ok("搜索“宋”只剩宋体", vis.length === 1 && vis[0] === "SimSun", vis.join(","));
await page.fill("[data-ui-search]", "");
await page.waitForTimeout(150);
await page.click('[data-ui] .font-row[data-font="SimSun"]');
await page.waitForTimeout(300);
const uiFamily = await cs("body", "font-family");
ok("界面字体换成宋体", /SimSun|宋体/i.test(uiFamily), uiFamily.slice(0, 40));
ok("宋体行高亮", (await page.evaluate(() => document.querySelector('[data-ui] .font-row.on')?.dataset.font)) === "SimSun");

// --- 纸色 ---
await page.click('.theme-card[data-pick="paper"]');
await page.waitForTimeout(400);
const paperBg = await cs("body", "background-color");
ok("纸色底", paperBg === "rgb(247, 242, 229)", paperBg);
await page.screenshot({ path: "tmp/set-paper.png" });

// --- Esc 关闭 ---
await page.keyboard.press("Escape");
await page.waitForTimeout(250);
ok("Esc 关闭面板", await page.evaluate(() => document.querySelector(".modal").hidden));

// --- 持久化：刷新后仍然生效，且首帧就是纸色 ---
const prefsRaw = await page.evaluate(() => localStorage.getItem("tabdesk.prefs.v1"));
ok("偏好已落盘", !!prefsRaw && prefsRaw.includes("paper"), String(prefsRaw).slice(0, 90));

await page.reload({ waitUntil: "domcontentloaded" });
const earlyTheme = await page.evaluate(() => document.documentElement.dataset.theme);
ok("刷新首帧即纸色（无闪屏）", earlyTheme === "paper", earlyTheme);
await page.waitForTimeout(600);
ok("字号仍为 22", (await cs("#score", "--ly")) === "22px");

// --- 工具栏 A− 与面板同步 ---
await page.click('[data-act="fs-down"]');
await page.waitForTimeout(300);
ok("A− 后谱面 21px", (await cs("#score", "--ly")) === "21px");
await page.click("#setBtn");
await page.waitForTimeout(250);
ok("面板滑杆同步", (await page.evaluate(() => document.querySelector("[data-range]").value)) === "21");
await page.keyboard.press("Escape");
await page.waitForTimeout(200);

// --- 演出模式跟随主题 ---
await page.keyboard.press("F11");
await page.waitForTimeout(500);
const perfBg = await cs("body", "background-color");
ok("演出模式用主题底色", perfBg === "rgb(251, 247, 234)", perfBg);
await page.screenshot({ path: "tmp/set-paper-perf.png" });
await page.keyboard.press("Escape");
await page.waitForTimeout(300);

// --- 编辑态在浅色下也别出黑块 ---
await page.click('[data-act="edit"]');
await page.waitForTimeout(400);
const paneBg = await cs(".ed-pane", "background-color");
ok("编辑器底色跟随", paneBg === "rgb(251, 247, 234)", paneBg);
await page.screenshot({ path: "tmp/set-paper-edit.png" });

console.log(errors.length ? `\n控制台错误:\n${errors.join("\n")}` : "\n无控制台错误");
console.log(fail.length ? `\n失败 ${fail.length} 项` : "\n全部通过");
await browser.close();
process.exit(fail.length ? 1 : 0);
