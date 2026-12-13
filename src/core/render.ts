import { chordToDegree, transposeChordName } from "./chord";
import { sectionLabel, type Item, type Section, type Song } from "./chordpro";
import { beatsOfTime, glyphChar, parseRhythm, slotCenter } from "./rhythm";

export interface RenderOpts {
  offset: number;
  useFlats: boolean;
  degree: boolean;
  keyPc: number | null;
  /** 谱面点选编辑：把每个和弦/歌词的源码区间写进 DOM，交给 ui/score-edit 用 */
  editable?: boolean;
}

function chordText(chord: string, opts: RenderOpts): string {
  if (opts.degree && opts.keyPc !== null) return chordToDegree(chord, opts.keyPc);
  return transposeChordName(chord, opts.offset, opts.useFlats);
}

function makeSectionHead(label: string, type: string, at: number | undefined, editable: boolean): HTMLElement {
  const head = document.createElement("div");
  head.className = `sec-hd t-${type}`;
  const span = document.createElement("span");
  span.textContent = label;
  head.appendChild(span);
  if (editable && at !== undefined) head.dataset.at = String(at);
  return head;
}

function mark(el: HTMLElement, span: [number, number] | undefined, editable: boolean) {
  if (!editable || !span) return;
  el.dataset.s = String(span[0]);
  el.dataset.e = String(span[1]);
}

function makeChunk(item: Item, opts: RenderOpts): HTMLElement {
  const ck = document.createElement("span");
  ck.className = "ck";
  const editable = opts.editable === true;
  // 词尾本来有空格、或者这一格只有和弦（前奏那种），才留缝；
  // 换行/和弦切开的同一个词不能凭空多出一段空白
  if (item.gapAfter) ck.classList.add("gap");

  if (item.chord) {
    const name = chordText(item.chord, opts);
    const cd = document.createElement("span");
    cd.className = "cd";
    cd.textContent = name;
    mark(cd, item.chordSpan, editable);
    ck.appendChild(cd);
    if (!item.lyric.trim()) {
      // 纯和弦位（前奏/间奏）：没有歌词就由和弦宽度撑开占位
      ck.classList.add("solo");
      ck.style.minWidth = `${Math.max(16, name.length * 7.4 + 10)}px`;
    }
  }

  const ly = document.createElement("span");
  ly.className = "ly";
  ly.textContent = item.lyric || "\u00A0";
  mark(ly, item.lyricSpan, editable);
  ck.appendChild(ly);
  return ck;
}

/** 段落标题下面那条节奏带。原始写法放进 data 属性，分享图按同一份原文重画。 */
function makeRhythm(sec: Section, beats: number): HTMLElement | null {
  if (!sec.strum) return null;
  const r = parseRhythm(sec.strum, beats);
  if (!r) return null;

  const box = document.createElement("div");
  box.className = "rhy";
  box.dataset.rhy = sec.strum;
  box.dataset.beats = String(beats);
  // 拍数决定节奏带的宽度上限：四拍撑满一整栏会变成四个孤零零的箭头
  box.style.setProperty("--b", String(beats));

  const bar = document.createElement("div");
  bar.className = "rhy-bar";
  r.beats.forEach((beat, i) => {
    const cell = document.createElement("div");
    cell.className = "rhy-b";
    beat.slots.forEach((slot, j) => {
      const ch = glyphChar(slot);
      if (!ch) return;
      const g = document.createElement("b");
      g.textContent = ch;
      // 一格里的第几份：按比例定位，屏幕宽度变了也不用重算
      g.style.left = `${slotCenter(j, beat.slots.length) * 100}%`;
      cell.appendChild(g);
    });
    const num = document.createElement("i");
    num.textContent = String(i + 1);
    cell.appendChild(num);
    bar.appendChild(cell);
  });
  box.appendChild(bar);
  return box;
}

export function renderSong(song: Song, opts: RenderOpts): DocumentFragment {
  const frag = document.createDocumentFragment();
  const editable = opts.editable === true;
  const beats = beatsOfTime(song.meta.time);

  for (const sec of song.sections) {
    const block = document.createElement("section");
    block.className = `sec-block s-${sec.type}`;

    const label = sectionLabel(sec);
    if (label) block.appendChild(makeSectionHead(label, sec.type, sec.start, editable));

    const rhy = makeRhythm(sec, beats);
    if (rhy) block.appendChild(rhy);

    for (const line of sec.lines) {
      const el = document.createElement("div");
      // 整行都没有歌词（前奏/间奏/尾奏这种纯和弦行）：别再按「和弦 + 歌词」
      // 两层的高度占位，否则和弦下面会留出一整行空白。
      const chordsOnly = line.items.some((it) => it.chord) && line.items.every((it) => !it.lyric.trim());
      const cls = ["line"];
      if (chordsOnly) cls.push("chords-only");
      if (line.gap) cls.push("gap");
      el.className = cls.join(" ");
      if (editable && line.start !== undefined) el.dataset.at = String(line.start);
      for (const item of line.items) {
        el.appendChild(makeChunk(item, opts));
      }
      block.appendChild(el);
    }

    frag.appendChild(block);
  }

  return frag;
}
