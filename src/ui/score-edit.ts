// 谱面点选编辑：编辑态的右预览里，点字改字、点和弦换和弦、点段标题跳回源码。
//
// 这里不直接改 DOM，也不自己攒撤销栈 —— 每次改动都带着源码区间交回
// editor.replaceRange，由 textarea 的 execCommand 落地。撤销、脏标记、
// 自动保存、重排全部沿用编辑器原有的那一套，谱面和源码不会各说各话。

import { FLATS, SHARPS, keyPrefersFlats, keyRootPc } from "../core/chord";

export interface ScoreEditHooks {
  source(): string;
  replaceRange(start: number, end: number, text: string): void;
  selectRange(start: number, end: number): void;
  key(): string | undefined;
}

export interface ScoreEditHandle {
  /** 谱面要重渲染了：先收掉浮层，避免 blur 把作废的区间写回源码 */
  reset(): void;
}

const STEPS = [0, 2, 4, 5, 7, 9, 11];
const QUALITY = [
  ["", "m", "m", "", "", "m", "dim"],
  ["maj7", "m7", "m7", "maj7", "7", "m7", "m7b5"],
];

function spanOf(el: HTMLElement): [number, number] | null {
  const s = el.dataset.s;
  const e = el.dataset.e;
  if (s === undefined || e === undefined) return null;
  const a = Number(s);
  const b = Number(e);
  return Number.isFinite(a) && Number.isFinite(b) && b >= a ? [a, b] : null;
}

// 光标落在第几个字符：WebView2 有 caretPositionFromPoint，取不到就退回末尾
function caretAt(el: Node, x: number, y: number): number {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const p = doc.caretPositionFromPoint?.(x, y);
  if (p && el.contains(p.offsetNode)) {
    const r = document.createRange();
    r.setStart(el, 0);
    r.setEnd(p.offsetNode, p.offset);
    return r.toString().length;
  }
  const r = doc.caretRangeFromPoint?.(x, y);
  if (r && el.contains(r.startContainer)) {
    const m = document.createRange();
    m.setStart(el, 0);
    m.setEnd(r.startContainer, r.startOffset);
    return m.toString().length;
  }
  return -1;
}

export function mountScoreEdit(host: HTMLElement, hooks: ScoreEditHooks): ScoreEditHandle {
  host.classList.add("pt-host");

  let pop: HTMLElement | null = null;
  let dismiss: (() => void) | null = null;

  function close() {
    pop?.remove();
    pop = null;
  }

  // 浮层挂在滚动容器里并跟着滚：绝对定位 + host 自身 position:relative
  function place(el: HTMLElement, box: HTMLElement, w: number, over: boolean) {
    const hr = host.getBoundingClientRect();
    const r = el.getBoundingClientRect();
    const maxLeft = Math.max(8, host.clientWidth - w - 8);
    if (w > 0) box.style.width = `${w}px`;
    box.style.left = `${Math.max(8, Math.min(r.left - hr.left + host.scrollLeft, maxLeft))}px`;
    box.style.top = `${over ? r.top - hr.top + host.scrollTop - 3 : r.bottom - hr.top + host.scrollTop + 5}px`;
  }

  // 用一个同字号的隐形量具测宽，比按字数估算准（中英混排差一倍）
  function makeProbe(font: string): HTMLElement {
    const probe = document.createElement("span");
    probe.className = "pt-probe";
    probe.style.font = font;
    host.appendChild(probe);
    return probe;
  }

  function fit(input: HTMLInputElement, probe: HTMLElement, max: number, min: number) {
    probe.textContent = input.value || " ";
    input.style.width = `${Math.min(max, Math.max(min, probe.getBoundingClientRect().width + 22))}px`;
  }

  // --- 改歌词 ---------------------------------------------------------------
  function editLyric(ly: HTMLElement, x: number, y: number) {
    const span = spanOf(ly);
    if (!span) return;
    const raw = hooks.source().slice(span[0], span[1]);
    // 与渲染层保持一致：只去掉行尾空白，行首缩进算歌词的一部分
    const text = raw.replace(/\s+$/, "");
    if (!text.trim()) return; // 纯和弦位（前奏），没有字可改

    const font = getComputedStyle(ly).font;
    // 必须在浮层盖上去之前取光标位置：一旦 input 落在上面，
    // caretPositionFromPoint 命中的就是 input 自己了
    const idx = caretAt(ly, x, y);
    const box = document.createElement("div");
    box.className = "pt-pop pt-lyric";
    const inp = document.createElement("input");
    inp.className = "pt-inp";
    inp.spellcheck = false;
    inp.style.font = font;
    inp.value = text;
    box.appendChild(inp);

    let done = false;
    const teardown = () => {
      close();
      probe.remove();
      dismiss = null;
    };
    const cancel = () => {
      if (done) return;
      done = true;
      teardown();
    };
    const commit = () => {
      if (done) return;
      done = true;
      const next = inp.value;
      teardown();
      if (next !== text) hooks.replaceRange(span[0], span[0] + text.length, next);
    };

    host.appendChild(box);
    const probe = makeProbe(font);
    fit(inp, probe, Math.max(100, host.clientWidth - 40), 56);
    place(ly, box, 0, true);
    box.style.width = `${inp.getBoundingClientRect().width + 16}px`;
    // 宽度变了，左边再夹一次
    const hr = host.getBoundingClientRect();
    const r = ly.getBoundingClientRect();
    box.style.left = `${Math.max(8, Math.min(
      r.left - hr.left + host.scrollLeft,
      host.clientWidth - box.getBoundingClientRect().width - 8,
    ))}px`;

    pop = box;
    dismiss = cancel;

    inp.oninput = () => {
      fit(inp, probe, Math.max(100, host.clientWidth - 40), 56);
      box.style.width = `${inp.getBoundingClientRect().width + 16}px`;
    };
    inp.onblur = commit;
    inp.onkeydown = (ev) => {
      if (ev.isComposing) return;
      if (ev.key === "Enter") {
        ev.preventDefault();
        commit();
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        cancel();
      }
    };

    inp.focus();
    const at = idx >= 0 && idx <= inp.value.length ? idx : inp.value.length;
    inp.setSelectionRange(at, at);
  }

  // --- 换和弦 ---------------------------------------------------------------
  function editChord(cd: HTMLElement) {
    const span = spanOf(cd);
    if (!span) return;
    const src = hooks.source();
    const cur = src.slice(span[0], span[1]);

    const box = document.createElement("div");
    box.className = "pt-pop pt-chord";

    const top = document.createElement("div");
    top.className = "pt-top";
    const inp = document.createElement("input");
    inp.className = "pt-inp";
    inp.spellcheck = false;
    inp.value = cur;
    top.appendChild(inp);

    const del = document.createElement("button");
    del.className = "pt-del";
    del.textContent = "删";
    del.title = "删除这个和弦（连方括号一起）";
    top.appendChild(del);
    box.appendChild(top);

    const chips = document.createElement("div");
    chips.className = "pt-chips";
    const pc = keyRootPc(hooks.key()) ?? 0;
    const names = keyPrefersFlats(hooks.key()) ? FLATS : SHARPS;
    QUALITY.forEach((q, row) => {
      const line = document.createElement("div");
      line.className = "pt-chips-row";
      STEPS.forEach((step, i) => {
        const b = document.createElement("button");
        b.className = "pt-chip";
        b.dataset.name = names[(pc + step) % 12]! + q[i]!;
        b.textContent = b.dataset.name;
        b.onmousedown = (ev) => ev.preventDefault();
        line.appendChild(b);
      });
      if (row === 1) {
        for (const extra of ["sus4", "add9"]) {
          const b = document.createElement("button");
          b.className = "pt-chip alt";
          b.dataset.name = names[pc]! + extra;
          b.textContent = b.dataset.name;
          b.onmousedown = (ev) => ev.preventDefault();
          line.appendChild(b);
        }
      }
      chips.appendChild(line);
    });
    box.appendChild(chips);

    host.appendChild(box);
    const probe = makeProbe(getComputedStyle(inp).font);

    let done = false;
    const teardown = () => {
      close();
      probe.remove();
      dismiss = null;
    };
    const cancel = () => {
      if (done) return;
      done = true;
      teardown();
    };
    const apply = (name: string) => {
      if (done) return;
      const v = name.trim();
      if (!v) return;
      done = true;
      teardown();
      if (v !== cur) hooks.replaceRange(span[0], span[1], v);
    };

    fit(inp, probe, 180, 64);
    place(cd, box, 286, false);
    pop = box;
    dismiss = cancel;

    chips.onmousedown = (ev) => ev.preventDefault();
    chips.onclick = (ev) => {
      const b = (ev.target as HTMLElement).closest<HTMLElement>(".pt-chip");
      if (b?.dataset.name) apply(b.dataset.name);
    };
    inp.oninput = () => fit(inp, probe, 180, 64);
    inp.onblur = () => apply(inp.value);
    inp.onkeydown = (ev) => {
      if (ev.isComposing) return;
      if (ev.key === "Enter") {
        ev.preventDefault();
        apply(inp.value);
      } else if (ev.key === "Escape") {
        ev.preventDefault();
        cancel();
      }
    };
    del.onmousedown = (ev) => ev.preventDefault();
    del.onclick = () => {
      if (done) return;
      // 区间外一个字符是 "["、后一个 "]"，说明拿到的确实是和弦名
      if (src[span[0] - 1] !== "[" || src[span[1]] !== "]") return cancel();
      done = true;
      teardown();
      hooks.replaceRange(span[0] - 1, span[1] + 1, "");
    };

    inp.focus();
    inp.select();
  }

  // --- 定位 -----------------------------------------------------------------
  function locate(at: number | undefined) {
    if (at === undefined || !Number.isFinite(at)) return;
    const src = hooks.source();
    let end = src.indexOf("\n", at);
    if (end < 0) end = src.length;
    close();
    dismiss = null;
    hooks.selectRange(at, end);
  }

  host.addEventListener("mousedown", (ev) => {
    const t = ev.target as Node;
    if (pop && !pop.contains(t)) dismiss?.();
  });

  host.addEventListener("click", (ev) => {
    const t = ev.target as HTMLElement;
    if (pop && pop.contains(t)) return;

    const cd = t.closest<HTMLElement>(".cd");
    if (cd) {
      ev.preventDefault();
      editChord(cd);
      return;
    }

    const ly = t.closest<HTMLElement>(".ly");
    if (ly) {
      ev.preventDefault();
      editLyric(ly, ev.clientX, ev.clientY);
      return;
    }

    const head = t.closest<HTMLElement>(".sec-hd");
    if (head) {
      locate(Number(head.dataset.at));
      return;
    }

    const line = t.closest<HTMLElement>(".line");
    if (line) locate(Number(line.dataset.at));
  });

  return {
    reset() {
      dismiss?.();
    },
  };
}
