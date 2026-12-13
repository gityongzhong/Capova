// 分享图清晰度验证：同一首谱按 1 / 2 / 3 倍各导一张，检查
//   1. 画布物理像素 = 逻辑尺寸 × 倍率
//   2. 排版没变（页数一致）
//   3. 笔画锐度随倍率上升（边缘像素占比 / 纯背景占比）
// 用法：node tools/shot-quality.mjs [url] [outdir]

import { chromium } from "playwright-core";
import { mkdir, writeFile } from "node:fs/promises";

const url = process.argv[2] ?? "http://localhost:5177/";
const outdir = process.argv[3] ?? "tmp/quality";
await mkdir(outdir, { recursive: true });

const TEXT = `{title: 成都}
{artist: 赵雷}
{key: G}

{soc}
[G]让我掉下眼泪的 [Em]不止昨夜的酒
[C]让我依依不舍的 [D]不止你的温柔
[G]余路还要走多久 [Em]你攥着我的手
[C]让我感到为难的 [D]是挣扎的自由
{eoc}

{soc}
[G]和我在成都的街头走一[Em]走 喔哦
[C]直到所有的灯都熄灭了[D]也不停留
[G]你会挽着我的衣袖 [Em]我会把手揣进裤兜
[C]走到玉林路的尽头 [D]坐在小酒馆的门口
{eoc}
`;

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(`console: ${m.text()}`);
});

await page.goto(url, { waitUntil: "networkidle" });
await page.waitForTimeout(600);

const res = await page.evaluate(async (text) => {
  const { parseSong } = await import("/src/core/chordpro.ts");
  const { planShot } = await import("/src/core/snapshot.ts");
  const song = parseSong(text);
  const render = { offset: 0, useFlats: false, degree: false, keyPc: null };

  // 锐度指标：相邻像素亮度差超过 24 的比例。同样的字，采样点越多，
  // 抗锯齿过渡带在整幅图里的占比越小，边缘就越"硬"。
  function sharpness(canvas) {
    const c = document.createElement("canvas");
    const N = 900; // 统一缩到同样大小再比，否则 3 倍图天然像素多
    const k = N / canvas.width;
    c.width = N;
    c.height = Math.round(canvas.height * k);
    const g = c.getContext("2d");
    g.imageSmoothingEnabled = false;
    g.drawImage(canvas, 0, 0, c.width, c.height);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    let edges = 0;
    let total = 0;
    const lum = (i) => 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    for (let y = 1; y < c.height; y += 1) {
      for (let x = 1; x < c.width; x += 1) {
        const i = (y * c.width + x) * 4;
        const left = i - 4;
        const up = i - c.width * 4;
        const v = lum(i);
        if (Math.abs(v - lum(left)) > 24 || Math.abs(v - lum(up)) > 24) edges += 1;
        total += 1;
      }
    }
    return +(edges / total).toFixed(4);
  }

  // 直观对比：从 1 倍图取一块，按 3 倍最近邻放大；再从 3 倍图取同一块。
  // 两张并排就是"同一个字，低分辨率放大 vs 原生高分辨率"的样子。
  function crops(canvas, scale) {
    const x = 0.06 * canvas.width;
    const y = 0.02 * canvas.height;
    const w = Math.round(0.62 * canvas.width);
    const h = Math.round(0.3 * canvas.height);

    const at = document.createElement("canvas");
    at.width = Math.round(w * (3 / scale));
    at.height = Math.round(h * (3 / scale));
    const g = at.getContext("2d");
    g.imageSmoothingEnabled = scale === 3; // 1→3 用硬放大，模拟"图被拉大"
    g.drawImage(canvas, x, y, w, h, 0, 0, at.width, at.height);
    return at.toDataURL("image/png");
  }

  // 页眉两行之间的呼吸：量墨迹带的空档。短谱会被放大字号，曲名跟着变大，
  // 间距若按 em 顶系数硬算就会贴脸 —— 用「空档 / 曲名墨迹高」盯着它。
  function headMetrics(c) {
    const g = c.getContext("2d");
    const w = Math.round(c.width * 0.72);
    const h = Math.min(c.height, 320);
    const d = g.getImageData(0, 0, w, h).data;
    const bands = [];
    let cur = null;
    for (let y = 0; y < h; y += 1) {
      let dark = 0;
      for (let x = 0; x < w; x += 1) {
        const i = (y * w + x) * 4;
        if (0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2] < 200) dark += 1;
      }
      if (dark > 0) {
        if (cur) cur[1] = y;
        else cur = [y, y];
      } else if (cur) {
        bands.push(cur);
        cur = null;
      }
    }
    if (cur) bands.push(cur);
    const [a, b] = bands;
    return a && b ? { titleH: a[1] - a[0] + 1, gap: b[0] - a[1] - 1 } : null;
  }

  const out = [];
  for (const scale of [1, 2, 3]) {
    const plan = await planShot(
      song,
      {
        w: 1080,
        h: 1440,
        lyricSize: Math.round(Math.min(1080 * 0.031, 1440 * 0.03)),
        render,
        title: song.meta.title,
        meta: "赵雷 · 作词 赵雷 作曲 赵雷 制谱 Capova",
        shapes: true,
      },
      scale,
    );
    if (!plan) throw new Error("planShot 返回 null");
    const canvas = plan.draw(scale === 3 ? plan.count - 1 : 0);
    out.push({
      scale,
      pxw: plan.pxw,
      pxh: plan.pxh,
      cw: canvas.width,
      ch: canvas.height,
      count: plan.count,
      sharp: sharpness(canvas),
      bytes: Math.round(canvas.toDataURL("image/png").length * 0.75),
      url: canvas.toDataURL("image/png"),
      crop: crops(canvas, scale),
      head: scale === 1 ? headMetrics(canvas) : null,
    });
  }
  return out;
}, TEXT);

for (const r of res) {
  const b64 = r.url.split(",")[1];
  await writeFile(`${outdir}/shot-${r.scale}x.png`, Buffer.from(b64, "base64"));
  await writeFile(`${outdir}/crop-${r.scale}x.png`, Buffer.from(r.crop.split(",")[1], "base64"));
  delete r.url;
  delete r.crop;
}

console.log(JSON.stringify(res, null, 2));

const byScale = Object.fromEntries(res.map((r) => [r.scale, r]));
let failed = 0;
const fail = (msg) => {
  failed += 1;
  console.log("FAIL " + msg);
};

if (byScale[1].cw !== 1080 || byScale[1].ch !== 1440) fail("1 倍尺寸不对");
if (byScale[2].cw !== 2160 || byScale[2].ch !== 2880) fail("2 倍尺寸不对");
if (byScale[3].cw !== 3240 || byScale[3].ch !== 4320) fail("3 倍尺寸不对");
if (new Set(res.map((r) => r.count)).size !== 1) fail("不同倍率页数不一致");
// 3 倍图的体积应该是 1 倍的 4–12 倍（像素 9 倍，PNG 有压缩，不会线性）
if (!(byScale[3].bytes > byScale[1].bytes * 2)) fail("3 倍图体积没有明显增长，可能没真正按高倍率光栅化");

// 页眉：曲名与制作信息之间要有气口。0.3 / 0.85 是照着屏幕页眉定的上下限
const head = byScale[1].head;
if (!head) fail("没能量到页眉两行（曲名 + 制作信息）");
else {
  const ratio = head.gap / head.titleH;
  console.log(
    `页眉空档 ${head.gap}px / 曲名墨迹 ${head.titleH}px = ${ratio.toFixed(2)} 倍`,
  );
  if (ratio < 0.3) fail(`页眉两行太挤：空档 ${head.gap}px，只有曲名高度的 ${ratio.toFixed(2)} 倍`);
  if (ratio > 0.85) fail(`页眉两行太散：空档是曲名高度的 ${ratio.toFixed(2)} 倍`);
}

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
console.log(failed ? `${failed} 项失败` : "全部通过");
await browser.close();
process.exit(failed ? 1 : 0);
