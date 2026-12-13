// 指法图的联动验证：转调 / 级数谱 / 折叠 / 无手型时不显示
import { chromium } from "playwright-core";

const url = process.argv[2] ?? "http://localhost:5177/";
const browser = await chromium.launch({
  executablePath: "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe",
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 840 } });

const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => {
  if (m.type() === "error") errors.push(m.text());
});

await page.goto(url, { waitUntil: "networkidle" });
await page.waitForTimeout(300);

const names = () =>
  page.evaluate(() =>
    [...document.querySelectorAll(".sh-item b")].map((b) => b.textContent),
  );
const hidden = () => page.evaluate(() => document.querySelector("#shapes")?.hidden ?? null);

// 读出某个和弦第一根有按点的弦的品位，用来确认手型真的换了
const firstDot = async (name) =>
  page.evaluate((n) => {
    const item = [...document.querySelectorAll(".sh-item")].find(
      (it) => it.querySelector("b")?.textContent === n,
    );
    if (!item) return null;
    const dots = [...item.querySelectorAll("svg circle")];
    const solid = dots.filter((c) => c.getAttribute("fill") !== "none");
    if (!solid.length) return "no-dot";
    const c = solid[0];
    return `cx=${c.getAttribute("cx")} cy=${c.getAttribute("cy")}`;
  }, name);

const say = (label, ok, extra = "") =>
  console.log(`${ok ? "OK  " : "FAIL"} ${label}${extra ? " | " + extra : ""}`);

// 1) 初始：《成都》G 调，4 个和弦（G D Em C）
const a = await names();
say("初始和弦", a.join(",") === "G,D,Em,C", a.join(","));
const c0 = await firstDot("G");

// 1b) 和弦名在图的上方（这是常识，别写反了）
const order = await page.evaluate(() =>
  [...document.querySelectorAll(".sh-item")].map((it) => {
    const b = it.querySelector("b").getBoundingClientRect();
    const svg = it.querySelector("svg").getBoundingClientRect();
    return { name: it.querySelector("b").textContent, above: b.bottom <= svg.top + 0.5, gap: Math.round(svg.top - b.bottom) };
  }),
);
say(
  "和弦名在图上方",
  order.length > 0 && order.every((o) => o.above),
  order.map((o) => `${o.name}:${o.above ? "上" : "下"}(${o.gap}px)`).join(" "),
);

// 1c) 开关上只写「和弦谱」，后面不跟数字（数字挪进 tooltip，版面才能和「级数谱」对齐）
const chip = await page.evaluate(() => {
  const el = [...document.querySelectorAll(".chips .chip")].find((c) =>
    c.textContent.includes("和弦谱"),
  );
  if (!el) return null;
  return {
    text: el.textContent.trim(),
    title: el.getAttribute("title") ?? "",
    w: Math.round(el.getBoundingClientRect().width),
  };
});
say("开关只写「和弦谱」，不跟数字", chip?.text === "和弦谱", JSON.stringify(chip));
say("和弦数挪进 tooltip", /\d/.test(chip?.title ?? ""), chip?.title ?? "");

// 2) 转调 +2 -> A，手型必须换成 A 的按法
await page.click('[data-act="tr-up"]');
await page.click('[data-act="tr-up"]');
await page.waitForTimeout(250);
const b = await names();
say("转调 +2 后", b.join(",") === "A,E,F#m,D", b.join(","));
const c1 = await firstDot("A");
say("手型已随转调更换", c0 !== null && c1 !== null && c0 !== c1, `${c0} -> ${c1}`);

// 3) 级数谱：和弦变成数字，指法图应消失
await page.click(".chip.act:not(.on)");
await page.waitForTimeout(250);
const isDeg = await page.evaluate(() =>
  document.querySelector(".chip.act.on")?.textContent?.includes("级数"),
);
say("已进入级数谱", !!isDeg);
say("级数谱下指法图隐藏", (await hidden()) === true);

// 退出级数谱
await page.evaluate(() => {
  [...document.querySelectorAll(".chip.act")]
    .find((c) => c.textContent.includes("级数"))
    ?.click();
});
await page.waitForTimeout(250);
say("退出级数谱后恢复", (await hidden()) === false);

// 4) 折叠开关
await page.evaluate(() => {
  [...document.querySelectorAll(".chip.act")]
    .find((c) => c.textContent.includes("和弦谱"))
    ?.click();
});
await page.waitForTimeout(200);
const collapsed = await page.evaluate(() => ({
  items: document.querySelectorAll(".sh-item").length,
  hidden: document.querySelector("#shapes")?.hidden,
}));
say("折叠后不画图", collapsed.items === 0 && collapsed.hidden === false, JSON.stringify(collapsed));

await page.evaluate(() => {
  [...document.querySelectorAll(".chip.act")]
    .find((c) => c.textContent.includes("和弦谱"))
    ?.click();
});
await page.waitForTimeout(200);
say("展开后恢复", (await names()).length === 4);

console.log(errors.length ? `页面错误:\n${errors.join("\n")}` : "NO_ERRORS");
await browser.close();
