// 侧栏拖拽移动：把曲谱行拖到文件夹行上 / 拖到「移到根目录」条
//   1. 树里的曲谱行能拖；搜索态（打平列表）不能拖
//   2. 拖动时顶部冒出根目录落点、原行淡下去
//   3. 悬在文件夹行上高亮；松手后 id 前缀变了、localStorage 跟着改
//   4. 拖回根目录；拖到自己现在所在的夹子不搬也不高亮
//   5. 拖到一半按 Esc 取消，什么都不变、临时节点收干净
// 用法：node tools/dnd-flow.mjs [url]

import { chromium } from "playwright-core";

const url = process.argv[2] ?? "http://localhost:5177/";
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

let failed = 0;
const ok = (name, pass, info = "") => {
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${info ? " · " + info : ""}`);
  if (!pass) failed += 1;
};

const DOCS = [
  { id: "成都", source: "{title: 成都}\n{key: C}\n\n{start_of_verse: 主歌}\n[C]让我掉下眼泪的\n" },
  { id: "理想", source: "{title: 理想}\n{key: G}\n\n{start_of_verse: 主歌}\n[G]理想今年你几岁\n" },
  { id: "画", source: "{title: 画}\n{key: G}\n\n{start_of_verse: 主歌}\n[G]为寂寞的夜空画上一个月亮\n" },
];

await page.goto(url, { waitUntil: "networkidle" });
await page.evaluate((docs) => {
  localStorage.setItem("tabdesk.docs.v1", JSON.stringify(docs));
  localStorage.setItem("tabdesk.tree.v1", "[]");
  localStorage.setItem("tabdesk.folders.v1", JSON.stringify(["民谣", "摇滚"]));
}, DOCS);
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(600);

const rows = () =>
  page.evaluate(() =>
    [...document.querySelectorAll("#list .song, #list .folder")].map((el) => ({
      kind: el.classList.contains("folder") ? "folder" : "song",
      id: el.dataset.id ?? el.dataset.path ?? "",
      depth: Number(getComputedStyle(el).getPropertyValue("--d")) || 0,
    })),
  );
const ids = async () => (await rows()).map((r) => r.id);
const docs = () => page.evaluate(() => JSON.parse(localStorage.getItem("tabdesk.docs.v1") ?? "[]"));
const toastText = () => page.evaluate(() => document.querySelector("#toast")?.textContent ?? "");

/** 鼠标手动走一遍拖拽，方便在松手前断言中间态。返回「松手 / 取消」动作。
 *  落点条的坐标要等 dragstart 之后才能量（它平时不存在）。 */
async function grab(fromSel, toSel) {
  const s = await page.locator(fromSel).first().boundingBox();
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
  await page.mouse.down();
  // 第一段小位移把原生拖拽「启动」起来（Chrome 有阈值）
  await page.mouse.move(s.x + s.width / 2 + 6, s.y + s.height / 2 + 6, { steps: 3 });
  const t = await page.locator(toSel).first().boundingBox();
  await page.mouse.move(t.x + t.width / 2, t.y + t.height / 2, { steps: 8 });
  await page.waitForTimeout(150);
  return {
    release: async () => {
      await page.mouse.up();
      await page.waitForTimeout(500);
    },
    cancel: async () => {
      await page.keyboard.press("Escape");
      await page.mouse.up();
      await page.waitForTimeout(400);
    },
  };
}

const songRow = "#list .song:has-text('成都')";
const folderRow = "#list .folder:has-text('民谣')";

// --- 1. 可拖 / 不可拖 ---------------------------------------------------------
ok(
  "树里的曲谱行标了 draggable",
  await page.evaluate(() => document.querySelector("#list .song")?.draggable === true),
);

// --- 2. 开始拖：根目录落点 + 原行淡出 ------------------------------------------
{
  const before = await page.locator("#list .folder").first().boundingBox();
  const d = await grab(songRow, folderRow);
  ok("拖动时出现「移到根目录」", await page.evaluate(() =>
    !!document.querySelector(".drop-root") &&
    document.querySelector(".drop-root").textContent.includes("根目录")));
  ok("落点条浮在面板上、不撑开列表", await page.evaluate(() => {
    const bar = document.querySelector(".drop-root");
    return !!bar && getComputedStyle(bar).position === "absolute" && bar.parentElement?.classList.contains("side");
  }));
  ok(
    "列表没有被顶下去（行位置没变）",
    Math.abs((await page.locator("#list .folder").first().boundingBox()).y - before.y) < 1,
  );
  ok("被拖的那一行淡了", await page.evaluate(() =>
    [...document.querySelectorAll("#list .song.dragging")].some((el) => el.dataset.id === "成都")));
  ok("悬停的文件夹高亮", await page.evaluate(() =>
    document.querySelector("#list .folder[data-path='民谣']")?.classList.contains("drop-into")));
  ok("只有它一个高亮", await page.evaluate(() =>
    document.querySelectorAll(".drop-into").length === 1));

  // --- 3. 松手：真的搬 ------------------------------------------------------
  await d.release();
  ok("曲谱 id 带上文件夹前缀", (await ids()).includes("民谣/成都"), JSON.stringify(await ids()));
  ok("根目录里没有它了", !(await ids()).includes("成都"));
  ok("夹内缩进变成 1", (await rows()).find((r) => r.id === "民谣/成都")?.depth === 1);
  ok("localStorage 里的 id 也搬了", (await docs()).some((d) => d.id === "民谣/成都"), JSON.stringify((await docs()).map((d) => d.id)));
  ok("提示说清了搬到哪", (await toastText()).includes("民谣"), await toastText());
  ok("拖拽痕迹收干净了", await page.evaluate(() =>
    !document.querySelector(".drop-root") &&
    !document.querySelector(".drop-into") &&
    !document.querySelector("#list .song.dragging")));
}

// --- 4. 拖回根目录 ------------------------------------------------------------
{
  const d = await grab("#list .song:has-text('成都')", ".drop-root");
  ok("根目录条自己也能高亮", await page.evaluate(() =>
    document.querySelector(".drop-root")?.classList.contains("drop-into")));
  await d.release();
  ok("回到根目录", (await ids()).includes("成都") && !(await ids()).includes("民谣/成都"), JSON.stringify(await ids()));
  ok("根目录缩进是 0", (await rows()).find((r) => r.id === "成都")?.depth === 0);
}

// --- 5. 拖到自己已经在的文件夹：不搬、不高亮 ----------------------------------
{
  await page.click(songRow, { button: "right" });
  await page.waitForTimeout(200);
  await page.click('.ctx .ctx-item:has-text("移动到")');
  await page.waitForTimeout(200);
  await page.click('.ctx .ctx-item:has-text("摇滚")');
  await page.waitForTimeout(500);
  ok("先手动移进「摇滚」", (await ids()).includes("摇滚/成都"), JSON.stringify(await ids()));

  const d = await grab("#list .song:has-text('成都')", "#list .folder:has-text('摇滚')");
  ok("同一个夹子不给高亮", await page.evaluate(() =>
    !document.querySelector("#list .folder[data-path='摇滚']")?.classList.contains("drop-into")));
  await d.cancel();
  ok("拖回原处不做多余的事", (await ids()).includes("摇滚/成都"), JSON.stringify(await ids()));
  ok("localStorage 没被动过", (await docs()).find((d) => d.id === "摇滚/成都")?.source.includes("{title: 成都}"));
}

// --- 6. 拖到一半 Esc 取消 ------------------------------------------------------
{
  const d = await grab("#list .song:has-text('成都')", "#list .folder:has-text('民谣')");
  await d.cancel();
  ok("Esc 取消后还在原处", (await ids()).includes("摇滚/成都"), JSON.stringify(await ids()));
  ok("Esc 后临时节点收干净", await page.evaluate(() =>
    !document.querySelector(".drop-root") && !document.querySelector(".drop-into")));
  ok("Esc 后不再残留 dragging 样式", await page.evaluate(() =>
    !document.querySelector("#list .song.dragging")));
}

// --- 7. 搜索态不能拖 ----------------------------------------------------------
{
  await page.fill("#q", "成");
  await page.waitForTimeout(300);
  ok(
    "搜索结果是打平列表，行不可拖",
    await page.evaluate(() => {
      const rows = [...document.querySelectorAll("#list .song")];
      return rows.length > 0 && rows.every((el) => el.draggable !== true);
    }),
  );
  await page.fill("#q", "");
  await page.waitForTimeout(300);
  ok("清空搜索后又能拖", await page.evaluate(() => document.querySelector("#list .song")?.draggable === true));
}

// --- 8. 落点条的时机 -----------------------------------------------------------
ok("不拖的时候没有落点条", await page.evaluate(() => !document.querySelector(".drop-root")));

ok("没有 JS 报错", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(failed ? `\n${failed} 项失败` : "\n全部通过");
process.exit(failed ? 1 : 0);
