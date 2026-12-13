// 真机验证分享图：导出真的写进 exe 旁边的「图片」文件夹，而不是浏览器下载。
// 前置：以 --remote-debugging-port=9222 启动 exe。
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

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

await page.waitForTimeout(1200);
await page.evaluate(() => document.querySelector(".song")?.click());
await page.waitForTimeout(400);

await page.click('[data-act="shot"]');
await page.waitForTimeout(900);
ok("面板打开", (await page.$("[data-ratio]")) !== null);
ok("有选中项", (await page.$("[data-ratio].on")) !== null);

// 只提供抖音用的两个竖版。顺序也要钉住：第一个是默认值。
const ids = await page.$$eval("[data-ratio]", (els) => els.map((e) => e.dataset.ratio));
ok("只有 3:4 与 9:16", ids.join(",") === "3:4,9:16", ids.join(","));
ok("默认 3:4", (await page.$eval("[data-ratio].on", (e) => e.dataset.ratio)) === "3:4");

// 清晰度默认最高档，且切换后只改像素数、不重排版
ok("默认超清", (await page.$eval("[data-scale].on", (e) => e.dataset.scale)) === "ultra");
const scaleIds = await page.$$eval("[data-scale]", (els) => els.map((e) => e.dataset.scale));
ok("三档清晰度", scaleIds.join(",") === "std,hd,ultra", scaleIds.join(","));

await page.click('[data-ratio="3:4"]');
await page.waitForTimeout(900);
const note = await page.$eval("[data-note]", (e) => e.textContent);
ok("3:4 超清排成 3240×4320", /共 \d+ 张 · 3240×4320/.test(note ?? ""), note ?? "");

await page.click('[data-scale="std"]');
await page.waitForTimeout(400);
const noteStd = await page.$eval("[data-note]", (e) => e.textContent);
ok("切标准变 1080×1440", /1080×1440/.test(noteStd ?? ""), noteStd ?? "");

await page.click('[data-scale="hd"]');
await page.waitForTimeout(400);
const noteHd = await page.$eval("[data-note]", (e) => e.textContent);
ok("切高清变 2160×2880", /2160×2880/.test(noteHd ?? ""), noteHd ?? "");

await page.click('[data-scale="ultra"]');
await page.waitForTimeout(400);
await page.screenshot({ path: "tmp/tauri-shot-1.png" });

await page.click('[data-ratio="9:16"]');
await page.waitForTimeout(1000);
const note916 = await page.$eval("[data-note]", (e) => e.textContent);
ok("9:16 超清排成 3240×5760", /3240×5760/.test(note916 ?? ""), note916 ?? "");

// 回到 3:4 再导，导出后校验 PNG 头里的真实尺寸
await page.click('[data-ratio="3:4"]');
await page.waitForTimeout(1000);

// 署名：左侧页脚那一小块有多少非背景像素。开启时有图标和字，关掉后应该干净。
const creditInk = () =>
  page.evaluate(async () => {
    const img = new Image();
    await new Promise((res) => {
      img.onload = res;
      img.src = document.querySelector(".shot-frame img").src;
    });
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    // 取同高度、页面中间的一像素当背景色，避开署名和右侧页码
    // 页脚跟着纸卡走（留边 41 + 页边距 62），扫描框按卡片底部往上量，
    // 既包住「图标 + Capova」那一行，又不碰到纸卡底缘的收边线
    const b = g.getImageData(Math.round(c.width / 2), c.height - 70, 1, 1).data;
    const d = g.getImageData(60, c.height - 135, 240, 85).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) {
      if (Math.abs(d[i] - b[0]) + Math.abs(d[i + 1] - b[1]) + Math.abs(d[i + 2] - b[2]) > 18) n += 1;
    }
    return n;
  });

// 设置里的署名开关
const toggleWatermark = async () => {
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  await page.click("#setBtn");
  await page.waitForTimeout(350);
  await page.click(".wm-row");
  await page.waitForTimeout(250);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(250);
  await page.click('[data-act="shot"]');
  await page.waitForTimeout(1200);
};

// 上次运行可能把开关留在关闭状态，先归一化 —— 否则「默认有署名」这条会看机器上的残留脸色
const creditOn = () =>
  page.evaluate(() => JSON.parse(localStorage.getItem("tabdesk.prefs.v1") ?? "{}").watermark !== false);
if (!(await creditOn())) await toggleWatermark();

const inkOn = await creditInk();
ok("左下角默认有署名", inkOn > 300, `${inkOn} 像素`);

// 设置里关掉，再出图应该干净
await toggleWatermark();
ok("设置里已关闭署名", (await page.evaluate(() => JSON.parse(localStorage.getItem("tabdesk.prefs.v1")).watermark)) === false);
const inkOff = await creditInk();
ok("关掉后左下角空", inkOff === 0, `${inkOff} 像素`);

// 打开回来，后面导出的是带署名的图
await toggleWatermark();
ok("可以再打开", (await page.evaluate(() => JSON.parse(localStorage.getItem("tabdesk.prefs.v1")).watermark)) === true);

// 和弦指法图开关。和弦图排在正文前面，预览（第一页）里就能看到，
// 但这里不靠像素判断 —— 变化太细微容易误判，只看开关是否真的落到 prefs 并触发重排
// （内容正确性由 tools/shot-quality.mjs 出的图人工确认）。
const shapesState = () => page.evaluate(() => localStorage.getItem("tabdesk.shot.shapes"));
const pagesOf = async () => page.$eval("[data-note]", (e) => e.textContent ?? "");

ok("默认带和弦指法图", (await shapesState()) !== "0", await shapesState());
const pagesOn = await pagesOf();

const toggleShapes = async () => {
  // 开关的 input 尺寸是 0，靠 label 代理点击在 WebView2 里偶发不触发 change，
  // 直接调 input.click() 最稳
  await page.evaluate(() => {
    const open = [...document.querySelectorAll(".modal")].find((m) => !m.hidden);
    open.querySelector("[data-shapes]").click();
  });
  await page.waitForTimeout(1800);
};

await toggleShapes();
ok("关掉后已记住", (await shapesState()) === "0");
console.log(`    页数：${pagesOn} -> ${await pagesOf()}`);

await toggleShapes();
ok("可以再打开指法图", (await shapesState()) === "1");

const exeDir = process.argv[2] ?? "src-tauri/target/release";
const imgDir = path.resolve(exeDir, "图片");
fs.rmSync(imgDir, { recursive: true, force: true });

await page.click("[data-go]");
// 3 倍图一页要画几百毫秒，别用固定等待，盯住进度文字
await page.waitForFunction(
  () => /已导出/.test(document.querySelector("[data-note]")?.textContent ?? ""),
  null,
  { timeout: 60000 },
);

const done = await page.$eval("[data-note]", (e) => e.textContent);
ok("导出完成", /已导出 \d+ 张/.test(done ?? ""), done ?? "");

const files = fs.existsSync(imgDir) ? fs.readdirSync(imgDir).filter((f) => f.endsWith(".png")) : [];
ok("图片落盘", files.length > 0, files.join(", "));

let big = true;
let dims = "";
if (files.length) {
  const f0 = path.join(imgDir, files[0]);
  const size = fs.statSync(f0).size;
  big = size > 10_000;
  // PNG 头里直接读宽高：IHDR 从第 16 字节开始
  const buf = fs.readFileSync(f0);
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  dims = `${w}×${h} ${Math.round(size / 1024)}KB`;
  ok("尺寸是 3240×4320（3 倍）", w === 3240 && h === 4320, dims);
  // 3 倍图必须比 1 倍明显大，防止哪天真按 1 倍光栅化了还显示 3240 的标签
  ok("体积够大", size > 300_000, `${Math.round(size / 1024)}KB`);
}
ok("文件不是空的", big);

ok("无页面错误", errors.length === 0, errors.join(" | "));
console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILED`);
process.exit(fail === 0 ? 0 : 1);
