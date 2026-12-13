// 侧栏文件夹树。
//
// 层级不用问后端：曲谱库返回的 id 就是相对「曲谱/」的路径（`自己建的子目录/某某歌.chordpro`），
// 这个信息一直都在，只是以前被平铺列表浪费了。
//
// 树不缓存：每次窗口聚焦都会整库对账，缓存一棵树等于把外部新建的目录藏起来。
// 只有「哪些文件夹被折叠」需要记住，存路径字符串，目录删掉后残留的 key 无害。

export interface TreeNode<E> {
  /** 显示名：文件夹名，根节点为空 */
  name: string;
  /** 相对路径前缀，根为 "" */
  path: string;
  folders: TreeNode<E>[];
  songs: E[];
}

const collator = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });

export function buildTree<E extends { id: string }>(
  entries: E[],
  label: (e: E) => string,
  /** 整库的目录（含还没有谱的空目录），否则新建的空文件夹在树上根本看不见 */
  folders: string[] = [],
): TreeNode<E> {
  const root: TreeNode<E> = { name: "", path: "", folders: [], songs: [] };
  const index = new Map<string, TreeNode<E>>([["", root]]);

  const folderAt = (path: string): TreeNode<E> => {
    const hit = index.get(path);
    if (hit) return hit;
    const cut = path.lastIndexOf("/");
    const parent = folderAt(cut < 0 ? "" : path.slice(0, cut));
    const node: TreeNode<E> = { name: path.slice(cut + 1), path, folders: [], songs: [] };
    index.set(path, node);
    parent.folders.push(node);
    return node;
  };

  for (const f of folders) {
    const p = f.trim().replace(/^\/+|\/+$/g, "");
    if (p) folderAt(p);
  }

  for (const e of entries) {
    const parts = e.id.split("/");
    // 最后一段是文件名，前面的是目录层级
    folderAt(parts.slice(0, -1).join("/")).songs.push(e);
  }

  // 文件夹在前、曲谱在后，各自按中文排（`成都 2` 要排在 `成都 10` 前面）
  const sort = (n: TreeNode<E>) => {
    n.folders.sort((a, b) => collator.compare(a.name, b.name));
    n.songs.sort((a, b) => collator.compare(label(a), label(b)) || a.id.localeCompare(b.id));
    n.folders.forEach(sort);
  };
  sort(root);
  return root;
}

export function ancestorsOf(id: string): string[] {
  const parts = id.split("/").slice(0, -1);
  return parts.map((_, i) => parts.slice(0, i + 1).join("/"));
}

// --- 折叠状态 ---------------------------------------------------------------
const COLLAPSE_KEY = "tabdesk.tree.v1";

export function loadCollapsed(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(COLLAPSE_KEY) ?? "[]") as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((p): p is string => typeof p === "string") : []);
  } catch {
    return new Set();
  }
}

export function saveCollapsed(paths: Set<string>): void {
  try {
    localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...paths]));
  } catch {
    /* 存不下就算了，下次全展开 */
  }
}

// --- 渲染 -------------------------------------------------------------------
export interface TreeHooks<E> {
  /** 曲谱显示名（和 buildTree 的排序用的是同一个函数，否则排出来的顺序和看到的标签对不上） */
  label: (e: E) => string;
  /** 右侧那枚小字（调性），没有就返回空串 */
  badge: (e: E) => string;
  isActive: (e: E) => boolean;
  onOpen: (e: E) => void;
  collapsed: Set<string>;
  onToggle: (path: string) => void;
  /** 曲谱行能不能拖（搜索态是打平列表，没有文件夹可落，关掉免得白拖一场） */
  draggable?: boolean;
}

export function renderTree<E extends { id: string }>(
  host: HTMLElement,
  tree: TreeNode<E>,
  hooks: TreeHooks<E>,
): void {
  const frag = document.createDocumentFragment();

  const walk = (node: TreeNode<E>, depth: number, into: HTMLElement | DocumentFragment) => {
    for (const f of node.folders) {
      const row = document.createElement("button");
      row.className = "folder";
      row.style.setProperty("--d", String(depth));
      // 右键菜单靠它认人：行上没 id 的话只能靠文字猜是哪个文件夹
      row.dataset.path = f.path;
      row.dataset.name = f.name;
      const open = !hooks.collapsed.has(f.path);
      row.setAttribute("aria-expanded", String(open));
      const tri = document.createElement("i");
      tri.className = open ? "tri open" : "tri";
      const nm = document.createElement("span");
      nm.className = "folder-name";
      nm.textContent = f.name;
      const cnt = document.createElement("span");
      cnt.className = "folder-count";
      cnt.textContent = String(countOf(f));
      row.append(tri, nm, cnt);
      into.appendChild(row);

      const kids = document.createElement("div");
      kids.className = "kids";
      kids.dataset.path = f.path;
      kids.hidden = !open;
      walk(f, depth + 1, kids);
      into.appendChild(kids);

      row.onclick = () => {
        const nowOpen = hooks.collapsed.has(f.path);
        kids.hidden = !nowOpen;
        row.setAttribute("aria-expanded", String(nowOpen));
        tri.className = nowOpen ? "tri open" : "tri";
        hooks.onToggle(f.path);
      };
    }
    for (const e of node.songs) into.appendChild(songRow(e, depth, hooks, hooks.draggable === true));
  };

  walk(tree, 0, frag);
  host.replaceChildren(frag);
}

/** 打平显示（搜索用）：不分文件夹，命中项直接列出来 */
export function renderSongs<E extends { id: string }>(
  host: HTMLElement,
  songs: E[],
  hooks: TreeHooks<E>,
): void {
  const frag = document.createDocumentFragment();
  for (const e of songs) frag.appendChild(songRow(e, 0, hooks, false));
  host.replaceChildren(frag);
}

function songRow<E extends { id: string }>(
  e: E,
  depth: number,
  hooks: TreeHooks<E>,
  draggable: boolean,
): HTMLElement {
  const btn = document.createElement("button");
  btn.className = hooks.isActive(e) ? "song on" : "song";
  btn.style.setProperty("--d", String(depth));
  btn.dataset.id = e.id;
  // 只有树里能拖：拖到文件夹行上是「移到这个夹子」，落点是树的层级，打平列表里没有
  if (draggable) btn.draggable = true;
  const name = document.createElement("span");
  name.className = "song-name";
  name.textContent = hooks.label(e);
  btn.append(name);
  const badge = hooks.badge(e);
  if (badge) {
    const k = document.createElement("span");
    k.className = "song-key";
    k.textContent = badge;
    btn.appendChild(k);
  }
  btn.onclick = () => hooks.onOpen(e);
  return btn;
}

function countOf<E>(node: TreeNode<E>): number {
  return node.songs.length + node.folders.reduce((n, f) => n + countOf(f), 0);
}
