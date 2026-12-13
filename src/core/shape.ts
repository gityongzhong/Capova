// 和弦指法图：把和弦名解析成指板手型，画成 SVG。
// 手型数据来自 data/shapes.ts（由 chords-db 裁剪生成）。

import { parseChordName } from "./chord";
import { SHAPES, type Shape } from "../data/shapes";

// 品质别名归一化。用户的写法五花八门，这里收敛到库里存在的键。
const ALIAS: Record<string, string> = {
  "": "",
  major: "",
  maj: "",
  m: "m",
  min: "m",
  minor: "m",
  "-": "m",
  "7": "7",
  dom7: "7",
  maj7: "maj7",
  ma7: "maj7",
  m7: "m7",
  min7: "m7",
  "-7": "m7",
  m7b5: "m7b5",
  "ø": "m7b5",
  "ø7": "m7b5",
  dim: "dim",
  "°": "dim",
  o: "dim",
  dim7: "dim7",
  "°7": "dim7",
  o7: "dim7",
  sus: "sus4",
  sus4: "sus4",
  sus2: "sus2",
  "6": "6",
  maj6: "6",
  m6: "m6",
  min6: "m6",
  "9": "9",
  dom9: "9",
  maj9: "maj9",
  m9: "m9",
  min9: "m9",
  add9: "add9",
  aug: "aug",
  "+": "aug",
  "5": "5",
  mmaj7: "mmaj7",
  mmaj: "mmaj7",
  mm7: "mmaj7",
  minmaj7: "mmaj7",
  "m7m": "mmaj7",
};

// 库里没有该品质时逐级退让，保证谱面上不出现空白格。
// 只做音乐上合理的近似（maj9 -> maj7），不认识的一律不猜。
const FALLBACK: Record<string, string[]> = {
  maj9: ["maj7", ""],
  maj7: [""],
  maj11: ["maj9", "maj7", ""],
  maj13: ["maj9", "maj7", ""],
  m9: ["m7", "m"],
  m7: ["m"],
  m11: ["m9", "m7", "m"],
  m13: ["m9", "m7", "m"],
  mmaj9: ["mmaj7", "m7", "m"],
  mmaj11: ["mmaj7", "m7", "m"],
  mmaj7: ["m7", "m"],
  "9": ["7", ""],
  "11": ["9", "7", ""],
  "13": ["9", "7", ""],
  "7": [""],
  "6": [""],
  "69": ["6", ""],
  m6: ["m"],
  m69: ["m6", "m"],
  add9: [""],
  madd9: ["m"],
  sus2: ["sus4", ""],
  sus4: [""],
  "7sus4": ["7", ""],
  "9sus4": ["9", "7", ""],
  sus2sus4: ["sus4", ""],
  "7b5": ["7", ""],
  "7#5": ["aug", "7", ""],
  "7b9": ["7", ""],
  "7#9": ["7", ""],
  "7#11": ["7", ""],
  "9b5": ["9", "7", ""],
  "9#11": ["9", "7", ""],
  "13b9": ["13", "9", "7", ""],
  alt: ["7", ""],
  aug7: ["7", "aug", ""],
  dim7: ["dim", "m"],
  dim: ["m"],
  m7b5: ["m"],
  aug: [""],
  "5": [""],
  m: [""],
};

function normQuality(raw: string): string {
  let q = raw.trim();
  // 常见异体写法先转成字母形式
  q = q.replace(/Δ/g, "maj").replace(/[♯#]/g, "#").replace(/[♭b](?=\d|$)/g, "b");
  // Cmaj7 的大小写混排；CM7 / CM9 这类大写 M 表示大七度，但 Cm 是小三，要分开
  q = q.replace(/^Maj/, "maj").replace(/^M(?=\d)/, "maj");
  q = q.replace(/\+/g, "aug").replace(/^o(?=7|$)/, "dim").replace(/^−/, "-");
  // mM7 / m(maj7) 是小调大七
  q = q.replace(/^mmaj7$/, "mmaj7").replace(/^m\(maj7\)$/, "mmaj7");
  const lower = q.toLowerCase();
  if (lower in ALIAS) return ALIAS[lower]!;
  // 带斜杠的扩展写法（7/G 之类）只取主品质
  const head = lower.split("/")[0]!;
  if (head in ALIAS) return ALIAS[head]!;
  return lower;
}

/** 查出和弦的指板手型；无能为力时返回 null。 */
export function lookupShape(chordName: string): { shape: Shape; bass: number | null } | null {
  const c = parseChordName(chordName);
  if (!c) return null;

  const q = normQuality(c.quality);
  const direct = SHAPES[`${c.root}:${q}`];
  if (direct) return { shape: direct, bass: c.bass };

  for (const alt of FALLBACK[q] ?? []) {
    const hit = SHAPES[`${c.root}:${alt}`];
    if (hit) return { shape: hit, bass: c.bass };
  }
  return null;
}

const NS = "http://www.w3.org/2000/svg";

// 画布几何：6 根弦 5 个品格，上方留一行写空弦/闷弦标记。
// 左右留出 X0 的边距，最外侧两根弦上的按弦点才不会被裁成半个圆。
const X0 = 12;
const Y0 = 18;
const SW = 10; // 弦间距
const SH = 11; // 品间距
const GRID_W = SW * 5;
const GRID_H = SH * 5;
const VIEW_W = X0 * 2 + GRID_W;
// 底部留 5：最后一根品格线贴着画布边缘的话，缩到 44px 宽就看不见了
const VIEW_H = Y0 + GRID_H + 5;

function el(name: string, attrs: Record<string, string | number>): SVGElement {
  const node = document.createElementNS(NS, name);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
  return node;
}

/**
 * 生成指法图 SVG。
 * @param stroke 线条/文字颜色（跟随主题）
 * @param accent 按弦点颜色
 * @param ink 线条不透明度。深色底上 0.55 够，白纸上要拉到 0.85 才看得见。
 */
export function shapeSvg(
  chordName: string,
  stroke: string,
  accent: string,
  ink = 0.55,
): SVGSVGElement | null {
  const found = lookupShape(chordName);
  if (!found) return null;

  const { shape } = found;
  const [frets, baseFret, barres] = shape;
  const svg = el("svg", {
    viewBox: `0 0 ${VIEW_W} ${VIEW_H}`,
    class: "shape",
    role: "img",
    "aria-label": `${chordName} 指法`,
  }) as SVGSVGElement;

  // 品格格线。nut（第一格）用粗圆头线压住，其余的线加深一点，高分屏不虚
  for (let j = 0; j <= 5; j += 1) {
    const y = Y0 + j * SH;
    const nut = baseFret === 1 && j === 0;
    svg.appendChild(
      el("line", {
        x1: X0,
        y1: y,
        x2: X0 + GRID_W,
        y2: y,
        stroke,
        "stroke-width": nut ? 2.6 : 0.7,
        "stroke-linecap": nut ? "round" : "butt",
        opacity: nut ? 1 : ink,
      }),
    );
  }
  // 琴弦
  for (let i = 0; i < 6; i += 1) {
    const x = X0 + i * SW;
    svg.appendChild(
      el("line", {
        x1: x,
        y1: Y0,
        x2: x,
        y2: Y0 + GRID_H,
        stroke,
        "stroke-width": 0.7,
        opacity: ink,
      }),
    );
  }

  // 高把位：左侧标起始品
  if (baseFret > 1) {
    const label = el("text", {
      x: X0 - 3,
      y: Y0 + SH / 2 + 2.4,
      "text-anchor": "end",
      "font-size": 6.5,
      fill: stroke,
      opacity: Math.min(1, ink + 0.2),
    });
    label.textContent = String(baseFret);
    svg.appendChild(label);
  }

  // 横按：从最左按下的弦拉到最后一根同品的弦
  for (const bar of barres) {
    let first = -1;
    let last = -1;
    frets.forEach((f, i) => {
      if (f === bar) {
        if (first < 0) first = i;
        last = i;
      }
    });
    if (first < 0 || first === last) continue;
    const y = Y0 + (bar - 1) * SH + SH / 2;
    svg.appendChild(
      el("line", {
        x1: X0 + first * SW,
        y1: y,
        x2: X0 + last * SW,
        y2: y,
        stroke: accent,
        "stroke-width": 4.8,
        "stroke-linecap": "round",
      }),
    );
  }

  // 每根弦的标记：空弦圈和闷弦 × 统一压在 nut 上方同一行
  frets.forEach((f, i) => {
    const cx = X0 + i * SW;
    if (f === -1) {
      const g = el("g", {
        stroke,
        "stroke-width": 1,
        "stroke-linecap": "round",
        opacity: Math.min(1, ink + 0.3),
      });
      g.appendChild(el("line", { x1: cx - 2.2, y1: Y0 - 7.2, x2: cx + 2.2, y2: Y0 - 3.2 }));
      g.appendChild(el("line", { x1: cx + 2.2, y1: Y0 - 7.2, x2: cx - 2.2, y2: Y0 - 3.2 }));
      svg.appendChild(g);
      return;
    }
    if (f === 0) {
      svg.appendChild(
        el("circle", {
          cx,
          cy: Y0 - 5.2,
          r: 2.4,
          fill: "none",
          stroke,
          "stroke-width": 1,
          opacity: Math.min(1, ink + 0.3),
        }),
      );
      return;
    }
    // 已被横按覆盖的弦不再单独画点，避免视觉上重复
    if (barres.includes(f)) {
      let first = -1;
      let last = -1;
      frets.forEach((x, k) => {
        if (x === f) {
          if (first < 0) first = k;
          last = k;
        }
      });
      if (i > first && i <= last) return;
    }
    svg.appendChild(
      el("circle", {
        cx,
        cy: Y0 + (f - 1) * SH + SH / 2,
        r: 3.6,
        fill: accent,
      }),
    );
  });

  // 斜杠和弦：低音不是根音时标注出来，提醒要按到哪个音
  if (found.bass !== null) {
    const c = parseChordName(chordName);
    if (c && c.bass !== c.root) {
      const tag = el("text", {
        x: X0 + GRID_W / 2,
        y: Y0 + GRID_H + 0.5,
        "text-anchor": "middle",
        "font-size": 5.2,
        fill: stroke,
        opacity: ink + 0.15,
      });
      tag.textContent = "低音另按";
      svg.appendChild(tag);
    }
  }

  return svg;
}

/** 从列表里取出本曲实际用到、且有指法图的和弦（去重，保持首次出现顺序）。 */
export function collectChords(chords: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of chords) {
    const c = parseChordName(raw);
    if (!c) continue;
    // 同音异名统一 -> 按首次出现的写法保留，但用音高+品质去重
    const sig = `${c.root}:${normQuality(c.quality)}:${c.bass ?? ""}`;
    if (seen.has(sig)) continue;
    seen.add(sig);
    out.push(raw);
  }
  return out;
}

/** 指法图的 viewBox 尺寸，画到 canvas 上时用来还原长宽比 */
export const SHAPE_BOX = { w: VIEW_W, h: VIEW_H };

/**
 * 把指法图变成可以直接喂给 Image 的 data URI。
 * Canvas 不能直接画 SVG 元素，得先光栅化；SVG 是矢量的，
 * 所以哪怕导出 3 倍图，指法线也还是按目标像素重新算的，不会糊。
 */
export function shapeSvgUri(
  chordName: string,
  stroke: string,
  accent: string,
  ink = 0.55,
): string | null {
  const svg = shapeSvg(chordName, stroke, accent, ink);
  if (!svg) return null;
  // 没有 intrinsic 尺寸的 SVG 当图片加载只能拿到 300×150 的默认框
  svg.setAttribute("xmlns", NS);
  svg.setAttribute("width", String(SHAPE_BOX.w));
  svg.setAttribute("height", String(SHAPE_BOX.h));
  const markup = new XMLSerializer().serializeToString(svg);
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(markup)}`;
}
