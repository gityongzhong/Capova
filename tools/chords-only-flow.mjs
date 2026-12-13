// 纯和弦行（前奏/间奏）不该占一整行歌词的高度
import { chromium } from "playwright-core";

const url = process.env.APP_URL ?? "http://localhost:5177/";
let fail = 0;
const ok = (n, c, e = "") => {
  if (!c) fail += 1;
  console.log(`${c ? "ok  " : "FAIL"} ${n}${e ? `  ${e}` : ""}`);
};

const browser = await chromium.launch({
  executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
  headless: true,
});
const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(e.message));
await page.goto(url, { waitUntil: "networkidle" });
await page.evaluate(() => localStorage.clear());
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(600);

const pick = async (title) => {
  await page.evaluate((t) => {
    const it = [...document.querySelectorAll(".song")].find((e) =>
      (e.textContent || "").trim().startsWith(t),
    );
    it?.click();
  }, title);
  await page.waitForTimeout(400);
};

const geom = () =>
  page.evaluate(() => {
    const score = document.querySelector(".score");
    const base = score.getBoundingClientRect();
    const r = (el) => {
      const b = el.getBoundingClientRect();
      return { top: b.top - base.top, h: Math.round(b.height) };
    };
    const out = [];
    for (const el of score.querySelectorAll(".sec-hd, .line")) {
      out.push({
        cls: el.className,
        txt: (el.textContent || "").replace(/\u00A0/g, " ").trim().slice(0, 10),
        ...r(el),
      });
    }
    return out;
  });

await pick("南方姑娘");
const rows = await geom();

const introLine = rows.find((x) => x.cls.includes("chords-only"));
ok("前奏行带 chords-only 标记", !!introLine, JSON.stringify(introLine));

const lyricLine = rows.find((x) => x.cls.trim() === "line" && x.txt.includes("北方"));
ok("有歌词的行不受影响", !!lyricLine, JSON.stringify(lyricLine));

// 和弦行：应该只有和弦那一行的高度（~18px），而不是 41px
ok("纯和弦行高度压到一行", introLine && introLine.h <= 24, `${introLine?.h}px`);
ok("普通歌词行仍是两行高度", lyricLine && lyricLine.h >= 36, `${lyricLine?.h}px`);

// 行与行之间的实际间距：和弦行底到下一个段标题顶
const i = rows.findIndex((x) => x.cls.includes("chords-only"));
const gap = rows[i + 1].top - (rows[i].top + rows[i].h);
ok("和弦行到下一段标题间距 <= 45px", gap <= 45, `${Math.round(gap)}px`);

// 和弦仍在、位置对（没有因为压高度而看不见）
const chords = await page.$$eval(".score .line.chords-only", (lines) =>
  lines.map((l) =>
    [...l.querySelectorAll(".cd")].map((e) => ({
      t: e.textContent,
      w: Math.round(e.getBoundingClientRect().width),
      h: Math.round(e.getBoundingClientRect().height),
    })),
  ),
);
ok("前奏行 8 个和弦都在", chords[0]?.length === 8, JSON.stringify(chords[0]?.map((c) => c.t)));
ok("每行都有和弦", chords.every((l) => l.length > 0), `${chords.length} 行`);
ok(
  "和弦名都有可见尺寸",
  chords.every((l) => l.every((c) => c.w > 4 && c.h > 6)),
  JSON.stringify(chords[0]?.[0]),
);

// 段标题那条横线已经去掉
ok("段标题不再画横线", (await page.$(".score .sec-hd i")) === null);

// 和弦行与上一段落标题不重叠
const head = rows[i - 1];
ok("与段标题不重叠", rows[i].top >= head.top + head.h - 1, `${head.top}+${head.h} vs ${rows[i].top}`);

await pick("成都");
const crows = await geom();
const c0 = crows.find((x) => x.cls.includes("chords-only"));
ok("成都前奏同样压缩", !!c0 && c0.h <= 24, JSON.stringify(c0));

await page.screenshot({ path: "tmp/chords-only.png", clip: { x: 0, y: 0, width: 1200, height: 700 } });
ok("无脚本错误", errors.length === 0, errors.join(" | "));
await browser.close();
console.log(fail === 0 ? "ALL PASS" : `${fail} FAILED`);
process.exit(fail ? 1 : 0);
