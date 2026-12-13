// 逻辑自检：解析器 / 和弦语义 / 转调 / 级数
import { chordToDegree, keyPrefersFlats, keyRootPc, parseChordName, transposeChordName } from "../src/core/chord";
import { parseSong, sectionLabel } from "../src/core/chordpro";
import { beatsOfTime, parseRhythm } from "../src/core/rhythm";
import { SAMPLE_SOURCES } from "../src/data/songs";

let fail = 0;
function eq(name: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) {
    fail += 1;
    console.log(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`);
  } else {
    console.log(`ok   ${name}`);
  }
}

eq("parse Cmaj7/G", parseChordName("Cmaj7/G"), { root: 0, quality: "maj7", bass: 7 });
eq("transpose Cmaj7/G +2", transposeChordName("Cmaj7/G", 2, false), "Dmaj7/A");
eq("transpose Am -3", transposeChordName("Am", -3, false), "F#m");
eq("flat key F", keyPrefersFlats("F"), true);
eq("sharp key D", keyPrefersFlats("D"), false);
eq("minor flat key Dm", keyPrefersFlats("Dm"), true);
eq("non-chord passthrough", transposeChordName("N.C.", 2, false), "N.C.");
eq("degree Am in C", chordToDegree("Am", keyRootPc("C")!), "6m");
eq("degree F in C", chordToDegree("F", 0), "4");
eq("degree G/B in C", chordToDegree("G/B", 0), "5/7");

const song = parseSong(SAMPLE_SOURCES[0]!.source, "成都");
eq("title", song.meta.title, "成都");
eq("artist", song.meta.artist, "赵雷");
eq("key", song.meta.key, "G");
eq("tempo", song.meta.tempo, 68);
eq("tags", song.meta.tags, ["弹唱", "民谣", "初级"]);
eq("section count", song.sections.length, 7);
eq("section 0 label", sectionLabel(song.sections[0]!), "前奏");
eq("section 1 label", sectionLabel(song.sections[1]!), "主歌 1");
const first = song.sections[1]!.lines[0]!.items[0]!;
eq("first item", { chord: first.chord, lyric: first.lyric }, { chord: "G", lyric: "让我掉下眼泪的" });
eq("interlude all chord-only", song.sections[4]!.lines[0]!.items.every((i) => i.chord && !i.lyric.trim()), true);
eq("作词", song.meta.lyricist, "赵雷");
eq("作曲", song.meta.composer, "赵雷");
eq("制谱", song.meta.transcriber, "Capova");

// 制作信息：中文指令、ChordPro 英文指令、OpenSong 写法都要认
const creditCases: [string, string, string][] = [
  ["{lyricist: 甲}\n{composer: 乙}\n{transcriber: 丙}", "甲", "乙"],
  ["{lyrics: 甲}\n{music: 乙}", "甲", "乙"],
  ["{作词: 甲}\n{作曲: 乙}\n{制谱: 丙}", "甲", "乙"],
];
for (const [src, wantLy, wantCo] of creditCases) {
  const m = parseSong(`{title: T}\n${src}\n[C]一句\n`, "T").meta;
  eq(`credits parse ${src.split("\n")[0]}`, [m.lyricist, m.composer], [wantLy, wantCo]);
}
eq(
  "空值不覆盖",
  parseSong("{title: T}\n{作词: }\n[C]x", "T").meta.lyricist,
  undefined,
);

// 源码区间：谱面点选编辑全靠它，偏一个字符就会改到别的字上去
const locSrc = [
  "{title: 定位}",
  "{key: C}",
  "",
  "{start_of_verse: 主歌 1}",
  "[C]晚风轻拂过 [Am]你的发梢",
  "[F]我们一起走过的 [G]那条街",
  "",
  "{end_of_verse}",
  "[Am]  [F]  [C]  [G]",
  "",
].join("\n");
const loc = parseSong(locSrc, "x");
const locItems = loc.sections.flatMap((sec) => sec.lines.flatMap((l) => l.items));
const sliceOf = (span?: [number, number]) => (span ? locSrc.slice(span[0], span[1]) : "<无区间>");
eq(
  "lyricSpan 切回来等于 lyric",
  locItems.every((it) => sliceOf(it.lyricSpan).trim() === it.lyric),
  true,
);
// 和弦后的空格要吃掉：[G] 让我 与 [G]让我 的歌词和区间都得一样
const spSrc = "{title: 空格}\n[C] 让我 [G] 掉下\n";
const sp = parseSong(spSrc, "x");
const spItems = sp.sections[0]!.lines[0]!.items;
eq(
  "和弦后的空格不算歌词",
  spItems.map((it) => [it.chord, it.lyric]),
  [
    ["C", "让我"],
    ["G", "掉下"],
  ],
);
eq("空格后的歌词区间从词开始", spSrc.slice(spItems[1]!.lyricSpan![0], spItems[1]!.lyricSpan![1]), "掉下");
eq(
  "chordSpan 切回来等于和弦",
  locItems.every((it) => !it.chord || sliceOf(it.chordSpan) === it.chord),
  true,
);
eq("行首偏移落在 [C]", locSrc.slice(loc.sections[0]!.lines[0]!.start!).startsWith("[C]晚风"), true);
eq("段头偏移落在 {start_of_verse}", locSrc.slice(loc.sections[0]!.start!).startsWith("{start_of_verse"), true);

// CRLF 不能让偏移错位
const crlfSrc = locSrc.replace(/\n/g, "\r\n");
const crlf = parseSong(crlfSrc, "x");
const cIt = crlf.sections[0]!.lines[0]!.items[0]!;
eq("CRLF 歌词区间", crlfSrc.slice(cIt.lyricSpan![0], cIt.lyricSpan![1]).replace(/\s+$/, ""), cIt.lyric);
eq("CRLF 和弦区间", crlfSrc.slice(cIt.chordSpan![0], cIt.chordSpan![1]), "C");

// 缩进行：偏移要跳过缩进，歌词里不能混进行首空格
const indSrc = "{title: 缩进}\n\n    [G]缩进的歌词\n";
const ind = parseSong(indSrc, "x");
const iIt = ind.sections[0]!.lines[0]!.items[0]!;
eq("缩进行的歌词区间", indSrc.slice(iIt.lyricSpan![0], iIt.lyricSpan![1]), "缩进的歌词");
eq("缩进行的和弦区间", indSrc.slice(iIt.chordSpan![0], iIt.chordSpan![1]), "G");

// --- 节奏型 ---------------------------------------------------------------
const rhySrc = `{title: 节奏}
{time: 4/4}

{soc: 副歌}
{节奏型: D DU UDU}
[C]和我在成都的街头
{eoc}
`;
const rhySong = parseSong(rhySrc, "x");
const rhySec = rhySong.sections[0]!;
eq("节奏型挂到段落上", rhySec.strum, "D DU UDU");
eq("节奏型 4/4 四拍", parseRhythm("D DU UDU", 4)!.beats.map((b) => b.slots.length), [1, 2, 3, 0]);
eq("节奏型第一拍", parseRhythm("D DU UDU", 4)!.beats[0]!.slots, ["D"]);
eq("节奏型第三拍", parseRhythm("D DU UDU", 4)!.beats[2]!.slots, ["U", "D", "U"]);
eq("节奏型 3/4 截掉多余组", parseRhythm("D DU UDU", 3)!.beats.length, 3);
eq("节奏型 3/4 不足补空拍", parseRhythm("D D", 4)!.beats.map((b) => b.slots.length), [1, 1, 0, 0]);
eq("节奏型 非法字符忽略", parseRhythm("D* D?", 4)!.beats.map((b) => b.slots), [["D"], ["D"], [], []]);
eq("节奏型 一拍最多四份", parseRhythm("DUDUDUDU", 4)!.beats[0]!.slots, ["D", "U", "D", "U"]);
eq("节奏型 休止占位不画", parseRhythm("D- U", 4)!.beats[0]!.slots, ["D", ""]);
eq("节奏型 空串等于没写", parseRhythm("  ", 4), null);
eq("节奏型 全非法等于没写", parseRhythm("，，", 4), null);
eq("节奏型 分解指法", parseRhythm("T121 3121", 4)!.beats.map((b) => b.slots.join("")), ["T121", "3121", "", ""]);

// 三种写法等价，且不写就没有
const alias = (d: string) => parseSong(`{title: a}\n${d}\n[C]词\n`, "x").sections[0]?.strum;
eq("扫弦 同一目标", alias("{扫弦: D DU}"), "D DU");
eq("x_strum 同一目标", alias("{x_strum: D DU}"), "D DU");
eq("节奏 同一目标", alias("{节奏: D DU}"), "D DU");
eq("没写节奏型就是 undefined", alias(""), undefined);

// 没写 {time} 时按 4/4，写了 3/4 按三拍
eq("beatsOfTime 缺省", beatsOfTime(undefined), 4);
eq("beatsOfTime 3/4", beatsOfTime("3/4"), 3);
eq("beatsOfTime 6/8", beatsOfTime("6/8"), 6);

for (const s of SAMPLE_SOURCES) {
  const p = parseSong(s.source, "x");
  const chords = p.sections.flatMap((sec) => sec.lines.flatMap((l) => l.items.map((i) => i.chord)));
  const bad = chords.filter((c) => c && !parseChordName(c));
  eq(`all chords parseable: ${p.meta.title}`, bad, []);
}

console.log(fail === 0 ? "\nALL PASS" : `\n${fail} FAILED`);
process.exit(fail === 0 ? 0 : 1);
