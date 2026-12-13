// 文件夹树回归：曲谱库按「曲谱/」下的真实目录分层。
//   1. 两层目录都画出来，文件夹在前、曲谱在后
//   2. 同级曲谱与文件夹名的左边缘对齐（缩进不错位）
//   3. 折叠后子项隐藏，刷新后还记得
//   4. 搜索时打平成命中项，不受折叠影响
//   5. 选中折叠层里的谱，所在文件夹自动展开
//   6. 没有子目录的库看起来和以前一样（不多出空文件夹层）
// 用法：node tools/tree-flow.mjs [url]

import { chromium } from "playwright-core";

const url = process.argv[2] ?? "http://localhost:5177/";
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1100, height: 760 }, deviceScaleFactor: 2 });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

await page.goto(url, { waitUntil: "networkidle" });
await page.waitForTimeout(500);

let failed = 0;
const ok = (name, pass, info = "") => {
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${info ? " · " + info : ""}`);
  if (!pass) failed += 1;
};

const song = (title) => `{title: ${title}}\n{key: C}\n\n[C]${title}的歌词\n`;

const seed = async (docs) => {
  await page.evaluate((d) => {
    localStorage.setItem("tabdesk.docs.v1", JSON.stringify(d));
    localStorage.setItem("tabdesk.tree.v1", "[]");
  }, docs);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(500);
};

// 树形快照：文件夹带缩进、折叠标记，曲谱带选中标记
const tree = () =>
  page.evaluate(() => {
    const out = [];
    const walk = (root, depth) => {
      for (const el of root.children) {
        if (el.classList.contains("folder")) {
          const kids = el.nextElementSibling;
          const name = el.querySelector(".folder-name").textContent;
          out.push(`${"  ".repeat(depth)}▸ ${name} (${el.querySelector(".folder-count").textContent})${kids.hidden ? " [折叠]" : ""}`);
          if (!kids.hidden) walk(kids, depth + 1);
        } else if (el.classList.contains("song")) {
          const on = el.classList.contains("on") ? " ←选中" : "";
          out.push(`${"  ".repeat(depth)}· ${el.querySelector(".song-name").textContent}${on}`);
        }
      }
    };
    walk(document.querySelector("#list"), 0);
    return out;
  });

// --- 1. 分层 ---------------------------------------------------------------
await seed([
  { id: "民谣/成都", source: song("成都") },
  { id: "民谣/理想", source: song("理想") },
  { id: "民谣/老歌/南方小站", source: song("南方小站") },
  { id: "流行/晚风", source: song("晚风") },
  { id: "单独一首", source: song("单独一首") },
]);

const t1 = await tree();
ok("两层目录都在", t1.filter((l) => l.includes("▸")).length === 3, t1.filter((l) => l.includes("▸")).join(" / "));
ok("子目录嵌套在父目录里", t1.findIndex((l) => l.includes("老歌")) === t1.findIndex((l) => l.includes("民谣")) + 1);
ok("文件夹在曲谱前", t1.indexOf(t1.find((l) => l.includes("▸ 流行"))) < t1.indexOf(t1.find((l) => l.startsWith("· 单独一首"))));
ok("嵌套曲谱缩进两级", t1.some((l) => l === "    · 南方小站"), JSON.stringify(t1));

// --- 2. 对齐 ---------------------------------------------------------------
// 桌面版曲谱行有 2.5px 选中边条，文件夹没有，靠 padding 补上这半个像素级的差
const align = await page.evaluate(() => {
  const nameX = (label) => {
    const folder = [...document.querySelectorAll(".folder")].find((f) => f.querySelector(".folder-name").textContent === label);
    return folder ? Math.round(folder.querySelector(".folder-name").getBoundingClientRect().left) : null;
  };
  const songX = (label) => {
    const s = [...document.querySelectorAll(".song")].find((x) => x.textContent.includes(label));
    return s ? Math.round(s.querySelector(".song-name").getBoundingClientRect().left) : null;
  };
  return {
    root: [nameX("民谣"), songX("单独一首")], // 都在根层
    nest: [nameX("老歌"), songX("成都")], // 都在第二层
  };
});
ok("根层文件夹名与曲谱左边缘对齐", Math.abs(align.root[0] - align.root[1]) <= 2, `${align.root.join(" vs ")}`);
ok("第二层文件夹名与曲谱左边缘对齐", Math.abs(align.nest[0] - align.nest[1]) <= 2, `${align.nest.join(" vs ")}`);

// --- 3. 折叠 + 持久化 -------------------------------------------------------
await page.click('.folder:has(.folder-name:text-is("民谣"))');
await page.waitForTimeout(250);
const t2 = await tree();
ok("折叠后子项隐藏", t2.some((l) => l.includes("民谣") && l.includes("[折叠]")) && !t2.some((l) => l.includes("成都")));
ok("折叠状态已写盘", (await page.evaluate(() => localStorage.getItem("tabdesk.tree.v1"))) === '["民谣"]');

await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(500);
ok("刷新后仍然折叠", (await tree()).some((l) => l.includes("民谣") && l.includes("[折叠]")));

// --- 4. 搜索打平 ------------------------------------------------------------
await page.fill("#q", "晚风");
await page.waitForTimeout(350);
const t3 = await tree();
ok("搜索时不显示文件夹", !t3.some((l) => l.includes("▸")), JSON.stringify(t3));
ok("搜索命中项还在", t3.some((l) => l.includes("晚风")));
ok("搜索时份数显示命中/总数", (await page.textContent("#count")).includes("/"), await page.textContent("#count"));

await page.fill("#q", "");
await page.waitForTimeout(300);

// --- 5. 选中折叠层里的谱 -----------------------------------------------------
await page.evaluate(() => {
  const btn = [...document.querySelectorAll(".song")].find((b) => b.textContent.includes("成都"));
  btn?.click();
});
await page.waitForTimeout(400);
const t4 = await tree();
ok("选中后自动展开所在文件夹", t4.some((l) => l.includes("成都") && l.includes("←选中")) && !t4.some((l) => l.includes("[折叠]")));
ok("展开后折叠记录被清掉", (await page.evaluate(() => localStorage.getItem("tabdesk.tree.v1"))) === "[]");

// --- 6. 没有子目录的库 -------------------------------------------------------
await seed([
  { id: "a", source: song("第一首") },
  { id: "b", source: song("第二首") },
]);
const t5 = await tree();
ok("全在根目录时不出文件夹层", !t5.some((l) => l.includes("▸")), JSON.stringify(t5));
ok("全在根目录时曲谱照常列出", t5.length === 2, t5.join(" / "));

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
console.log(failed ? `${failed} 项失败` : "全部通过");
await browser.close();
process.exit(failed ? 1 : 0);
