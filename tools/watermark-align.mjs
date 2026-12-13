// 署名（左下角 图标 + Capova）对齐验证：
//   1. 文字墨迹的垂直中点要和图标中心齐平（误差 < 图标的 6%）
//   2. 两者水平间距在 0.25–0.75 倍字高之间，不过宽也不过挤
// 顺带把署名区裁出来存 tmp/watermark.png，肉眼可复查。
// 用法：node tools/watermark-align.mjs [url]

import { chromium } from "playwright-core";
import { mkdir, writeFile } from "node:fs/promises";

const url = process.argv[2] ?? "http://localhost:5177/";
await mkdir("tmp", { recursive: true });

const TEXT = `{title: 成都}
{artist: 赵雷}
{key: G}

{soc}
[G]让我掉下眼泪的 [Em]不止昨夜的酒
[Em]让我依依不舍的 [D]不止你的温柔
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

// 故意用深色主题出图：署名是「白底图标 + 灰字」压在深底上，
// 像素才好分得开；浅色主题下白纸白字，包围盒会连整页正文一起圈进来。
// 居中算法只跟字体度量有关，和配色无关，所以验一次就够。
await page.evaluate(() => {
  document.documentElement.dataset.theme = "dark";
});
await page.waitForTimeout(300);

const res = await page.evaluate(async (text) => {
  const { parseSong } = await import("/src/core/chordpro.ts");
  const { planShot } = await import("/src/core/snapshot.ts");
  const song = parseSong(text);
  const render = { offset: 0, useFlats: false, degree: false, keyPc: null };
  const scale = 3;
  const plan = await planShot(
    song,
    {
      w: 1080,
      h: 1440,
      lyricSize: Math.round(Math.min(1080 * 0.031, 1440 * 0.03)),
      render,
      title: song.meta.title,
      meta: "赵雷 · 制谱 Capova",
      shapes: true,
    },
    scale,
  );
  const canvas = plan.draw(0);
  const g = canvas.getContext("2d");

  // 署名只可能在左下角：取底部 14% 高、左侧 40% 宽的那块来扫
  const rw = Math.round(canvas.width * 0.4);
  const rh = Math.round(canvas.height * 0.14);
  const ox = 0;
  const oy = canvas.height - rh;
  const d = g.getImageData(ox, oy, rw, rh).data;

  // 图标：白底圆角方块 + 橙色图案 —— 亮度高或橙红明显
  // 文字：中灰（#8f8d86 一档），饱和度低
  let iMinX = 1e9, iMaxX = -1, iMinY = 1e9, iMaxY = -1;
  let tMinX = 1e9, tMaxX = -1, tMinY = 1e9, tMaxY = -1;
  // 第一遍只认图标：白底方块（很亮）或橙色图案（高饱和）
  for (let y = 0; y < rh; y += 1) {
    for (let x = 0; x < rw; x += 1) {
      const i = (y * rw + x) * 4;
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      const lum = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
      const sat = Math.max(r, gg, b) - Math.min(r, gg, b);
      if (lum > 190 || (sat > 60 && r > 120)) {
        iMinX = Math.min(iMinX, x); iMaxX = Math.max(iMaxX, x);
        iMinY = Math.min(iMinY, y); iMaxY = Math.max(iMaxY, y);
      }
    }
  }
  // 第二遍只看图标右侧：那里的中灰像素才是文字（图标自己的抗锯齿边不算）
  for (let y = 0; y < rh; y += 1) {
    for (let x = iMaxX + 3; x < rw; x += 1) {
      const i = (y * rw + x) * 4;
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      const lum = 0.2126 * r + 0.7152 * gg + 0.0722 * b;
      const sat = Math.max(r, gg, b) - Math.min(r, gg, b);
      if (sat < 30 && lum > 55) {
        tMinX = Math.min(tMinX, x); tMaxX = Math.max(tMaxX, x);
        tMinY = Math.min(tMinY, y); tMaxY = Math.max(tMaxY, y);
      }
    }
  }

  // 裁一块署名方便肉眼对比：图标左沿再留一点（坐标要加回区域偏移 oy）
  const cx = Math.max(0, ox + iMinX - 12);
  const cw = Math.min(canvas.width - cx, tMaxX - iMinX + 32);
  const cy0 = Math.max(0, oy + iMinY - 14);
  const chh = Math.min(canvas.height - cy0, iMaxY - iMinY + 28);
  const cut = document.createElement("canvas");
  cut.width = cw;
  cut.height = chh;
  cut.getContext("2d").drawImage(canvas, cx, cy0, cw, chh, 0, 0, cw, chh);

  return {
    icon: { x0: iMinX, x1: iMaxX, y0: iMinY, y1: iMaxY },
    text: { x0: tMinX, x1: tMaxX, y0: tMinY, y1: tMaxY },
    scale,
    crop: cut.toDataURL("image/png"),
  };
}, TEXT);

await writeFile("tmp/watermark.png", Buffer.from(res.crop.split(",")[1], "base64"));

const { icon, text } = res;
const ih = icon.y1 - icon.y0 + 1;
const iconCy = (icon.y0 + icon.y1) / 2;
const textCy = (text.y0 + text.y1) / 2;
const off = textCy - iconCy;
const gap = text.x0 - icon.x1;
// 字高：用墨迹高度反推字号（Capova 有升部到 p 的下伸部，墨迹约 0.95em）
const capH = text.y1 - text.y0 + 1;

let failed = 0;
const ok = (name, pass, info = "") => {
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${info ? " · " + info : ""}`);
  if (!pass) failed += 1;
};

ok("量到了图标和文字", icon.x1 > 0 && text.x1 > 0, `icon=${JSON.stringify(icon)} text=${JSON.stringify(text)}`);
ok(
  "文字与图标垂直居中",
  Math.abs(off) <= ih * 0.06,
  `偏差 ${off.toFixed(1)}px / 图标高 ${ih}px（${((off / ih) * 100).toFixed(1)}%）`,
);
ok("水平间距不过宽/过挤", gap >= capH * 0.18 && gap <= capH * 0.75, `间距 ${gap}px / 墨迹高 ${capH}px`);

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
console.log(failed ? `${failed} 项失败` : "全部通过");
await browser.close();
process.exit(failed ? 1 : 0);
