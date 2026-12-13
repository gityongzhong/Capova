// 侧栏重命名：曲谱改曲名（标题指令跟着改）/ 文件夹改目录名
//   1. 右键曲谱有「重命名…」，输入框预填旧名、原行藏起来
//   2. 回车改名：列表、`{title:}`、localStorage 三处一致；名字没变就不动
//   3. 空名字回车给提示；Esc 放弃并恢复原行
//   4. 中文输入法组词时的回车不能提交
//   5. 文件夹改名：树、里面曲谱的 id 前缀、localStorage 都跟着走
//   6. 文件夹撞名加 (2)；F2 等于「重命名当前这首」
// 用法：node tools/rename-flow.mjs [url]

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
  localStorage.setItem("tabdesk.folders.v1", JSON.stringify(["民谣", "摇滚"]));
}, DOCS);
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(600);

const rows = () =>
  page.evaluate(() =>
    [...document.querySelectorAll("#list .song, #list .folder")].map((el) => ({
      kind: el.classList.contains("folder") ? "folder" : "song",
      name: el.querySelector(".folder-name")?.textContent ?? el.querySelector(".song-name")?.textContent,
      depth: Number(getComputedStyle(el).getPropertyValue("--d")) || 0,
      id: el.dataset.id ?? el.dataset.path ?? "",
    })),
  );
const names = async () => (await rows()).map((r) => `${r.kind === "folder" ? "F:" : "S:"}${r.name}`);
const menuLabels = () => page.$$eval(".ctx .ctx-item", (els) => els.map((e) => e.textContent.trim()));
const clickMenu = (text) => page.click(`.ctx .ctx-item:has-text("${text}")`);
const input = "#list .rename-row .folder-input";
const docs = () => page.evaluate(() => JSON.parse(localStorage.getItem("tabdesk.docs.v1") ?? "[]"));
const storedFolders = () => page.evaluate(() => JSON.parse(localStorage.getItem("tabdesk.folders.v1") ?? "[]"));

// --- 1. 曲谱右键 → 重命名 ----------------------------------------------------
await page.click("#list .song:has-text('成都')", { button: "right" });
await page.waitForTimeout(200);
const songMenu = await menuLabels();
console.log("  曲谱菜单:", JSON.stringify(songMenu));
ok("曲谱菜单有「重命名…」", songMenu.some((t) => t.includes("重命名")));
ok("菜单里标了 F2", songMenu.some((t) => t.includes("F2")), songMenu.join(" | "));

await clickMenu("重命名");
await page.waitForTimeout(250);
ok("原地长出输入框", (await page.$$(input)).length === 1);
ok("输入框预填旧名", (await page.inputValue(input)) === "成都", await page.inputValue(input));
ok(
  "原行暂时藏起来了（视觉上是原地改名）",
  await page.evaluate(() => {
    const row = [...document.querySelectorAll("#list .song")].find((el) =>
      el.textContent.includes("成都"),
    );
    return !!row && getComputedStyle(row).display === "none";
  }),
);
ok(
  "输入框缩进与那一行对齐",
  await page.evaluate(() => {
    const row = document.querySelector("#list .rename-row");
    const song = [...document.querySelectorAll("#list .song")].find((el) => el.textContent.includes("成都"));
    return !!row && row.style.getPropertyValue("--d") === song.style.getPropertyValue("--d");
  }),
);

// --- 2. 回车改名 -------------------------------------------------------------
await page.fill(input, "成都（现场版）");
await page.keyboard.press("Enter");
await page.waitForTimeout(500);
ok("列表换成新名字", (await names()).includes("S:成都（现场版）"), JSON.stringify(await names()));
ok("旧名字没了", !(await names()).includes("S:成都"));
const afterRename = await docs();
const renamed = afterRename.find((d) => d.id === "成都");
ok("源码里 {title:} 跟着改", renamed?.source.startsWith("{title: 成都（现场版）}"), renamed?.source.split("\n")[0]);
ok("输入框收起来了", (await page.$$(input)).length === 0);
ok("原行没有残留的 display:none", await page.evaluate(() =>
  [...document.querySelectorAll("#list .song")].every((el) => el.style.display !== "none")));

// 名字没变就不写盘：直接回车，源码逐字不变
const before = (await docs()).find((d) => d.id === "成都").source;
await page.click("#list .song:has-text('成都（现场版）')", { button: "right" });
await page.waitForTimeout(150);
await clickMenu("重命名");
await page.waitForTimeout(200);
await page.keyboard.press("Enter");
await page.waitForTimeout(300);
ok("名字没改时源码一字不动", (await docs()).find((d) => d.id === "成都").source === before);

// --- 3. 空名字 / Esc ---------------------------------------------------------
await page.click("#list .song:has-text('成都（现场版）')", { button: "right" });
await page.waitForTimeout(150);
await clickMenu("重命名");
await page.waitForTimeout(200);
await page.fill(input, "   ");
await page.keyboard.press("Enter");
await page.waitForTimeout(300);
ok("空名字不提交", (await names()).includes("S:成都（现场版）"));
ok("空名字有提示", await page.evaluate(() => document.querySelector("#toast")?.textContent?.includes("不能为空")), await page.evaluate(() => document.querySelector("#toast")?.textContent));

await page.click("#list .song:has-text('成都（现场版）')", { button: "right" });
await page.waitForTimeout(150);
await clickMenu("重命名");
await page.waitForTimeout(200);
await page.fill(input, "不要这个名字");
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
ok("Esc 放弃改名", (await names()).includes("S:成都（现场版）"), JSON.stringify(await names()));
ok("Esc 后原行恢复显示", await page.evaluate(() =>
  [...document.querySelectorAll("#list .song")].find((el) => el.textContent.includes("成都（现场版）"))?.style.display !== "none"));

// --- 4. 输入法组词时的回车 ------------------------------------------------
const cdp = await page.context().newCDPSession(page);
await page.click("#list .song:has-text('成都（现场版）')", { button: "right" });
await page.waitForTimeout(150);
await clickMenu("重命名");
await page.waitForTimeout(200);
await cdp.send("Input.imeSetComposition", { text: "xianchang", selectionStart: 9, selectionEnd: 9 });
await page.waitForTimeout(120);
await page.keyboard.press("Enter");
await page.waitForTimeout(400);
ok("组词回车不提交（输入框还在）", (await page.$$(input)).length === 1);
ok("没改成拼音", (await names()).includes("S:成都（现场版）"), JSON.stringify(await names()));
await cdp.send("Input.insertText", { text: "成都 live" });
await page.waitForTimeout(200);
await page.keyboard.press("Enter");
await page.waitForTimeout(400);
ok("上屏后再回车才生效", (await names()).includes("S:成都 live"), JSON.stringify(await names()));

// --- 5. 文件夹改名 -----------------------------------------------------------
// 先把「画」挪进民谣，验证夹内曲谱的前缀一起改
await page.click("#list .song:has-text('画')", { button: "right" });
await page.waitForTimeout(200);
await clickMenu("移动到");
await page.waitForTimeout(200);
await clickMenu("民谣");
await page.waitForTimeout(400);
ok("曲谱先移进「民谣」", (await rows()).some((r) => r.kind === "song" && r.id === "民谣/画"), JSON.stringify((await rows()).map((r) => r.id)));

await page.click("#list .folder:has-text('民谣')", { button: "right" });
await page.waitForTimeout(200);
const folderMenu = await menuLabels();
console.log("  文件夹菜单:", JSON.stringify(folderMenu));
ok("文件夹菜单有「重命名…」", folderMenu.some((t) => t.includes("重命名")));
await clickMenu("重命名");
await page.waitForTimeout(250);
ok("文件夹改名输入框预填旧名", (await page.inputValue(input)) === "民谣", await page.inputValue(input));
await page.fill(input, "民谣弹唱");
await page.keyboard.press("Enter");
await page.waitForTimeout(500);
ok("文件夹换成新名字", (await names()).includes("F:民谣弹唱"), JSON.stringify(await names()));
ok("旧文件夹名没了", !(await names()).includes("F:民谣"));
ok("夹内的曲谱跟着走", (await rows()).some((r) => r.id === "民谣弹唱/画"), JSON.stringify((await rows()).map((r) => r.id)));
ok("曲谱的缩进没变", (await rows()).find((r) => r.id === "民谣弹唱/画")?.depth === 1);
ok("localStorage 里的目录改名了", (await storedFolders()).includes("民谣弹唱"), JSON.stringify(await storedFolders()));
ok("旧目录没留在 localStorage", !(await storedFolders()).includes("民谣"));

// --- 6. 文件夹撞名 -----------------------------------------------------------
await page.click("#list .folder:has-text('民谣弹唱')", { button: "right" });
await page.waitForTimeout(200);
await clickMenu("重命名");
await page.waitForTimeout(200);
await page.fill(input, "摇滚");
await page.keyboard.press("Enter");
await page.waitForTimeout(500);
ok("撞名加序号", (await names()).includes("F:摇滚 (2)"), JSON.stringify(await names()));
ok("原来的「摇滚」没被覆盖", (await names()).filter((n) => n.startsWith("F:摇滚")).length === 2, JSON.stringify(await names()));

// --- 7. 折叠着的文件夹也能改名 ------------------------------------------------
await page.click("#list .folder:has-text('摇滚 (2)') .tri");
await page.waitForTimeout(300);
ok("文件夹已折叠", await page.evaluate(() =>
  document.querySelector("#list .folder[data-path='摇滚 (2)']")
    && ![...document.querySelectorAll("#list .kids")].some((k) => k.dataset.path === "摇滚 (2)" && !k.hidden)));
await page.click("#list .folder:has-text('摇滚 (2)')", { button: "right" });
await page.waitForTimeout(200);
await clickMenu("重命名");
await page.waitForTimeout(250);
ok("折叠的文件夹也能改（输入框出现）", (await page.$$(input)).length === 1);
await page.fill(input, "摇滚现场");
await page.keyboard.press("Enter");
await page.waitForTimeout(500);
ok("折叠状态下改名生效", (await names()).includes("F:摇滚现场"), JSON.stringify(await names()));

// --- 8. F2 -------------------------------------------------------------------
await page.click("#list .song:has-text('理想')");
await page.waitForTimeout(400);
await page.keyboard.press("F2");
await page.waitForTimeout(250);
ok("F2 打开重命名", (await page.$$(input)).length === 1);
ok("F2 预填当前曲名", (await page.inputValue(input)) === "理想", await page.inputValue(input));
await page.fill(input, "理想（2016）");
await page.keyboard.press("Enter");
await page.waitForTimeout(500);
ok("F2 改名生效", (await names()).includes("S:理想（2016）"), JSON.stringify(await names()));
ok("改名后仍是当前这首", await page.evaluate(() =>
  [...document.querySelectorAll("#list .song")].find((el) => el.textContent.includes("理想（2016）"))?.classList.contains("on")));

// --- 9. 刷新后一致 -----------------------------------------------------------
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(700);
ok("刷新后改名都在", (await names()).includes("S:理想（2016）") && (await names()).includes("F:摇滚现场"), JSON.stringify(await names()));

// --- 10. 点别处 = 确认（兜住输入法吃回车） -------------------------------------
// 用户反馈的路径：输入法组词 → 回车被当「选词」吞掉 → 用户点别处 → 名字不该丢
await page.click("#list .folder:has-text('摇滚现场')", { button: "right" });
await page.waitForTimeout(200);
await clickMenu("重命名");
await page.waitForTimeout(250);
await page.fill(input, "");
await cdp.send("Input.imeSetComposition", { text: "旧歌", selectionStart: 2, selectionEnd: 2 });
await page.waitForTimeout(120);
await page.keyboard.press("Enter"); // 选词回车：不提交
await page.waitForTimeout(80);
ok("组词回车后输入框还在", (await page.$$(input)).length === 1);
ok("拼音已上屏", (await page.inputValue(input)) === "旧歌", await page.inputValue(input));
await page.click(".side-label"); // 点别处：按资源管理器的习惯，这算确认
await page.waitForTimeout(600);
ok("点别处也算改名成功", (await names()).includes("F:旧歌"), JSON.stringify(await names()));
ok("输入框收起来了", (await page.$$(input)).length === 0);

// Esc 仍然是放弃：点别处之前按 Esc，名字不该变
await page.click("#list .folder:has-text('旧歌')", { button: "right" });
await page.waitForTimeout(200);
await clickMenu("重命名");
await page.waitForTimeout(250);
await page.fill(input, "不想改了");
await page.keyboard.press("Escape");
await page.waitForTimeout(300);
await page.click(".side-label");
await page.waitForTimeout(400);
ok("Esc 放弃后点别处不再改名", (await names()).includes("F:旧歌") && !(await names()).includes("F:不想改了"), JSON.stringify(await names()));

// 没改名字直接点别处：静默收场，不弹提示也不写盘
const beforeNoop = (await docs()).find((d) => d.id === "成都").source;
await page.click("#list .song:has-text('成都 live')", { button: "right" });
await page.waitForTimeout(200);
await clickMenu("重命名");
await page.waitForTimeout(250);
await page.click(".side-label");
await page.waitForTimeout(500);
ok("名字没变时点别处是 no-op", (await docs()).find((d) => d.id === "成都").source === beforeNoop);
ok("no-op 后没有残留输入框", (await page.$$(input)).length === 0);

// --- 11. 快速双回车 + 「确定」按钮 ---------------------------------------------
// 用户反馈的场景：输入法上屏后紧接着回车（间隔 <100ms），之前会被保护窗口吞掉。
// CDP 模拟不了真实输入法的 compositionend 时机，这里直接精确派发事件来控制间隔。
await page.click("#list .folder:has-text('旧歌')", { button: "right" });
await page.waitForTimeout(200);
await clickMenu("重命名");
await page.waitForTimeout(250);
await page.fill(input, "");
await page.evaluate(async () => {
  const input = document.querySelector("#list .rename-row input");
  input.value = "新位置";
  input.dispatchEvent(new CompositionEvent("compositionend", { data: "新位置", bubbles: true }));
  await new Promise((r) => setTimeout(r, 70)); // 真人选完词紧接着按第二下的间隔
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 13, bubbles: true }));
});
await page.waitForTimeout(700);
ok("上屏 70ms 后的回车能提交", (await names()).includes("F:新位置"), JSON.stringify(await names()));

// 「确定」按钮：键盘走不通时的退路
await page.click("#list .folder:has-text('新位置')", { button: "right" });
await page.waitForTimeout(200);
await clickMenu("重命名");
await page.waitForTimeout(250);
await page.fill(input, "手点确认");
await page.click("#list .rename-row .inline-ok");
await page.waitForTimeout(700);
ok("点「确定」也能提交", (await names()).includes("F:手点确认"), JSON.stringify(await names()));
ok("点确定后输入框收起来", (await page.$$(input)).length === 0);

ok("没有页面报错", errors.length === 0, errors.slice(0, 3).join(" / "));

console.log(failed ? `\n${failed} 项失败` : "\n全部通过");
await browser.close();
process.exit(failed ? 1 : 0);
