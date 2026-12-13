// 侧栏右键：新建文件夹（含子文件夹）/ 移动到 / 删除曲谱 / 删除文件夹
//   1. 右键曲谱出菜单：打开、移动到…、移到回收站
//   2. 空白处右键 → 新建文件夹…，树里直接长出输入框，回车落盘
//   3. 右键文件夹 → 新建子文件夹，缩进多一层
//   4. 「移动到…」把曲谱挪进文件夹，id 变成 文件夹/文件名
//   5. 删曲谱、删文件夹都要确认，删完树和 localStorage 都干净
//   6. Esc / 点别处关菜单
// 用法：node tools/folder-flow.mjs [url]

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
  { id: "成都", source: "{title: 成都}\n{key: C}\n{time: 4/4}\n\n{start_of_verse: 主歌}\n[C]让我掉下眼泪的 [G]不止昨夜的酒\n" },
  { id: "理想", source: "{title: 理想}\n{key: G}\n\n{start_of_verse: 主歌}\n[G]理想今年你几岁\n" },
  { id: "画", source: "{title: 画}\n{key: G}\n\n{start_of_verse: 主歌}\n[G]为寂寞的夜空画上一个月亮\n" },
];

await page.goto(url, { waitUntil: "networkidle" });
await page.evaluate((docs) => {
  localStorage.setItem("tabdesk.docs.v1", JSON.stringify(docs));
  localStorage.setItem("tabdesk.tree.v1", "[]");
  localStorage.removeItem("tabdesk.folders.v1");
}, DOCS);
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(600);

const rows = () =>
  page.evaluate(() =>
    [...document.querySelectorAll("#list > .song, #list > .folder, #list .kids > .song, #list .kids > .folder")].map((el) => ({
      kind: el.classList.contains("folder") ? "folder" : "song",
      name: el.querySelector(".folder-name")?.textContent ?? el.querySelector(".song-name")?.textContent,
      depth: Number(getComputedStyle(el).getPropertyValue("--d")) || 0,
      count: el.querySelector(".folder-count")?.textContent ?? "",
    })),
  );

const menuLabels = () => page.$$eval(".ctx .ctx-item", (els) => els.map((e) => e.textContent.trim()));
const clickMenu = (text) => page.click(`.ctx .ctx-item:has-text("${text}")`);

// --- 1. 右键曲谱 -------------------------------------------------------------
await page.click("#list .song:has-text('成都')", { button: "right" });
await page.waitForTimeout(200);
const songMenu = await menuLabels();
console.log("  曲谱菜单:", JSON.stringify(songMenu));
ok("右键曲谱出菜单", songMenu.length >= 3);
ok("有「移动到…」", songMenu.some((t) => t.includes("移动到")));
ok("有「移到回收站」", songMenu.some((t) => t.includes("移到回收站")));
await page.keyboard.press("Escape");
await page.waitForTimeout(150);
ok("Esc 关菜单", (await page.$$(".ctx")).length === 0);

// 点别处也关
await page.click("#list .song:has-text('成都')", { button: "right" });
await page.waitForTimeout(150);
await page.mouse.click(900, 500);
await page.waitForTimeout(150);
ok("点别处关菜单", (await page.$$(".ctx")).length === 0);

// --- 2. 空白处新建文件夹 -----------------------------------------------------
const box = await page.locator("#list").boundingBox();
await page.mouse.click(box.x + box.width / 2, box.y + box.height - 20, { button: "right" });
await page.waitForTimeout(200);
const blank = await menuLabels();
console.log("  空白菜单:", JSON.stringify(blank));
ok("空白右键有「新建文件夹…」", blank.some((t) => t.includes("新建文件夹")));
ok("空白右键有「新建曲谱」", blank.some((t) => t.includes("新建曲谱")));
await clickMenu("新建文件夹");
await page.waitForTimeout(200);
ok("原地长出一行输入框", (await page.$$("#list .new-folder .folder-input")).length === 1);
await page.fill("#list .new-folder .folder-input", "民谣");
await page.keyboard.press("Enter");
await page.waitForTimeout(300);
let tree = await rows();
ok("文件夹出现在树上", tree.some((r) => r.kind === "folder" && r.name === "民谣"), JSON.stringify(tree));
ok("空文件夹计数 0", tree.find((r) => r.name === "民谣")?.count === "0");
const storedFolders = await page.evaluate(() => JSON.parse(localStorage.getItem("tabdesk.folders.v1") ?? "[]"));
ok("文件夹写进 localStorage", storedFolders.includes("民谣"), JSON.stringify(storedFolders));

// 刷新后还在（空文件夹不能一刷新就消失）
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(500);
tree = await rows();
ok("刷新后空文件夹还在", tree.some((r) => r.name === "民谣"));

// --- 2.5 中文输入法的回车：选词那一下不能把拼音当文件夹名 ---------------------
// 真机上用户打「民谣」，按回车选词；Chrome 会先派发一次 keydown，处理不好就用组词
// 阶段的 value（minyao）把文件夹建出去了 —— 用户以为建了「民谣」，列表里却只有拼音。
const cdp = await page.context().newCDPSession(page);
await page.mouse.click(box.x + box.width / 2, box.y + box.height - 20, { button: "right" });
await page.waitForTimeout(200);
await clickMenu("新建文件夹");
await page.waitForTimeout(200);
await cdp.send("Input.imeSetComposition", { text: "gongsi", selectionStart: 6, selectionEnd: 6 });
await page.waitForTimeout(120);
await page.keyboard.press("Enter");
await page.waitForTimeout(400);
ok("组词时回车不提交（输入框还在）", (await page.$$("#list .new-folder .folder-input")).length === 1);
ok("没建出拼音文件夹", (await rows()).every((r) => r.name !== "gongsi"), JSON.stringify((await rows()).map((r) => r.name)));
await cdp.send("Input.insertText", { text: "练习" });
await page.waitForTimeout(250);
await page.keyboard.press("Enter");
await page.waitForTimeout(400);
ok("上屏后再回车建成中文名", (await rows()).some((r) => r.name === "练习"), JSON.stringify((await rows()).map((r) => r.name)));

// 空名字回车要有话说，不能静默关掉让人以为「建了但没显示」
await page.mouse.click(box.x + box.width / 2, box.y + box.height - 20, { button: "right" });
await page.waitForTimeout(200);
await clickMenu("新建文件夹");
await page.waitForTimeout(200);
await page.keyboard.press("Enter");
await page.waitForTimeout(300);
ok("空名字回车有提示", (await page.evaluate(() => document.querySelector(".toast")?.textContent ?? "")).includes("不能为空"));

// --- 3. 子文件夹 -------------------------------------------------------------
await page.click("#list .folder:has-text('民谣')", { button: "right" });
await page.waitForTimeout(200);
await clickMenu("新建子文件夹");
await page.waitForTimeout(200);
await page.fill("#list .new-folder .folder-input", "老歌");
await page.keyboard.press("Enter");
await page.waitForTimeout(300);
tree = await rows();
const child = tree.find((r) => r.name === "老歌");
const parent = tree.find((r) => r.name === "民谣");
ok("子文件夹出现", !!child);
ok("子文件夹缩进一层", !!child && !!parent && child.depth === parent.depth + 1, `parent ${parent?.depth} child ${child?.depth}`);

// --- 3.5 在文件夹里新建曲谱 --------------------------------------------------
// 以前只能在空白处新建（建到根目录），在文件夹上右键找不到入口，
// 建完那首「未命名」排在根目录末尾，看着就像没建出来。
await page.click("#list .folder:has-text('民谣')", { button: "right" });
await page.waitForTimeout(200);
const fm = await menuLabels();
console.log("  文件夹菜单:", JSON.stringify(fm));
ok("文件夹菜单有「在此新建曲谱」", fm.some((t) => t.includes("在此新建曲谱")));
await clickMenu("在此新建曲谱");
await page.waitForTimeout(500);
const docsOf = () => page.evaluate(() => JSON.parse(localStorage.getItem("tabdesk.docs.v1") ?? "[]"));
const made = (await docsOf()).filter((d) => d.id.startsWith("民谣/") && d.id.includes("d"));
ok("新谱落在文件夹里", made.length === 1, JSON.stringify(made.map((d) => d.id)));
tree = await rows();
const freshRow = tree.find((r) => r.name === "未命名");
ok("树上出现「未命名」", !!freshRow);
ok("新谱缩进在文件夹内", freshRow?.depth === (tree.find((r) => r.name === "民谣")?.depth ?? 0) + 1, `d ${freshRow?.depth}`);
ok("新行闪一下（reset 前带 fresh）", await page.evaluate(() => !!document.querySelector("#list .song.fresh")));
ok("进入编辑态", await page.evaluate(() => document.body.classList.contains("editing")));

// 再建一次：不能覆盖上一份
await page.click("#list .folder:has-text('民谣')", { button: "right" });
await page.waitForTimeout(200);
await clickMenu("在此新建曲谱");
await page.waitForTimeout(500);
const two = (await docsOf()).filter((d) => d.id.startsWith("民谣/") && d.id.includes("d"));
ok("第二次新建不覆盖", two.length === 2, JSON.stringify(two.map((d) => d.id)));

// --- 3.6 搜索态下新建：列表打平了，不清搜索就「看不见」 ------------------------
await page.fill("#q", "理想");
await page.waitForTimeout(300);
ok("搜索时只显示命中项", (await rows()).every((r) => r.name === "理想"), JSON.stringify((await rows()).map((r) => r.name)));
await page.click("#newBtn");
await page.waitForTimeout(500);
ok("新建后搜索框被清空", (await page.inputValue("#q")) === "");
const afterNew = await rows();
ok("搜索态新建后列表回到全量", afterNew.length > 3, JSON.stringify(afterNew.map((r) => r.name)));
ok("能看到刚建的那首", afterNew.some((r) => r.name === "未命名"));
// 清掉这两首试验品，后面几步的计数才干净
await page.evaluate(() => {
  const docs = JSON.parse(localStorage.getItem("tabdesk.docs.v1") ?? "[]");
  const keep = docs.filter((d) => !(d.id.includes("d") && d.source.includes("在这里写第一句歌词")));
  localStorage.setItem("tabdesk.docs.v1", JSON.stringify(keep));
});
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(500);

// --- 4. 移动到文件夹 ---------------------------------------------------------
await page.click("#list .song:has-text('成都')", { button: "right" });
await page.waitForTimeout(200);
await clickMenu("移动到");
await page.waitForTimeout(200);
const moveLabels = await menuLabels();
console.log("  移动目标:", JSON.stringify(moveLabels));
ok("移动菜单列出文件夹", moveLabels.includes("民谣"));
await clickMenu("民谣");
await page.waitForTimeout(400);
const docs = await page.evaluate(() => JSON.parse(localStorage.getItem("tabdesk.docs.v1") ?? "[]"));
const moved = docs.find((d) => d.id.includes("成都"));
ok("曲谱 id 带上文件夹", moved?.id === "民谣/成都", moved?.id);
tree = await rows();
const songDepth = tree.find((r) => r.name === "成都")?.depth;
ok(
  "树上挪进文件夹（缩进比文件夹深一层）",
  songDepth === (tree.find((r) => r.name === "民谣")?.depth ?? 0) + 1,
  `song ${songDepth}`,
);

// --- 5. 删除曲谱 -------------------------------------------------------------
const seen = [];
page.on("dialog", async (d) => {
  seen.push(d.message());
  await d.accept();
});
await page.click("#list .song:has-text('成都')", { button: "right" });
await page.waitForTimeout(200);
await clickMenu("移到回收站");
await page.waitForTimeout(400);
ok("删除前有确认", seen.length === 1 && seen[0].includes("成都"), seen[0]);
ok("曲谱从树上消失", (await rows()).every((r) => r.name !== "成都"));

// --- 6. 删除文件夹（带一首谱）-------------------------------------------------
await page.click("#list .song:has-text('理想')", { button: "right" });
await page.waitForTimeout(200);
await clickMenu("移动到");
await page.waitForTimeout(200);
await clickMenu("民谣");
await page.waitForTimeout(400);
await page.click("#list .folder:has-text('民谣')", { button: "right" });
await page.waitForTimeout(200);
const folderMenu = await menuLabels();
ok("文件夹菜单带删除项", folderMenu.some((t) => t.includes("删除文件夹")));
await clickMenu("删除文件夹");
await page.waitForTimeout(400);
tree = await rows();
ok("文件夹连同里面的一起消失", tree.every((r) => r.name !== "民谣" && r.name !== "理想"));
const afterFolders = await page.evaluate(() => JSON.parse(localStorage.getItem("tabdesk.folders.v1") ?? "[]"));
ok("localStorage 里的文件夹清掉", afterFolders.every((f) => !f.startsWith("民谣")), JSON.stringify(afterFolders));

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
console.log(failed ? `${failed} 项失败` : "全部通过");
await browser.close();
process.exit(failed ? 1 : 0);
