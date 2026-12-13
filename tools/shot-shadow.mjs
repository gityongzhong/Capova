// 分享图「四周留边 + 阴影」回归：
//   1. 默认开：四边留边等宽（≈ 画布宽的 3.8%），角被圆角切掉，卡片下缘外侧有投影
//   2. 关掉：整幅铺满，角落就是纸色
//   3. 开关只动外框，不该改变页数
// 用法：node tools/shot-shadow.mjs [url]

import { chromium } from "playwright-core";
import { writeFile } from "node:fs/promises";

const url = process.argv[2] ?? "http://localhost:5177/";

const TEXT = `{title: 这个世界会好吗}
{artist: 李志}
{key: G}

{start_of_verse: 主歌1}
[G]妈妈他们抛弃了[Am]我 [D]像歌唱一样抛弃了[G]我
[G]妈妈我是多么爱[Am]你 [D]当你沉默的[C]时候我爱[G]你
{end_of_verse}

{start_of_chorus: 副歌1}
[G]只是那些猛烈的情绪 在睡不着的时候折磨着[Bm]我
[C]我那早已死去的父亲 在没有星星的夜晚[D]看着你
{end_of_chorus}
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
await page.waitForTimeout(700);

const res = await page.evaluate(async (text) => {
  const { parseSong } = await import("/src/core/chordpro.ts");
  const { planShot } = await import("/src/core/snapshot.ts");
  const song = parseSong(text);
  const base = {
    w: 1080,
    h: 1440,
    lyricSize: 33,
    render: { offset: 0, useFlats: false, degree: false, keyPc: null },
    title: song.meta.title,
    meta: "李志 · 制谱 小洪老師",
    shapes: true,
  };

  async function probe(shadow) {
    const plan = await planShot(song, { ...base, shadow }, 1);
    const c = plan.draw(0, 1);
    const d = c.getContext("2d").getImageData(0, 0, c.width, c.height).data;
    const at = (x, y) => {
      const i = (y * c.width + x) * 4;
      return [d[i], d[i + 1], d[i + 2]];
    };
    const lum = (p) => 0.2126 * p[0] + 0.7152 * p[1] + 0.0722 * p[2];
    const lumAt = (x, y) => lum(at(x, y));

    const W = c.width;
    const H = c.height;
    // 纸卡边缘是画面里最陡的一次明暗跳变（桌面 → 收边线 → 纸面），
    // 沿空白扫描线取梯度最大的位置。阴影本身是渐变，用「颜色一变就算」
    // 会在离边还有十几像素的地方误判。
    const edge = (from, to, sample) => {
      let best = from;
      let bestD = -1;
      const dir = to > from ? 1 : -1;
      for (let p = from; p !== to; p += dir) {
        const dv = Math.abs(sample(p + dir) - sample(p));
        if (dv > bestD) {
          bestD = dv;
          best = p;
        }
      }
      // 没有明显跳变（关掉阴影时整幅同色）就算没有边，别把像素 0 当成边
      return { at: best, strength: bestD };
    };

    // 扫描窗口只到 6%：再往里就是正文，会盖过边缘的跳变
    const win = Math.round(W * 0.06);
    const left = edge(0, win, (x) => lumAt(x, H >> 1));
    const right = edge(W - 1, W - 1 - win, (x) => lumAt(x, H >> 1));
    const top = edge(0, win, (y) => lumAt(W >> 1, y));
    const bottom = edge(H - 1, H - 1 - win, (y) => lumAt(W >> 1, y));
    const seen = (e) => (e.strength >= 3 ? e.at : -1);

    const insets = {
      left: seen(left) < 0 ? 0 : seen(left) + 1,
      right: seen(right) < 0 ? 0 : W - 1 - seen(right),
      top: seen(top) < 0 ? 0 : seen(top) + 1,
      bottom: seen(bottom) < 0 ? 0 : H - 1 - seen(bottom),
    };
    const card = at((W >> 1) + 200, insets.top + 8);

    return {
      count: plan.count,
      insets,
      corner: at(1, 1),
      card,
      // 圆角：纸卡「直角点」往里 2px 应当还在桌面
      cornerInset: lumAt(insets.left + 2, insets.top + 2),
      // 投影：纸卡下缘外侧 6px 比最上方的桌面更暗
      underCard: lumAt(W >> 1, H - 1 - insets.bottom + 6),
      topDesk: lumAt(W >> 1, 2),
      lum: { corner: lum(at(1, 1)), card: lum(card) },
    };
  }

  return { on: await probe(true), off: await probe(false) };
}, TEXT);

let failed = 0;
const ok = (name, pass, info = "") => {
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${info ? " · " + info : ""}`);
  if (!pass) failed += 1;
};

const { on, off } = res;
const vals = Object.values(on.insets);
const lo = Math.min(...vals);
const hi = Math.max(...vals);
const expected = Math.round(1080 * 0.038);

ok("默认开启时有留边", lo > 0, JSON.stringify(on.insets));
ok("四边留边等宽", hi - lo <= 2, `${lo}–${hi}px`);
ok("留边宽度符合 3.8%", Math.abs(lo - expected) <= 2, `${lo}px ≈ ${expected}px`);
ok("桌面比纸面暗", on.lum.corner < on.lum.card - 4, `桌面 ${on.lum.corner.toFixed(1)} / 纸面 ${on.lum.card.toFixed(1)}`);
ok("纸卡下缘有投影", on.underCard < on.topDesk - 2, `卡下 ${on.underCard.toFixed(1)} / 桌面 ${on.topDesk.toFixed(1)}`);
ok(
  "四角被圆角切掉",
  on.cornerInset < on.lum.card - 4 && Math.abs(on.cornerInset - on.lum.corner) < Math.abs(on.cornerInset - on.lum.card),
  `角上 ${on.cornerInset.toFixed(1)} / 纸面 ${on.lum.card.toFixed(1)}`,
);

ok("关掉后铺满整幅", Math.max(...Object.values(off.insets)) === 0, JSON.stringify(off.insets));
ok(
  "关掉后角落就是纸色",
  Math.abs(off.corner[0] - off.card[0]) <= 2 && Math.abs(off.corner[2] - off.card[2]) <= 2,
  `角 ${off.corner.join(",")} / 纸 ${off.card.join(",")}`,
);
ok("两种设置页数一致", on.count === off.count, `${on.count} vs ${off.count}`);

// 存一张开启态，肉眼复查用
const png = await page.evaluate(async (text) => {
  const { parseSong } = await import("/src/core/chordpro.ts");
  const { planShot } = await import("/src/core/snapshot.ts");
  const song = parseSong(text);
  const plan = await planShot(
    song,
    {
      w: 1080,
      h: 1440,
      lyricSize: 33,
      render: { offset: 0, useFlats: false, degree: false, keyPc: null },
      title: song.meta.title,
      meta: "李志 · 制谱 小洪老師",
      shapes: true,
    },
    2,
  );
  return plan.draw(0, 2).toDataURL("image/png");
}, TEXT);
await writeFile("tmp/shadow-preview.png", Buffer.from(png.split(",")[1], "base64"));

console.log(errors.length ? errors.join("\n") : "NO_ERRORS");
console.log(failed ? `${failed} 项失败` : "全部通过");
await browser.close();
process.exit(failed ? 1 : 0);
