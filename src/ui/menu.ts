// 右键菜单。
//
// 只有一个实例：开第二个之前先把上一个关掉，否则坐标一歪就叠成两层。
// 位置先贴鼠标，超出右/下边缘就翻回来 —— 侧栏贴左，菜单往右展开，简单夹一下够用。

export interface MenuItem {
  /** 分隔线可以不写标签；只写 hint 的条目会当成小标题 */
  label?: string;
  /** 名字右侧的灰字（路径、数量这类补充说明） */
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  /** 独占一行的分隔线 */
  sep?: boolean;
  onPick?: () => void;
}

let opened: HTMLElement | null = null;

export function closeMenu(): void {
  opened?.remove();
  opened = null;
}

export function isMenuOpen(): boolean {
  return opened !== null;
}

export function openMenu(x: number, y: number, items: MenuItem[]): void {
  closeMenu();

  const el = document.createElement("div");
  el.className = "ctx";
  el.setAttribute("role", "menu");

  for (const it of items) {
    if (it.sep) {
      const line = document.createElement("div");
      line.className = "ctx-sep";
      el.appendChild(line);
      continue;
    }
    const b = document.createElement("button");
    b.type = "button";
    b.className = it.danger ? "ctx-item danger" : "ctx-item";
    b.setAttribute("role", "menuitem");
    b.disabled = it.disabled === true;
    const cap = document.createElement("span");
    cap.textContent = it.label ?? "";
    b.appendChild(cap);
    if (it.hint) {
      const h = document.createElement("i");
      h.textContent = it.hint;
      b.appendChild(h);
    }
    b.onclick = (ev) => {
      ev.stopPropagation();
      closeMenu();
      it.onPick?.();
    };
    el.appendChild(b);
  }

  // 先摆到视野外量一次，知道尺寸才能翻边；量完再定位，不会看到闪一下
  el.style.left = "-9999px";
  el.style.top = "0";
  document.body.appendChild(el);
  const r = el.getBoundingClientRect();
  const left = Math.max(8, Math.min(x, window.innerWidth - r.width - 8));
  const top = Math.max(8, Math.min(y, window.innerHeight - r.height - 8));
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
  opened = el;
}

// 点别处 / Esc / 窗口失焦 / 滚动都关掉。用捕获阶段，先于行的 click 处理，
// 免得菜单还没收就先把底下的曲谱选中了。
document.addEventListener(
  "pointerdown",
  (ev) => {
    if (opened && !opened.contains(ev.target as Node)) closeMenu();
  },
  true,
);
document.addEventListener("keydown", (ev) => {
  if (ev.key === "Escape" && opened) {
    ev.stopPropagation();
    closeMenu();
  }
});
window.addEventListener("blur", closeMenu);
window.addEventListener("resize", closeMenu);
