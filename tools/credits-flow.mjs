// 作词 / 作曲 / 制谱：落盘位置、显示、清空、持久化
import { chromium } from "playwright-core";

const url = process.argv[2] ?? "http://localhost:5177/";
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

const fail = [];
const ok = (name, cond) => {
  console.log(`${cond ? "✓" : "✗"} ${name}`);
  if (!cond) fail.push(name);
};

await page.goto(url, { waitUntil: "networkidle" });
await page.evaluate(() => localStorage.removeItem("tabdesk.docs.v1"));
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(500);

// 1. 内置示例谱应有制作信息
const sampleCredits = await page.evaluate(() =>
  [...document.querySelectorAll("#credits .cr")].map((n) =>
    n.textContent.replace(/\s+/g, " ").trim(),
  ),
);
ok(`示例谱显示三项：${JSON.stringify(sampleCredits)}`, sampleCredits.length === 3);
ok(
  "标签顺序为 作词/作曲/制谱",
  sampleCredits[0]?.startsWith("作词") &&
    sampleCredits[1]?.startsWith("作曲") &&
    sampleCredits[2]?.startsWith("制谱"),
);

await page.screenshot({ path: "tmp/cr-read.png" });

// 2. 新建一份，从零填三项
await page.click("#newBtn");
await page.waitForTimeout(300);
const isEditing = await page.evaluate(() => document.body.classList.contains("editing"));
if (!isEditing) {
  await page.click('[data-act="edit"]');
  await page.waitForTimeout(250);
}

const fill = async (sel, text) => {
  await page.fill(sel, text);
  await page.waitForTimeout(320);
};
await fill("#edTitle", "纸上的春天");
await fill("#edArtist", "测试歌手");
await fill("#edLyricist", "何小河");
await fill("#edComposer", "周海");
await fill("#edBy", "谱台");

const src = await page.evaluate(() => document.querySelector(".ed-ta").value);
const headLines = src.split("\n").slice(0, 8);
ok("标题写回源码", headLines.some((l) => l.trim() === "{title: 纸上的春天}"));
ok("作词写回源码", headLines.some((l) => l.trim() === "{作词: 何小河}"));
ok("作曲写回源码", headLines.some((l) => l.trim() === "{作曲: 周海}"));
ok("制谱写回源码", headLines.some((l) => l.trim() === "{制谱: 谱台}"));

const headOrder = ["{title:", "{artist:", "{作词:", "{作曲:", "{制谱:"].map((k) =>
  src.indexOf(k),
);
ok(
  `三条制作信息落在头部指令区：${JSON.stringify(headOrder)}`,
  headOrder.every((i) => i >= 0) &&
    headOrder.every((v, i) => i === 0 || v > headOrder[i - 1]),
);
ok("没有插到歌词中间", src.indexOf("{制谱:") < src.indexOf("{start_of_verse"));

await page.screenshot({ path: "tmp/cr-edit.png" });

// 3. 回到阅读态看显示
await page.click('[data-act="done"]');
await page.waitForTimeout(320);
const shown = await page.evaluate(() => ({
  text: document.querySelector("#credits").textContent.replace(/\s+/g, " ").trim(),
  hidden: document.querySelector("#credits").hidden,
}));
ok(`阅读态显示：${shown.text}`, !shown.hidden && shown.text.includes("何小河"));
ok("制谱也在", shown.text.includes("谱台"));
await page.screenshot({ path: "tmp/cr-new.png" });

// 4. 清空一项 = 删指令，不留 `{作曲: }` 空壳
await page.click('[data-act="edit"]');
await page.waitForTimeout(250);
await fill("#edComposer", "");
const src2 = await page.evaluate(() => document.querySelector(".ed-ta").value);
ok("清空后指令被移除", !src2.includes("{作曲:"));
ok("其余两项仍在", src2.includes("{作词: 何小河}") && src2.includes("{制谱: 谱台}"));

// 5. 刷新后仍在（localStorage 落盘）
await page.waitForTimeout(500);
await page.reload({ waitUntil: "networkidle" });
await page.waitForTimeout(500);
const after = await page.evaluate(() => {
  const hit = [...document.querySelectorAll(".song")].find((b) =>
    b.textContent.includes("纸上的春天"),
  );
  hit?.click();
  return null;
});
await page.waitForTimeout(400);
const afterText = await page.evaluate(() =>
  document.querySelector("#credits").textContent.replace(/\s+/g, " ").trim(),
);
ok(`刷新后仍然显示：${afterText}`, afterText.includes("何小河") && !afterText.includes("周海"));

// 6. 搜索能按作词找到
await page.fill("#q", "何小河");
await page.waitForTimeout(250);
const hits = await page.evaluate(() =>
  [...document.querySelectorAll(".song")].map((b) => b.textContent.replace(/\s+/g, " ").trim()),
);
ok(`按作词搜索命中 ${hits.length} 首`, hits.length >= 1 && hits.every((t) => t.includes("纸上的春天")));
await page.fill("#q", "");
await page.waitForTimeout(200);

// 7. 制作信息在阅读态始终可见（打印入口已下线，不再有纸面样式这一说）
const creditsVisible = await page.evaluate(() => {
  const el = document.querySelector("#credits");
  return getComputedStyle(el).display !== "none" && el.getBoundingClientRect().height > 0;
});
ok("制作信息可见", creditsVisible);
await page.screenshot({ path: "tmp/cr-credits.png" });

console.log(errors.length ? `\n控制台错误:\n${errors.join("\n")}` : "\n无控制台错误");
console.log(fail.length ? `\n失败 ${fail.length} 项` : "\n全部通过");
await browser.close();
process.exit(fail.length ? 1 : 0);
