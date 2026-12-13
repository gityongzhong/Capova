// ChordPro 超集解析器：{指令: 值} + [和弦]歌词  ->  AST
// 兼容 .cho / .pro / OpenSong 常见写法，另加 {段: 主歌1} 中文扩展。

export type SectionType =
  | "verse"
  | "chorus"
  | "bridge"
  | "intro"
  | "interlude"
  | "outro"
  | "solo"
  | "none";

export interface Item {
  chord: string | null;
  lyric: string;
  /** 源码里这个词后面本来就有空格（词与词之间的停顿）——排版时才需要留缝 */
  gapAfter?: boolean;
  /** 和弦名在原文里的绝对区间（不含方括号）——谱面点选改和弦用 */
  chordSpan?: [number, number];
  /** 歌词原文的绝对区间（含首尾空格，不含和弦 token）——谱面点选改词用 */
  lyricSpan?: [number, number];
}

export interface Line {
  items: Item[];
  gap: boolean;
  /** 该行首字符在原文里的绝对偏移（行首空白之后） */
  start?: number;
}

export interface Section {
  type: SectionType;
  name?: string;
  no: number;
  lines: Line[];
  /** 段落指令行（{soc: 副歌}）在原文里的绝对偏移——点段标题时跳回去 */
  start?: number;
  /** 节奏型原文（`{节奏型: D DU UDU}`），排版时按 {time} 的拍数解析 */
  strum?: string;
}

export interface SongMeta {
  title: string;
  /** 演唱者 / 原作者，沿用 ChordPro 的 artist */
  artist?: string;
  /** 作词 */
  lyricist?: string;
  /** 作曲 */
  composer?: string;
  /** 制谱（打谱者，本谱的整理者） */
  transcriber?: string;
  key?: string;
  capo?: number;
  tempo?: number;
  time?: string;
  tags: string[];
}

export interface Song {
  meta: SongMeta;
  sections: Section[];
}

export const SECTION_LABEL: Record<SectionType, string> = {
  verse: "主歌",
  chorus: "副歌",
  bridge: "桥段",
  intro: "前奏",
  interlude: "间奏",
  outro: "尾奏",
  solo: "独奏",
  none: "",
};

const DIRECTIVE = /^\{\s*([^\s:{}]+)\s*(?::\s*(.*?))?\s*\}$/;
const KNOWN_TYPES: SectionType[] = ["verse", "chorus", "bridge", "intro", "interlude", "outro", "solo"];

// ChordPro 简写：{soc}/{eoc} 手写谱里比 {start_of_chorus} 少敲一半
const SHORT: Record<string, string> = {
  sov: "start_of_verse",
  eov: "end_of_verse",
  soc: "start_of_chorus",
  eoc: "end_of_chorus",
  sob: "start_of_bridge",
  eob: "end_of_bridge",
  soi: "start_of_interlude",
  eoi: "end_of_interlude",
  soo: "start_of_outro",
  eoo: "end_of_outro",
  sos: "start_of_solo",
  eos: "end_of_solo",
};

// 逐行扫描并带上每行在原文的绝对偏移。不能用 split —— 偏移要靠 index 累加，
// 而 CRLF/LF 混排时按字符数相加会错位。
function* eachLine(text: string): Generator<{ raw: string; at: number }> {
  let i = 0;
  while (i <= text.length) {
    let j = i;
    while (j < text.length && text[j] !== "\n" && text[j] !== "\r") j += 1;
    yield { raw: text.slice(i, j), at: i };
    if (j >= text.length) break;
    i = text[j] === "\r" && text[j + 1] === "\n" ? j + 2 : j + 1;
  }
}

// 解析一行歌词，同时记下每个 item 的和弦区间与歌词区间。
// lineOffset 是这一行首字符在整份源码里的位置，返回值里的区间都是绝对偏移。
function parseItems(raw: string, lineOffset: number): Item[] {
  const indent = raw.length - raw.trimStart().length;
  const items: Item[] = [];
  let start = indent; // 当前这段歌词在 raw 里的起笔位置
  let cur: Item = { chord: null, lyric: "" };
  let i = indent;

  while (i < raw.length) {
    if (raw[i] === "[") {
      const end = raw.indexOf("]", i);
      if (end > i) {
        if (cur.chord !== null || cur.lyric.trim() !== "") {
          cur.lyricSpan = [lineOffset + start, lineOffset + i];
          items.push(cur);
        }
        cur = {
          chord: raw.slice(i + 1, end),
          lyric: "",
          chordSpan: [lineOffset + i + 1, lineOffset + end],
        };
        i = end + 1;
        start = i;
        continue;
      }
    }
    cur.lyric += raw[i];
    i += 1;
  }
  if (cur.chord !== null || cur.lyric.trim() !== "" || items.length === 0) {
    cur.lyricSpan = [lineOffset + start, lineOffset + raw.length];
    items.push(cur);
  }
  // 和弦后面跟着的空格不属于歌词：[G] 让我 和 [G]让我 得排成一模一样，
  // 否则词会比和弦往右挪一截，看着像凭空多了个空格。
  // 区间起点跟着往后挪，点选改词时才不会又把空格带回来。
  for (const it of items) {
    const lead = it.lyric.length - it.lyric.trimStart().length;
    if (lead > 0) {
      it.lyric = it.lyric.slice(lead);
      if (it.lyricSpan) it.lyricSpan = [it.lyricSpan[0] + lead, it.lyricSpan[1]];
    }
    const tail = it.lyric.length - it.lyric.trimEnd().length;
    // 词尾的空格是词与词之间真正的停顿，排版要留缝；
    // 没有空格的两个 chunk 是同一个词被和弦切开，必须紧贴着排
    it.gapAfter = tail > 0;
    it.lyric = it.lyric.trimEnd();
  }
  return items;
}

export function parseSong(text: string, fallbackTitle = "未命名"): Song {
  const meta: SongMeta = { title: fallbackTitle, tags: [] };
  const sections: Section[] = [];
  const counts: Partial<Record<SectionType, number>> = {};
  let cur: Section | null = null;
  let pendingGap = false;

  const open = (type: SectionType, at?: number) => {
    counts[type] = (counts[type] ?? 0) + 1;
    cur = { type, no: counts[type]!, lines: [], start: at };
    sections.push(cur);
  };
  const ensure = (at?: number): Section => {
    if (!cur) open("none", at);
    return cur!;
  };

  for (const { raw, at } of eachLine(text)) {
    const indent = raw.length - raw.trimStart().length;
    const line = raw.trim();
    if (!line) {
      pendingGap = true;
      continue;
    }

    const d = DIRECTIVE.exec(line);
    if (d) {
      const name = d[1].toLowerCase();
      const key = SHORT[name] ?? name;
      const val = (d[2] ?? "").trim();

      if (key.startsWith("start_of_")) {
        const t = key.slice(9) as SectionType;
        open(KNOWN_TYPES.includes(t) ? t : "none", at + indent);
        if (val) cur!.name = val;
        pendingGap = false;
        continue;
      }
      if (key.startsWith("end_of_")) {
        cur = null;
        pendingGap = false;
        continue;
      }
      switch (key) {
        case "title":
        case "t":
          if (val) meta.title = val;
          break;
        case "artist":
        case "subtitle":
        case "st":
          if (val) meta.artist = val;
          break;
        // 作词：ChordPro 的 lyricist、OpenSong 的 lyrics，也认中文写法
        case "lyricist":
        case "lyrics":
        case "作词":
          if (val) meta.lyricist = val;
          break;
        // 作曲：ChordPro 的 composer、OpenSong 的 music
        case "composer":
        case "music":
        case "作曲":
          if (val) meta.composer = val;
          break;
        // 制谱：本谱的打谱者，ChordPro 里对应 transcriber / arranger
        case "transcriber":
        case "arranger":
        case "制谱":
        case "打谱":
          if (val) meta.transcriber = val;
          break;
        case "key":
          if (val) meta.key = val;
          break;
        // 变调夹：ChordPro 写 {capo: 3}，中文谱面常写 {变调夹: 3品}
        // 只认其中的数字；没有数字（或写 0）等于不用变调夹
        case "capo":
        case "变调夹":
        case "变调夹品数": {
          const n = Number(/(\d+)/.exec(val ?? "")?.[1] ?? 0);
          // 0 品就是不用夹，别画一个「变调夹 0 品」出来
          meta.capo = n >= 1 ? Math.min(12, n) : undefined;
          break;
        }
        case "tempo":
          if (val) meta.tempo = Number(val) || undefined;
          break;
        case "time":
          if (val) meta.time = val;
          break;
        case "tags":
        case "tag":
          if (val)
            meta.tags = val
              .split(/[,，\s]+/)
              .map((s) => s.trim())
              .filter(Boolean);
          break;
        case "段":
        case "section":
          if (val) ensure(at + indent).name = val;
          break;
        // 节奏型 / 扫弦型：挂在当前段落上，段落标题下面画一条节奏带。
        // x_strum 是 ChordPro 给第三方扩展留的命名空间，认它等于给别的软件留了出口
        case "节奏型":
        case "节奏":
        case "扫弦":
        case "扫弦型":
        case "strum":
        case "rhythm":
        case "x_strum":
        case "x_rhythm":
          if (val) ensure(at + indent).strum = val;
          break;
        default:
          break;
      }
      continue;
    }

    const head = at + indent;
    const target = ensure(head);
    // parseItems 收的是「整行原文 + 行首偏移」，缩进它自己会跳过
    target.lines.push({ items: parseItems(raw, at), gap: pendingGap, start: head });
    pendingGap = false;
  }

  return { meta, sections: sections.filter((s) => s.lines.length > 0) };
}

export function sectionLabel(sec: Section): string {
  if (sec.name) return sec.name;
  const base = SECTION_LABEL[sec.type];
  if (!base) return "";
  return sec.type === "verse" || sec.type === "solo" ? `${base} ${sec.no}` : base;
}
