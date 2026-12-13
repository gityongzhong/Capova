// 设置面板：主题 / 字号 / 界面字体 / 歌词字体
// 偏好落 localStorage（见 store.ts 的 PREFS_KEY），字体栈一并存，
// 好让 index.html 里那段预执行脚本能在首帧之前把主题和字体铺上，避免闪屏。

import { savePrefs, type Prefs } from "../store";
import { isDesktop, listSystemFonts } from "../library";

export type ThemeId = "apple" | "dark" | "light" | "paper";

interface ThemeOpt {
  id: ThemeId;
  name: string;
  hint: string;
}

// 深 → 浅 → 纸 → 晴蓝：按明度从暗到亮排，晴蓝放最后当"招牌"
const THEMES: ThemeOpt[] = [
  { id: "dark", name: "深色", hint: "暗环境练琴不刺眼" },
  { id: "light", name: "浅色", hint: "白天、亮环境" },
  { id: "paper", name: "纸色", hint: "米黄纸感，像印出来的谱" },
  { id: "apple", name: "晴蓝", hint: "浅灰白 + 晴空蓝" },
];

export interface FontOpt {
  id: string;
  name: string;
  stack: string;
  /** 用来探测本机是否装了这套字体；空数组表示总是可用 */
  probe: string[];
}

// --- 界面字体 ----------------------------------------------------------------
// 桌面版从后端拿全本机字体清单（list_system_fonts）；浏览器里拿不到，
// 退回下面这几款常用的，装了才显示。

interface UiFontItem {
  /** "system" 或 CSS 族名 */
  id: string;
  name: string;
  family: string;
  aliases: string[];
  stack: string;
}

const SYSTEM_UI: UiFontItem = {
  id: "system",
  name: "系统默认",
  family: "",
  aliases: [],
  stack: `-apple-system, "Segoe UI", "Microsoft YaHei", system-ui, sans-serif`,
};

// 选了系统里任意一款字体后，兜底串保证缺字也不至于开天窗
const uiStackFor = (family: string): string =>
  `"${family}", "Microsoft YaHei", -apple-system, "Segoe UI", system-ui, sans-serif`;

const UI_FALLBACK: { name: string; family: string }[] = [
  { name: "微软雅黑", family: "Microsoft YaHei" },
  { name: "等线", family: "DengXian" },
  { name: "宋体", family: "SimSun" },
];

// 老版本偏好里 ui 存的是固定选项的 id，迁到族名
const LEGACY_UI: Record<string, string> = {
  songti: "SimSun",
  yahei: "Microsoft YaHei",
  dengxian: "DengXian",
};

// 扫系统字体要几百毫秒，模块一加载就先跑着，用户点开设置时基本已经回来了
const SYSTEM_FONTS_LIST: Promise<[string, string, string[]][]> = isDesktop()
  ? listSystemFonts().catch(() => [])
  : Promise.resolve([]);

const LY_FONTS: FontOpt[] = [
  {
    id: "songti",
    name: "宋体",
    stack: `"Source Han Serif SC", "Noto Serif SC", Georgia, "Songti SC", "SimSun", serif`,
    probe: [],
  },
  // 明朝体：老铅字味的宋体，字面比宋体细，排歌词比黑体耐看
  {
    id: "huiwen",
    name: "汇文明朝体",
    stack: `"汇文明朝体", "Huiwen-mincho", "Songti SC", "SimSun", serif`,
    probe: ["汇文明朝体", "Huiwen-mincho", "汇文明朝体 Light"],
  },
  {
    id: "kai",
    name: "楷体",
    stack: `"KaiTi", "楷体", "Kaiti SC", "STKaiti", serif`,
    probe: ["KaiTi", "Kaiti SC", "STKaiti"],
  },
  {
    id: "fangsong",
    name: "仿宋",
    stack: `"FangSong", "仿宋", "STFangsong", serif`,
    probe: ["FangSong", "STFangsong"],
  },
  {
    id: "heiti",
    name: "黑体",
    stack: `"SimHei", "黑体", "Heiti SC", "Microsoft YaHei", sans-serif`,
    probe: ["SimHei", "Heiti SC"],
  },
  {
    id: "yahei",
    name: "雅黑",
    stack: `"Microsoft YaHei", "微软雅黑", "PingFang SC", sans-serif`,
    probe: ["Microsoft YaHei"],
  },
  // 手写三类：行楷最像手写但连笔多、字面小；舒体圆头好读；霞鹜文楷是开源楷，
  // 换台机器没装也能靠内嵌/安装补上，所以排在最后并注明
  {
    id: "xingkai",
    name: "华文行楷",
    stack: `"STXingkai", "华文行楷", "KaiTi", "楷体", serif`,
    probe: ["STXingkai", "华文行楷"],
  },
  {
    id: "shuti",
    name: "方正舒体",
    stack: `"方正舒体", "FZShuTi", "KaiTi", "楷体", serif`,
    probe: ["方正舒体", "FZShuTi"],
  },
  {
    id: "wenkai",
    name: "霞鹜文楷",
    stack: `"LXGW WenKai", "霞鹜文楷", "KaiTi", "楷体", serif`,
    probe: ["LXGW WenKai", "霞鹜文楷"],
  },
];

export const DEFAULT_PREFS: Prefs = {
  theme: "apple",
  ui: "system",
  ly: "songti",
  uiStack: SYSTEM_UI.stack,
  lyStack: LY_FONTS[0]!.stack,
  fontSize: 16,
  watermark: true,
};

export const FONT_SIZE_MIN = 12;
export const FONT_SIZE_MAX = 30;

/** 把偏好写到根元素上：主题走 data-theme，字体走 CSS 变量 */
export function applyPrefs(p: Prefs) {
  const root = document.documentElement;
  root.dataset.theme = p.theme;
  root.style.setProperty("--sans", p.uiStack);
  root.style.setProperty("--serif", p.lyStack);
  root.style.colorScheme = p.theme === "dark" ? "dark" : "light";
  // 桌面上顺手把原生标题栏也刷成同色系（按钮位置/样式仍是 Windows 的）
  const internals = (window as unknown as { __TAURI_INTERNALS__?: { invoke?: Function } })
    .__TAURI_INTERNALS__;
  try {
    internals?.invoke?.("set_window_theme", { dark: p.theme === "dark" });
  } catch {
    /* 浏览器里没有这个命令 */
  }
}

// 字体是否装了：拿同一段中英混排，在「该字体 + 三种兜底」下量宽度，
// 与纯兜底的宽度不同就说明字体真生效了。比查注册表可靠，也不用后端。
let probeCtx: CanvasRenderingContext2D | null | undefined;
function hasFamily(families: string[]): boolean {
  if (!families.length) return true;
  if (probeCtx === undefined) probeCtx = document.createElement("canvas").getContext("2d");
  const ctx = probeCtx;
  if (!ctx) return true;

  const text = "晚风轻拂过月光 Abc123";
  for (const family of families) {
    for (const base of ["monospace", "serif", "sans-serif"]) {
      ctx.font = `20px ${base}`;
      const w0 = ctx.measureText(text).width;
      ctx.font = `20px "${family}", ${base}`;
      const w1 = ctx.measureText(text).width;
      if (Math.abs(w1 - w0) > 0.5) return true;
    }
  }
  return false;
}

export interface SettingsHandle {
  el: HTMLElement;
  open(): void;
  close(): void;
  isOpen(): boolean;
  /** 外部改了字号（工具栏 A±）后，把滑杆和数字同步过来 */
  sync(): void;
}

interface Hooks {
  prefs: Prefs;
  onChange: (next: Prefs) => void;
}

export function createSettings(hooks: Hooks): SettingsHandle {
  const prefs = hooks.prefs;

  // 老版本界面字体存的是固定选项 id，迁成族名，行高亮才能对上
  const legacy = LEGACY_UI[prefs.ui];
  if (legacy) {
    prefs.ui = legacy;
    prefs.uiStack = uiStackFor(legacy);
    savePrefs(prefs);
  }

  const el = document.createElement("div");
  el.className = "modal";
  el.hidden = true;
  el.innerHTML = `
  <div class="mod-mask" data-set-close></div>
  <div class="mod-box" role="dialog" aria-modal="true" aria-label="设置">
    <div class="mod-hd">
      <h2>设置</h2>
      <button class="mod-x" data-set-close aria-label="关闭">✕</button>
    </div>
    <div class="mod-body">
      <div class="set-row">
        <div class="set-label">主题</div>
        <div class="theme-grid" data-themes></div>
      </div>
      <div class="set-row">
        <div class="set-label">字号<b class="set-val" data-val></b></div>
        <div class="set-slider">
          <button class="btn mini" data-step="-1" aria-label="减小字号">A−</button>
          <input class="set-range" type="range" data-range
                 min="${FONT_SIZE_MIN}" max="${FONT_SIZE_MAX}" step="1" />
          <button class="btn mini" data-step="1" aria-label="增大字号">A+</button>
        </div>
        <div class="set-preview" data-prev><span class="ck"><span class="cd">Am</span><span class="ly">晚风轻拂过你的发梢</span></span></div>
      </div>
      <div class="set-row">
        <div class="set-label">界面字体<b data-ui-count></b></div>
        <input class="font-search" data-ui-search type="text" placeholder="搜索字体名，如：楷 / Noto / YaHei" />
        <div class="font-list ui-list" data-ui></div>
      </div>
      <div class="set-row">
        <div class="set-label">歌词字体</div>
        <div class="font-list" data-ly></div>
      </div>
      <div class="set-row">
        <div class="set-label">分享图署名</div>
        <label class="wm-row">
          <input type="checkbox" data-wm />
          <span class="wm-track"><span class="wm-knob"></span></span>
          <span class="wm-text">图片左下角显示图标与 Capova</span>
        </label>
      </div>
    </div>
    <div class="mod-foot">
      <button class="btn" data-reset>恢复默认</button>
      <span class="mod-note">设置存在本机，随「数据」文件夹一起走</span>
    </div>
  </div>`;

  const q = <T extends HTMLElement>(sel: string) => el.querySelector<T>(sel)!;
  const themesEl = q<HTMLElement>("[data-themes]");
  const lyEl = q<HTMLElement>("[data-ly]");
  const uiEl = q<HTMLElement>("[data-ui]");
  const uiSearch = q<HTMLInputElement>("[data-ui-search]");
  const uiCount = q<HTMLElement>("[data-ui-count]");
  const range = q<HTMLInputElement>("[data-range]");
  const valEl = q<HTMLElement>("[data-val]");
  const prevEl = q<HTMLElement>("[data-prev]");
  const wmChk = q<HTMLInputElement>("[data-wm]");

  // 主题卡
  for (const t of THEMES) {
    const b = document.createElement("button");
    b.className = "theme-card";
    b.dataset.pick = t.id;
    b.innerHTML = `<i class="sw sw-${t.id}"></i><span>${t.name}</span><em>${t.hint}</em>`;
    b.onclick = () => {
      if (prefs.theme === t.id) return;
      prefs.theme = t.id;
      commit();
    };
    themesEl.appendChild(b);
  }

  // 界面字体：系统清单是异步来的，先渲染"系统默认"占位，清单到了再补全量
  let uiFonts: UiFontItem[] = [SYSTEM_UI];

  function renderUiFonts() {
    const rows = uiFonts.map((f) => {
      const row = document.createElement("button");
      row.className = "font-row";
      row.dataset.font = f.id;
      row.dataset.search = [f.name, f.family, ...f.aliases].join(" ").toLowerCase();

      const name = document.createElement("b");
      name.textContent = f.name;
      const sample = document.createElement("span");
      sample.textContent = f.family ? "晚风 Aa" : "跟随系统界面字体";
      // 名字用界面默认字体，保证可读（有些字体只有符号，名字会用自己渲染成乱码）；
      // 字体栈里有引号，写进 style 属性会被截断 —— 必须走 JS 属性
      sample.style.fontFamily = f.stack;
      row.append(name, sample);

      row.onclick = () => {
        if (prefs.ui === f.id) return;
        prefs.ui = f.id;
        prefs.uiStack = f.stack;
        commit();
      };
      return row;
    });
    uiEl.replaceChildren(...rows);
    const n = uiFonts.length - 1;
    uiCount.textContent = n > 0 ? `${n} 款` : "";
    filterUi();
    paint();
  }

  function filterUi() {
    const kw = uiSearch.value.trim().toLowerCase();
    for (const row of Array.from(uiEl.children) as HTMLElement[]) {
      row.hidden = !!kw && !(row.dataset.search || "").includes(kw);
    }
  }
  uiSearch.oninput = filterUi;

  void (async () => {
    const extra: UiFontItem[] = [];
    if (isDesktop()) {
      try {
        for (const [family, name, aliases] of await SYSTEM_FONTS_LIST) {
          extra.push({ id: family, name, family, aliases, stack: uiStackFor(family) });
        }
      } catch {
        /* 后端拿不到清单就走兜底 */
      }
    }
    if (!extra.length) {
      // 浏览器（开发/自动化）拿不到系统清单：退回固定几款，装了才显示
      for (const f of UI_FALLBACK) {
        if (hasFamily([f.family])) {
          extra.push({ id: f.family, name: f.name, family: f.family, aliases: [], stack: uiStackFor(f.family) });
        }
      }
    }
    uiFonts = [SYSTEM_UI, ...extra];
    renderUiFonts();
  })();

  // 歌词字体：每行用自己的字体渲染样本，选之前就知道长什么样
  for (const f of LY_FONTS) {
    const usable = hasFamily(f.probe);
    const row = document.createElement("button");
    row.className = "font-row";
    row.dataset.font = f.id;
    if (!usable) row.classList.add("off");

    const name = document.createElement("b");
    name.textContent = f.name;
    const sample = document.createElement("span");
    sample.textContent = "晚风轻拂过你的发梢";
    const mark = document.createElement("em");
    if (!usable) {
      mark.className = "no";
      mark.textContent = "未安装";
    }
    // 字体栈里带引号，写进 style 属性会被引号截断 —— 必须走 JS 属性
    name.style.fontFamily = f.stack;
    sample.style.fontFamily = f.stack;
    row.append(name, sample, mark);

    row.onclick = () => {
      if (!usable) return;
      prefs.ly = f.id;
      prefs.lyStack = f.stack;
      commit();
    };
    lyEl.appendChild(row);
  }

  range.oninput = () => setSize(Number(range.value));
  el.querySelectorAll<HTMLElement>("[data-step]").forEach((b) => {
    b.onclick = () => setSize(prefs.fontSize + Number(b.dataset.step));
  });

  wmChk.onchange = () => {
    prefs.watermark = wmChk.checked;
    commit();
  };

  q<HTMLElement>("[data-reset]").onclick = () => {
    Object.assign(prefs, DEFAULT_PREFS);
    commit();
  };

  el.querySelectorAll<HTMLElement>("[data-set-close]").forEach((b) => {
    b.onclick = () => close();
  });

  function setSize(n: number) {
    const v = Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(n)));
    if (v === prefs.fontSize) {
      paint();
      return;
    }
    prefs.fontSize = v;
    commit();
  }

  function commit() {
    applyPrefs(prefs);
    savePrefs(prefs);
    paint();
    hooks.onChange(prefs);
  }

  // 只重画面板内部状态，不动 DOM 结构
  function paint() {
    for (const b of themesEl.children) {
      b.classList.toggle("on", (b as HTMLElement).dataset.pick === prefs.theme);
    }
    for (const r of uiEl.children) {
      r.classList.toggle("on", (r as HTMLElement).dataset.font === prefs.ui);
    }
    for (const r of lyEl.children) {
      r.classList.toggle("on", (r as HTMLElement).dataset.font === prefs.ly);
    }
    range.value = String(prefs.fontSize);
    valEl.textContent = `${prefs.fontSize} px`;
    prevEl.style.setProperty("--ly", `${prefs.fontSize}px`);
    // 老版本存的偏好里没有这个字段，读出来是 undefined —— 按默认的"开"处理
    wmChk.checked = prefs.watermark !== false;
  }

  function open() {
    paint();
    el.hidden = false;
    q<HTMLElement>(".mod-x").focus();
  }

  function close() {
    if (el.hidden) return;
    el.hidden = true;
  }

  // Esc 关闭。捕获阶段拦下，避免和「Esc 退出演出」抢同一个键
  window.addEventListener(
    "keydown",
    (ev) => {
      if (ev.key === "Escape" && !el.hidden) {
        ev.stopPropagation();
        ev.preventDefault();
        close();
      }
    },
    true,
  );

  paint();

  return {
    el,
    open,
    close,
    isOpen: () => !el.hidden,
    sync: () => paint(),
  };
}
