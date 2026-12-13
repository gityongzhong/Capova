// 分享图：把一首谱排进固定比例的画布，导出成抖音能发的图片。
//
// 做法是「DOM 量、Canvas 画」：先在离屏容器里用现有的排版引擎排一遍真实的
// 布局，读出每段文字的实际坐标和字体，再按这些坐标画到 canvas 上。
// 好处是折行、和弦对位、段落样式全部复用，不会出现"图片和屏幕不一样"；
// 文字是矢量绘制的，放大不糊，也不用引入 html2canvas 这类十几万行的东西。
//
// 清晰度靠「超采样」：排版一律用逻辑像素（1080 宽），画布物理像素乘一个倍率，
// 再用 setTransform 把坐标整体缩放。于是字号与折行完全不变，只是字和线被光栅化
// 到更多像素上 —— 3 倍时同一行字有 9 倍的采样点，边缘锐得多。

import type { Song } from "./chordpro";
import { renderSong, type RenderOpts } from "./render";
import { transposeChordName } from "./chord";
import { collectChords, lookupShape, shapeSvgUri, SHAPE_BOX } from "./shape";

export interface ShotSize {
  id: string;
  label: string;
  w: number;
  h: number;
}

// 只留抖音用的两个竖版。3:4 是图文的标准比例（第一张决定封面占屏），
// 9:16 用来铺满全屏 / 当视频封面；横版和方图在抖音里会被裁，索性不提供。
// 数组顺序即面板顺序，[0] 是默认值。
export const SHOT_SIZES: ShotSize[] = [
  { id: "3:4", label: "3:4 竖版", w: 1080, h: 1440 },
  { id: "9:16", label: "9:16 竖屏", w: 1080, h: 1920 },
];

// 导出倍率。1 倍就是老版本的 1080 宽，看着软；默认给最高的 3 倍。
export interface ShotScale {
  id: string;
  label: string;
  scale: number;
}

export const SHOT_SCALES: ShotScale[] = [
  { id: "std", label: "标准", scale: 1 },
  { id: "hd", label: "高清", scale: 2 },
  { id: "ultra", label: "超清", scale: 3 },
];

/** 面板默认选中的倍率（数组顺序即面板顺序） */
export const DEFAULT_SCALE = SHOT_SCALES[2]!;

export interface ShotOpts {
  w: number;
  h: number;
  lyricSize: number;
  render: RenderOpts;
  title: string;
  /** 歌手 · 作词 作曲 制谱，空串则不画这一行 */
  meta: string;
  /** 左下角是否画「图标 + Capova」署名，默认画 */
  watermark?: boolean;
  /** 谱面末尾附一页和弦指法图，默认画 */
  shapes?: boolean;
  /**
   * 四周留边 + 卡片阴影，默认开。
   * 关掉就是整幅纸面铺满画布（老版本的样子）。
   */
  shadow?: boolean;
}

/**
 * 排好版的分享图。先 planShot 测一次布局，再按需 draw 某一页 ——
 * 导出时逐页画、逐页写盘，不会把七八张 3 倍画布同时留在内存里。
 */
export interface ShotPlan {
  /** 逻辑尺寸（排版坐标系） */
  w: number;
  h: number;
  /** 实际导出的像素尺寸 */
  pxw: number;
  pxh: number;
  scale: number;
  count: number;
  /** 画第 i 页。scale 不传就用计划里的倍率 */
  draw(i: number, scale?: number): HTMLCanvasElement;
}

interface Op {
  /** 要画的文字 */
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
  font?: string;
  color: string;
  size?: number;
  spacing?: number;
}

interface Row {
  top: number;
  h: number;
  head: boolean;
  ops: Op[];
  /** 节奏带那一行：文字（箭头、拍号）走 ops，这里只留拍线要用的盒子 */
  rhy?: { x: number; w: number; beats: number };
}

/** 和弦图网格的几何尺寸，都在逻辑像素里算 */
interface ShapeGeom {
  cols: number;
  gap: number;
  cellW: number;
  imgW: number;
  imgH: number;
  labelSize: number;
  /** 和弦名那一行的占高（名字在图上方） */
  labelH: number;
  cellH: number;
  rowGap: number;
  headH: number;
}

/** 一页上的一块和弦图。和弦多到装不下时会有多块 */
interface ShapeBlock {
  page: number;
  y: number;
  rows: string[][];
}

interface Layout {
  size: number;
  rows: Row[];
  pages: { row: Row; y: number }[][];
  pad: number;
  headH: number;
  miniH: number;
  footH: number;
  titleSize: number;
  metaSize: number;
  /** 单页时内容的垂直利用率，用来决定要不要放大字号 */
  fill: number;
  geom: ShapeGeom;
  shapes: ShapeBlock[];
  /** 画布到纸卡的留边；关掉阴影时为 0 */
  frame: number;
  /** 纸卡尺寸（= 画布 - 2 × frame），排版坐标都在这个盒子里 */
  iw: number;
  ih: number;
}

// 纸卡的留边与圆角，都按画布宽度取比例：1080 宽时约 41 / 28，
// 看上去就是「一张纸压在桌面上」，而不是「一整块白底」。
const FRAME_RATIO = 0.038;
const RADIUS_RATIO = 0.026;

/** 留边宽度：开关关掉时是 0，后面的排版代码不用到处判断 */
function frameOf(opts: ShotOpts): number {
  return opts.shadow === false ? 0 : Math.round(opts.w * FRAME_RATIO);
}

function hexRgb(hex: string): [number, number, number] | null {
  const m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return null;
  const h = m[1]!;
  const full = h.length === 3 ? h.replace(/./g, (c) => c + c) : h;
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

/** 桌面底色：把纸色朝黑（浅色主题）或朝白（深色主题）推一点，卡片的边才看得出来 */
function deskOf(card: string): string {
  const rgb = hexRgb(card);
  if (!rgb) return "#e9e7e1";
  const lum = (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  const to: [number, number, number] = lum > 0.55 ? [0, 0, 0] : [255, 255, 255];
  const t = lum > 0.55 ? 0.072 : 0.05;
  const c = rgb.map((v, i) => Math.round(v + (to[i]! - v) * t));
  return `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function readVar(name: string, fallback: string): string {
  const v = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return v || fallback;
}

// 署名用的图标只取一次。取不到就退化成纯文字，不能让一张图卡住整次导出。
let logoTask: Promise<HTMLImageElement | null> | null = null;
function loadLogo(): Promise<HTMLImageElement | null> {
  if (!logoTask) {
    logoTask = new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = "/logo.png";
    });
  }
  return logoTask;
}

function fontOf(cs: CSSStyleDeclaration): string {
  const f = cs.font;
  if (f && f !== "") return f;
  return `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize}/${cs.lineHeight} ${cs.fontFamily}`;
}

function measure(song: Song, opts: ShotOpts, size: number, iw: number): Row[] {
  const pad = Math.round(iw * 0.062);
  const stage = document.createElement("div");
  stage.className = "score shot-stage";
  stage.style.cssText = `position:fixed;left:-20000px;top:0;width:${iw - pad * 2}px;max-width:none;visibility:hidden;pointer-events:none;`;
  stage.style.setProperty("--ly", `${size}px`);
  stage.appendChild(renderSong(song, opts.render));

  try {
    document.body.appendChild(stage);
    const base = stage.getBoundingClientRect();
    const rows: Row[] = [];

    for (const el of stage.querySelectorAll<HTMLElement>(".sec-hd, .line, .rhy")) {
      const r = el.getBoundingClientRect();
      const ops: Op[] = [];

      // 只取真正承载文字的叶子节点。用 ".ck, span" 会把整个 chunk 连同
      // 和弦名再画一遍，谱面上就是两行字叠在一起。
      // 节奏带里的箭头和拍号也是普通文字节点，走同一条路 —— 屏幕上怎么排，
      // 图上就怎么排，不用为它单写一套画法。
      for (const t of el.querySelectorAll<HTMLElement>(".cd, .ly, .sec-hd span, .rhy b, .rhy i")) {
        const tr = t.getBoundingClientRect();
        const cs = getComputedStyle(t);
        const x = tr.left - base.left;
        const y = tr.top - base.top;

        const text = (t.textContent ?? "").replace(/\u00A0/g, " ");
        if (text.trim() === "") continue;

        ops.push({
          text,
          x,
          y,
          w: tr.width,
          h: tr.height,
          font: fontOf(cs),
          color: cs.color,
          size: parseFloat(cs.fontSize) || 14,
          spacing: parseFloat(cs.letterSpacing) || 0,
        });
      }

      rows.push({
        top: r.top - base.top,
        h: r.height,
        head: el.classList.contains("sec-hd"),
        ops,
        rhy: el.classList.contains("rhy")
          ? (() => {
              // 宽度取节奏带本身（不是外层盒子）：拍线要落在真正的格线上
              const bar = el.querySelector<HTMLElement>(".rhy-bar");
              const br = (bar ?? el).getBoundingClientRect();
              return {
                x: br.left - base.left,
                w: br.width,
                beats: Number(el.dataset.beats) || 4,
              };
            })()
          : undefined,
      });
    }

    return rows;
  } finally {
    stage.remove();
  }
}

/** 和弦只有四五个时用五列会右边空一整块，这里按数量挑一个排得最齐的列数 */
function pickCols(n: number): number {
  const cands = [5, 4, 3, 2].filter((c) => c <= Math.max(2, n));
  let best = cands[0]!;
  let bestRows = Math.ceil(n / best);
  let bestLast = n - (bestRows - 1) * best;
  for (const c of cands) {
    const rows = Math.ceil(n / c);
    const last = n - (rows - 1) * c; // 最后一行放了几个
    // 行数优先；行数一样时比最后一行谁更满，都满就取列多的
    if (rows < bestRows || (rows === bestRows && last > bestLast)) {
      best = c;
      bestRows = rows;
      bestLast = last;
    }
  }
  return Math.min(best, n);
}

/** 和弦图网格的尺寸：列数按和弦数量挑，宽高都跟着谱面字号走 */
function shapeGeom(size: number, w: number, pad: number, count: number): ShapeGeom {
  const contentW = w - pad * 2;
  const cols = pickCols(count);
  const gap = Math.round(size * 0.52);
  const cellW = (contentW - gap * (cols - 1)) / cols;
  // 列少时格子会很宽，图不能无限放大，否则一张图就顶满一页
  const imgW = Math.round(Math.min(cellW * 0.78, size * 5.2));
  const imgH = Math.round((imgW * SHAPE_BOX.h) / SHAPE_BOX.w);
  const labelSize = Math.round(size * 0.46);
  const labelH = Math.round(labelSize * 1.7);
  const cellH = labelH + imgH;
  const rowGap = Math.round(size * 0.55);
  // 标题（一条线 + 「和弦图」小字）
  const headH = Math.round(size * 0.62) + Math.round(size * 0.62 * 1.6);
  return { cols, gap, cellW, imgW, imgH, labelSize, labelH, cellH, rowGap, headH };
}

// 和弦图排在正文前面：第一页的页眉下面就是和弦图，看着谱子先知道要按哪几个和弦。
// 和弦多到一页放不下时继续往下一页顶部排，正文接在最后一块下面。
function placeShapes(
  names: string[],
  geom: ShapeGeom,
  bodyTop: (page: number) => number,
  bodyBottom: number,
  size: number,
): { blocks: ShapeBlock[]; endPage: number; endY: number } {
  if (!names.length) return { blocks: [], endPage: 0, endY: bodyTop(0) };

  // 底部多让半行：和弦图名字行贴着页脚会显得很挤
  const limit = bodyBottom - Math.round(size * 0.6);

  const chunks: string[][] = [];
  for (let i = 0; i < names.length; i += geom.cols) chunks.push(names.slice(i, i + geom.cols));

  let page = 0;
  // 顶部留一点，别让「和弦图」那条线贴着页眉的分隔线
  let y = bodyTop(0) + Math.round(size * 0.2);

  const blocks: ShapeBlock[] = [];
  let block: ShapeBlock | null = null;
  let withHead = true;

  for (const chunk of chunks) {
    const need = (withHead ? geom.headH : geom.rowGap) + geom.cellH;
    if (y + need > limit) {
      // 这一页塞不下了，翻一页重新放
      page += 1;
      y = bodyTop(page) + Math.round(size * 0.2);
      withHead = true;
      block = null;
      // 新页也放不下一行（页面窄到离谱才会这样），剩下的只能放弃
      if (y + geom.headH + geom.cellH > limit) break;
    }

    if (!block) {
      block = { page, y, rows: [] };
      blocks.push(block);
      if (withHead) {
        y += geom.headH;
        withHead = false;
      }
    } else {
      y += geom.rowGap;
    }

    block.rows.push(chunk);
    y += geom.cellH;
  }

  return { blocks, endPage: page, endY: y };
}

// 页眉两行之间的间距：曲名 em 顶 → 制作信息 em 顶，按曲名字号的倍数算。
// 屏幕上的页眉是「曲名行高 1.5 倍 + 3px 气口」，换算到 canvas 约 1.6；
// 原来给 1.32，短谱会自动放大字号（上限 1.8 倍）曲名变得很大，两行就贴在一起了。
const HEAD_META_DY = 1.6;

function layout(song: Song, opts: ShotOpts, size: number, shapeNames: string[]): Layout {
  const frame = frameOf(opts);
  // 排版全在纸卡里算：留边那圈是「桌面」，一个字都不许压上去
  const iw = opts.w - frame * 2;
  const ih = opts.h - frame * 2;
  const pad = Math.round(iw * 0.062);
  const rows = measure(song, opts, size, iw);

  const titleSize = Math.round(size * 1.62);
  const metaSize = Math.max(12, Math.round(size * 0.6));
  const headH =
    titleSize * HEAD_META_DY + (opts.meta ? metaSize * 1.5 + 4 : 0) + Math.round(size * 0.4);
  const miniH = Math.round(size * 1.15);
  const footH = Math.round(size * 1.2);

  const bodyTop = (page: number) => pad + (page === 0 ? headH : miniH);
  const bodyBottom = ih - pad - footH;

  const geom = shapeGeom(size, iw, pad, shapeNames.length);
  const placed = placeShapes(shapeNames, geom, bodyTop, bodyBottom, size);

  // 正文紧接在和弦图下面，留一段呼吸；没有和弦图时就是正常页眉下方
  const gapAfterShapes = Math.round(size * 0.9);
  const contentTop = placed.blocks.length ? placed.endY + gapAfterShapes : bodyTop(0);

  // 分页：按测量出的真实行高累加，段落标题不允许单独落在页底
  let page = placed.endPage;
  let y = contentTop;
  const pages: { row: Row; y: number }[][] = [];
  for (let i = 0; i <= page; i += 1) pages.push([]);

  // 和弦图把最后一页压到快满时，正文直接从下一张开始
  const firstH = rows[0]?.h ?? 0;
  if (placed.blocks.length && y + firstH > bodyBottom) {
    page += 1;
    pages.push([]);
    y = bodyTop(page);
  }

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    const prev = i > 0 ? rows[i - 1]! : null;
    let gap = prev ? Math.max(0, row.top - (prev.top + prev.h)) : 0;

    let need = gap + row.h;
    if (row.head && i + 1 < rows.length) {
      const next = rows[i + 1]!;
      need += Math.max(0, next.top - (row.top + row.h)) + next.h;
    }

    if (pages[page]!.length && y + need > bodyBottom) {
      page += 1;
      pages.push([]);
      y = bodyTop(page);
      gap = 0;
    }

    pages[page]!.push({ row, y: y + gap });
    y += gap + row.h;
  }

  const first = pages[0]!;
  const avail = bodyBottom - contentTop;
  const used = first.length ? first[first.length - 1]!.y + first[first.length - 1]!.row.h - contentTop : 0;
  // 和弦图自己占满了一页时没啥可放的，直接当作"已填满"，别再去放大字号
  const fill = placed.endPage > 0 || avail <= 0 ? 1 : used / avail;

  return {
    size,
    rows,
    pages,
    pad,
    headH,
    miniH,
    footH,
    titleSize,
    metaSize,
    fill,
    geom,
    shapes: placed.blocks,
    frame,
    iw,
    ih,
  };
}

// 短谱塞不满一页时会显得又小又空。这里按内容量放大字号重排，
// 最多放到 1.8 倍；一旦放到需要分页就退回上一版。
function fitOnePage(song: Song, opts: ShotOpts, shapeNames: string[]): Layout {
  let size = opts.lyricSize;
  let best = layout(song, opts, size, shapeNames);

  // 和弦图把第一页占满了、正文一行都没进来 —— 那张图等于只有几个指法图，白占图位
  const lonely = (l: Layout) => l.shapes.some((b) => l.pages[b.page]!.length === 0);

  for (let i = 0; i < 3; i += 1) {
    if (best.pages.length > 1 || best.fill >= 0.82) break;
    const next = Math.min(Math.round(size * 1.26), Math.round(opts.lyricSize * 1.8));
    if (next <= size) break;
    const trial = layout(song, opts, next, shapeNames);
    // 放大字号固然能把正文撑满一页，但如果代价是把和弦图挤到下一张空页上，
    // 那等于白送用户一张只有几个指法图的图，不如原样。
    if (trial.pages.length > 1 || lonely(trial)) break;
    size = next;
    best = trial;
  }

  // 反过来：和弦图被挤到了只有它的那页上，一点点缩字号把它收回正文页。
  // 一张只有四个指法图的空页对发抖音的人来说是浪费一张图位，宁可字小半号。
  if (lonely(best) && best.pages.length > 1) {
    let probe = size;
    for (let k = 0; k < 6; k += 1) {
      const smaller = Math.max(Math.round(opts.lyricSize * 0.7), Math.round(probe * 0.94));
      if (smaller >= probe) break;
      const trial = layout(song, opts, smaller, shapeNames);
      if (trial.pages.length < best.pages.length) {
        best = trial;
        break;
      }
      probe = smaller;
    }
  }

  return best;
}

// 本曲实际用到、且有指法图的和弦（转调后）。级数谱没有手型可画。
function shapesForSong(song: Song, o: RenderOpts): string[] {
  if (o.degree && o.keyPc !== null) return [];
  const raw: string[] = [];
  for (const sec of song.sections) {
    for (const line of sec.lines) {
      for (const item of line.items) {
        if (item.chord) raw.push(item.chord);
      }
    }
  }
  return collectChords(raw)
    .map((c) => transposeChordName(c, o.offset, o.useFlats))
    .filter((n) => lookupShape(n));
}

function loadSvg(uri: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = uri;
  });
}

export async function planShot(
  song: Song,
  opts: ShotOpts,
  scale: number = DEFAULT_SCALE.scale,
): Promise<ShotPlan | null> {
  if (!song.sections.length) return null;

  // 系统字体如果还没就位，量出来的宽度会偏，后面画出来就会错位
  try {
    await document.fonts.ready;
  } catch {
    /* 老引擎没有 FontFaceSet，直接往下走 */
  }

  // 指法图是 SVG，得先转成图片才能画到 canvas 上。线条颜色跟随当前主题，
  // 和屏幕上那条指法带保持一致。
  const shapeImgs = new Map<string, HTMLImageElement>();
  let shapeNames = opts.shapes === false ? [] : shapesForSong(song, opts.render);
  if (shapeNames.length) {
    const dark = document.documentElement.dataset.theme === "dark";
    const stroke =
      readVar("--shape-line", "") || readVar(dark ? "--tx3" : "--tx2", "#8f8d86");
    const accent = readVar("--ac", "#5dcaa5");
    const ink = Number(readVar("--shape-ink", "")) || (dark ? 0.55 : 0.8);
    const loaded = await Promise.all(
      shapeNames.map(async (name) => {
        const uri = shapeSvgUri(name, stroke, accent, ink);
        if (!uri) return null;
        const img = await loadSvg(uri);
        return img ? { name, img } : null;
      }),
    );
    for (const hit of loaded) if (hit) shapeImgs.set(hit.name, hit.img);
    shapeNames = shapeNames.filter((n) => shapeImgs.has(n));
  }

  const shot = fitOnePage(song, opts, shapeNames);
  if (!shot.rows.length) return null;

  const logo = opts.watermark === false ? null : await loadLogo();

  const k = Math.max(1, Math.min(4, scale));

  return {
    w: opts.w,
    h: opts.h,
    pxw: Math.round(opts.w * k),
    pxh: Math.round(opts.h * k),
    scale: k,
    count: shot.pages.length,
    draw: (i, override) =>
      drawPage(shot, opts, logo, shapeImgs, i, Math.max(1, Math.min(4, override ?? k))),
  };
}

function drawPage(
  shot: Layout,
  opts: ShotOpts,
  logo: HTMLImageElement | null,
  shapeImgs: Map<string, HTMLImageElement>,
  idx: number,
  scale: number,
): HTMLCanvasElement {
  const { pad, headH, miniH, titleSize, metaSize, frame, iw, ih } = shot;
  const contentW = iw - pad * 2;

  const bg = readVar("--bg", "#1a1a19");
  const ink = readVar("--tx", "#f1efe8");
  const muted = readVar("--tx3", "#8f8d86");
  const line = readVar("--line2", "#3a3a37");
  const accent = readVar("--ac", "#5dcaa5");
  const sans = readVar("--sans", "sans-serif");
  const mono = readVar("--mono", "monospace");
  // 曲名、制作信息、和弦图小标题跟屏幕上的页眉、段落标题一样用歌词字体
  const lyric = readVar("--serif", "serif");

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(opts.w * scale);
  canvas.height = Math.round(opts.h * scale);
  // alpha:false：背景本来就不透明，省掉 alpha 通道后 PNG 更小，
  // 也避免个别软件把整幅图当"带透明度的黑底"来合成。
  const ctx = canvas.getContext("2d", { alpha: false })!;

  // 之后所有绘制都用逻辑坐标，和 1 倍时一模一样；物理像素由矩阵放大。
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
  ctx.textBaseline = "top";
  ctx.imageSmoothingQuality = "high";

  // 横线、图标这类矩形/位图要对齐到物理像素网格，否则 1 逻辑 px 的线
  // 会落在三个物理像素之间，渲染出来是一条毛边。
  const snap = (v: number) => Math.round(v * scale) / scale;

  // 桌面 + 纸卡：留一圈边、投一层影，导出图看着才像一张「作品」，
  // 而不是一块贴满屏幕的白底。关掉开关时就回到老样子：整幅纸面铺满画布。
  if (frame > 0) {
    const rgb = hexRgb(bg);
    const dark = rgb
      ? (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255 <= 0.55
      : true;

    // 先铺桌面。纸色朝黑/朝白推一点点，卡片边缘自然浮出对比
    ctx.fillStyle = deskOf(bg);
    ctx.fillRect(0, 0, opts.w, opts.h);

    const radius = Math.round(iw * RADIUS_RATIO);
    ctx.save();
    ctx.shadowColor = dark ? "rgba(0,0,0,.6)" : "rgba(40,32,18,.2)";
    ctx.shadowBlur = frame * 0.95;
    ctx.shadowOffsetY = Math.round(frame * 0.26);
    roundRect(ctx, frame, frame, iw, ih, radius);
    ctx.fillStyle = bg;
    ctx.fill();
    ctx.restore();

    // 一根极淡的边线：白纸压在浅灰桌面上，没有它边缘会「化」在背景里
    ctx.save();
    roundRect(ctx, frame, frame, iw, ih, radius);
    ctx.strokeStyle = dark ? "rgba(255,255,255,.07)" : "rgba(24,20,12,.06)";
    ctx.lineWidth = 1 / scale;
    ctx.stroke();
    ctx.restore();

    // 从这里开始全按纸卡内的坐标画，框外那圈永远不会被写到
    ctx.translate(frame, frame);
  } else {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, opts.w, opts.h);
  }

  // 页眉：首页放曲名与制作信息，续页只留一行小字
  ctx.fillStyle = ink;
  ctx.font = `500 ${titleSize}px ${lyric}`;
  ctx.letterSpacing = "0px";
  if (idx === 0) {
    ctx.fillText(opts.title, pad, pad + titleSize * 0.14);
    if (opts.meta) {
      ctx.fillStyle = muted;
      ctx.font = `400 ${metaSize}px ${lyric}`;
      ctx.fillText(opts.meta, pad, pad + titleSize * HEAD_META_DY);
    }
    ctx.fillStyle = line;
    ctx.fillRect(pad, snap(pad + headH - Math.round(shot.size * 0.3)), contentW, 1);
  } else {
    ctx.fillStyle = muted;
    ctx.font = `400 ${metaSize}px ${lyric}`;
    ctx.fillText(`${opts.title}（续）`, pad, pad + metaSize * 0.2);
    ctx.fillStyle = line;
    ctx.fillRect(pad, snap(pad + miniH - Math.round(shot.size * 0.3)), contentW, 1);
  }

  // 和弦指法图排在最前面：和屏幕顶部那条指法带同一套画法
  ctx.letterSpacing = "0px";
  for (const blk of shot.shapes) {
    if (blk.page !== idx) continue;
    const { geom } = shot;
    let yy = blk.y;

    // 标题单独一行小字，不加横线 —— 和谱面上的段落标题（「副歌」）保持一致
    const headSize = Math.round(shot.size * 0.62);
    ctx.fillStyle = accent;
    ctx.font = `500 ${headSize}px ${lyric}`;
    ctx.fillText("和弦图", pad, yy + Math.round(shot.size * 0.28));

    yy += geom.headH;
    blk.rows.forEach((names, ri) => {
      if (ri > 0) yy += geom.rowGap;
      names.forEach((name, ci) => {
        const img = shapeImgs.get(name);
        if (!img) return;
        const cx = pad + ci * (geom.cellW + geom.gap);
        const ix = cx + (geom.cellW - geom.imgW) / 2;
        // 和弦名在上面、指法图在下面 —— 和界面上那条指法带一致
        ctx.fillStyle = accent;
        ctx.font = `600 ${geom.labelSize}px ${mono}`;
        ctx.textAlign = "center";
        ctx.fillText(name, cx + geom.cellW / 2, yy + geom.labelSize * 1.05);
        ctx.textAlign = "left";
        ctx.drawImage(img, snap(ix), snap(yy + geom.labelH), geom.imgW, geom.imgH);
      });
      yy += geom.cellH;
    });
  }

  ctx.letterSpacing = "0px";
  const placed = shot.pages[idx] ?? [];
  for (const { row, y } of placed) {
    const dy = y - row.top;

    // 节奏带的拍线：屏幕上它是 .rhy-b 的 border-left，canvas 里补一条等价的细线。
    // 箭头和拍号不在这里画 —— 它们是文字，交给下面的 ops 走同一条路。
    if (row.rhy) {
      const { x, w, beats } = row.rhy;
      ctx.fillStyle = line;
      for (let i = 1; i < beats; i += 1) {
        ctx.fillRect(snap(x + (w * i) / beats), snap(y + row.h * 0.055), 1, Math.round(row.h * 0.58));
      }
    }

    for (const op of row.ops) {
      // 测量坐标是相对离屏容器的，画到纸上还要让开页边距
      ctx.fillStyle = op.color;
      ctx.font = op.font!;
      ctx.letterSpacing = `${op.spacing ?? 0}px`;
      // 行盒高度里居中放 em 框：和 CSS 的 line-height 行为对齐。
      // 文字位置故意不 snap：亚像素定位在 3 倍下会让字距更匀。
      const ty = op.y + dy + (op.h - (op.size ?? 14)) / 2;
      ctx.fillText(op.text, op.x + pad, ty);
    }
  }

  ctx.letterSpacing = "0px";
  ctx.fillStyle = muted;
  ctx.font = `400 ${metaSize}px ${sans}`;
  ctx.textAlign = "right";
  ctx.fillText(
    `${opts.title} · ${idx + 1}/${shot.pages.length}`,
    iw - pad,
    ih - pad - metaSize * 1.1,
  );
  ctx.textAlign = "left";

  // 左下角署名。字号跟页脚页码齐平，图标略高一点 —— 再小图案就糊成一团了，
  // 但整体仍压在页脚那一行里，不抢谱面。
  if (opts.watermark !== false) {
    const cs = Math.max(11, Math.round(metaSize * 0.95));
    const box = Math.round(cs * 1.72);
    const cy = ih - pad - metaSize * 1.1 + metaSize / 2;
    let x = pad;

    if (logo) {
      ctx.drawImage(logo, snap(x), snap(cy - box / 2), box, box);
      x += box + Math.round(cs * 0.42);
    }

    ctx.fillStyle = muted;
    ctx.font = `500 ${cs}px ${sans}`;
    // 和图标齐平：靠固定系数猜基线一定会偏（不同字体的升部、留白都不一样，
    // 加上 Capova 里的 p 有下伸部，按 em 框居中看着就是偏上）。这里直接量
    // 字形墨迹的上下边界，把墨迹中点压在 cy 上。
    const prevBase = ctx.textBaseline;
    ctx.textBaseline = "alphabetic";
    const m = ctx.measureText("Capova");
    const asc = m.actualBoundingBoxAscent || cs * 0.72;
    const desc = m.actualBoundingBoxDescent || 0;
    ctx.fillText("Capova", x, cy + (asc - desc) / 2);
    ctx.textBaseline = prevBase;
  }

  return canvas;
}

export async function renderPages(
  song: Song,
  opts: ShotOpts,
  scale: number = DEFAULT_SCALE.scale,
): Promise<HTMLCanvasElement[]> {
  const plan = await planShot(song, opts, scale);
  if (!plan) return [];
  return Array.from({ length: plan.count }, (_, i) => plan.draw(i));
}

export function canvasToBase64(canvas: HTMLCanvasElement): string {
  const url = canvas.toDataURL("image/png");
  const comma = url.indexOf(",");
  return comma >= 0 ? url.slice(comma + 1) : "";
}
