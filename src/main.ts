import "./styles.css";
import { keyPrefersFlats, keyRootPc, transposeChordName, transposeKeyName } from "./core/chord";
import { parseSong, type Song, type SongMeta } from "./core/chordpro";
import { collectChords, lookupShape, shapeSvg } from "./core/shape";
import { renderSong } from "./core/render";
import { Metronome } from "./core/metronome";
import { SAMPLE_SOURCES } from "./data/songs";
import {
  loadDocs,
  loadPrefs,
  persistDocs,
  rawDocs,
  savePrefs,
  uid,
  type Prefs,
} from "./store";
import {
  backupLegacy,
  createFolder,
  decodeBytes,
  importSong,
  isDesktop,
  listFolders,
  loadLibrary,
  moveSong,
  openLibrary,
  renameFolder,
  saveSongFile,
  trashFolder,
  trashSong,
  type FileSong,
} from "./library";
import { createEditor, editorPreviewHost, type EditorHandle } from "./ui/editor";
import { mountScoreEdit, type ScoreEditHandle } from "./ui/score-edit";
import { closeMenu, openMenu, type MenuItem } from "./ui/menu";
import { wireSongDrag } from "./ui/dnd";
import { createShare } from "./ui/share";
import {
  ancestorsOf,
  buildTree,
  loadCollapsed,
  renderSongs,
  renderTree,
  saveCollapsed,
} from "./ui/tree";
import {
  applyPrefs,
  createSettings,
  DEFAULT_PREFS,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
} from "./ui/settings";

interface Entry {
  /** 文件模式：相对「曲谱/」的路径；浏览器模式：随机 id */
  id: string;
  source: string;
  song: Song;
  /** 磁盘修改时间，用来发现「外部改过这个文件」 */
  mtime: number;
  /** 有未落盘的改动 */
  dirty: boolean;
  /** 给当前文件起名用的标题：和文件名对得上才允许跟着标题改名 */
  fileTitle: string;
}

// 库在 boot() 里异步灌进来：桌面版要先读文件、必要时先搬家。
const entries: Entry[] = [];
let fileMode = false;
// 折叠的文件夹路径（树本身每次现算，只有这个要记）
const treeCollapsed = loadCollapsed();
// 整库的目录（含空目录）。桌面版从磁盘列，浏览器版存在 localStorage —— 不然刚建好的
// 空文件夹没有曲谱可挂，刷新一次就消失了。
let folders: string[] = [];
const FOLDERS_KEY = "tabdesk.folders.v1";

function readLocalFolders(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(FOLDERS_KEY) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((p): p is string => typeof p === "string") : [];
  } catch {
    return [];
  }
}

function writeLocalFolders(list: string[]): void {
  try {
    localStorage.setItem(FOLDERS_KEY, JSON.stringify(list));
  } catch {
    /* 存不下就算了，本次会话里还在 */
  }
}

function mkEntry(f: FileSong, fallback = "未命名"): Entry {
  const song = parseSong(f.source, fallback);
  return {
    id: f.id,
    source: f.source,
    song,
    mtime: f.mtime,
    dirty: false,
    fileTitle: song.meta.title || fallback,
  };
}

const collator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });
function sortEntries() {
  entries.sort(
    (a, b) =>
      collator.compare(a.song.meta.title || "未命名", b.song.meta.title || "未命名") ||
      a.id.localeCompare(b.id),
  );
}

// 外观偏好在建 DOM 之前就铺上：主题是 data-theme 属性，字体是 CSS 变量，
// 顺序错了会看到一次深色→浅色的跳变。
const prefs: Prefs = { ...DEFAULT_PREFS, ...loadPrefs() };
applyPrefs(prefs);

const state = {
  activeId: "",
  offset: 0,
  fontSize: prefs.fontSize,
  twoCol: true,
  degree: false,
  query: "",
  scrollRate: 14,
  scrolling: false,
  editing: false,
  shapesOpen: localStorage.getItem("tabdesk.shapes") !== "0",
};

const app = document.querySelector<HTMLDivElement>("#app")!;
app.innerHTML = `
<div class="topbar">
  <label class="search">
    <svg class="search-ico" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <circle cx="5" cy="5" r="3.4" fill="none" stroke="currentColor" stroke-width="1.3" />
      <path d="M7.7 7.7 11 11" stroke="currentColor" stroke-width="1.3" stroke-linecap="round" />
    </svg>
    <input id="q" placeholder="搜索曲谱 · 标题 / 歌手 / 词曲 / 标签" />
  </label>
  <button class="btn icon" id="newBtn" title="新建曲谱" aria-label="新建曲谱">
    <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
      <path d="M12 5.6v12.8M5.6 12h12.8" />
    </svg>
  </button>
  <div class="imp">
    <button class="btn icon" id="importBtn" title="导入曲谱" aria-label="导入曲谱" aria-haspopup="menu" aria-expanded="false">
      <svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
        <path d="M12 4.3v9.4" />
        <path d="m8.4 10.3 3.6 3.6 3.6-3.6" />
        <path d="M5 15.7v2.1a1.7 1.7 0 0 0 1.7 1.7h10.6a1.7 1.7 0 0 0 1.7-1.7v-2.1" />
      </svg>
    </button>
    <div class="imp-menu" id="impMenu" role="menu" hidden>
      <button type="button" role="menuitem" data-imp="files">导入文件<i>单份或多份 · .chordpro / .txt</i></button>
      <button type="button" role="menuitem" data-imp="dir">导入文件夹<i>整个目录递归，保留子目录</i></button>
    </div>
  </div>
  <input type="file" id="fileInput" accept=".chordpro,.pro,.cho,.txt,.crd" multiple hidden />
  <input type="file" id="dirInput" webkitdirectory multiple hidden />
</div>
<div class="body">
  <aside class="side">
    <div class="side-label">曲谱库</div>
    <div class="list" id="list"></div>
    <div class="side-foot"><span id="count"></span><button id="folderBtn" class="icon" title="打开 曲谱 文件夹" aria-label="曲谱文件夹"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.8 7.4a1.9 1.9 0 0 1 1.9-1.9h3.4l1.7 2.1h7.5a1.9 1.9 0 0 1 1.9 1.9v7.6a1.9 1.9 0 0 1-1.9 1.9H5.7a1.9 1.9 0 0 1-1.9-1.9z" /></svg></button><button id="setBtn" class="icon" title="设置 · Ctrl+," aria-label="设置"><svg class="ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><path d="M4 9h9.4M17.6 9H20M4 15h5.2M13.4 15H20" /><circle cx="15.4" cy="9" r="1.9" /><circle cx="10.8" cy="15" r="1.9" /></svg></button></div>
  </aside>
  <main class="main">
    <header class="head">
      <div class="head-title">
        <div class="title-line"><h1 id="title"></h1><p id="sub"></p></div>
        <p class="credits" id="credits"></p>
        <div class="meta-edit">
          <input id="edTitle" placeholder="曲名" spellcheck="false" />
          <input id="edArtist" placeholder="歌手" spellcheck="false" />
          <label class="mf"><i>作词</i><input id="edLyricist" spellcheck="false" /></label>
          <label class="mf"><i>作曲</i><input id="edComposer" spellcheck="false" /></label>
          <label class="mf"><i>制谱</i><input id="edBy" spellcheck="false" /></label>
          <label class="mf mf-num" title="变调夹夹在第几品，不夹就留空"><i>变调夹</i><input id="edCapo" inputmode="numeric" placeholder="0" spellcheck="false" /></label>
        </div>
      </div>
      <div class="tools" id="viewTools">
        <div class="seg">
          <button data-act="tr-down" title="降半音">−</button>
          <span class="offset" id="offset">+0</span>
          <button data-act="tr-up" title="升半音">＋</button>
        </div>
        <div class="seg">
          <button data-act="fs-down" title="缩小歌词">A−</button>
          <button data-act="fs-up" title="放大歌词">A+</button>
        </div>
        <button class="btn" id="colsBtn" data-act="cols">双栏</button>
        <span class="sep"></span>
        <button class="btn" data-act="shot">分享图</button>
        <button class="btn" data-act="edit">编辑</button>
        <button class="btn primary" data-act="perf">演出</button>
      </div>
      <div class="tools" id="editTools">
        <button class="btn danger" data-act="del">删除</button>
        <button class="btn primary" data-act="done">完成</button>
      </div>
    </header>
    <div class="chips" id="chips"></div>
    <div class="shapes" id="shapes"></div>
    <div class="score-wrap" id="wrap"><div class="score" id="score"></div></div>
    <div class="practice">
      <button class="play" id="play" title="节拍器"><i></i></button>
      <input class="bpm" id="bpm" type="number" min="30" max="240" value="72" />
      <span class="unit">BPM</span>
      <div class="beats" id="beats"></div>
      <span class="unit" id="meter">4/4</span>
      <span class="sep"></span>
      <button class="btn mini" id="scrollBtn">滚屏</button>
      <input type="range" id="scrollRate" min="0" max="60" value="14" class="range" />
      <span class="hint">空格 翻页 · F11 演出</span>
    </div>
  </main>
</div>
<div class="perf-exit" id="perfExit">退出演出<span>Esc</span></div>
<div class="toast" id="toast"></div>
`;

const $ = <T extends HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

const listEl = $("#list");
const countEl = $("#count");
const titleEl = $("#title");
const subEl = $("#sub");
const creditsEl = $("#credits");
const chipsEl = $("#chips");
const shapesEl = $("#shapes");
const scoreEl = $("#score");
const wrapEl = $("#wrap");
const offsetEl = $("#offset");
const colsBtn = $("#colsBtn");
const bpmEl = $<HTMLInputElement>("#bpm");
const beatsEl = $("#beats");
const meterEl = $("#meter");
const scrollBtn = $("#scrollBtn");
const scrollRateEl = $<HTMLInputElement>("#scrollRate");
const playBtn = $("#play");
const mainEl = document.querySelector<HTMLElement>(".main")!;
const toastEl = $("#toast");
const edTitleEl = $<HTMLInputElement>("#edTitle");
const edArtistEl = $<HTMLInputElement>("#edArtist");
const edLyricistEl = $<HTMLInputElement>("#edLyricist");
const edComposerEl = $<HTMLInputElement>("#edComposer");
const edCapoEl = $<HTMLInputElement>("#edCapo");
const edByEl = $<HTMLInputElement>("#edBy");

const metro = new Metronome();

// --- 提示 -------------------------------------------------------------------
let toastTimer = 0;
function toast(text: string) {
  toastEl.textContent = text;
  toastEl.classList.add("on");
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toastEl.classList.remove("on"), 2200);
}

// --- 持久化 -----------------------------------------------------------------
// 文件模式：只写「脏」的那几首，一次一首；浏览器模式：整库 JSON 落 localStorage。
// 写盘是异步的，用一条链排队：并发触发（自动保存 + Ctrl+S）不会互相覆盖。
let saveTimer = 0;
let saved = true;
let saving = false;
let chain: Promise<boolean> = Promise.resolve(true);

function persist(): Promise<boolean> {
  if (!fileMode) {
    saved = persistDocs(entries.map((e) => ({ id: e.id, source: e.source })));
    return Promise.resolve(saved);
  }

  chain = chain.then(async () => {
    saving = true;
    let ok = true;
    let renamed = false;
    try {
      for (const e of entries.filter((x) => x.dirty)) {
        if (!entries.includes(e)) continue;
        const title = e.song.meta.title || "未命名";
        try {
          const id = await saveSongFile({
            id: e.id,
            content: e.source,
            title,
            fileTitle: e.fileTitle,
          });
          if (id !== e.id) {
            if (state.activeId === e.id) state.activeId = id;
            e.id = id;
            renamed = true;
          }
          e.fileTitle = title;
          e.dirty = false;
          e.mtime = Date.now();
        } catch {
          ok = false;
          break;
        }
      }
    } finally {
      saving = false;
    }
    // 改名后列表里那条按钮上的 id 已经作废，重画一次，免得点它打开空白
    if (renamed) renderList();
    saved = ok;
    return ok;
  });
  return chain;
}

function scheduleSave() {
  saved = false;
  editor?.setStatus("编辑中…");
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    void persist().then((ok) => editor?.setStatus(ok ? "已保存" : "保存失败"));
  }, 700);
}

function flushSave(): Promise<boolean> {
  window.clearTimeout(saveTimer);
  return persist().then((ok) => {
    editor?.setStatus(ok ? "已保存" : "保存失败");
    return ok;
  });
}

// --- 模式 -------------------------------------------------------------------
function isPerf(): boolean {
  return document.body.classList.contains("perf");
}

function setPerf(on: boolean) {
  document.body.classList.toggle("perf", on);
  render();
  if (on) wrapEl.scrollTop = 0;
}

function current(): Entry | undefined {
  return entries.find((e) => e.id === state.activeId);
}

function chip(text: string): HTMLElement {
  const el = document.createElement("span");
  el.className = "chip";
  el.textContent = text;
  return el;
}

function songName(e: Entry): string {
  return e.song.meta.title || "未命名";
}

function renderList() {
  // 列表要重画了，菜单里指着的行随时会消失，先收掉
  closeMenu();
  const q = state.query.trim().toLowerCase();

  // 搜索时打平：文件夹会把命中项藏在折叠里，找东西的时候层级只会碍事
  if (q) {
    const hit = entries.filter((e) => {
      const m = e.song.meta;
      // 作词/作曲/制谱也进搜索：想找「谁写的那首」比记歌名常见
      return [m.title, m.artist, m.lyricist, m.composer, m.transcriber, ...m.tags].some((f) =>
        (f ?? "").toLowerCase().includes(q),
      );
    });
    listEl.replaceChildren();
    renderSongs(listEl, hit, treeHooks(0));
    countEl.textContent = `${hit.length} / ${entries.length} 份`;
    return;
  }

  listEl.replaceChildren();
  renderTree(listEl, buildTree(entries, songName, folders), treeHooks(0));
  countEl.textContent = `${entries.length} 份曲谱`;
}

/** 刚建/刚移过的那一行滚进视野并闪两下——「未命名」混在一堆标题里，不标一下找不到 */
function revealRow(id: string) {
  const row = [...listEl.querySelectorAll<HTMLElement>(".song")].find((el) => el.dataset.id === id);
  flash(row);
}

/** 同上，文件夹行（新建文件夹按名字排序，可能根本不在你右键的那个位置） */
function revealFolder(path: string) {
  const row = [...listEl.querySelectorAll<HTMLElement>(".folder")].find((el) => el.dataset.path === path);
  flash(row);
}

function flash(row: HTMLElement | undefined) {
  if (!row) return;
  row.scrollIntoView({ block: "nearest" });
  row.classList.add("fresh");
  window.setTimeout(() => row.classList.remove("fresh"), 2400);
}

function treeHooks(_depth: number) {  return {
    label: songName,
    badge: (e: Entry) => e.song.meta.key ?? "—",
    isActive: (e: Entry) => e.id === state.activeId,
    onOpen: (e: Entry) => loadSong(e.id),
    collapsed: treeCollapsed,
    draggable: true,
    onToggle: (path: string) => {
      if (treeCollapsed.has(path)) treeCollapsed.delete(path);
      else treeCollapsed.add(path);
      saveCollapsed(treeCollapsed);
    },
  };
}

/** 当前曲谱所在的文件夹一律展开，否则选中项在折叠层里看不见 */
function expandFor(id: string) {
  let changed = false;
  for (const p of ancestorsOf(id)) {
    if (treeCollapsed.delete(p)) changed = true;
  }
  if (changed) saveCollapsed(treeCollapsed);
}

// --- 右键菜单：新建文件夹 / 删除 / 移动 ---------------------------------------
// 树上的行不带业务对象，只带 dataset（song 有 id，folder 有 path），
// 菜单从这里反查 ——— 列表每次重画，闭包留着旧对象反而容易点错。

const sideEl = document.querySelector<HTMLElement>(".side")!;

/** 整库的文件夹（显式的空目录 + 从曲谱路径推出来的），排好序给「移动到」用 */
function allFolders(): string[] {
  const set = new Set(folders);
  for (const e of entries) for (const p of ancestorsOf(e.id)) set.add(p);
  return [...set].sort((a, b) => collator.compare(a, b));
}

function folderOf(id: string): string {
  const cut = id.lastIndexOf("/");
  return cut < 0 ? "" : id.slice(0, cut);
}

function expandForPath(path: string) {
  const parts = path.split("/");
  let changed = false;
  parts.forEach((_, i) => {
    if (treeCollapsed.delete(parts.slice(0, i + 1).join("/"))) changed = true;
  });
  if (changed) saveCollapsed(treeCollapsed);
}

function songMenu(x: number, y: number, e: Entry) {
  const here = folderOf(e.id);
  const items: MenuItem[] = [
    { label: "打开", onPick: () => loadSong(e.id) },
    { label: "重命名…", hint: "F2", onPick: () => beginRename({ kind: "song", key: e.id, old: songName(e) }) },
    {
      label: "移动到…",
      hint: here ? here.split("/").pop() : "根目录",
      onPick: () => moveMenu(x, y, e),
    },
    { sep: true },
    { label: "移到回收站", danger: true, onPick: () => void trashEntry(e) },
  ];
  openMenu(x, y, items);
}

function moveMenu(x: number, y: number, e: Entry) {
  const here = folderOf(e.id);
  const items: MenuItem[] = [
    { label: "移动到", disabled: true },
    { label: "根目录", disabled: here === "", onPick: () => void moveEntry(e, "") },
  ];
  for (const f of allFolders()) {
    items.push({ label: f, disabled: f === here, onPick: () => void moveEntry(e, f) });
  }
  openMenu(x, y, items);
}

function folderMenu(x: number, y: number, path: string) {
  const name = path.split("/").pop() || path;
  const n = entries.filter((e) => e.id.startsWith(`${path}/`)).length;
  openMenu(x, y, [
    { label: "在此新建曲谱", onPick: () => void newSong(path) },
    { label: "新建子文件夹…", onPick: () => beginNewFolder(path) },
    { label: "重命名…", onPick: () => beginRename({ kind: "folder", key: path, old: name }) },
    { sep: true },
    {
      label: `删除文件夹「${name}」`,
      danger: true,
      hint: n ? `${n} 份曲谱一起进回收站` : "空文件夹",
      onPick: () => void trashFolderAt(path, name),
    },
  ]);
}

function blankMenu(x: number, y: number) {
  const items: MenuItem[] = [
    { label: "新建曲谱", onPick: () => void newSong() },
    { label: "新建文件夹…", onPick: () => beginNewFolder("") },
  ];
  if (isDesktop()) {
    items.push({ sep: true }, { label: "在资源管理器中打开", onPick: () => void openLibrary() });
  }
  openMenu(x, y, items);
}

sideEl.addEventListener("contextmenu", (ev) => {
  const t = ev.target as HTMLElement;
  // 正在输入名字，别在这里抢右键
  if (t.closest(".new-folder") || t.closest(".rename-row")) return;
  ev.preventDefault();
  closeMenu();

  const songEl = t.closest<HTMLElement>(".song");
  if (songEl) {
    const e = entries.find((x) => x.id === songEl.dataset.id);
    if (e) songMenu(ev.clientX, ev.clientY, e);
    return;
  }
  const folderEl = t.closest<HTMLElement>(".folder");
  if (folderEl) {
    folderMenu(ev.clientX, ev.clientY, folderEl.dataset.path ?? "");
    return;
  }
  blankMenu(ev.clientX, ev.clientY);
});

// --- 树里就地编辑：新建文件夹 / 重命名 ----------------------------------------
// 两者共用一套「长一行输入框」的做法：不弹对话框，不离开列表。
let folderRow: HTMLElement | null = null;

function endNewFolder() {
  const row = folderRow;
  // 先摘引用再删节点：remove() 会同步触发 input 的 blur，blur 里又调回这里，
  // 两趟都去删同一个节点，Chrome 会直接抛「节点已不在父节点里」
  folderRow = null;
  if (!row) return;
  const input = row.querySelector("input");
  if (input) input.onblur = null;
  row.remove();
}

/** 回车/取消的绑定：输入法组词时的回车是「选词」，不是「提交」。
 *  返回 commit 本身，调用方好把「点别处 = 确认」也接到同一条路上。 */
function wireInlineInput(
  input: HTMLInputElement,
  commit: (value: string) => void,
  cancel: () => void,
): (value: string) => void {
  // 输入法刚上屏那一下的时间戳：见下面的提交判断
  let landsAt = 0;
  input.onkeydown = (ev) => {
    // 输入法还在组词（候选框开着）时，这个回车/Esc 是给输入法的，不是给输入框的。
    // 不挡的话，打中文按回车「选词」会顺手把拼音阶段的 value（minyao）当文件夹名建出去
    // —— 用户以为自己建了「民谣」，列表里却只有个 minyao，或者干脆什么都没建。
    if (ev.isComposing || ev.keyCode === 229 || Date.now() - landsAt < 50) return;
    if (ev.key === "Enter") {
      ev.preventDefault();
      commit(input.value);
    } else if (ev.key === "Escape") {
      ev.preventDefault();
      cancel();
    }
  };
  // 有的输入法先派发 keydown(229)、再派发 compositionend，光看 isComposing 挡不住；
  // 记下上屏时刻，紧随其后的那个回车一律当「选词」，用户再按一次才提交。
  // 100ms 是重放回车（同一物理按键的补发）的时间尺度；真人的第二下按不到这么快。
  input.addEventListener("compositionend", () => {
    landsAt = Date.now();
  });
  return commit;
}

function inlineInput(placeholder: string, value = ""): HTMLInputElement {
  const input = document.createElement("input");
  input.className = "folder-input";
  input.placeholder = placeholder;
  input.spellcheck = false;
  if (value) input.value = value;
  return input;
}

/** 行内输入框旁边的「确定」：有的输入法会把回车整个吃掉（一直停在组词态），
 *  键盘走不通时得有个能点的按钮。pointerdown 不抢焦点 —— focus 一走 input 就 blur，
 *  确定就变成「点别处」了。 */
function confirmBtn(input: HTMLInputElement, commit: (v: string) => void): HTMLButtonElement {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "inline-ok";
  b.textContent = "确定";
  b.addEventListener("pointerdown", (ev) => ev.preventDefault());
  b.onclick = () => {
    // blur 提交（改名）可能已经先跑过一遍：行都摘了就别再提交一次
    if (input.isConnected) commit(input.value);
  };
  return b;
}

function beginNewFolder(parent: string) {
  endNewFolder();
  endRename();
  // 搜索态下列表是打平的，没有树可插
  const q = document.querySelector<HTMLInputElement>("#q");
  if (state.query) {
    state.query = "";
    if (q) q.value = "";
  }
  if (parent) expandForPath(parent);
  renderList();

  const host = parent
    ? ([...listEl.querySelectorAll<HTMLElement>(".kids")].find((k) => k.dataset.path === parent) ?? null)
    : listEl;
  if (!host) return;

  const row = document.createElement("div");
  row.className = "new-folder";
  row.style.setProperty("--d", String(parent ? parent.split("/").length : 0));
  const input = inlineInput("文件夹名");
  const commit = wireInlineInput(
    input,
    (v) => void commitNewFolder(parent, v),
    () => endNewFolder(),
  );
  row.append(input, confirmBtn(input, commit));
  host.prepend(row);
  folderRow = row;
  input.focus();
  // 点到别处就当放弃：留一个空输入框在树里会让人以为有东西没保存
  input.onblur = () => endNewFolder();
}

async function commitNewFolder(parent: string, raw: string) {
  const name = raw.trim();
  endNewFolder();
  if (!name) {
    // 静默关掉会让人以为「建了但没显示」，给一句话
    toast("文件夹名不能为空");
    return;
  }
  const rel = parent ? `${parent}/${name}` : name;

  if (fileMode) {
    try {
      const made = await createFolder(rel);
      await reloadLibrary();
      expandForPath(made);
      renderList();
      // 文件夹按名字排在列表里，可能落在你右键的位置上方——滚过去闪两下，
      // 不然「建完了」和「没反应」看起来一模一样
      revealFolder(made);
      toast("已新建文件夹");
    } catch {
      toast("新建失败，名字里可能有不能用的字符");
    }
    return;
  }

  // 浏览器/测试模式：没有磁盘，名字在后端那边可能被清洗过，这里只去重
  let target = rel;
  let n = 2;
  while (folders.includes(target)) {
    target = `${rel} (${n})`;
    n += 1;
  }
  folders.push(target);
  writeLocalFolders(folders);
  expandForPath(target);
  renderList();
  revealFolder(target);
  toast("已新建文件夹");
}

// --- 重命名：曲谱改标题（文件名跟着走）/ 文件夹改目录名 -------------------------

let renameRow: HTMLElement | null = null;
let renameAnchor: HTMLElement | null = null;

interface RenameTarget {
  kind: "song" | "folder";
  /** 曲谱的 id，或文件夹的相对路径 */
  key: string;
  old: string;
}

function endRename() {
  const row = renameRow;
  const anchor = renameAnchor;
  renameRow = null;
  renameAnchor = null;
  if (anchor) anchor.style.removeProperty("display");
  if (!row) return;
  const input = row.querySelector("input");
  if (input) input.onblur = null;
  row.remove();
}

function beginRename(t: RenameTarget) {
  endNewFolder();
  endRename();
  // 搜索态下列表是打平的，找不到父行也插不了输入框
  if (state.query) {
    state.query = "";
    const q = document.querySelector<HTMLInputElement>("#q");
    if (q) q.value = "";
  }
  // 折叠着的目录里没有行：先展开再画，否则下面找不到 anchor 直接放弃了
  if (t.kind === "folder") expandForPath(t.key);
  else expandFor(t.key);
  renderList();

  const sel = t.kind === "song" ? ".song" : ".folder";
  const anchor = [...listEl.querySelectorAll<HTMLElement>(sel)].find((el) =>
    t.kind === "song" ? el.dataset.id === t.key : el.dataset.path === t.key,
  );
  if (!anchor) return;

  const row = document.createElement("div");
  row.className = t.kind === "song" ? "rename-row song-line" : "rename-row";
  row.style.setProperty("--d", anchor.style.getPropertyValue("--d") || "0");
  const input = inlineInput(t.kind === "song" ? "曲名" : "文件夹名", t.old);
  const commit = wireInlineInput(
    input,
    (v) => void commitRename(t, v),
    () => endRename(),
  );
  row.append(input, confirmBtn(input, commit));
  // 原行藏起来、输入框压在它那一行上：视觉上是原地改名，不是另起一行
  anchor.style.display = "none";
  anchor.before(row);
  renameRow = row;
  renameAnchor = anchor;
  input.focus();
  input.select();
  // 点别处 = 确认，跟资源管理器一个习惯 —— 兜住「输入法把回车当选词吃掉」的情况：
  // 组词回车不提交是刻意的，但用户紧接着点别处时，改的名字不该凭空丢掉。
  input.onblur = () => commit(input.value);
}

async function commitRename(t: RenameTarget, raw: string) {
  const name = raw.trim();
  endRename();
  if (!name) {
    toast(t.kind === "song" ? "曲名不能为空" : "文件夹名不能为空");
    return;
  }
  if (name === t.old) return;
  if (t.kind === "song") await renameEntry(t.key, name);
  else await renameFolderAt(t.key, name);
}

/** 曲谱改名：改 `{title:}`，桌面版落盘时文件名跟着标题走（save_song_file 里那条老逻辑） */
async function renameEntry(id: string, title: string) {
  const e = entries.find((x) => x.id === id);
  if (!e) return;
  const next = writeDirective(e.source, "title", title);
  if (next !== e.source) {
    e.source = next;
    e.song = parseSong(next, "未命名");
    e.dirty = true;
  }
  if (e.id === state.activeId && state.editing) {
    editor.applyText(e.source);
    editor.setKey(e.song.meta.key);
    refreshMetaUI(e.song.meta);
    paintPreview(e);
  }

  const ok = await persist();
  sortEntries();
  render();
  revealRow(e.id);
  toast(ok ? "已重命名" : "改名写不进文件，再试一次");
}

/** 文件夹改名：只动这一层，里面的曲谱跟着目录走 */
async function renameFolderAt(path: string, name: string) {
  if (state.editing) await flushSave();
  const parent = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  // 活动曲谱可能就在这个夹里：记下它在夹内的后缀，改完按新前缀找回来
  const inner = state.activeId.startsWith(`${path}/`) ? state.activeId.slice(path.length) : "";

  if (fileMode) {
    let made: string;
    try {
      made = await renameFolder(path, name);
    } catch (err) {
      // 把后端的原始原因亮出来：「拒绝访问」多半是资源管理器正开着这个文件夹
      const why = err instanceof Error ? err.message : String(err);
      toast(`重命名失败：${why.slice(0, 60)}`);
      return;
    }
    moveCollapsed(path, made);
    await reloadLibrary(inner ? `${made}${inner}` : undefined);
    expandForPath(made);
    renderList();
    revealFolder(made);
    toast("已重命名");
    return;
  }

  // 浏览器/测试模式：没有磁盘，名字只在这里去重
  const rel = parent ? `${parent}/${name}` : name;
  const taken = new Set(allFolders().filter((f) => f !== path && !f.startsWith(`${path}/`)));
  let target = rel;
  let n = 2;
  while (taken.has(target)) {
    target = `${rel} (${n})`;
    n += 1;
  }
  folders = folders.map((f) =>
    f === path ? target : f.startsWith(`${path}/`) ? target + f.slice(path.length) : f,
  );
  writeLocalFolders(folders);
  for (const e of entries) {
    if (e.id.startsWith(`${path}/`)) e.id = target + e.id.slice(path.length);
  }
  if (inner) state.activeId = `${target}${inner}`;
  expandForPath(target);
  void persist();
  render();
  revealFolder(target);
  toast("已重命名");
}

/** 折叠状态跟着改名走：不改的话新名字是展开的，旧路径还赖在集合里 */
function moveCollapsed(from: string, to: string) {
  const next = new Set<string>();
  let changed = false;
  for (const p of treeCollapsed) {
    if (p === from || p.startsWith(`${from}/`)) {
      next.add(to + p.slice(from.length));
      changed = true;
    } else {
      next.add(p);
    }
  }
  if (!changed) return;
  treeCollapsed.clear();
  for (const p of next) treeCollapsed.add(p);
  saveCollapsed(treeCollapsed);
}

// --- 删除 / 移动 -------------------------------------------------------------
async function trashEntry(e: Entry) {
  const title = songName(e);
  const hint = fileMode ? "会移到「数据/回收站」，之后能捡回来。" : "删掉就找不回来了。";
  if (!window.confirm(`删除《${title}》？${hint}`)) return;

  const wasActive = e.id === state.activeId;
  const i = entries.indexOf(e);
  if (i >= 0) entries.splice(i, 1);
  if (wasActive) {
    state.activeId = entries[Math.min(i, entries.length - 1)]?.id ?? "";
    if (!current()) setEditing(false);
  }

  if (fileMode && e.id) {
    try {
      await trashSong(e.id);
    } catch {
      toast("文件没能移到回收站，可能已被外部移动");
    }
  }
  void persist();
  render();
  toast(fileMode ? "已移到回收站" : "已删除");
}

async function trashFolderAt(path: string, name: string) {
  const n = entries.filter((e) => e.id.startsWith(`${path}/`)).length;
  const hint = fileMode ? "整个文件夹会移到「数据/回收站」，之后能捡回来。" : "删掉就找不回来了。";
  if (!window.confirm(`删除文件夹「${name}」${n ? `及其中的 ${n} 份曲谱` : ""}？${hint}`)) return;

  if (fileMode) {
    if (state.editing) await flushSave();
    try {
      await trashFolder(path);
    } catch {
      toast("删除失败，可能已被外部移动");
      return;
    }
    await reloadLibrary();
    toast("已移到回收站");
    return;
  }

  folders = folders.filter((f) => f !== path && !f.startsWith(`${path}/`));
  writeLocalFolders(folders);
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    if (entries[i]!.id.startsWith(`${path}/`)) entries.splice(i, 1);
  }
  if (!current()) state.activeId = entries[0]?.id ?? "";
  void persist();
  render();
  toast("已删除");
}

async function moveEntry(e: Entry, dir: string) {
  if (state.editing) await flushSave();
  const where = dir ? `「${dir.split("/").pop()}」` : "根目录";

  if (!fileMode) {
    const base = e.id.split("/").pop() ?? e.id;
    const next = dir ? `${dir}/${base}` : base;
    if (state.activeId === e.id) state.activeId = next;
    e.id = next;
    if (dir && !folders.includes(dir)) {
      folders.push(dir);
      writeLocalFolders(folders);
    }
    if (dir) expandForPath(dir);
    void persist();
    render();
    toast(`已移到${where}`);
    return;
  }

  try {
    const id = await moveSong(e.id, dir);
    await reloadLibrary(id);
    expandFor(id);
    expandForPath(dir);
    renderList();
    revealRow(id);
    toast(`已移到${where}`);
  } catch {
    toast("移动失败，可能已被外部移动");
  }
}

// 拖拽移动：树里的曲谱行 → 文件夹行 / 顶部的「移到根目录」条。
// 和右键「移动到…」走同一个 moveEntry：落盘规则（重名加序号、不覆盖）只有一份。
wireSongDrag(listEl, {
  folderOf,
  onMove: (id, dir) => {
    const e = entries.find((x) => x.id === id);
    if (e) void moveEntry(e, dir);
  },
});

/** 重读整库（含目录）：建/删/移动之后树要重算，只在桌面模式下有磁盘可读。
 *  `prefer` 是重读后希望保持选中的 id —— 移动/改名的曲谱 id 变了，
 *  不给新的就会退回列表第一首。 */
async function reloadLibrary(prefer?: string): Promise<void> {
  if (!fileMode) return;
  const [files, dirs] = await Promise.all([loadLibrary(), listFolders()]);
  folders = dirs;
  const active = prefer ?? state.activeId;
  entries.splice(0, entries.length, ...files.map((f) => mkEntry(f)));
  sortEntries();
  state.activeId = entries.some((e) => e.id === active) ? active : entries[0]?.id ?? "";
  render();
}

function renderChips(e: Entry, flats: boolean, shapeCount: number) {
  const meta = e.song.meta;
  chipsEl.replaceChildren();
  const keyName = transposeKeyName(meta.key, state.offset, flats);
  if (keyName) {
    const kc = chip(`${keyName} 调`);
    kc.classList.add("key");
    chipsEl.appendChild(kc);
  }
  if (meta.capo) {
    const c = chip(`变调夹 ${meta.capo} 品`);
    c.classList.add("capo");
    // 谱上写的是手型，夹上之后实际发声会整体升高 —— 悬停时告诉人升到了哪个调
    const sounding = transposeKeyName(meta.key, state.offset + meta.capo, flats);
    if (keyName && sounding) {
      c.title = `按 ${keyName} 调手型弹，实际发声音高 ${sounding} 调`;
    }
    chipsEl.appendChild(c);
  }
  if (meta.tempo) chipsEl.appendChild(chip(`${meta.tempo} BPM`));
  if (meta.time) chipsEl.appendChild(chip(meta.time));
  for (const tag of meta.tags) chipsEl.appendChild(chip(tag));

  const spacer = document.createElement("span");
  spacer.className = "spacer";
  chipsEl.appendChild(spacer);

  if (state.editing) {
    const hint = chip("预览 · 实时重排");
    hint.className = "chip ghost";
    chipsEl.appendChild(hint);
    return;
  }

  // 和弦谱（指法图带）开关：和级数谱并列。按钮上不写字数，保持和「级数谱」一样干净
  if (shapeCount > 0) {
    const sw = document.createElement("button");
    sw.className = state.shapesOpen ? "chip act on" : "chip act";
    sw.textContent = "和弦谱";
    sw.title = shapeCount ? `和弦指法谱（${shapeCount} 个和弦），可收起` : "和弦指法谱，可收起";
    sw.onclick = () => {
      state.shapesOpen = !state.shapesOpen;
      localStorage.setItem("tabdesk.shapes", state.shapesOpen ? "1" : "0");
      sw.className = state.shapesOpen ? "chip act on" : "chip act";
      shapesSig = "";
      renderShapes(e, flats);
    };
    chipsEl.appendChild(sw);
  }

  const deg = document.createElement("button");
  deg.className = state.degree ? "chip act on" : "chip act";
  deg.textContent = "级数谱";
  deg.onclick = () => {
    state.degree = !state.degree;
    render();
  };
  chipsEl.appendChild(deg);
}

// 本曲用到的全部和弦（按出现顺序）
function songChords(song: Song): string[] {
  const out: string[] = [];
  for (const sec of song.sections) {
    for (const line of sec.lines) {
      for (const item of line.items) {
        if (item.chord) out.push(item.chord);
      }
    }
  }
  return out;
}

// 本曲实际有指法图的和弦（转调后）。级数谱下没有手型可画。
function songShapes(e: Entry, flats: boolean): string[] {
  if (state.degree) return [];
  const names = collectChords(songChords(e.song)).map((c) =>
    transposeChordName(c, state.offset, flats),
  );
  return names.filter((n) => lookupShape(n));
}

let shapesSig = "";

// 画指法图带。返回本曲可画的和弦数（0 表示这条带没有内容）。
function renderShapes(e: Entry, flats: boolean): number {
  const usable = songShapes(e, flats);

  if (!usable.length || isPerf() || state.editing) {
    if (shapesSig !== "none") {
      shapesSig = "none";
      shapesEl.hidden = true;
      shapesEl.replaceChildren();
    }
    return usable.length;
  }

  // 主题也进签名：指法图的线条颜色取自 CSS 变量，换主题必须重画
  const sig = `${document.documentElement.dataset.theme}|${state.shapesOpen}|${usable.join(",")}`;
  if (sig === shapesSig) return usable.length;
  shapesSig = sig;

  const cs = getComputedStyle(document.documentElement);
  // 格线颜色/浓淡交给主题变量：深色底要淡，浅色底要深，苹果风要细一点才不抢眼
  const dark = document.documentElement.dataset.theme === "dark";
  const stroke = cs.getPropertyValue("--shape-line").trim() || (dark ? "#8f8d86" : "#4b4a42");
  const accent = cs.getPropertyValue("--ac").trim() || "#5dcaa5";
  const ink = Number(cs.getPropertyValue("--shape-ink")) || (dark ? 0.55 : 0.8);

  shapesEl.hidden = false;
  shapesEl.className = "shapes";
  shapesEl.replaceChildren();

  if (!state.shapesOpen) return usable.length;

  const row = document.createElement("div");
  row.className = "shapes-row";
  for (const name of usable) {
    const svg = shapeSvg(name, stroke, accent, ink);
    if (!svg) continue;
    const item = document.createElement("div");
    item.className = "sh-item";
    const label = document.createElement("b");
    label.textContent = name;
    // 和弦名在图的上面：看谱的人先认名字再找按法
    item.append(label, svg);
    row.appendChild(item);
  }
  shapesEl.appendChild(row);
  return usable.length;
}

function buildBeats(meter: string) {
  const beats = Number(meter.split("/")[0]) || 4;
  metro.beatsPerBar = beats;
  beatsEl.replaceChildren();
  for (let i = 0; i < beats; i += 1) {
    const d = document.createElement("i");
    if (i === 0) d.className = "first";
    beatsEl.appendChild(d);
  }
}

// 曲名下面那行「作词 / 作曲 / 制谱」。缺哪个就不显示哪个，全缺就整行不留。
function renderCredits(meta: SongMeta) {
  const rows: [string, string | undefined][] = [
    ["作词", meta.lyricist],
    ["作曲", meta.composer],
    ["制谱", meta.transcriber],
  ];

  creditsEl.replaceChildren();
  let shown = 0;
  for (const [label, value] of rows) {
    const text = value?.trim();
    if (!text) continue;
    if (shown > 0) {
      const dot = document.createElement("span");
      dot.className = "cr-dot";
      dot.textContent = "·";
      creditsEl.appendChild(dot);
    }
    const item = document.createElement("span");
    item.className = "cr";
    const k = document.createElement("i");
    k.textContent = label;
    const v = document.createElement("b");
    v.textContent = text;
    item.append(k, v);
    creditsEl.appendChild(item);
    shown += 1;
  }
  creditsEl.hidden = shown === 0;
}

function render() {
  const e = current();

  document.body.classList.toggle("editing", state.editing && !!e);
  document.body.classList.toggle("empty", !e);

  if (!e) {
    titleEl.textContent = "还没有曲谱";
    subEl.textContent = fileMode
      ? "从空白开始写一份，或者把 .chordpro / .txt（整个文件夹也行）拖进窗口"
      : "从空白开始写一份，或者把 .chordpro / .txt 拖进窗口";
    creditsEl.replaceChildren();
    creditsEl.hidden = true;
    chipsEl.replaceChildren();
    shapesEl.hidden = true;
    shapesEl.replaceChildren();
    listEl.replaceChildren();
    countEl.textContent = "0 份曲谱";

    const box = document.createElement("div");
    box.className = "empty-box";
    box.innerHTML = `
      <div class="empty-mark">谱</div>
      <p class="empty-title">写第一份曲谱</p>
      <p class="empty-sub">左边是 ChordPro 源码，右边实时排成谱面。<br />不熟悉语法也没关系，选中歌词点和弦即可。</p>
      <button class="btn primary big" data-act="new">新建曲谱</button>
      <p class="empty-tip">也可以直接导入：.chordpro · .pro · .cho · .txt${fileMode ? "（一份谱就是一个文件，导出给别人直接发那个文件）" : ""}</p>
    `;
    scoreEl.className = "score";
    scoreEl.replaceChildren(box);
    return;
  }

  const meta = e.song.meta;
  const flats = keyPrefersFlats(meta.key);

  titleEl.textContent = meta.title || "未命名";
  subEl.textContent = meta.artist ? `${meta.artist} · 弹唱谱` : "弹唱谱";
  renderCredits(meta);
  offsetEl.textContent = state.offset > 0 ? `+${state.offset}` : String(state.offset);

  const shapeCount = renderShapes(e, flats);
  renderChips(e, flats, shapeCount);
  renderList();

  if (state.editing) {
    paintPreview(e);
  } else {
    const blocks = Array.from(
      renderSong(e.song, {
        offset: state.offset,
        useFlats: flats,
        degree: state.degree,
        keyPc: keyRootPc(meta.key),
      }).children,
    ) as HTMLElement[];

    scoreEl.className = "score";
    scoreEl.replaceChildren(...blocks);
    const perf = isPerf();
    scoreEl.style.setProperty(
      "--ly",
      `${perf ? Math.round(state.fontSize * 1.75) : state.fontSize}px`,
    );
    colsBtn.textContent = state.twoCol ? "单栏" : "双栏";
    if (state.twoCol && !perf) balanceColumns(blocks);
  }

  const tempo = meta.tempo ?? 72;
  bpmEl.value = String(tempo);
  metro.bpm = tempo;
  meterEl.textContent = meta.time ?? "4/4";
  buildBeats(meta.time ?? "4/4");

  wrapEl.scrollTop = 0;
}

// 双栏均衡：先按宽度折算估算切分点；段落是切分的最小单位，颗粒度不够时
// 允许把边界段落按"行"拆到下一栏（段落头只出现一次），这是铅印谱集的做法。
function balanceColumns(blocks: HTMLElement[]) {
  const gap = 34;
  const full = scoreEl.clientWidth;
  const colW = (full - gap) / 2;
  if (colW < 220) return;
  // 只有一个段落时不拆栏：切分点会被算成 0，整段被挪进右栏，左栏空一片
  if (blocks.length < 2) return;

  const measure = (el: HTMLElement) =>
    el.offsetHeight + parseFloat(getComputedStyle(el).marginBottom || "0");

  const factor = full / colW;
  const est = blocks.map((b) => measure(b) * factor);
  const target = est.reduce((a, b) => a + b, 0) / 2;

  let cut = blocks.length;
  let acc = 0;
  for (let i = 0; i < est.length; i += 1) {
    acc += est[i]!;
    if (acc >= target) {
      cut = i + 1;
      break;
    }
  }

  const k = Math.min(Math.max(cut, 1), blocks.length - 1);
  const colA = document.createElement("div");
  const colB = document.createElement("div");
  colA.className = "col";
  colB.className = "col";
  blocks.forEach((b, i) => (i < k ? colA : colB).appendChild(b));
  scoreEl.className = "score two";
  scoreEl.replaceChildren(colA, colB);

  let guard = 80;
  // 每次只从段尾搬走一行，搬的是"当前左栏最后一行"。
  // 连搬多行时不能一路 append，否则先搬的末行在前、后搬的倒数第二行在后 —— 顺序会颠倒。
  // 记下上一次搬走的那一行，新的行插在它前面，整体就还是原文顺序。
  const lastMoved = new Map<HTMLElement, HTMLElement>();
  while (colA.offsetHeight - colB.offsetHeight > 30 && guard > 0) {
    guard -= 1;
    let moved = false;
    const donors = Array.from(colA.children) as HTMLElement[];
    for (let i = donors.length - 1; i >= 0 && !moved; i -= 1) {
      const block = donors[i]!;
      const lines = Array.from(block.children).filter((el) =>
        el.classList.contains("line"),
      ) as HTMLElement[];
      if (lines.length < 2) continue;

      let tail = colB.firstElementChild as HTMLElement | null;
      if (!tail || tail.dataset.split !== "1") {
        tail = document.createElement("section");
        tail.className = block.className;
        tail.dataset.split = "1";
        const label = block.querySelector(".sec-hd span")?.textContent;
        if (label) {
          const cont = document.createElement("div");
          cont.className = "sec-cont";
          cont.textContent = `${label}（续）`;
          tail.appendChild(cont);
        }
        colB.insertBefore(tail, colB.firstChild);
      }
      const line = lines[lines.length - 1]!;
      const anchor = lastMoved.get(block);
      if (anchor && anchor.parentElement === tail) {
        tail.insertBefore(line, anchor);
      } else {
        tail.appendChild(line);
      }
      lastMoved.set(block, line);
      moved = true;
    }
    if (!moved) break;
  }
}

// --- 编辑 -------------------------------------------------------------------
const editor: EditorHandle = createEditor({
  onInput: (text) => {
    const e = current();
    if (!e) return;
    e.source = text;
    e.song = parseSong(text, "未命名");
    e.dirty = true;
    editor.setKey(e.song.meta.key);
    refreshMetaUI(e.song.meta);
    paintPreview(e);
    renderShapes(e, keyPrefersFlats(e.song.meta.key));
    renderList();
    scheduleSave();
  },
  onSave: () => {
    void flushSave().then((ok) => {
      toast(ok ? "已保存" : "保存失败");
      if (ok) renderList();
    });
  },
  onKeyChange: (k) => {
    patchDirective("key", k);
  },
});

// 谱面点选编辑：挂在预览容器上，内容每次重建，容器本身不动
let scoreEdit: ScoreEditHandle | null = null;
{
  const host = editorPreviewHost(editor);
  scoreEdit = mountScoreEdit(host, {
    source: () => editor.source(),
    replaceRange: (start, end, text) => editor.replaceRange(start, end, text),
    selectRange: (start, end) => editor.selectRange(start, end),
    key: () => current()?.song.meta.key,
  });
}

// 改写头部指令行：有就替换，没有就插到头部指令区末尾。
// 抽成纯函数是为了列表里的「重命名」也能用——那条路径改的不是当前正在编辑的谱。
function writeDirective(source: string, name: string, value: string): string {
  const v = value.trim();
  const re = new RegExp(`^\\{\\s*${name}\\s*:`, "i");
  const lines = source.split("\n");
  const idx = lines.findIndex((l) => re.test(l.trim()));

  if (idx >= 0) {
    if (!v) {
      // 输入框清空 = 删掉这条指令，不在源码里留 `{作词: }` 这种空壳
      lines.splice(idx, 1);
    } else {
      lines[idx] = `{${name}: ${v}}`;
    }
  } else if (v) {
    const headRe =
      /^\{\s*(title|t|artist|subtitle|st|key|capo|tempo|time|tags?|lyricist|lyrics|composer|music|transcriber|arranger|作词|作曲|制谱|打谱)\s*:/i;
    let at = 0;
    while (at < lines.length && headRe.test(lines[at]!.trim())) at += 1;
    lines.splice(at, 0, `{${name}: ${v}}`);
  }
  return lines.join("\n");
}

function patchDirective(name: string, value: string) {
  const e = current();
  if (!e) return;
  const next = writeDirective(e.source, name, value);
  if (next === e.source) return;

  e.source = next;
  e.song = parseSong(next, "未命名");
  e.dirty = true;
  editor.applyText(next);
  editor.setKey(e.song.meta.key);
  refreshMetaUI(e.song.meta);
  paintPreview(e);
  renderList();
  scheduleSave();
}

function syncMetaInputs(meta: SongMeta) {
  edTitleEl.value = meta.title === "未命名" ? "" : meta.title;
  edArtistEl.value = meta.artist ?? "";
  edLyricistEl.value = meta.lyricist ?? "";
  edComposerEl.value = meta.composer ?? "";
  edByEl.value = meta.transcriber ?? "";
  edCapoEl.value = meta.capo ? String(meta.capo) : "";
}

function refreshMetaUI(meta: SongMeta) {
  titleEl.textContent = meta.title || "未命名";
  subEl.textContent = meta.artist ? `${meta.artist} · 弹唱谱` : "弹唱谱";
  renderCredits(meta);
  const e = current();
  if (!e) return;
  const flats = keyPrefersFlats(meta.key);
  renderChips(e, flats, songShapes(e, flats).length);
}

let metaTimer = 0;
function onMetaInput(name: string, value: string) {
  window.clearTimeout(metaTimer);
  metaTimer = window.setTimeout(() => patchDirective(name, value.trim()), 200);
}

edTitleEl.oninput = () => onMetaInput("title", edTitleEl.value);
edArtistEl.oninput = () => onMetaInput("artist", edArtistEl.value);
edLyricistEl.oninput = () => onMetaInput("作词", edLyricistEl.value);
edComposerEl.oninput = () => onMetaInput("作曲", edComposerEl.value);
edByEl.oninput = () => onMetaInput("制谱", edByEl.value);
edCapoEl.oninput = () => {
  // 只留数字：有人会顺手打「3品」
  const digits = edCapoEl.value.replace(/\D/g, "").slice(0, 2);
  if (digits !== edCapoEl.value) edCapoEl.value = digits;
  onMetaInput("capo", digits);
};

function paintPreview(e: Entry) {
  const host = editorPreviewHost(editor);
  const meta = e.song.meta;
  // 重渲染会把浮层一起带走，先让它自己收场，否则 blur 会拿作废的区间写回源码
  scoreEdit?.reset();
  const top = host.scrollTop;
  const score = document.createElement("div");
  score.className = "score prev";
  score.style.setProperty("--ly", "14px");
  score.appendChild(
    renderSong(e.song, {
      offset: 0,
      useFlats: keyPrefersFlats(meta.key),
      degree: false,
      keyPc: keyRootPc(meta.key),
      editable: true,
    }),
  );

  if (!e.song.sections.length) {
    const empty = document.createElement("p");
    empty.className = "prev-empty";
    empty.textContent = "还没写内容 —— 左边敲歌词，选中几个字再点和弦。";
    host.replaceChildren(empty);
    return;
  }
  host.replaceChildren(score);
  host.scrollTop = top;
}

function setEditing(on: boolean) {
  if (on === state.editing) return;
  state.editing = on;
  const e = current();

  if (on && e) {
    editor.setSource(e.source);
    editor.setKey(e.song.meta.key);
    editor.setStatus("已保存");
    syncMetaInputs(e.song.meta);
  }
  if (!on) {
    // 落盘可能伴随改名（曲名改了 → 文件名跟着改），完成后刷新一次列表
    void flushSave().then(() => renderList());
    document.body.classList.remove("editing");
  }

  if (!editor.el.isConnected && mainEl) mainEl.appendChild(editor.el);
  render();
  if (on) {
    editor.focus();
    editorPreviewHost(editor).scrollTop = 0;
    wrapEl.scrollTop = 0;
  }
}

if (mainEl) mainEl.appendChild(editor.el);

// --- 设置 -------------------------------------------------------------------
const settings = createSettings({
  prefs,
  onChange: (next) => {
    state.fontSize = next.fontSize;
    // 主题一换，指法图的取色缓存就废了 —— 让签名失效，下次渲染重画
    shapesSig = "";
    render();
    // 署名开关改了，分享图面板要是开着就按新设置重排（此时 share 早已初始化）
    share.refresh();
  },
});

document.body.appendChild(settings.el);
$("#setBtn").onclick = () => settings.open();

// --- 分享图 -----------------------------------------------------------------
// 图上所见即屏幕上所见：转调、级数谱都按当前状态出图
const share = createShare({
  source: () => {
    const e = current();
    if (!e) return null;
    const m = e.song.meta;
    const bits: string[] = [];
    if (m.artist) bits.push(m.artist);
    if (m.lyricist) bits.push(`作词 ${m.lyricist}`);
    if (m.composer) bits.push(`作曲 ${m.composer}`);
    if (m.transcriber) bits.push(`制谱 ${m.transcriber}`);
    if (m.capo) bits.push(`变调夹 ${m.capo} 品`);
    return {
      song: e.song,
      render: {
        offset: state.offset,
        useFlats: keyPrefersFlats(m.key),
        degree: state.degree,
        keyPc: keyRootPc(m.key),
      },
      title: m.title || "未命名",
      meta: bits.join(" · "),
      watermark: prefs.watermark !== false,
    };
  },
  toast: (msg) => toast(msg),
});

// 工具栏的 A± 和设置面板里的滑杆走同一条路，避免两处状态各自跑
function setFontSize(n: number) {
  const v = Math.min(FONT_SIZE_MAX, Math.max(FONT_SIZE_MIN, Math.round(n)));
  if (v === prefs.fontSize) return;
  prefs.fontSize = v;
  state.fontSize = v;
  savePrefs(prefs);
  settings.sync();
  render();
}

const BLANK = `{title: 未命名}
{artist: }
{key: C}
{tempo: 72}
{time: 4/4}

{start_of_verse: 主歌 1}
在这里写第一句歌词

{end_of_verse}
`;

async function newSong(dir = "") {
  // 搜索态下列表是打平的，只画命中项——刚建的「未命名」一条都不命中，建了也看不见
  if (state.query) {
    state.query = "";
    const q = document.querySelector<HTMLInputElement>("#q");
    if (q) q.value = "";
  }
  endNewFolder();
  endRename();

  const e = mkEntry({ id: "", source: BLANK, mtime: 0 }, "未命名");
  if (fileMode) {
    // 先让后端落一个文件、拿到唯一文件名，再入列：id 空着的话树上会是条点不开的空行
    try {
      e.id = await importSong({
        rel: `${dir ? `${dir}/` : ""}未命名`,
        content: BLANK,
        title: "未命名",
      });
      e.mtime = Date.now();
    } catch {
      e.dirty = true;
      e.id = uid();
      toast("写文件失败，先记在内存里");
    }
  } else {
    // 浏览器里没有磁盘：标脏，persist 才会把它写进 localStorage。
    // 一样带上目录前缀，树在两种运行方式下的分层行为才对得上
    e.dirty = true;
    e.id = dir ? `${dir}/${uid()}` : uid();
  }

  entries.push(e);
  state.offset = 0;
  state.activeId = e.id;
  sortEntries();
  // 建在子文件夹里的话，那条路径可能是折叠的——不展开就等于没建
  expandFor(e.id);
  renderList();
  if (!fileMode) void persist();
  if (!state.editing) setEditing(true);
  else {
    editor.setSource(e.source);
    editor.setKey(e.song.meta.key);
    syncMetaInputs(e.song.meta);
    render();
  }
  // 放在 setEditing 之后：render() 会重画列表，先标上的高亮会被整片换掉
  revealRow(e.id);
  edTitleEl.focus();
  edTitleEl.select();
}

async function deleteSong() {
  const e = current();
  if (e) await trashEntry(e);
}

function loadSong(id: string) {
  // 列表可能拿着改名前的 id（异步写盘还没回来），找不到就当没点
  if (!entries.some((e) => e.id === id)) {
    renderList();
    return;
  }
  if (state.editing) void flushSave();
  state.activeId = id;
  state.offset = 0;
  stopScroll();
  expandFor(id);
  const e = current();
  if (state.editing && e) {
    editor.setSource(e.source);
    editor.setKey(e.song.meta.key);
    editor.setStatus("已保存");
    syncMetaInputs(e.song.meta);
  }
  render();
}

// --- 自动滚屏 -------------------------------------------------------------
let rafId = 0;
let lastTs = 0;
let acc = 0;

function tick(ts: number) {
  if (!state.scrolling) return;
  const dt = lastTs ? (ts - lastTs) / 1000 : 0;
  lastTs = ts;
  acc += state.scrollRate * dt;
  if (acc >= 1) {
    const px = Math.floor(acc);
    acc -= px;
    wrapEl.scrollTop += px;
  }
  if (wrapEl.scrollTop + wrapEl.clientHeight >= wrapEl.scrollHeight - 2) {
    stopScroll();
    return;
  }
  rafId = requestAnimationFrame(tick);
}

function startScroll() {
  if (state.scrolling) return;
  state.scrolling = true;
  lastTs = 0;
  acc = 0;
  scrollBtn.classList.add("on");
  rafId = requestAnimationFrame(tick);
}

function stopScroll() {
  state.scrolling = false;
  scrollBtn.classList.remove("on");
  cancelAnimationFrame(rafId);
}

scrollBtn.onclick = () => (state.scrolling ? stopScroll() : startScroll());
scrollRateEl.oninput = () => {
  state.scrollRate = Number(scrollRateEl.value);
};

// --- 节拍器 ---------------------------------------------------------------
metro.onBeat = (beat) => {
  const dots = beatsEl.querySelectorAll("i");
  dots.forEach((d, i) => d.classList.toggle("on", i === beat));
};

playBtn.onclick = () => {
  metro.bpm = Number(bpmEl.value) || 72;
  metro.toggle();
  playBtn.classList.toggle("on", metro.running);
};

bpmEl.onchange = () => {
  metro.bpm = Number(bpmEl.value) || 72;
};

// --- 工具栏 -----------------------------------------------------------------
document.body.addEventListener("click", (ev) => {
  const btn = (ev.target as HTMLElement).closest<HTMLButtonElement>("[data-act]");
  if (!btn) return;
  switch (btn.dataset.act) {
    case "tr-down":
      state.offset = Math.max(-11, state.offset - 1);
      render();
      break;
    case "tr-up":
      state.offset = Math.min(11, state.offset + 1);
      render();
      break;
    case "fs-down":
      setFontSize(state.fontSize - 1);
      break;
    case "fs-up":
      setFontSize(state.fontSize + 1);
      break;
    case "cols":
      state.twoCol = !state.twoCol;
      render();
      break;
    case "shot":
      share.open();
      break;
    case "perf":
      setPerf(true);
      break;
    case "edit":
      setEditing(true);
      break;
    case "new":
      newSong();
      break;
    case "done":
      setEditing(false);
      render();
      break;
    case "del":
      deleteSong();
      break;
    default:
      break;
  }
});

$("#perfExit").onclick = () => setPerf(false);

$<HTMLInputElement>("#q").oninput = (ev) => {
  state.query = (ev.target as HTMLInputElement).value;
  renderList();
};

// --- 新建 / 导入 ------------------------------------------------------------
$("#newBtn").onclick = () => void newSong();

interface ImportFile {
  file: File;
  /** 相对「曲谱/」的子目录（拖文件夹 / 选文件夹时保留层级），没有就是空串 */
  rel: string;
}

const SONG_RE = /\.(chordpro|pro|cho|crd|txt)$/i;

function titleOf(text: string, fallback: string): string {
  return parseSong(text, fallback).meta.title || fallback;
}

function sameText(a: string, b: string): boolean {
  return a.replace(/\r\n/g, "\n").trim() === b.replace(/\r\n/g, "\n").trim();
}

async function importFiles(list: ImportFile[]) {
  if (!list.length) return;
  let firstId = "";
  let ok = 0;
  let dup = 0;
  let bad = 0;

  for (const { file, rel } of list) {
    let text = "";
    try {
      text = decodeBytes(await file.arrayBuffer());
    } catch {
      bad += 1;
      continue;
    }
    if (entries.some((e) => sameText(e.source, text))) {
      dup += 1;
      continue;
    }

    const fallback = file.name.replace(/\.[^.]+$/, "");
    const title = titleOf(text, fallback);

    if (fileMode) {
      try {
        const id = await importSong({
          rel: rel ? `${rel}/${title}.chordpro` : `${title}.chordpro`,
          content: text,
          title,
        });
        entries.push(mkEntry({ id, source: text, mtime: Date.now() }));
        firstId ||= id;
        ok += 1;
      } catch {
        bad += 1;
      }
      continue;
    }

    const e = mkEntry({ id: uid(), source: text, mtime: 0 }, fallback);
    entries.push(e);
    firstId ||= e.id;
    ok += 1;
  }

  if (!fileMode) persist();
  sortEntries();
  if (firstId) loadSong(firstId);
  else render();

  const tail = [dup ? `${dup} 份已在库里` : "", bad ? `${bad} 份读不出来` : ""]
    .filter(Boolean)
    .join("，");
  toast(`导入 ${ok} 份${tail ? `（${tail}）` : ""}`);
}

// 导入不再拆成两个按钮：点「导入」弹一个小菜单，文件 / 文件夹各一条。
// 菜单是自绘的（不是系统菜单），所以要在空白处点击和 Esc 时自己收起来。
const impBtn = $("#importBtn");
const impMenu = $("#impMenu");
function closeImp(): void {
  if (impMenu.hidden) return;
  impMenu.hidden = true;
  impBtn.setAttribute("aria-expanded", "false");
}
impBtn.onclick = (ev) => {
  ev.stopPropagation();
  const open = impMenu.hidden;
  impMenu.hidden = !open;
  impBtn.setAttribute("aria-expanded", open ? "true" : "false");
};
impMenu.onclick = (ev) => {
  const item = (ev.target as HTMLElement).closest<HTMLElement>("[data-imp]");
  if (!item) return;
  ev.stopPropagation();
  closeImp();
  if (item.dataset.imp === "dir") dirInput.click();
  else fileInput.click();
};
document.addEventListener("click", closeImp);
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape") closeImp();
});

const fileInput = $<HTMLInputElement>("#fileInput");
fileInput.onchange = () => {
  const list = Array.from(fileInput.files ?? []).map((file) => ({ file, rel: "" }));
  fileInput.value = "";
  void importFiles(list.filter((f) => SONG_RE.test(f.file.name)));
};

// 选文件夹：webkitRelativePath 的第一段是用户选中的根目录名，丢掉，
// 这样「选 我的谱/」导进来是 曲谱/<子目录>，不会多套一层。
const dirInput = $<HTMLInputElement>("#dirInput");
dirInput.onchange = () => {
  const list = Array.from(dirInput.files ?? []).map((file) => {
    const parts = file.webkitRelativePath.split("/");
    parts.pop();
    parts.shift();
    return { file, rel: parts.join("/") };
  });
  dirInput.value = "";
  const songs = list.filter((f) => SONG_RE.test(f.file.name));
  if (!songs.length) {
    toast("这个文件夹里没有 .chordpro / .txt");
    return;
  }
  void importFiles(songs);
};

// 拖进来的可能是文件夹：用 webkitGetAsEntry 递归，保留子目录
async function filesFromDrop(dt: DataTransfer): Promise<ImportFile[]> {
  const items = Array.from(dt.items ?? []);
  const roots = items.map((i) => i.webkitGetAsEntry?.() ?? null).filter(Boolean);
  if (!roots.length) {
    return Array.from(dt.files).map((file) => ({ file, rel: "" }));
  }

  const out: ImportFile[] = [];
  const readAll = async (dir: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> => {
    const reader = dir.createReader();
    const all: FileSystemEntry[] = [];
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((res, rej) => reader.readEntries(res, rej));
      if (!batch.length) return all;
      all.push(...batch);
    }
  };
  const walk = async (entry: FileSystemEntry, rel: string): Promise<void> => {
    if (entry.isFile) {
      if (entry.name.startsWith(".") || !SONG_RE.test(entry.name)) return;
      const file = await new Promise<File>((res, rej) =>
        (entry as FileSystemFileEntry).file(res, rej),
      );
      out.push({ file, rel });
      return;
    }
    if (!entry.isDirectory) return;
    const next = rel ? `${rel}/${entry.name}` : entry.name;
    for (const child of await readAll(entry as FileSystemDirectoryEntry)) await walk(child, next);
  };

  for (const root of roots) {
    if (!root) continue;
    if (root.isDirectory) await walk(root, "");
    else await walk(root, "");
  }
  return out;
}

window.addEventListener("dragover", (ev) => ev.preventDefault());
window.addEventListener("drop", (ev) => {
  ev.preventDefault();
  if (ev.dataTransfer) void filesFromDrop(ev.dataTransfer).then((list) => importFiles(list));
});

$("#folderBtn").onclick = () => {
  if (fileMode) void openLibrary();
  else toast("浏览器里没有文件夹，桌面上是 曲谱/");
};

// --- 快捷键 -----------------------------------------------------------------
window.addEventListener("keydown", (ev) => {
  const tag = (ev.target as HTMLElement)?.tagName;
  const typing = tag === "INPUT" || tag === "TEXTAREA";

  if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === "s") {
    ev.preventDefault();
    void flushSave().then((ok) => {
      toast(ok ? "已保存" : "保存失败");
      if (ok) renderList();
    });
    return;
  }
  if (typing) return;

  // F2 = 改当前这首的名字，和资源管理器里的习惯一致
  if (ev.key === "F2" && !state.editing) {
    const e = current();
    if (e) {
      ev.preventDefault();
      beginRename({ kind: "song", key: e.id, old: songName(e) });
    }
    return;
  }

  if ((ev.ctrlKey || ev.metaKey) && ev.key === ",") {
    ev.preventDefault();
    settings.open();
    return;
  }

  if (ev.key === "Escape" && isPerf()) {
    setPerf(false);
    return;
  }
  if (ev.key === "F11") {
    ev.preventDefault();
    if (state.editing) setEditing(false);
    setPerf(!isPerf());
    return;
  }
  if (ev.code === "Space") {
    ev.preventDefault();
    wrapEl.scrollBy({ top: wrapEl.clientHeight * 0.82, behavior: "smooth" });
    return;
  }
  if (ev.key === "ArrowDown") {
    ev.preventDefault();
    wrapEl.scrollBy({ top: 80, behavior: "smooth" });
  }
  if (ev.key === "ArrowUp") {
    ev.preventDefault();
    wrapEl.scrollBy({ top: -80, behavior: "smooth" });
  }
});

// 关窗前兜底存一次；点开别的窗口（blur）也存，异步写盘才来得及
window.addEventListener("beforeunload", () => {
  if (!saved) void flushSave();
});
window.addEventListener("blur", () => {
  if (!saved && !saving) void flushSave();
});

// 窗口尺寸变化 -> 重新排版（保留阅读位置）
let resizeTimer = 0;
window.addEventListener("resize", () => {
  window.clearTimeout(resizeTimer);
  resizeTimer = window.setTimeout(() => {
    if (state.editing) return;
    const top = wrapEl.scrollTop;
    render();
    wrapEl.scrollTop = top;
  }, 140);
});

// --- 启动 / 搬家 / 外部改动 -------------------------------------------------
const MIGRATED_KEY = "tabdesk.files.v1";

/** 老库（一整块 localStorage）→ 一份一个文件。全部写成功才认账。 */
async function migrateLegacy(): Promise<boolean> {
  if (localStorage.getItem(MIGRATED_KEY) === "1") return true;

  // 曲谱文件夹里已经有东西，说明不是第一次跑（或者用户直接从别处拷了库过来）
  if ((await loadLibrary()).length) {
    localStorage.setItem(MIGRATED_KEY, "1");
    return true;
  }

  const docs = loadDocs(SAMPLE_SOURCES);
  const raw = rawDocs();
  if (raw) {
    try {
      await backupLegacy(raw);
    } catch {
      /* 备份失败不挡搬家，正文马上就会写成文件 */
    }
  }

  for (const d of docs) {
    const title = titleOf(d.source, "未命名");
    try {
      await importSong({ rel: `${title}.chordpro`, content: d.source, title });
    } catch {
      // 有任何一份没写成就先不认账：这次继续用老库，下次启动重试
      return false;
    }
  }
  localStorage.setItem(MIGRATED_KEY, "1");
  return true;
}

let rescanning = false;
let lastRescan = 0;

/** 窗口重新获得焦点时对一次账：外部新建 / 改名 / 改内容都能被看见。 */
async function rescan() {
  if (!fileMode || rescanning || saving) return;
  const now = Date.now();
  if (now - lastRescan < 600) return;
  lastRescan = now;

  // 编辑态不重排曲谱（正在写的那首会被打断），但目录变化照收：
  // 在资源管理器里建了文件夹、切回来却看不见，比「晚一秒刷新」更让人困惑
  if (state.editing) {
    try {
      const dirs = await listFolders();
      if (dirs.join("\n") !== folders.join("\n")) {
        folders = dirs;
        renderList();
      }
    } catch {
      /* 读不到就当没变化 */
    }
    return;
  }

  rescanning = true;
  try {
    // 目录也一起对：在资源管理器里建的空文件夹，切回来应当立刻看得见
    const [files, dirs] = await Promise.all([loadLibrary(), listFolders()]);
    const dirsChanged = dirs.join("\n") !== folders.join("\n");
    folders = dirs;
    const disk = new Map(files.map((f) => [f.id, f]));
    const oldSource = current()?.source;
    const oldActive = state.activeId;
    let changed = false;
    const next: Entry[] = [];

    for (const f of files) {
      const old = entries.find((e) => e.id === f.id);
      if (!old) {
        next.push(mkEntry(f));
        changed = true;
        continue;
      }
      if (old.dirty) {
        next.push(old); // 本地还没落盘，以本地为准
        continue;
      }
      if (old.mtime !== f.mtime) {
        old.source = f.source;
        old.song = parseSong(f.source, "未命名");
        old.mtime = f.mtime;
        changed = true;
      }
      next.push(old);
    }
    for (const e of entries) {
      if (e.dirty && !disk.has(e.id)) next.push(e);
      else if (!disk.has(e.id)) changed = true; // 外部删掉或移走了
    }
    if (!changed) {
      // 只有文件夹增减时不用重排列表，重画一次就行
      if (dirsChanged) renderList();
      return;
    }

    entries.splice(0, entries.length, ...next);
    sortEntries();

    if (!entries.some((e) => e.id === state.activeId)) {
      // 外部改名：文件和 id 都变了，只能靠正文认领
      const moved = oldSource ? entries.find((e) => sameText(e.source, oldSource)) : undefined;
      state.activeId = moved?.id ?? entries[0]?.id ?? "";
    }
    expandFor(state.activeId);
    const top = wrapEl.scrollTop;
    render();
    wrapEl.scrollTop = top;
    if (oldActive && state.activeId !== oldActive) toast("文件被外部改名了，已跟着换过去");
  } catch {
    /* 读库失败就保持现状，下次焦点再试 */
  } finally {
    rescanning = false;
  }
}

async function boot() {
  if (isDesktop()) {
    try {
      fileMode = await migrateLegacy();
    } catch {
      fileMode = false;
    }
    if (fileMode) {
      try {
        const [files, dirs] = await Promise.all([loadLibrary(), listFolders()]);
        folders = dirs;
        entries.splice(0, entries.length, ...files.map((f) => mkEntry(f)));
        sortEntries();
      } catch {
        fileMode = false;
      }
    }
  }

  if (!fileMode) {
    // 浏览器 / 搬家失败：老路子，整库 JSON
    folders = readLocalFolders();
    const docs = loadDocs(SAMPLE_SOURCES);
    entries.splice(
      0,
      entries.length,
      ...docs.map((d) => mkEntry({ id: d.id, source: d.source, mtime: 0 })),
    );
  }

  state.activeId = entries[0]?.id ?? "";
  // 启动时不去展开当前曲谱所在的文件夹：用户手动折叠过的树应该原样保留，
  // 选中的谱藏在折叠层里也没关系——点开那层就能看见。真正需要展开的是「用户主动切歌」时。
  render();
  if (fileMode) window.addEventListener("focus", () => void rescan());
}

void boot();
