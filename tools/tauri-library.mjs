// 真机验证「一份谱 = 一个文件」：迁移、落盘、改名、外部改动、重名、回收站。
// 前置：exe 拷到空目录，以 --remote-debugging-port=9223 启动；LIB_DIR 指向那个目录。
import { chromium } from "playwright-core";
import fs from "node:fs";
import path from "node:path";

const dir = process.env.LIB_DIR;
if (!dir) {
  console.error("需要 LIB_DIR");
  process.exit(2);
}
const songs = path.join(dir, "曲谱");
const binDir = path.join(dir, "数据", "回收站");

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
const listTitles = () => page.$$eval(".song-name", (els) => els.map((e) => e.textContent));
const waitFile = async (p, ms = 3000) => {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (fs.existsSync(p)) return true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return false;
};

await page.waitForTimeout(2200);

// 1. 老库搬家：4 首示例变成 4 个文件
const files = ls(songs);
ok("曲谱/ 生成 4 个文件", files.length === 4, files.join(","));
ok("扩展名是 .chordpro", files.every((f) => f.endsWith(".chordpro")), files.join(","));
ok("旧库备份存在", fs.existsSync(path.join(dir, "数据", "旧库备份.json")));

const chengdu = path.join(songs, "成都.chordpro");
ok("成都.chordpro 有内容", fs.existsSync(chengdu) && fs.readFileSync(chengdu, "utf8").includes("{title: 成都}"));

const titles = await listTitles();
ok("列表读到 4 首", titles.length === 4, titles.join(","));

// 2. 新建：先落 未命名.chordpro，改标题后文件名跟着走
await page.click("#newBtn");
ok("新建后落盘 未命名.chordpro", await waitFile(path.join(songs, "未命名.chordpro")), ls(songs).join(","));

await page.fill("#edTitle", "新歌测试");
await page.waitForTimeout(1400);
ok("改标题后文件改名", fs.existsSync(path.join(songs, "新歌测试.chordpro")), ls(songs).join(","));
ok("旧文件名不残留", !fs.existsSync(path.join(songs, "未命名.chordpro")));
const renamed = fs.readFileSync(path.join(songs, "新歌测试.chordpro"), "utf8");
ok("文件内容是改后的源码", renamed.includes("{title: 新歌测试}"), renamed.split("\n")[0]);

// 3. 同名：自动加序号，不覆盖
await page.click('[data-act="done"]');
await page.waitForTimeout(500);
await page.click("#newBtn");
await page.waitForTimeout(600);
await page.fill("#edTitle", "新歌测试");
await page.waitForTimeout(1400);
ok("重名自动加 (2)", fs.existsSync(path.join(songs, "新歌测试 (2).chordpro")), ls(songs).join(","));
ok("第一份没被覆盖", fs.readFileSync(path.join(songs, "新歌测试.chordpro"), "utf8").includes("{title: 新歌测试}"));
await page.click('[data-act="done"]');
await page.waitForTimeout(400);

// 4. 外部新建：资源管理器里放一个文件，窗口获得焦点后应该出现
fs.writeFileSync(
  path.join(songs, "外面放进来的.chordpro"),
  "{title: 外面放进来的}\n{artist: 别人}\n{key: C}\n\n{start_of_verse: 主歌 1}\n[这里]是外面写的\n{end_of_verse}\n",
  "utf8",
);
await page.evaluate(() => window.dispatchEvent(new Event("focus")));
await page.waitForTimeout(1200);
const t2 = await listTitles();
ok("外部新文件出现在列表", t2.includes("外面放进来的"), t2.join(","));

// 5. 外部改内容：改一句，重新聚焦后谱面跟着变
fs.writeFileSync(chengdu, fs.readFileSync(chengdu, "utf8").replace("{title: 成都}", "{title: 成都（改）}"), "utf8");
await page.evaluate(() => window.dispatchEvent(new Event("focus")));
await page.waitForTimeout(1200);
const t3 = await listTitles();
ok("外部改名同步到列表", t3.includes("成都（改）"), t3.join(","));

// 6. 文件夹里的谱改标题：文件名换掉，但必须还待在「民谣/」里 —— 早先这里
// 拼新名字时丢了目录前缀，一改名就整首掉到库根目录。
const folder = path.join(songs, "民谣");
fs.mkdirSync(folder, { recursive: true });
fs.writeFileSync(
  path.join(folder, "留在夹子里.chordpro"),
  "{title: 留在夹子里}\n{key: C}\n\n{start_of_verse: 主歌}\n[C]夹子里的一句\n{end_of_verse}\n",
  "utf8",
);
await page.evaluate(() => window.dispatchEvent(new Event("focus")));
await page.waitForTimeout(1200);
await page.evaluate(() => {
  const rows = Array.from(document.querySelectorAll(".song"));
  rows.find((r) => r.textContent?.includes("留在夹子里"))?.click();
});
await page.waitForTimeout(500);
await page.click('[data-act="edit"]');
await page.waitForTimeout(300);
await page.fill("#edTitle", "夹子里改过名");
await page.waitForTimeout(1500);
ok("文件夹里的谱改名后仍在原夹", fs.existsSync(path.join(folder, "夹子里改过名.chordpro")), ls(folder).join(","));
ok("没有掉进库根目录", !fs.existsSync(path.join(songs, "夹子里改过名.chordpro")), ls(songs).join(","));
ok("旧文件名不残留", !fs.existsSync(path.join(folder, "留在夹子里.chordpro")), ls(folder).join(","));
await page.click('[data-act="done"]');
await page.waitForTimeout(400);

// 7. 拖拽导入：模拟把文件拖进窗口（走 File → 前端 → import_song 的同一条路）
await page.evaluate(() => {
  const text = "{title: 拖进来的}\n{key: G}\n\n{start_of_verse: 主歌}\n[G]拖进来的一句\n{end_of_verse}\n";
  const file = new File([text], "测试拖入.chordpro", { type: "text/plain" });
  const dt = new DataTransfer();
  dt.items.add(file);
  window.dispatchEvent(new DragEvent("drop", { dataTransfer: dt, bubbles: true, cancelable: true }));
});
ok("拖拽导入落盘", await waitFile(path.join(songs, "拖进来的.chordpro")), ls(songs).join(","));
const t4 = await listTitles();
ok("拖进来的出现在列表", t4.includes("拖进来的"), t4.join(","));

// 8. 删除进回收站，不是硬删
const before = ls(songs).length;
await page.evaluate(() => {
  const items = Array.from(document.querySelectorAll(".song"));
  const target = items.find((b) => b.textContent.includes("外面放进来的"));
  target?.click();
});
await page.waitForTimeout(500);
page.once("dialog", (d) => d.accept());
await page.click('[data-act="edit"]');
await page.waitForTimeout(300);
await page.click('[data-act="del"]');
await page.waitForTimeout(900);
ok("列表少一份", ls(songs).length === before - 1, ls(songs).join(","));
ok("回收站里有它", ls(binDir).some((f) => f.includes("外面放进来的")), ls(binDir).join(","));

// 9. 文件内容不含私有字段（子文件夹里的也要查，别把目录当文件读）
const allSongs = (d) =>
  fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(d, e.name);
    if (e.isDirectory()) return allSongs(p);
    return e.name.endsWith(".chordpro") ? [p] : [];
  });
const all = allSongs(songs).map((p) => fs.readFileSync(p, "utf8"));
ok("文件里没有 Capova 私有字段", all.length > 0 && all.every((t) => !/\{id:|\{capova/.test(t)), `${all.length} 份`);

ok("没有前端报错", errors.length === 0, errors.slice(0, 3).join(" | "));

console.log(`\n${fail ? `${fail} 项失败` : "全部通过"} · 曲谱/：${ls(songs).join(" | ")}`);
await browser.close();
process.exit(fail ? 1 : 0);
