// 曲谱编辑器：源码层（带语法高亮）+ 和弦/段落插入辅助。
// 排版预览由 main.ts 复用同一套 renderSong 渲染，这里只管"写"这半边。

import { FLATS, SHARPS, keyPrefersFlats, keyRootPc } from "../core/chord";

export interface EditorHandle {
  el: HTMLElement;
  setSource(text: string): void;
  applyText(text: string): void;
  source(): string;
  setKey(key: string | undefined): void;
  setStatus(text: string): void;
  focus(): void;
  selectTitle(): void;
  /** 谱面点选编辑唯一入口：按源码区间替换，走 execCommand 保住撤销栈 */
  replaceRange(start: number, end: number, text: string): void;
  /** 把源码里的某个区间选中并滚到眼前（点段标题/行时用） */
  selectRange(start: number, end: number): void;
}

interface Hooks {
  onInput: (text: string) => void;
  onSave: () => void;
  onKeyChange: (key: string) => void;
}

const SECTION_BUTTONS: { tag: string; label: string }[] = [
  { tag: "sov", label: "主歌" },
  { tag: "soc", label: "副歌" },
  { tag: "sob", label: "桥段" },
  { tag: "soi", label: "间奏" },
  { tag: "soo", label: "尾奏" },
];

const QUALITY_SETS = [
  ["", "m", "m", "", "", "m", "dim"],
  ["maj7", "m7", "m7", "maj7", "7", "m7", "m7b5"],
];

const KEY_OPTIONS = [
  "C", "G", "D", "A", "E", "F", "Bb", "Eb",
  "Am", "Em", "Bm", "Dm", "Gm", "F#m", "C#m",
];

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

// 语法着色：只认 [和弦] 和 {指令} 两种 token，其余原样
function highlight(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i]!;
    if (ch === "[") {
      const end = text.indexOf("]", i);
      const nl = text.indexOf("\n", i);
      if (end > i && (nl < 0 || end < nl)) {
        out += `<b>${esc(text.slice(i, end + 1))}</b>`;
        i = end + 1;
        continue;
      }
    }
    if (ch === "{") {
      const end = text.indexOf("}", i);
      if (end > i) {
        out += `<i>${esc(text.slice(i, end + 1))}</i>`;
        i = end + 1;
        continue;
      }
    }
    out += esc(ch);
    i += 1;
  }
  return out;
}

export function createEditor(hooks: Hooks): EditorHandle {
  const root = document.createElement("div");
  root.className = "edit-wrap";
  root.innerHTML = `
    <div class="ed-pane">
      <div class="ed-bar">
        <div class="ed-secs">${SECTION_BUTTONS.map(
          (b) => `<button class="mini-tag" data-sec="${b.tag}">${b.label}</button>`,
        ).join("")}</div>
        <span class="ed-status" data-role="status">已保存</span>
      </div>
      <div class="ed-bar chords">
        <div class="ed-chords" data-role="chords"></div>
        <label class="key-wrap">调 <select class="key-sel" data-role="key"></select></label>
      </div>
      <div class="ed-area">
        <div class="ed-gutter" data-role="gutter"><div>1</div></div>
        <div class="ed-scroll">
          <pre class="ed-hl" data-role="hl" aria-hidden="true"></pre>
          <textarea class="ed-ta" data-role="ta" spellcheck="false" wrap="off"></textarea>
        </div>
      </div>
      <div class="ed-foot">
        <span><b>[C]</b> 和弦压在字前</span>
        <span><b>{soc: 副歌}</b> 段落</span>
        <span><b>{key: C}</b> 调性</span>
        <span class="ed-caret">Ctrl+S 保存</span>
      </div>
    </div>
    <div class="ed-prev" data-role="prev"></div>
  `;

  const q = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const ta = q<HTMLTextAreaElement>('[data-role="ta"]');
  const hl = q<HTMLPreElement>('[data-role="hl"]');
  const gutter = q('[data-role="gutter"]');
  const chordsEl = q('[data-role="chords"]');
  const statusEl = q('[data-role="status"]');
  const keySel = q<HTMLSelectElement>('[data-role="key"]');

  for (const k of KEY_OPTIONS) {
    const opt = document.createElement("option");
    opt.value = k;
    opt.textContent = k;
    keySel.appendChild(opt);
  }
  keySel.onchange = () => hooks.onKeyChange(keySel.value);

  let key: string | undefined;

  function paint() {
    const text = ta.value;
    hl.innerHTML = highlight(text) + "\n";
    const lines = text.split("\n").length;
    const current = gutter.childElementCount;
    if (current !== lines) {
      if (lines > current) {
        const frag = document.createDocumentFragment();
        for (let i = current + 1; i <= lines; i += 1) {
          const d = document.createElement("div");
          d.textContent = String(i);
          frag.appendChild(d);
        }
        gutter.appendChild(frag);
      } else {
        while (gutter.childElementCount > lines) gutter.lastElementChild!.remove();
      }
    }
  }

  function syncScroll() {
    hl.scrollTop = ta.scrollTop;
    hl.scrollLeft = ta.scrollLeft;
    gutter.scrollTop = ta.scrollTop;
  }

  function emit() {
    paint();
    hooks.onInput(ta.value);
  }

  // 在光标处插入；有选区时把选区夹在 before/after 之间。
  // 走 execCommand 而不是直接改 value —— 后者会清空 textarea 的撤销栈，
  // 用户插一个和弦就再也没法 Ctrl+Z 退回刚打的词。
  function insert(before: string, after = "", offset = 0) {
    const s = ta.selectionStart;
    const e = ta.selectionEnd;
    const sel = ta.value.slice(s, e);
    const payload = before + sel + after;

    ta.focus();
    ta.setSelectionRange(s, e);

    let ok = false;
    try {
      ok = document.execCommand("insertText", false, payload);
    } catch {
      ok = false;
    }

    if (!ok) {
      const v = ta.value;
      ta.value = v.slice(0, s) + payload + v.slice(e);
      emit();
    }

    const caret = s + payload.length - offset;
    ta.setSelectionRange(caret, caret);
  }

  // 按区间替换。空字符串时走 delete 而不是 insertText ——
  // insertText 传空串在部分 WebView 里什么都不做，删除和弦就失效了。
  // 两条路都基于 execCommand，所以撤销栈完整。
  function replaceRange(start: number, end: number, text: string) {
    const len = ta.value.length;
    const s = Math.max(0, Math.min(start, len));
    const e = Math.max(s, Math.min(end, len));
    ta.focus();
    ta.setSelectionRange(s, e);

    let ok = false;
    try {
      ok =
        text === "" && e > s
          ? document.execCommand("delete")
          : document.execCommand("insertText", false, text);
    } catch {
      ok = false;
    }

    if (!ok) {
      ta.value = ta.value.slice(0, s) + text + ta.value.slice(e);
      emit();
    }

    const caret = s + text.length;
    ta.setSelectionRange(caret, caret);
  }

  function selectRange(start: number, end: number) {
    ta.focus();
    ta.setSelectionRange(start, end);
    const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
    const row = ta.value.slice(0, start).split("\n").length - 1;
    ta.scrollTop = Math.max(0, row * lh - ta.clientHeight / 3);
    syncScroll();
  }

  function buildChords() {
    const pc = keyRootPc(key) ?? 0;
    const names = keyPrefersFlats(key) ? FLATS : SHARPS;
    // 大调音阶上顺次排 I ii iii IV V vi vii°
    const steps = [0, 2, 4, 5, 7, 9, 11];
    chordsEl.replaceChildren();

    for (const quality of QUALITY_SETS) {
      const row = document.createElement("div");
      row.className = "ed-chord-row";
      steps.forEach((step, i) => {
        const root = names[(pc + step) % 12]!;
        const name = root + quality[i]!;
        const b = document.createElement("button");
        b.className = "chord-chip";
        b.textContent = name;
        b.title = `插入 [${name}]`;
        b.onmousedown = (ev) => ev.preventDefault();
        b.onclick = () => insert(`[${name}]`);
        row.appendChild(b);
      });
      // 常用挂留 / 加音，挂在所属行末尾
      if (quality === QUALITY_SETS[1]) {
        for (const extra of ["sus4", "add9"]) {
          const name = names[pc]! + extra;
          const b = document.createElement("button");
          b.className = "chord-chip alt";
          b.textContent = name;
          b.onmousedown = (ev) => ev.preventDefault();
          b.onclick = () => insert(`[${name}]`);
          row.appendChild(b);
        }
      }
      chordsEl.appendChild(row);
    }
  }

  chordsEl.addEventListener("mousedown", (ev) => ev.preventDefault());

  root.querySelector(".ed-secs")!.addEventListener("mousedown", (ev) => ev.preventDefault());
  root.querySelector(".ed-secs")!.addEventListener("click", (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLElement>("[data-sec]");
    if (!btn) return;
    const tag = btn.dataset.sec!;
    const end = `e${tag.slice(1)}`; // soc -> eoc
    const tail = `\n{${end}}\n`;
    const block = `\n{${tag}: ${btn.textContent}}\n\n{${end}}\n`;
    // 光标落在段头下一行的行首，而不是段头中间
    insert(block, "", tail.length);
  });

  ta.addEventListener("input", emit);
  ta.addEventListener("scroll", syncScroll);
  ta.addEventListener("keydown", (ev) => {
    if (ev.isComposing) return;

    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") {
      ev.preventDefault();
      hooks.onSave();
      return;
    }
    if (ev.key === "Tab") {
      ev.preventDefault();
      insert("  ");
      return;
    }
    // 打 [ 自动补 ]，把光标停在括号里
    if (ev.key === "[") {
      ev.preventDefault();
      insert("[", "]");
      return;
    }
    // 回车时自动沿用上一行的段落缩进无关，保持原样即可
  });

  return {
    el: root,
    setSource(text: string) {
      ta.value = text;
      paint();
      // 光标归零 + 滚到顶：切进编辑时不该停在文末
      ta.setSelectionRange(0, 0);
      ta.scrollTop = 0;
      ta.scrollLeft = 0;
      syncScroll();
    },
    // 外部改了源码（改调性/标题）时回灌，保留阅读位置
    applyText(text: string) {
      if (text === ta.value) return;
      const top = ta.scrollTop;
      const left = ta.scrollLeft;
      ta.value = text;
      paint();
      ta.scrollTop = top;
      ta.scrollLeft = left;
      syncScroll();
    },
    source: () => ta.value,
    setKey(k) {
      const next = k ?? "C";
      if (keySel.value !== next) keySel.value = next;
      if (k === key) return;
      key = k;
      buildChords();
    },
    setStatus(text: string) {
      statusEl.textContent = text;
      statusEl.classList.toggle("dirty", text !== "已保存");
    },
    focus() {
      ta.focus();
    },
    replaceRange,
    selectRange,
    selectTitle() {
      const idx = ta.value.indexOf("{title:");
      if (idx < 0) return;
      const colon = ta.value.indexOf(":", idx) + 1;
      const end = ta.value.indexOf("}", colon);
      if (end < 0) return;
      let s = colon;
      while (s < end && ta.value[s] === " ") s += 1;
      ta.focus();
      ta.setSelectionRange(s, end);
    },
  };
}

export function editorPreviewHost(handle: EditorHandle): HTMLElement {
  return handle.el.querySelector<HTMLElement>('[data-role="prev"]')!;
}
