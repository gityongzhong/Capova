// 真机（WebView2）验证谱面点选编辑：输入法宿主、execCommand、浮层定位都跟浏览器不同，
// 这一步必须过。前置：以 --remote-debugging-port=9222 启动 exe。
import { chromium } from "playwright-core";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9222");
const ctx = browser.contexts()[0];
const page = ctx.pages().find((p) => !p.url().startsWith("devtools://")) ?? ctx.pages()[0];

const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

let fail = 0;
const ok = (name, pass, extra = "") => {
  if (!pass) fail += 1;
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${extra ? `  ${extra}` : ""}`);
};
const ta = () => page.$eval(".ed-ta", (el) => el.value);

await page.waitForTimeout(1200);

// 挑一首有内容的谱进编辑
await page.evaluate(() => document.querySelector(".song")?.click());
await page.waitForTimeout(400);
await page.click('[data-act="edit"]');
await page.waitForTimeout(600);

const SRC = `{title: 真机点选}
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
  const t = document.querySelector(".ed-ta");
  t.focus();
  t.setSelectionRange(0, t.value.length);
  document.execCommand("insertText", false, src);
}, SRC);
await page.waitForTimeout(400);

// 点字
const ly = page.locator(".ed-prev .ly", { hasText: "晚风轻拂过" }).first();
const box = await ly.boundingBox();
await page.mouse.click(box.x + box.width * 0.45, box.y + box.height / 2);
await page.waitForTimeout(300);
const caret = await page.$eval(".pt-lyric .pt-inp", (el) => el.selectionStart).catch(() => -1);
ok("点字弹出输入框并定位光标", caret > 0 && caret < 5, `caret=${caret}`);
await page.screenshot({ path: "tmp/tauri-pe-1.png" });

await page.fill(".pt-lyric .pt-inp", "晚风轻轻吹过");
await page.keyboard.press("Enter");
await page.waitForTimeout(400);
let src = await ta();
ok("源码被改", src.includes("[C]晚风轻轻吹过"), src.split("\n")[4] ?? "");
ok("浮层已收起", (await page.$(".pt-pop")) === null);

// 撤销（真机 WebView2 的 undo 栈）
await page.click(".ed-ta");
await page.keyboard.press("Control+z");
await page.waitForTimeout(300);
ok("Ctrl+Z 退回", (await ta()).includes("[C]晚风轻拂过"));

// 换和弦
await page.locator(".ed-prev .cd", { hasText: /^C$/ }).first().click();
await page.waitForTimeout(300);
ok("和弦面板打开", (await page.$(".pt-chord")) !== null);
await page.locator(".pt-chord .pt-chip", { hasText: "Am" }).first().click();
await page.waitForTimeout(400);
const afterChip = await ta();
ok("换和弦写回源码", afterChip.includes("[Am]晚风轻拂过"), afterChip.split("\n")[4] ?? "");
await page.screenshot({ path: "tmp/tauri-pe-2.png" });

// 输入框里直接敲和弦名
await page.locator(".ed-prev .cd", { hasText: /^Am$/ }).first().click();
await page.waitForTimeout(300);
await page.fill(".pt-chord .pt-inp", "Bbmaj7");
await page.keyboard.press("Enter");
await page.waitForTimeout(400);
ok("手敲和弦名生效", (await ta()).includes("[Bbmaj7]晚风轻拂过"));

// 段标题跳源码
await page.locator(".ed-prev .sec-hd", { hasText: "间奏" }).first().click();
await page.waitForTimeout(300);
const sel = await page.$eval(".ed-ta", (el) => el.value.slice(el.selectionStart, el.selectionEnd));
ok("段标题跳源码", sel.startsWith("{start_of_interlude"), sel);

ok("无页面错误", errors.length === 0, errors.join(" | "));
console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILED`);
process.exit(fail === 0 ? 0 : 1);
