// 分享图面板：选比例、清晰度 → 预览首页 → 导出 PNG。
// 生成逻辑全在 core/snapshot.ts 里，这里只管交互和落盘。

import type { Song } from "../core/chordpro";
import type { RenderOpts } from "../core/render";
import {
  canvasToBase64,
  DEFAULT_SCALE,
  planShot,
  SHOT_SCALES,
  SHOT_SIZES,
  type ShotPlan,
  type ShotScale,
  type ShotSize,
} from "../core/snapshot";

export interface ShotSource {
  song: Song;
  render: RenderOpts;
  title: string;
  meta: string;
  /** 左下角是否署名，取自设置里的开关 */
  watermark: boolean;
}

export interface ShareHandle {
  open(): void;
  /** 设置里改了署名开关之类，面板开着就按新偏好重排 */
  refresh(): void;
}

const RATIO_KEY = "tabdesk.shot.ratio";
const SCALE_KEY = "tabdesk.shot.scale";
const SHAPES_KEY = "tabdesk.shot.shapes";
const SHADOW_KEY = "tabdesk.shot.shadow";

/** 预览只画 1 倍：面板里那点宽度，1080 已经绰绰有余，画 3 倍纯属浪费内存 */
const PREVIEW_SCALE = 1;

export function createShare(hooks: {
  source(): ShotSource | null;
  toast(msg: string): void;
}): ShareHandle {
  const el = document.createElement("div");
  el.className = "modal";
  el.hidden = true;
  el.innerHTML = `
  <div class="mod-mask" data-close></div>
  <div class="mod-box" role="dialog" aria-modal="true" aria-label="分享图">
    <div class="mod-hd">
      <h2>分享图</h2>
      <button class="mod-x" data-close aria-label="关闭">✕</button>
    </div>
    <div class="mod-body">
      <div class="set-row">
        <div class="set-label">比例</div>
        <div class="ratio-grid" data-ratios></div>
      </div>
      <div class="set-row">
        <div class="set-label">清晰度</div>
        <div class="ratio-grid" data-scales></div>
      </div>
      <div class="set-row">
        <div class="set-label">内容</div>
        <label class="wm-row">
          <input type="checkbox" data-shapes />
          <span class="wm-track"><span class="wm-knob"></span></span>
          <span class="wm-text">前面放和弦指法图</span>
        </label>
        <label class="wm-row">
          <input type="checkbox" data-shadow />
          <span class="wm-track"><span class="wm-knob"></span></span>
          <span class="wm-text">四周留边 + 阴影</span>
        </label>
      </div>
      <div class="shot-tip" data-tip></div>
      <div class="shot-frame"><img data-shot-prev alt="分享图预览" /></div>
    </div>
    <div class="mod-foot">
      <span class="mod-note" data-note>正在排版…</span>
      <button class="btn primary" data-go disabled>导出 PNG</button>
    </div>
  </div>`;

  const q = <T extends HTMLElement>(sel: string) => el.querySelector<T>(sel)!;
  const ratiosEl = q<HTMLElement>("[data-ratios]");
  const scalesEl = q<HTMLElement>("[data-scales]");
  const shapesInput = q<HTMLInputElement>("[data-shapes]");
  const shadowInput = q<HTMLInputElement>("[data-shadow]");
  const prevEl = q<HTMLImageElement>("[data-shot-prev]");
  const tipEl = q<HTMLElement>("[data-tip]");
  const noteEl = q<HTMLElement>("[data-note]");
  const goBtn = q<HTMLButtonElement>("[data-go]");

  // 记住上次选的比例；旧版本存过 4:3 / 1:1，那些 id 已经不存在，
  // find 会返回 undefined，自动回落到 SHOT_SIZES[0]（3:4）
  let ratio: ShotSize =
    SHOT_SIZES.find((s) => s.id === localStorage.getItem(RATIO_KEY)) ?? SHOT_SIZES[0]!;

  // 清晰度同理。旧版本没有这个键 → 默认超清（用户要的就是最高清）
  const savedScale = Number(localStorage.getItem(SCALE_KEY));
  let quality: ShotScale =
    SHOT_SCALES.find((s) => s.id === localStorage.getItem(SCALE_KEY)) ??
    SHOT_SCALES.find((s) => s.scale === savedScale) ??
    DEFAULT_SCALE;

  // 和弦指法图默认带上：谱面上一堆和弦却没有指法，对新手等于没给
  let withShapes = localStorage.getItem(SHAPES_KEY) !== "0";
  shapesInput.checked = withShapes;
  shapesInput.onchange = () => {
    withShapes = shapesInput.checked;
    localStorage.setItem(SHAPES_KEY, withShapes ? "1" : "0");
    void build();
  };

  // 四周留边 + 卡片阴影：默认开。发朋友圈时"一张纸"比"一块白底"更像成品；
  // 有人要纯色铺满（做视频底图、二次排版）就关掉，版式会跟着放宽。
  let withShadow = localStorage.getItem(SHADOW_KEY) !== "0";
  shadowInput.checked = withShadow;
  shadowInput.onchange = () => {
    withShadow = shadowInput.checked;
    localStorage.setItem(SHADOW_KEY, withShadow ? "1" : "0");
    void build();
  };

  let plan: ShotPlan | null = null;
  let token = 0;

  for (const s of SHOT_SIZES) {
    const b = document.createElement("button");
    b.className = "ratio-chip";
    b.dataset.ratio = s.id;
    b.innerHTML = `<b>${s.label}</b><em>${s.w}×${s.h}</em>`;
    b.onclick = () => {
      ratio = s;
      localStorage.setItem(RATIO_KEY, s.id);
      paintChips();
      void build();
    };
    ratiosEl.appendChild(b);
  }

  for (const s of SHOT_SCALES) {
    const b = document.createElement("button");
    b.className = "ratio-chip";
    b.dataset.scale = s.id;
    b.onclick = () => {
      quality = s;
      localStorage.setItem(SCALE_KEY, s.id);
      // 换倍率不动排版，不用重排；只刷新标签和像素数
      paintChips();
      paintNote();
    };
    scalesEl.appendChild(b);
  }

  function paintChips() {
    for (const b of ratiosEl.querySelectorAll<HTMLElement>("[data-ratio]")) {
      b.classList.toggle("on", b.dataset.ratio === ratio.id);
    }
    for (const b of scalesEl.querySelectorAll<HTMLElement>("[data-scale]")) {
      const s = SHOT_SCALES.find((x) => x.id === b.dataset.scale)!;
      b.classList.toggle("on", s.id === quality.id);
      b.innerHTML = `<b>${s.label}</b><em>${pxw(s)}×${pxh(s)}</em>`;
    }
    tipEl.textContent =
      quality.id === "std"
        ? "标准清晰度只有 1080 宽，传到 4K 屏或投屏上看会发虚。"
        : quality.id === "ultra"
          ? "按 3 倍像素导出（比 1080 多 9 倍采样点），放大看字边也不糊；体积约 2–6MB/张。"
          : "2 倍像素，清晰度和体积的折中。";
    paintNote();
  }

  function pxw(s: ShotScale) {
    return Math.round(ratio.w * s.scale);
  }
  function pxh(s: ShotScale) {
    return Math.round(ratio.h * s.scale);
  }

  function paintNote() {
    if (!plan) return;
    noteEl.textContent = `共 ${plan.count} 张 · ${pxw(quality)}×${pxh(quality)}`;
  }

  async function build() {
    const src = hooks.source();
    const my = ++token;
    if (!src) return;

    goBtn.disabled = true;
    noteEl.textContent = "正在排版…";
    prevEl.removeAttribute("src");
    plan = null;

    const next = await planShot(
      src.song,
      {
        w: ratio.w,
        h: ratio.h,
        // 字号同时受宽和高约束：9:16 页面很高，只按宽度定字号会让一页塞十几行，
        // 字反而显小，所以按较短边算
        lyricSize: Math.round(Math.min(ratio.w * 0.031, ratio.h * 0.03)),
        render: src.render,
        title: src.title,
        meta: src.meta,
        watermark: src.watermark,
        shapes: withShapes,
        shadow: withShadow,
      },
      quality.scale,
    );
    if (my !== token) return; // 期间又换了比例

    if (!next) {
      noteEl.textContent = "这首谱还没有内容";
      return;
    }

    plan = next;
    // 预览用低倍率，导出时才按选定倍率逐页重画
    prevEl.src = next.draw(0, PREVIEW_SCALE).toDataURL("image/png");
    paintNote();
    goBtn.disabled = false;
  }

  function download(base64: string, name: string) {
    const a = document.createElement("a");
    a.href = `data:image/png;base64,${base64}`;
    a.download = name;
    a.click();
  }

  async function exportAll() {
    const src = hooks.source();
    const p = plan;
    if (!src || !p) return;
    goBtn.disabled = true;

    const name = (src.title || "未命名").replace(/[\\/:*?"<>|]/g, "_");
    const internals = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: Function } })
      .__TAURI_INTERNALS__;
    const multi = p.count > 1;
    const scale = quality.scale;
    let saved = 0;

    for (let i = 0; i < p.count; i += 1) {
      noteEl.textContent = `正在导出第 ${i + 1}/${p.count} 张…`;
      // 一页画完立刻转字符串、写盘、丢掉画布。3 倍 9:16 单页约 75MB 位图，
      // 全留在数组里八张就把 WebView 撑爆了。
      const b64 = canvasToBase64(p.draw(i, scale));
      const file = multi ? `${name}-${i + 1}.png` : `${name}.png`;
      if (typeof internals?.invoke === "function") {
        await internals.invoke("save_image", { name, index: multi ? i + 1 : 0, base64: b64 });
      } else {
        download(b64, file);
      }
      saved += 1;
      // 让出一帧，进度字才刷得出来
      await new Promise((r) => setTimeout(r, 0));
    }

    noteEl.textContent = `已导出 ${saved} 张 · ${pxw(quality)}×${pxh(quality)}`;
    goBtn.disabled = false;
    hooks.toast(
      typeof internals?.invoke === "function"
        ? `已导出 ${saved} 张到 图片 文件夹`
        : `已导出 ${saved} 张图片`,
    );
  }

  goBtn.onclick = () => void exportAll();
  for (const c of el.querySelectorAll<HTMLElement>("[data-close]")) {
    c.onclick = () => {
      el.hidden = true;
    };
  }
  // Esc 关闭。挂在 window 上而不是面板本身：面板打开后焦点未必在里面
  // （比如刚点过工具栏），绑在元素上就收不到按键，这在真机上踩过。
  window.addEventListener(
    "keydown",
    (ev) => {
      if (ev.key === "Escape" && !el.hidden) {
        ev.stopPropagation();
        ev.preventDefault();
        el.hidden = true;
      }
    },
    true,
  );

  document.body.appendChild(el);
  paintChips();

  return {
    open() {
      el.hidden = false;
      void build();
    },
    refresh() {
      if (!el.hidden) void build();
    },
  };
}
