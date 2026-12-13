// 入口布局回归：设置挪到左下角、导入合并成一个带菜单的按钮。
//   1. 顶栏只剩「新建 / 导入」，不再有独立的「文件夹」和「设置」
//   2. 点「导入」弹出「导入文件 / 导入文件夹」两条
//   3. 点菜单项真的去点对应的 file input（用拦截 click 验证，不弹系统对话框）
//   4. 点空白、按 Esc 都能收起菜单
//   5. 左下角「设置」能打开面板，侧栏底部三个元素排在一行里
// 用法：node tools/import-menu.mjs [url]

import { chromium } from "playwright-core";

const url = process.argv[2] ?? "http://localhost:5177/";
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1100, height: 720 } });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

await page.goto(url, { waitUntil: "networkidle" });
await page.waitForTimeout(800);

let failed = 0;
const ok = (name, pass, info = "") => {
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${info ? " · " + info : ""}`);
  if (!pass) failed += 1;
};

// 1. 顶栏
const top = await page.$$eval(".topbar .btn", (els) =>
  els.map((e) => ({
    label: e.getAttribute("aria-label"),
    text: e.textContent.trim(),
    icon: !!e.querySelector("svg.ico"),
    w: Math.round(e.getBoundingClientRect().width),
  })),
);
ok(
  "顶栏是两颗图标按钮（新建 / 导入），不写文字",
  top.length === 2 &&
    top.every((b) => b.icon && b.text === "") &&
    top.map((b) => b.label).join("|") === "新建曲谱|导入曲谱",
  JSON.stringify(top),
);
ok("图标按钮是正方形（30 宽，跟 26 高的胶囊一样高）", top.every((b) => b.w === 30), top.map((b) => b.w).join(","));

// 2. 菜单
ok("菜单默认收起", await page.isHidden("#impMenu"));
await page.click("#importBtn");
await page.waitForTimeout(200);
ok("点导入弹出菜单", await page.isVisible("#impMenu"));
const items = await page.$$eval("#impMenu button", (els) =>
  els.map((e) => (e.firstChild?.textContent ?? "").trim()),
);
ok("菜单是导入文件 + 导入文件夹", items.join("|") === "导入文件|导入文件夹", items.join(","));
const inView = await page.$eval("#impMenu", (e) => {
  const r = e.getBoundingClientRect();
  return r.y >= 44 && r.right <= innerWidth && r.bottom <= innerHeight;
});
ok("菜单在按钮下方且不出屏", inView);

// 3. 菜单项驱动对应 input（拦掉真实点击，只记谁被点了）
await page.evaluate(() => {
  window.__hits = [];
  for (const id of ["fileInput", "dirInput"]) {
    document.getElementById(id).addEventListener("click", (ev) => {
      ev.preventDefault();
      window.__hits.push(id);
    });
  }
});
await page.click('#impMenu [data-imp="files"]');
await page.waitForTimeout(150);
ok("选完自动收起菜单", await page.isHidden("#impMenu"));
await page.click("#importBtn");
await page.waitForTimeout(150);
await page.click('#impMenu [data-imp="dir"]');
await page.waitForTimeout(150);
const hits = await page.evaluate(() => window.__hits);
ok("选了对应输入框", hits.join(",") === "fileInput,dirInput", hits.join(","));

// 4. 收起
await page.click("#importBtn");
await page.waitForTimeout(150);
await page.keyboard.press("Escape");
await page.waitForTimeout(150);
ok("Esc 收起菜单", await page.isHidden("#impMenu"));
await page.click("#importBtn");
await page.waitForTimeout(150);
await page.mouse.click(700, 460);
await page.waitForTimeout(150);
ok("点空白收起菜单", await page.isHidden("#impMenu"));

// 5. 左下角设置
const footBtns = await page.$$eval(".side-foot button", (els) =>
  els.map((e) => ({
    label: e.getAttribute("aria-label"),
    text: e.textContent.trim(),
    title: e.getAttribute("title") ?? "",
    icon: !!e.querySelector("svg.ico"),
  })),
);
ok(
  "左下角是两颗图标按钮（文件夹 / 设置），不写文字但留了 tooltip",
  footBtns.length === 2 &&
    footBtns.every((b) => b.icon && b.text === "" && b.title) &&
    footBtns.map((b) => b.label).join("|") === "曲谱文件夹|设置",
  JSON.stringify(footBtns),
);
const oneLine = await page.evaluate(() => {
  const ys = [...document.querySelectorAll(".side-foot > *")].map((e) => e.getBoundingClientRect());
  const top = Math.min(...ys.map((r) => r.top));
  const bottom = Math.max(...ys.map((r) => r.bottom));
  const foot = document.querySelector(".side-foot");
  return bottom - top < 26 && foot.scrollHeight <= foot.clientHeight + 1;
});
ok("底部三个元素在同一行", oneLine);

// 侧栏底栏与右侧播放条必须等高，两条分隔线才落在同一条水平线上
const aligned = await page.evaluate(() => {
  const a = document.querySelector(".side-foot").getBoundingClientRect();
  const b = document.querySelector(".practice").getBoundingClientRect();
  return Math.abs(a.top - b.top) < 1 && Math.abs(a.height - b.height) < 1;
});
ok("底栏分隔线与播放条齐平", aligned);

await page.click("#setBtn");
await page.waitForTimeout(250);
ok("左下角设置能打开面板", await page.isVisible(".mod-box"));
await page.keyboard.press("Escape");
await page.waitForTimeout(200);
ok("Esc 关闭设置", await page.isHidden(".mod-box"));

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
console.log(failed ? `${failed} 项失败` : "全部通过");
await browser.close();
process.exit(failed ? 1 : 0);
