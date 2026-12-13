// 侧栏拖拽移动：把曲谱行拖到文件夹行上（或拖到面板底部临时浮出的「移到根目录」条）。
//
// 用 HTML5 原生拖拽而不是自己写 pointer 事件：
//   · 拖动中是浏览器给的半透明拖影，松手回弹、拖出窗口取消这些行为都是白送的；
//   · 代价是 dragover 阶段为安全起见读不到 dataTransfer，所以「正在拖哪一首」
//     只能存在模块变量里（dragstart 写、dragend 清）。
//
// 监听挂在整块侧栏上而不是每一行：列表每敲一个字都可能重画（搜索、折叠），
// 行上的监听活不过一次 renderList。

export interface DragHooks {
  /** 某一首谱现在在哪个目录，空串是根目录 */
  folderOf: (id: string) => string;
  /** 真正去搬（调用方负责落盘、重读、重画） */
  onMove: (id: string, dir: string) => void;
}

let dragging: string | null = null;

export function wireSongDrag(list: HTMLElement, hooks: DragHooks): void {
  // 监听挂在整块侧栏上：落点条是绝对定位、浮在面板底部的，
  // 若插进列表里会撑开高度 —— 拖到一半整列往下跳，鼠标底下的行就换了人。
  const panel = list.parentElement ?? list;
  let rootRow: HTMLElement | null = null;
  let hot: HTMLElement | null = null;

  const clearHot = () => {
    hot?.classList.remove("drop-into");
    hot = null;
  };

  const hideRoot = () => {
    rootRow?.remove();
    rootRow = null;
    clearHot();
  };

  const showRoot = () => {
    if (rootRow) return;
    rootRow = document.createElement("div");
    rootRow.className = "drop-root";
    rootRow.textContent = "移到根目录";
    panel.appendChild(rootRow);
  };

  /** 命中的可放置区：文件夹行 / 浮出来的根目录条。别的地方一律不算。 */
  const zoneAt = (t: HTMLElement | null): { dir: string; el: HTMLElement } | null => {
    if (!t) return null;
    const root = t.closest<HTMLElement>(".drop-root");
    if (root) return { dir: "", el: root };
    const folder = t.closest<HTMLElement>(".folder[data-path]");
    if (folder) return { dir: folder.dataset.path ?? "", el: folder };
    return null;
  };

  panel.addEventListener("dragstart", (ev) => {
    const row = (ev.target as HTMLElement | null)?.closest<HTMLElement>(".song[data-id]");
    const id = row?.dataset.id;
    if (!row || !id) return;
    dragging = id;
    const dt = ev.dataTransfer;
    if (dt) {
      // 不放真数据也放个纯文本：有 dataTransfer 才拖得动，也方便日后接外部文件
      dt.setData("text/plain", id);
      dt.effectAllowed = "move";
    }
    row.classList.add("dragging");
    showRoot();
  });

  const over = (ev: DragEvent) => {
    if (!dragging) return;
    const zone = zoneAt(ev.target as HTMLElement | null);
    // 已经在这个目录里了：不给放，光标保持「禁止」，省得白搬一次还闪一下
    if (!zone || hooks.folderOf(dragging) === zone.dir) {
      clearHot();
      return;
    }
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = "move";
    if (hot !== zone.el) {
      clearHot();
      hot = zone.el;
      hot.classList.add("drop-into");
    }
  };

  // dragover 和 dragenter 都走同一套：Chromium 只「进入」而不再移动时不一定补发
  // dragover，只挂 dragover 的话刚进到落点条上会没有高亮（拖到最底部就停住很常见）。
  panel.addEventListener("dragover", over);
  panel.addEventListener("dragenter", over);

  panel.addEventListener("dragleave", (ev) => {
    // 只在真正离开面板时清高亮；在行之间移动时 relatedTarget 还在面板里
    const to = ev.relatedTarget as Node | null;
    if (!to || !panel.contains(to)) clearHot();
  });

  panel.addEventListener("drop", (ev) => {
    const id = dragging;
    if (!id) return;
    const zone = zoneAt(ev.target as HTMLElement | null);
    ev.preventDefault();
    // 先收掉临时状态再回调：回调会整列表重画，
    // 反过来的话 remove() 打在已经不在文档里的节点上，白跑一趟
    hideRoot();
    dragging = null;
    if (zone && hooks.folderOf(id) !== zone.dir) hooks.onMove(id, zone.dir);
  });

  panel.addEventListener("dragend", () => {
    // 松手在窗口外、按 Esc 取消时只会走到这里（没有 drop）
    list.querySelectorAll(".song.dragging").forEach((el) => el.classList.remove("dragging"));
    hideRoot();
    dragging = null;
  });
}
