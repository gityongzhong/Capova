// 重启后的一致性：不重复搬家、不重复塞示例、外部手动改的文件名不被应用改回去。
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const dir = process.env.LIB_DIR;
if (!dir) {
  console.error("需要 LIB_DIR");
  process.exit(2);
}
const songs = path.join(dir, "曲谱");
const manual = process.env.MANUAL_NAME || "我手动改的.chordpro";

const browser = await chromium.connectOverCDP("http://127.0.0.1:9223");
const ctx = browser.contexts()[0];
const page = ctx.pages().find((p) => !p.url().startsWith("devtools://")) ?? ctx.pages()[0];

const errors = [];
page.on("pageerror", (e) => errors.push(`pageerror: ${e.message}`));
page.on("console", (m) => m.type() === "error" && errors.push(`console: ${m.text()}`));

let fail = 0;
const ok = (name, pass, extra = "") => {
  if (!pass) fail += 1;
  console.log(`${pass ? "ok  " : "FAIL"} ${name}${extra ? `  ${extra}` : ""}`);
};
const ls = (d) => (fs.existsSync(d) ? fs.readdirSync(d).sort() : []);
const titles = () => page.$$eval(".song-name", (els) => els.map((e) => e.textContent));

await page.waitForTimeout(2200);

const files = ls(songs);
ok("重启后文件数不变", files.length === Number(process.env.EXPECT_COUNT || 6), files.join(","));
if (process.env.EXPECT_LIST) {
  const expected = process.env.EXPECT_LIST.split("|").filter(Boolean);
  ok(
    "重启没有多写/少写文件",
    expected.length === files.length && expected.every((f) => files.includes(f)),
    files.join(","),
  );
}
ok("外部改的文件名还在", files.includes(manual), files.join(","));

const list = await titles();
ok("列表用的是正文里的曲名", list.includes("成都（改）"), list.join(","));
ok("列表数量对得上", list.length === files.length, `${list.length} vs ${files.length}`);

// 打开这首、改曲名、Ctrl+S：文件名是用户自己起的，不能被应用改掉
await page.evaluate((name) => {
  const btn = Array.from(document.querySelectorAll(".song")).find((b) => b.textContent.includes(name));
  btn?.click();
}, "成都（改）");
await page.waitForTimeout(500);
await page.click('[data-act="edit"]');
await page.waitForTimeout(400);
await page.fill("#edTitle", "成都（改2）");
await page.waitForTimeout(300);
await page.keyboard.press("Control+s");
await page.waitForTimeout(1200);

const after = ls(songs);
ok("手动文件名保持不变", after.includes(manual), after.join(","));
ok("正文已经改掉", fs.readFileSync(path.join(songs, manual), "utf8").includes("{title: 成都（改2）}"));
ok("没有多生成文件", after.length === files.length, after.join(","));
ok("没有前端报错", errors.length === 0, errors.slice(0, 3).join(" | "));

console.log(`\n${fail ? `${fail} 项失败` : "全部通过"}`);
await browser.close();
process.exit(fail ? 1 : 0);
