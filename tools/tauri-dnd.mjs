// 真机验证拖拽移动（WebView2）：拖到文件夹行 → 磁盘上文件真的换目录；再拖回根目录。
// 前置：exe 拷到隔离目录，以 --remote-debugging-port=9237 启动。
// 用法：DND_DIR=<隔离目录> node tools/tauri-dnd.mjs
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const dir = process.env.DND_DIR;
if (!dir) {
  console.error("需要 DND_DIR");
  process.exit(2);
}
const songs = path.join(dir, "曲谱");
const browser = await chromium.connectOverCDP("http://127.0.0.1:9237");
const ctx = browser.contexts()[0];
const page = ctx.pages().find((p) => !p.url().startsWith("devtools://")) ?? ctx.pages()[0];

const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));

let fail = 0;
const ok = (name, pass, extra = "") => {
  if (!pass) fail += 1;
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${extra ? `  · ${extra}` : ""}`);
};

await page.waitForTimeout(2000);
const ids = () =>
  page.$$eval("#list .song, #list .folder", (els) =>
    els.map((el) => el.dataset.id ?? el.dataset.path ?? ""),
  );
const toastText = () => page.evaluate(() => document.querySelector("#toast")?.textContent ?? "");

console.log("  起始:", JSON.stringify(await ids()));
ok("真机读到两首 + 两个空文件夹", (await ids()).length === 4, JSON.stringify(await ids()));

/** 真实鼠标走一遍拖拽（WebView2 也是 Chromium，走原生 DnD）。
 *  返回松手前一刻高亮的是哪个落点（文件夹路径 / "" 表示根目录条 / null 没有）。 */
async function dragMouse(fromSel, toSel) {
  const s = await page.locator(fromSel).first().boundingBox();
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
  await page.mouse.down();
  await page.mouse.move(s.x + s.width / 2 + 6, s.y + s.height / 2 + 6, { steps: 3 });
  const t = await page.locator(toSel).first().boundingBox();
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 8 });
  await page.waitForTimeout(120);
  const lit = await page.evaluate(() => {
    const el = document.querySelector("#list .drop-into, .side .drop-root.drop-into");
    if (!el) return null;
    return el.classList.contains("drop-root") ? "" : el.dataset.path ?? "";
  });
  await page.mouse.up();
  await page.waitForTimeout(900);
  return lit;
}

// --- 1. 拖进「民谣」 ----------------------------------------------------------
const lit = await dragMouse("#list .song:has-text('成都')", "#list .folder:has-text('民谣')");
ok("悬停时落在「民谣」上", lit === "民谣", String(lit));
ok("列表里进了「民谣」", (await ids()).includes("民谣/成都.chordpro"), JSON.stringify(await ids()));
ok("磁盘上文件搬过去了", fs.existsSync(path.join(songs, "民谣", "成都.chordpro")));
ok("根目录没留副本", !fs.existsSync(path.join(songs, "成都.chordpro")));
ok("内容原样", fs.readFileSync(path.join(songs, "民谣", "成都.chordpro"), "utf8").includes("{title: 成都}"));
ok("提示说了目的地", (await toastText()).includes("民谣"), await toastText());

// --- 2. 打开夹里那首，再拖回根目录（验证搬家后还能正常读） -------------------
await page.click("#list .song:has-text('成都')");
await page.waitForTimeout(800);
ok(
  "搬家后的曲谱能打开",
  await page.evaluate(() => document.querySelector(".head-title")?.textContent?.includes("成都") ?? false),
);

const litRoot = await dragMouse("#list .song:has-text('成都')", ".drop-root");
ok("根目录条高亮", litRoot === "", String(litRoot));
ok(
  "拖回根目录后列表正确",
  (await ids()).includes("成都.chordpro") && !(await ids()).includes("民谣/成都.chordpro"),
  JSON.stringify(await ids()),
);
ok(
  "磁盘上也回到根目录",
  fs.existsSync(path.join(songs, "成都.chordpro")) &&
    !fs.existsSync(path.join(songs, "民谣", "成都.chordpro")),
);

// --- 3. 拖到自己已经在的目录：不搬、不产生副本 --------------------------------
await dragMouse("#list .song:has-text('成都')", "#list .folder:has-text('民谣')");
await page.waitForTimeout(400);
const litSame = await dragMouse("#list .song:has-text('成都')", "#list .folder:has-text('民谣')");
ok("同一个夹子不给落点", litSame === null, String(litSame));
const inFolder = fs.readdirSync(path.join(songs, "民谣")).sort();
ok("没有多出副本", inFolder.length === 1 && inFolder[0] === "成都.chordpro", inFolder.join(","));

ok("没有 JS 报错", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(fail ? `\n${fail} 项失败` : "\n全部通过");
process.exit(fail ? 1 : 0);
