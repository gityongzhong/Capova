// 曲谱仓库：localStorage 作为便携版的数据落点（Tauri 的 WebView2 内置支持）。
// 键名前缀仍是 tabdesk.*：改名 Capova 时没有动它，动了就等于把用户已有的谱清空。
// 只存原始文本，解析结果每次启动重算 —— 源文件是真源，索引是衍生品。

export interface Doc {
  id: string;
  source: string;
}

const KEY = "tabdesk.docs.v1";
const SEED_KEY = "tabdesk.seed.v1";

// 示例谱版本。换示例集时 +1，老库会自动把旧示例换成新的，自建谱不动。
const SEED_VER = 2;

// v1 时代的示例谱标题（自写占位那批）。升级到 v2 时按标题清掉。
const LEGACY_SEED_TITLES = ["晚风", "南方小站", "旧吉他", "一个人看海"];

export function uid(): string {
  return `d${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

function titleOf(source: string): string {
  const m = /\{title:\s*([^}\n]*)\}/.exec(source);
  return (m?.[1] ?? "").trim();
}

function seedVersion(): number {
  const v = Number(localStorage.getItem(SEED_KEY));
  return Number.isFinite(v) ? v : 0;
}

// 换示例谱：只动"认得出是旧示例"的那几条，用户自己写的谱一条不碰。
function refreshSeed(docs: Doc[], seed: { source: string }[]): Doc[] {
  const kept = docs.filter((d) => !LEGACY_SEED_TITLES.includes(titleOf(d.source)));
  const have = new Set(kept.map((d) => titleOf(d.source)));
  const added = seed
    .filter((s) => !have.has(titleOf(s.source)))
    .map((s) => ({ id: uid(), source: s.source }));
  return [...added, ...kept];
}

function readStore(): Doc[] | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return null;
    const valid = parsed.filter(
      (d): d is Doc =>
        !!d && typeof (d as Doc).id === "string" && typeof (d as Doc).source === "string",
    );
    // "[]" 说明用户主动删光了，尊重它；其余空数组当损坏处理
    if (!valid.length) return raw === "[]" ? [] : null;
    return valid;
  } catch {
    return null;
  }
}

export function loadDocs(seed: { source: string }[]): Doc[] {
  const stored = readStore();

  // 首次启动：灌一次示例，之后以库里的为准
  if (stored === null) {
    const fresh = seed.map((s) => ({ id: uid(), source: s.source }));
    persistDocs(fresh);
    localStorage.setItem(SEED_KEY, String(SEED_VER));
    return fresh;
  }

  // 用户把谱全删光了：不再塞回来
  if (!stored.length) {
    localStorage.setItem(SEED_KEY, String(SEED_VER));
    return stored;
  }

  // 示例集换了：换掉旧示例，自建谱原样保留
  if (seedVersion() < SEED_VER) {
    const next = refreshSeed(stored, seed);
    persistDocs(next);
    localStorage.setItem(SEED_KEY, String(SEED_VER));
    return next;
  }

  return stored;
}

export function persistDocs(docs: Doc[]): boolean {
  try {
    localStorage.setItem(KEY, JSON.stringify(docs));
    return true;
  } catch {
    return false;
  }
}

/** 老库原文：搬家到文件之前先原封不动备份一份，出问题能人工救。 */
export function rawDocs(): string | null {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

// --- 外观偏好 ---------------------------------------------------------------
// 字体栈一并存下来：index.html 里那段预执行脚本不引模块，只能读原始值，
// 否则深色主题的用户会在首帧看到一次亮色闪屏。
const PREFS_KEY = "tabdesk.prefs.v1";

export interface Prefs {
  theme: string;
  ui: string;
  ly: string;
  uiStack: string;
  lyStack: string;
  fontSize: number;
  /** 导出的分享图左下角是否带 Capova 署名（图标 + 名字） */
  watermark: boolean;
}

export function loadPrefs(): Partial<Prefs> {
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return {};
    const p = JSON.parse(raw) as Partial<Prefs>;
    return p && typeof p === "object" ? p : {};
  } catch {
    return {};
  }
}

export function savePrefs(p: Prefs): boolean {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify(p));
    return true;
  } catch {
    return false;
  }
}
