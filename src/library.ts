// 曲谱库的落盘层：桌面版走 Tauri 命令（一份谱 = 曲谱/ 下一个文件），
// 浏览器里（npm run dev / 自动化脚本）退回 localStorage，接口保持一致。
//
// 为什么 base64：读文件时不知道是 UTF-8 还是 GBK，交给浏览器 TextDecoder 判最省事，
// 也避免为了一行解码在 Rust 侧多拉一个 crate。

export interface FileSong {
  /** 相对「曲谱/」的路径，同时充当 id */
  id: string;
  source: string;
  mtime: number;
}

type Internals = {
  invoke?: (cmd: string, args?: Record<string, unknown>) => Promise<unknown>;
};

function internals(): Internals | undefined {
  return (window as unknown as { __TAURI_INTERNALS__?: Internals }).__TAURI_INTERNALS__;
}

export function isDesktop(): boolean {
  return typeof internals()?.invoke === "function";
}

async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const fn = internals()?.invoke;
  if (typeof fn !== "function") throw new Error("不在桌面环境");
  return (await fn(cmd, args)) as T;
}

export function decodeBytes(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let text = new TextDecoder("utf-8").decode(bytes);
  if (text.includes("\uFFFD")) {
    try {
      text = new TextDecoder("gbk").decode(bytes);
    } catch {
      /* 保留 utf-8 结果 */
    }
  }
  return text;
}

function b64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

/** 整库读一遍。[相对路径, base64, mtime] 由 Rust 一次返回。 */
export async function loadLibrary(): Promise<FileSong[]> {
  const rows = await call<[string, string, number][]>("load_library");
  return rows.map(([id, b64, mtime]) => ({ id, source: decodeBytes(b64ToBytes(b64)), mtime }));
}

/** 写一首。path 为空 = 新建（按 title 起名）；返回最终路径（可能因重名或改名而变）。 */
export async function saveSongFile(o: {
  id: string;
  content: string;
  title: string;
  fileTitle: string;
}): Promise<string> {
  return call<string>("save_song_file", {
    path: o.id,
    content: o.content,
    title: o.title,
    fileTitle: o.fileTitle,
  });
}

/** 导入外来文件：落在 rel 指定的子目录里，同名自动加序号，绝不覆盖。 */
export async function importSong(o: {
  rel: string;
  content: string;
  title: string;
}): Promise<string> {
  return call<string>("import_song", { path: o.rel, content: o.content, title: o.title });
}

export async function trashSong(id: string): Promise<string> {
  return call<string>("trash_song", { path: id });
}

/** 整库里的所有目录（含空目录）：树要靠它显示刚建好还没有谱的文件夹 */
export async function listFolders(): Promise<string[]> {
  return call<string[]>("list_folders");
}

/** 新建文件夹，path 可以是 `民谣` 或 `民谣/老歌`；返回最终相对路径（重名会带序号） */
export async function createFolder(path: string): Promise<string> {
  return call<string>("create_folder", { path });
}

/** 把一首谱挪进另一个文件夹（空串 = 根目录），返回新路径 */
export async function moveSong(from: string, toDir: string): Promise<string> {
  return call<string>("move_song", { from, toDir });
}

/** 重命名文件夹（只改这一层，里面的谱不动）；返回最终相对路径（重名会带序号） */
export async function renameFolder(path: string, name: string): Promise<string> {
  return call<string>("rename_folder", { path, name });
}

/** 删整个文件夹（连带里面的谱），移到「数据/回收站」 */
export async function trashFolder(path: string): Promise<string> {
  return call<string>("trash_folder", { path });
}

export async function openLibrary(): Promise<void> {
  await call("open_library");
}

export async function backupLegacy(json: string): Promise<void> {
  await call("backup_legacy", { json });
}

/** 本机全部系统字体：[英文族名（CSS 直接用）, 展示名（有中文给中文）, 其它族名] */
export async function listSystemFonts(): Promise<[string, string, string[]][]> {
  return call<[string, string, string[]][]>("list_system_fonts");
}
