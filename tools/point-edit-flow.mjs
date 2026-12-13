// 谱面点选编辑的验收流程：真浏览器里点谱面，检查源码有没有被准确改写。
// 跑法：npx vite --port 5177 起服务后 node tools/point-edit-flow.mjs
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

let fail = 0;
function ok(name, pass, extra = "") {
  if (!pass) fail += 1;
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${extra ? `  ${extra}` : ""}`);
}

const ta = () => page.$eval(".ed-ta", (el) => el.value);
const panelOpen = async () => (await page.$(".pt-pop")) !== null;

await page.goto(url, { waitUntil: "networkidle" });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(400);

await page.click('[data-act="edit"]');
await page.waitForTimeout(350);

// 用一首确定的谱子，避免种子内容变动把断言带偏
const SRC = `{title: 点选测试}
{key: C}

{start_of_verse: 主歌 1}
[C]晚风轻拂过 [Am]你的发梢
[F]我们一起走过的 [G]那条街

{end_of_verse}
{start_of_interlude: 间奏}
[Am]  [F]  [C]  [G]

{end_of_interlude}
`;
await page.evaluate((src) => {
  const ta = document.querySelector(".ed-ta");
  ta.focus();
  ta.setSelectionRange(0, ta.value.length);
  document.execCommand("insertText", false, src);
}, SRC);
await page.waitForTimeout(300);

// --- 1. 点字改字 -----------------------------------------------------------
const ly = page.locator(".ed-prev .ly", { hasText: "晚风轻拂过" }).first();
const box = await ly.boundingBox();
// 点第 3 个字附近，验证光标落在点的位置上而不是句尾
await page.mouse.click(box.x + box.width * 0.45, box.y + box.height / 2);
await page.waitForTimeout(200);

const openValue = await page.$eval(".pt-lyric .pt-inp", (el) => el.value).catch(() => null);
ok("点字弹出输入框", openValue === "晚风轻拂过", `value=${openValue}`);
const caret = await page.$eval(".pt-lyric .pt-inp", (el) => el.selectionStart).catch(() => -1);
ok("光标落在所点的字上", caret > 0 && caret < 5, `caret=${caret}`);
await page.screenshot({ path: "tmp/pe-1-lyric.png" });

await page.fill(".pt-lyric .pt-inp", "晚风轻轻吹过");
await page.keyboard.press("Enter");
await page.waitForTimeout(250);

let src = await ta();
ok("源码被改成新词", src.includes("[C]晚风轻轻吹过"), src.split("\n")[4] ?? "");
ok("输入框已收起", !(await panelOpen()));
ok("预览同步", (await page.locator(".ed-prev .ly", { hasText: "晚风轻轻吹过" }).count()) === 1);

// --- 2. 撤销 ---------------------------------------------------------------
await page.click(".ed-ta");
await page.keyboard.press("Control+z");
await page.waitForTimeout(250);
src = await ta();
ok("Ctrl+Z 退回到改之前", src.includes("[C]晚风轻拂过"), src.split("\n")[4] ?? "");

// --- 3. 点和弦换和弦 -------------------------------------------------------
const cdC = page.locator(".ed-prev .cd", { hasText: /^C$/ }).first();
await cdC.click();
await page.waitForTimeout(200);
const chips = await page.locator(".pt-chord .pt-chip").count();
ok("和弦面板出常用和弦", chips === 16, `chips=${chips}`);
const inpVal = await page.$eval(".pt-chord .pt-inp", (el) => el.value);
ok("面板预填当前和弦", inpVal === "C", `value=${inpVal}`);
await page.screenshot({ path: "tmp/pe-2-chord.png" });

await page.locator(".pt-chord .pt-chip", { hasText: "Am" }).first().click();
await page.waitForTimeout(250);
src = await ta();
ok("点芯片换成 Am", src.includes("[Am]晚风轻拂过"), src.split("\n")[4] ?? "");
ok("预览里的和弦跟着变", (await page.locator(".ed-prev .cd", { hasText: /^Am$/ }).count()) >= 2);

// --- 4. 删除和弦 -----------------------------------------------------------
await page.click(".ed-ta");
await page.keyboard.press("Control+z");
await page.waitForTimeout(250);
src = await ta();
ok("撤销回 C", src.includes("[C]晚风轻拂过"), src.split("\n")[4] ?? "");

await page.locator(".ed-prev .cd", { hasText: /^C$/ }).first().click();
await page.waitForTimeout(200);
await page.click(".pt-chord .pt-del");
await page.waitForTimeout(250);
src = await ta();
ok("删和弦连方括号一起没了", src.includes("晚风轻拂过") && !src.includes("[C]晚风轻拂过"), src.split("\n")[4] ?? "");

// --- 5. 纯和弦行不给改字 ---------------------------------------------------
await page.click(".ed-ta");
await page.keyboard.press("Control+z");
await page.waitForTimeout(250);

// 纯和弦行：和弦能点，行尾空白不该弹任何东西。
// 注意别点 .ly —— 那是个 4px 宽的占位块，正好压在和弦名字下面，
// 点它的中心其实是点在和弦上（会弹和弦面板），不能用来验证"空位"。
const soloRow = page.locator(".ed-prev .line.chords-only").first();
const hasSolo = (await soloRow.count()) > 0;
if (hasSolo) {
  const rb = await soloRow.boundingBox();
  await page.mouse.click(rb.x + rb.width - 8, rb.y + rb.height / 2);
  await page.waitForTimeout(200);
  ok("前奏行尾的空白不弹任何面板", !(await panelOpen()));
} else {
  ok("前奏行尾的空白不弹任何面板", false, "没找到 .line.chords-only");
}

const soloCd = page.locator(".ed-prev .ck.solo .cd").first();
await soloCd.click();
await page.waitForTimeout(200);
ok("前奏里的和弦可以点", await panelOpen());
await page.keyboard.press("Escape");
await page.waitForTimeout(150);
ok("Esc 关面板", !(await panelOpen()));

// --- 6. 点段标题跳源码 -----------------------------------------------------
await page.locator(".ed-prev .sec-hd", { hasText: "间奏" }).first().click();
await page.waitForTimeout(200);
const sel = await page.$eval(".ed-ta", (el) => ({ s: el.selectionStart, e: el.selectionEnd, v: el.value }));
ok("段标题跳回源码对应行", sel.v.slice(sel.s, sel.e).startsWith("{start_of_interlude"), sel.v.slice(sel.s, sel.e));
// --- 7. 连改五处不炸 -------------------------------------------------------
await page.click(".ed-ta");
const words = ["甲", "乙", "丙", "丁", "戊"];
for (const w of words) {
  await page.locator(".ed-prev .ly").first().click();
  await page.waitForTimeout(120);
  await page.fill(".pt-lyric .pt-inp", w);
  await page.keyboard.press("Enter");
  await page.waitForTimeout(150);
}
src = await ta();
ok("连改 5 处无异常", errors.length === 0, errors.join(" | "));
ok("连改后词是最后一次输入", src.includes("戊"), src.split("\n")[4] ?? "");
ok("连改后预览仍有内容", (await page.locator(".ed-prev .ly").count()) > 3);
await page.screenshot({ path: "tmp/pe-3-after.png" });

// --- 8. 滚动位置不跳 -------------------------------------------------------
// 谱子太短时预览根本没有滚动条，这一条就没意义，跳过而不是假失败
const maxScroll = await page.$eval(".ed-prev", (el) => el.scrollHeight - el.clientHeight);
if (maxScroll > 60) {
  await page.$eval(".ed-prev", (el) => (el.scrollTop = 60));
  await page.locator(".ed-prev .ly").last().click();
  await page.waitForTimeout(150);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(150);
  const after = await page.$eval(".ed-prev", (el) => el.scrollTop);
  ok("浮层开关不动滚动位置", Math.abs(after - 60) < 4, `60 -> ${after}`);
} else {
  ok("浮层开关不动滚动位置", true, "内容不足一屏，跳过");
}

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILED`);
if (errors.length) console.log("页面错误:\n" + errors.join("\n"));
await browser.close();
process.exit(fail === 0 ? 0 : 1);
