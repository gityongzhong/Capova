// 节奏型 / 扫弦型回归：
//   1. {节奏型:} {扫弦:} {x_strum:} 三种写法都能出节奏带，位置在段落标题下面
//   2. 空格分拍：`D DU UDU` 得到 1/2/3/0 个箭头，第三拍三个箭头落在 17/50/83%
//   3. {time: 3/4} 时只排三拍，多写的组被丢掉
//   4. 转调、级数谱不影响节奏带；没有指令的段落不长出节奏带
//   5. 分享图里真的画上了：同一首谱，有没有节奏型画出来的像素不同，页数不变
// 用法：node tools/rhythm-flow.mjs [url]

import { chromium } from "playwright-core";

const url = process.argv[2] ?? "http://localhost:5177/";
const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 2 });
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

const SRC = `{title: 节奏型}
{key: C}
{time: 4/4}

{start_of_verse: 主歌}
{节奏型: D DU UDU}
[C]让我掉下眼泪的 [G]不止昨夜的酒
[Am]让我依依不舍的 [F]不止你的温柔

{start_of_chorus: 副歌}
{扫弦: D DU DU DU}
[C]和我在成都的街头 [G]走一走

{start_of_bridge: 桥段}
{x_strum: T121 3121}
[F]分别总是在九月

{start_of_outro: 尾奏}
[C]  [G]  [Am]
`;

const THREE = `{title: 三拍子}
{key: G}
{time: 3/4}

{start_of_verse: 主歌}
{节奏型: D DU UDU}
[G]三拍子的歌 [C]第四组要被丢掉
`;

const seed = async (docs) => {
  await page.evaluate((d) => {
    localStorage.setItem("tabdesk.docs.v1", JSON.stringify(d));
    localStorage.setItem("tabdesk.tree.v1", "[]");
  }, docs);
  await page.reload({ waitUntil: "networkidle" });
  await page.waitForTimeout(600);
};

const strips = () =>
  page.evaluate(() =>
    [...document.querySelectorAll(".sec-block")].map((blk) => {
      const rhy = blk.querySelector(".rhy");
      return {
        section: blk.querySelector(".sec-hd span")?.textContent ?? "(无标题)",
        beats: rhy ? Number(rhy.dataset.beats) : 0,
        cells: rhy
          ? [...rhy.querySelectorAll(".rhy-b")].map((c) => ({
              glyphs: [...c.querySelectorAll("b")].map((g) => ({
                ch: g.textContent,
                left: Math.round(parseFloat(g.style.left)),
              })),
              num: c.querySelector("i").textContent,
            }))
          : [],
      };
    }),
  );

await seed([
  { id: "节奏型", source: SRC },
  { id: "三拍子", source: THREE },
]);

// --- 1 & 2. 三种写法 + 分拍 ------------------------------------------------
const s = await strips();
const find = (label) => s.find((x) => x.section === label);
const verse = find("主歌");
ok("节奏型出现在主歌", verse && verse.beats === 4, JSON.stringify(verse?.cells?.map((c) => c.glyphs.length)));
ok("扫弦也认", find("副歌")?.beats === 4);
ok("x_strum 也认", find("桥段")?.beats === 4);
ok("没有指令的段落没有节奏带", find("尾奏") && find("尾奏").beats === 0);

ok("第一拍一个下扫", JSON.stringify(verse.cells[0].glyphs) === JSON.stringify([{ ch: "↓", left: 50 }]));
ok("第二拍下上", JSON.stringify(verse.cells[1].glyphs) === JSON.stringify([{ ch: "↓", left: 25 }, { ch: "↑", left: 75 }]));
ok(
  "第三拍上下上",
  JSON.stringify(verse.cells[2].glyphs) === JSON.stringify([{ ch: "↑", left: 17 }, { ch: "↓", left: 50 }, { ch: "↑", left: 83 }]),
  JSON.stringify(verse.cells[2].glyphs),
);
ok("第四拍空着但拍位在", verse.cells[3].glyphs.length === 0 && verse.cells[3].num === "4");
ok("拍号从 1 数到 4", verse.cells.map((c) => c.num).join("") === "1234");
ok("分解指法照原样排", find("桥段").cells[0].glyphs.map((g) => g.ch).join("") === "T121");

// 节奏带在段落标题下面、第一行歌词上面
const order = await page.evaluate(() => {
  const blk = [...document.querySelectorAll(".sec-block")].find((b) => b.querySelector(".sec-hd span")?.textContent === "主歌");
  return [...blk.children].map((el) => el.className.split(" ")[0]);
});
ok("顺序：段标题 → 节奏带 → 歌词", order[0] === "sec-hd" && order[1] === "rhy" && order[2] === "line", order.join(" > "));

// 节奏带宽度不拉满整栏
const widthRatio = await page.evaluate(() => {
  const rhy = document.querySelector(".rhy-bar");
  const col = rhy.closest(".col") ?? rhy.closest(".score");
  return rhy.getBoundingClientRect().width / col.getBoundingClientRect().width;
});
ok("节奏带不占满整栏", widthRatio < 0.85, `占 ${(widthRatio * 100).toFixed(0)}%`);

// --- 3. 转调 / 级数谱不影响 ------------------------------------------------
await page.click('[data-act="tr-up"]');
await page.click('[data-act="tr-up"]');
await page.waitForTimeout(350);
const after = await strips();
ok("转调后节奏带不变", JSON.stringify(after.find((x) => x.section === "主歌").cells) === JSON.stringify(verse.cells));
await page.click('button.chip.act:has-text("级数谱")');
await page.waitForTimeout(350);
const deg = (await strips()).find((x) => x.section === "主歌");
ok("级数谱下节奏带仍在", deg?.beats === 4 && JSON.stringify(deg.cells) === JSON.stringify(verse.cells));
ok("级数谱真的切了（和弦变成数字）", /^[1-7]/.test((await page.textContent(".score .cd")).trim()));
await page.click('button.chip.act:has-text("级数谱")');
await page.waitForTimeout(250);
await page.click('[data-act="tr-down"]');
await page.click('[data-act="tr-down"]');
await page.waitForTimeout(250);

// --- 3/4 ---------------------------------------------------------------
await page.evaluate(() => {
  [...document.querySelectorAll(".song")].find((b) => b.textContent.includes("三拍子"))?.click();
});
await page.waitForTimeout(500);
const t = (await strips())[0];
ok("3/4 只排三拍", t.cells.length === 3, `${t.beats} 拍`);
ok("3/4 第四组被丢掉", t.cells.map((c) => c.glyphs.length).join("") === "123");

// --- 4. 字体联动：段标题、箭头、拍号都算歌词，跟着歌词字体一起换 --------------
await page.evaluate(() => {
  [...document.querySelectorAll(".song")].find((b) => b.textContent.includes("节奏型"))?.click();
});
await page.waitForTimeout(400);
await page.evaluate(() => {
  const p = JSON.parse(localStorage.getItem("tabdesk.prefs.v1") || "{}");
  p.lyStack = `"KaiTi", "楷体", "Kaiti SC", serif`;
  localStorage.setItem("tabdesk.prefs.v1", JSON.stringify(p));
});
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(600);

const faces = await page.evaluate(() => {
  const g = (sel) => {
    const el = document.querySelector(sel);
    return el ? getComputedStyle(el).fontFamily : "(缺少节点)";
  };
  return { ly: g(".ly"), sec: g(".sec-hd span"), glyph: g(".rhy b"), num: g(".rhy i"), chord: g(".cd") };
});
ok("歌词换成楷体", /KaiTi|楷体/i.test(faces.ly), faces.ly.slice(0, 40));
ok("段标题跟着歌词字体", /KaiTi|楷体/i.test(faces.sec), faces.sec.slice(0, 40));
ok("拍号跟着歌词字体", /KaiTi|楷体/i.test(faces.num), faces.num.slice(0, 40));
// 箭头是符号：明朝/宋体这类文本字体的 ↓↑ 是发丝线，谱架上一米外看不清，所以固定用黑体
ok("节奏箭头仍是黑体（符号不跟文本字体）", !/KaiTi|楷体/i.test(faces.glyph), faces.glyph.slice(0, 40));
ok("和弦名不受影响（仍是等宽）", !/KaiTi|楷体/i.test(faces.chord), faces.chord.slice(0, 40));

// --- 5. 分享图 ------------------------------------------------------------
const shot = await page.evaluate(async (src) => {
  const { parseSong } = await import("/src/core/chordpro.ts");
  const { planShot } = await import("/src/core/snapshot.ts");
  const mk = (text) => {
    const song = parseSong(text);
    return planShot(
      song,
      {
        w: 1080,
        h: 1440,
        lyricSize: 19,
        render: { offset: 0, useFlats: false, degree: false, keyPc: null },
        title: song.meta.title,
        meta: "",
        shapes: false,
        watermark: true,
      },
      1,
    );
  };
  const withRhy = await mk(src);
  const withoutRhy = await mk(src.replace(/\{节奏型: [^}]*\}\n/g, ""));
  const a = withRhy.draw(0, 1);
  const b = withoutRhy.draw(0, 1);
  const pa = a.getContext("2d").getImageData(0, 0, a.width, a.height).data;
  const pb = b.getContext("2d").getImageData(0, 0, b.width, b.height).data;
  let diff = 0;
  for (let i = 0; i < pa.length; i += 4) {
    if (Math.abs(pa[i] - pb[i]) > 24 || Math.abs(pa[i + 1] - pb[i + 1]) > 24 || Math.abs(pa[i + 2] - pb[i + 2]) > 24) diff += 1;
  }
  // 屏幕上的字换字体时，分享图也得跟着换：同一首谱换一套 --serif 重画，像素应该不同
  const kaiPage = a.getContext("2d").getImageData(0, 0, a.width, a.height).data;
  const root = document.documentElement;
  const keep = root.style.getPropertyValue("--serif");
  root.style.setProperty("--serif", `"SimSun", "宋体", serif`);
  const song = parseSong(src);
  const simShot = await planShot(
    song,
    {
      w: 1080,
      h: 1440,
      lyricSize: 19,
      render: { offset: 0, useFlats: false, degree: false, keyPc: null },
      title: song.meta.title,
      meta: "",
      shapes: false,
      watermark: true,
    },
    1,
  );
  const simCanvas = simShot.draw(0, 1);
  const ps = simCanvas.getContext("2d").getImageData(0, 0, simCanvas.width, simCanvas.height).data;
  let fontDiff = 0;
  // 只看上半页：标题、段落标签、节奏带都在这儿，歌词只占其中一部分
  const half = Math.floor(ps.length / 2 / 4) * 4;
  for (let i = 0; i < half; i += 4) {
    if (Math.abs(kaiPage[i] - ps[i]) > 24) fontDiff += 1;
  }
  if (keep) root.style.setProperty("--serif", keep);
  else root.style.removeProperty("--serif");

  return { pages: [withRhy.count, withoutRhy.count], diff, fontDiff };
}, SRC);

ok("分享图页数不变（一行节奏带不致于挤成两页）", shot.pages[0] === shot.pages[1], shot.pages.join(" vs "));
ok("分享图里真的画了节奏带", shot.diff > 500, `差异像素 ${shot.diff}`);
ok("换歌词字体后分享图跟着变", shot.fontDiff > 200, `上半页差异像素 ${shot.fontDiff}`);

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
console.log(failed ? `${failed} 项失败` : "全部通过");
await browser.close();
process.exit(failed ? 1 : 0);
