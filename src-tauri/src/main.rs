#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use tauri::{PhysicalPosition, WebviewWindow};

// 便携版语义：所有数据都跟着 exe 走，不写用户目录
fn exe_dir() -> PathBuf {
    std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|d| d.to_path_buf()))
        .unwrap_or_else(|| PathBuf::from("."))
}

fn sanitize(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if "\\/:*?\"<>|".contains(c) || c.is_control() {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned.trim();
    // 文件名别太长：Windows 整条路径限 260 字，留点余量给「曲谱/」和序号
    let capped: String = trimmed.chars().take(80).collect();
    if capped.trim().is_empty() {
        "未命名".to_string()
    } else {
        capped.trim().to_string()
    }
}

// 前端只给 base64（canvas.toDataURL 就是这格式），这里自己解，
// 不为一个解码函数再拉一个 crate —— 也会让 release 包的依赖面变大。
fn b64_decode(s: &str) -> Result<Vec<u8>, String> {
    let mut out = Vec::with_capacity(s.len() * 3 / 4);
    let mut buf: u32 = 0;
    let mut bits: u32 = 0;

    for &b in s.trim().as_bytes() {
        let v = match b {
            b'A'..=b'Z' => b - b'A',
            b'a'..=b'z' => b - b'a' + 26,
            b'0'..=b'9' => b - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            b'=' => break,
            b'\n' | b'\r' | b' ' => continue,
            _ => return Err("base64 里有非法字符".into()),
        } as u32;
        buf = (buf << 6) | v;
        bits += 6;
        if bits >= 8 {
            bits -= 8;
            out.push((buf >> bits) as u8);
        }
    }

    Ok(out)
}

fn write_image(base: &Path, name: &str, index: u32, bytes: &[u8]) -> Result<PathBuf, String> {
    let dir = base.join("图片");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let file = if index == 0 {
        format!("{}.png", sanitize(name))
    } else {
        format!("{}-{}.png", sanitize(name), index)
    };
    let path = dir.join(file);
    fs::write(&path, bytes).map_err(|e| e.to_string())?;
    Ok(path)
}

#[tauri::command]
fn save_image(name: String, index: u32, base64: String) -> Result<String, String> {
    let bytes = b64_decode(&base64)?;
    write_image(&exe_dir(), &name, index, &bytes).map(|p| p.to_string_lossy().to_string())
}

// --- 曲谱库：一份谱 = 一个文件 ---------------------------------------------
// 真相源是 exe 旁「曲谱」目录里的 .chordpro 文本。应用只做索引与渲染，
// 用户在资源管理器里改、加、删、改名，都能被认回来。

fn library_dir() -> PathBuf {
    exe_dir().join("曲谱")
}

/// 只接受「曲谱/」之内的相对路径：挡掉绝对路径、`..` 和盘符，
/// 免得前端一个 bug 就把文件写到系统目录里去。
fn safe_rel(rel: &str) -> Result<PathBuf, String> {
    if rel.trim().is_empty() {
        return Err("路径为空".into());
    }
    let p = Path::new(rel);
    if p.is_absolute() {
        return Err("只接受相对路径".into());
    }
    let mut out = PathBuf::new();
    for c in p.components() {
        match c {
            Component::Normal(s) => out.push(s),
            Component::CurDir => {}
            _ => return Err("路径不能包含 .. 或盘符".into()),
        }
    }
    if out.as_os_str().is_empty() {
        return Err("路径为空".into());
    }
    Ok(out)
}

const SONG_EXT: [&str; 5] = ["chordpro", "pro", "cho", "crd", "txt"];

fn is_song_file(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| SONG_EXT.contains(&e.to_ascii_lowercase().as_str()))
        .unwrap_or(false)
}

fn mtime_ms(md: &fs::Metadata) -> u64 {
    md.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

/// 前端不引第三方依赖，base64 在这里编/解：读文件时给 base64，
/// 让浏览器用 TextDecoder 自己判 UTF-8 / GBK（本机已有那套逻辑）。
fn b64_encode(bytes: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((bytes.len() + 2) / 3 * 4);
    for chunk in bytes.chunks(3) {
        let b = [
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        ];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            T[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            T[n as usize & 63] as char
        } else {
            '='
        });
    }
    out
}

fn walk_songs(dir: &Path, base: &Path, out: &mut Vec<(String, String, u64)>) {
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    for ent in rd.flatten() {
        let name = ent.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let path = ent.path();
        let Ok(md) = ent.metadata() else { continue };
        if md.is_dir() {
            walk_songs(&path, base, out);
            continue;
        }
        if !is_song_file(&path) {
            continue;
        }
        let Ok(bytes) = fs::read(&path) else { continue };
        let rel = path
            .strip_prefix(base)
            .unwrap_or(&path)
            .to_string_lossy()
            .replace('\\', "/");
        out.push((rel, b64_encode(&bytes), mtime_ms(&md)));
    }
}

/// 一次把整库读给前端（几千首也就几 MB，比几千次 IPC 快得多）。
/// 返回 [相对路径, base64 正文, 修改时间(ms)]。
#[tauri::command]
fn load_library() -> Result<Vec<(String, String, u64)>, String> {
    let base = library_dir();
    fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    walk_songs(&base, &base, &mut out);
    out.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(out)
}

fn stem_of(rel: &Path) -> String {
    rel.file_stem()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default()
}

/// 重名不覆盖：`成都.chordpro` → `成都 (2).chordpro`。
/// `except` 是当前文件自己：目录前缀要跟着它走 —— 改标题只是换文件名，
/// 不许把谱从「赵雷/」里挪到库根（早先这里丢了 parent，一改名就掉出文件夹）；
/// 回到原名也不算冲突。
fn unique_rel(dir: &Path, title: &str, except: Option<&Path>) -> PathBuf {
    let base = sanitize(title);
    // 根目录的谱 parent 是空路径，join 出来还是同一个相对路径
    let parent = except.and_then(|p| p.parent()).unwrap_or(Path::new(""));
    for n in 1..=999 {
        let name = if n == 1 {
            base.clone()
        } else {
            format!("{base} ({n})")
        };
        let rel = parent.join(format!("{name}.chordpro"));
        if except == Some(rel.as_path()) || !dir.join(&rel).exists() {
            return rel;
        }
    }
    // 999 个同名还没空位，基本只剩程序 bug，给个带毫秒的兜底名字
    let stamp = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    parent.join(format!("{base}-{stamp}.chordpro"))
}

/// 先写临时文件再覆盖，断电不会留下半截谱。
fn write_text(dir: &Path, rel: &Path, content: &str) -> Result<PathBuf, String> {
    let target = dir.join(rel);
    if let Some(parent) = target.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let tmp = target.with_extension("chordpro.tmp");
    fs::write(&tmp, content.as_bytes()).map_err(|e| e.to_string())?;
    fs::copy(&tmp, &target).map_err(|e| e.to_string())?;
    let _ = fs::remove_file(&tmp);
    Ok(target)
}

/// 保存一首：`path` 为空表示新谱（按标题起名）；`file_title` 是给当前文件起名的那个标题，
/// 用来自动跟随改名——用户手动改过的文件名（stem 与 file_title 不符）不碰。
fn save_into(
    dir: &Path,
    path: &str,
    content: &str,
    title: &str,
    file_title: &str,
) -> Result<String, String> {
    fs::create_dir_all(dir).map_err(|e| e.to_string())?;

    let mut rel = if path.trim().is_empty() {
        PathBuf::new()
    } else {
        safe_rel(path)?
    };

    let auto_named = rel.as_os_str().is_empty() || stem_of(&rel) == sanitize(file_title);

    if auto_named {
        let want = unique_rel(dir, title, Some(&rel));
        if rel.as_os_str().is_empty() {
            rel = want;
        } else if want != rel {
            let from = dir.join(&rel);
            let to = dir.join(&want);
            if let Some(parent) = to.parent() {
                fs::create_dir_all(parent).map_err(|e| e.to_string())?;
            }
            fs::rename(&from, &to).map_err(|e| e.to_string())?;
            rel = want;
        }
    }

    write_text(dir, &rel, content)?;
    Ok(rel.to_string_lossy().replace('\\', "/"))
}

#[tauri::command]
fn save_song_file(
    path: String,
    content: String,
    title: String,
    file_title: String,
) -> Result<String, String> {
    save_into(&library_dir(), &path, &content, &title, &file_title)
}

/// 让 Windows 原生标题栏跟着应用主题走：界面是浅色时标题栏也刷浅，
/// 否则浅色窗口顶着一条黑标题栏，接缝很明显。按钮仍是系统原生的。
#[tauri::command]
fn set_window_theme(window: tauri::WebviewWindow, dark: bool) -> Result<(), String> {
    let theme = if dark { tauri::Theme::Dark } else { tauri::Theme::Light };
    window.set_theme(Some(theme)).map_err(|e| e.to_string())
}

// --- 系统字体清单 -------------------------------------------------------------
// 供设置面板的「界面字体」列全本机字体。用 fontdb 扫系统字体目录并读字体文件里的
// 名称表，比查注册表可靠（注册表条目名混着样式后缀和竖排变体，没法直接当族名用）。

fn font_db() -> &'static fontdb::Database {
    static DB: std::sync::OnceLock<fontdb::Database> = std::sync::OnceLock::new();
    DB.get_or_init(|| {
        let mut db = fontdb::Database::new();
        db.load_system_fonts();
        db
    })
}

/// 返回 [英文族名（CSS 里直接用）, 展示名（有中文名就给中文）, 其它族名（供搜索）]
#[tauri::command]
fn list_system_fonts() -> Vec<(String, String, Vec<String>)> {
    struct Acc {
        family: String,
        zh: Option<String>,
        aliases: Vec<String>,
    }
    let mut acc: std::collections::BTreeMap<String, Acc> = std::collections::BTreeMap::new();

    for face in font_db().faces() {
        // 同一族名的粗体/斜体是多个 face，只在第一次遇到时收
        let mut en: Option<String> = None;
        let mut zh: Option<String> = None;
        for (name, lang) in &face.families {
            if name.starts_with('@') {
                continue; // "@微软雅黑" 是竖排变体，不是独立的字体
            }
            match lang {
                fontdb::Language::English_UnitedStates
                | fontdb::Language::English_UnitedKingdom => {
                    if en.is_none() {
                        en = Some(name.clone());
                    }
                }
                fontdb::Language::Chinese_PeoplesRepublicOfChina
                | fontdb::Language::Chinese_Taiwan
                | fontdb::Language::Chinese_Singapore
                | fontdb::Language::Chinese_HongKongSAR
                | fontdb::Language::Chinese_MacaoSAR => {
                    if zh.is_none() {
                        zh = Some(name.clone());
                    }
                }
                _ => {}
            }
        }
        let en = match en.or_else(|| face.families.first().map(|f| f.0.clone())) {
            Some(e) if !e.starts_with('@') => e,
            Some(_) => continue,
            None => continue,
        };
        let key = en.to_lowercase();
        let entry = acc
            .entry(key)
            .or_insert_with(|| Acc { family: en.clone(), zh: None, aliases: Vec::new() });
        if entry.zh.is_none() {
            entry.zh = zh.clone();
        }
        for (n, _) in &face.families {
            if n.eq_ignore_ascii_case(&en) {
                continue;
            }
            if !entry.aliases.iter().any(|a| a.eq_ignore_ascii_case(n)) {
                entry.aliases.push(n.clone());
            }
        }
    }

    let mut out: Vec<(String, String, Vec<String>)> = acc
        .into_values()
        .filter(|a| !is_icon_font(&a.family))
        .map(|a| (a.family.clone(), a.zh.unwrap_or_else(|| a.family.clone()), a.aliases))
        .collect();
    out.sort_by(|x, y| x.1.to_lowercase().cmp(&y.1.to_lowercase()));
    out
}

/// 图标/符号字体（Wingdings 那类）不能当界面字体用：选中后连字体名都是乱码，
/// 从清单里剔掉，省得用户点进去一脸问号
fn is_icon_font(family: &str) -> bool {
    const JUNK: [&str; 12] = [
        "wingdings",
        "webdings",
        "marlett",
        "bookshelf symbol",
        "ms reference",
        "mdl2",
        "fluent icons",
        "segoe ui emoji",
        "segoe ui symbol",
        "hololens",
        "mt extra",
        "symbol",
    ];
    let low = family.to_lowercase();
    JUNK.iter().any(|j| low.contains(j))
}

/// 在某个子目录里找一个没被占用的名字（导入外来文件用，绝不覆盖已有谱）
fn unique_in(dir: &Path, sub: &Path, title: &str) -> PathBuf {
    let base = sanitize(title);
    for n in 1..=999 {
        let name = if n == 1 {
            base.clone()
        } else {
            format!("{base} ({n})")
        };
        let rel = sub.join(format!("{name}.chordpro"));
        if !dir.join(&rel).exists() {
            return rel;
        }
    }
    let stamp = std::time::SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    sub.join(format!("{base}-{stamp}.chordpro"))
}

/// 导入：落在 path 所在的子目录，文件名按标题重新起，重名加序号。
#[tauri::command]
fn import_song(path: String, content: String, title: String) -> Result<String, String> {
    let dir = library_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let rel = safe_rel(&path)?;
    let sub = rel.parent().map(|p| p.to_path_buf()).unwrap_or_default();
    let target = unique_in(&dir, &sub, &title);
    write_text(&dir, &target, &content)?;
    Ok(target.to_string_lossy().replace('\\', "/"))
}

fn trash_into(bin: &Path, dir: &Path, path: &str) -> Result<PathBuf, String> {
    let rel = safe_rel(path)?;
    let from = dir.join(&rel);
    fs::create_dir_all(bin).map_err(|e| e.to_string())?;
    let name = rel
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let mut to = bin.join(&name);
    let mut n = 2;
    while to.exists() {
        let stem = Path::new(&name)
            .file_stem()
            .map(|s| s.to_string_lossy().to_string())
            .unwrap_or_default();
        to = bin.join(format!("{stem} ({n}).chordpro"));
        n += 1;
    }
    fs::rename(&from, &to).map_err(|e| e.to_string())?;
    Ok(to)
}

/// 删除 = 移到「数据/回收站」，误删能捡回来。
#[tauri::command]
fn trash_song(path: String) -> Result<String, String> {
    let bin = exe_dir().join("数据").join("回收站");
    trash_into(&bin, &library_dir(), &path).map(|p| p.to_string_lossy().to_string())
}

/// 建文件夹的实体：逐段清掉非法字符，重名加 ` (2)`，不覆盖已有的目录。
fn make_folder(dir: &Path, rel: &str) -> Result<PathBuf, String> {
    let safe = safe_rel(rel)?;
    let mut clean = PathBuf::new();
    for c in safe.components() {
        if let Component::Normal(s) = c {
            clean.push(sanitize(&s.to_string_lossy()));
        }
    }
    let (parent, stem) = match (clean.parent(), clean.file_name()) {
        (Some(p), Some(s)) => (p.to_path_buf(), s.to_string_lossy().to_string()),
        _ => return Err("文件夹名为空".into()),
    };
    let mut target = clean.clone();
    let mut n = 2;
    while dir.join(&target).exists() {
        target = parent.join(format!("{stem} ({n})"));
        n += 1;
    }
    fs::create_dir_all(dir.join(&target)).map_err(|e| e.to_string())?;
    Ok(target)
}

/// 右键「新建文件夹」：路径可以是 `民谣`，也可以是 `民谣/老歌`。返回最终相对路径。
#[tauri::command]
fn create_folder(path: String) -> Result<String, String> {
    let dir = library_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    make_folder(&dir, &path).map(|p| p.to_string_lossy().replace('\\', "/"))
}

fn walk_dirs(dir: &Path, base: &Path, out: &mut Vec<String>) {
    let Ok(rd) = fs::read_dir(dir) else {
        return;
    };
    for ent in rd.flatten() {
        let name = ent.file_name().to_string_lossy().to_string();
        if name.starts_with('.') {
            continue;
        }
        let path = ent.path();
        let Ok(md) = ent.metadata() else { continue };
        if !md.is_dir() {
            continue;
        }
        if let Ok(rel) = path.strip_prefix(base) {
            out.push(rel.to_string_lossy().replace('\\', "/"));
        }
        walk_dirs(&path, base, out);
    }
}

/// 空文件夹不会出现在曲谱列表里（那里面只有文件），所以目录要单独列一遍，
/// 否则刚建好的文件夹在树上是隐形的，得等到有歌放进去才冒出来。
#[tauri::command]
fn list_folders() -> Result<Vec<String>, String> {
    let base = library_dir();
    fs::create_dir_all(&base).map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    walk_dirs(&base, &base, &mut out);
    out.sort();
    Ok(out)
}

/// 右键「移动到」：把一首谱挪进别的文件夹，目标里重名就加序号，不覆盖。
#[tauri::command]
fn move_song(from: String, to_dir: String) -> Result<String, String> {
    let base = library_dir();
    let src = base.join(safe_rel(&from)?);
    if !src.is_file() {
        return Err("文件不在库里".into());
    }
    let dest = if to_dir.trim().is_empty() {
        base.clone()
    } else {
        base.join(safe_rel(&to_dir)?)
    };
    fs::create_dir_all(&dest).map_err(|e| e.to_string())?;

    let stem = stem_of(&src);
    let ext = src
        .extension()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_else(|| "chordpro".into());
    let mut target = dest.join(format!("{stem}.{ext}"));
    let mut n = 2;
    while target.exists() {
        target = dest.join(format!("{stem} ({n}).{ext}"));
        n += 1;
    }
    fs::rename(&src, &target).map_err(|e| e.to_string())?;
    Ok(target
        .strip_prefix(&base)
        .unwrap_or(&target)
        .to_string_lossy()
        .replace('\\', "/"))
}

/// 右键「重命名」：只改这一层的名字，位置不动，里面的曲谱原封跟着走。
/// 目标重名就加序号，不覆盖别人的目录；名字没变则原样返回。
fn rename_folder_in(dir: &Path, path: &str, name: &str) -> Result<PathBuf, String> {
    let rel = safe_rel(path)?;
    let from = dir.join(&rel);
    if !from.is_dir() {
        return Err("文件夹不存在".into());
    }
    let parent = rel.parent().map(|p| p.to_path_buf()).unwrap_or_default();
    let clean = sanitize(name);
    if clean.trim().is_empty() {
        return Err("文件夹名为空".into());
    }
    let mut target = parent.join(&clean);
    if dir.join(&target) == from {
        return Ok(target);
    }
    let mut n = 2;
    while dir.join(&target).exists() {
        target = parent.join(format!("{clean} ({n})"));
        n += 1;
    }
    fs::rename(&from, dir.join(&target)).map_err(|e| e.to_string())?;
    Ok(target)
}

#[tauri::command]
fn rename_folder(path: String, name: String) -> Result<String, String> {
    rename_folder_in(&library_dir(), &path, &name).map(|p| p.to_string_lossy().replace('\\', "/"))
}

/// 删文件夹：整个目录挪进「数据/回收站」，里面的曲谱跟着走，误删能捡回来。
#[tauri::command]
fn trash_folder(path: String) -> Result<String, String> {
    let bin = exe_dir().join("数据").join("回收站");
    let base = library_dir();
    let rel = safe_rel(&path)?;
    let from = base.join(&rel);
    if !from.is_dir() {
        return Err("文件夹不存在".into());
    }
    fs::create_dir_all(&bin).map_err(|e| e.to_string())?;
    let name = rel
        .file_name()
        .map(|s| s.to_string_lossy().to_string())
        .unwrap_or_default();
    let mut to = bin.join(&name);
    let mut n = 2;
    while to.exists() {
        to = bin.join(format!("{name} ({n})"));
        n += 1;
    }
    fs::rename(&from, &to).map_err(|e| e.to_string())?;
    Ok(to.to_string_lossy().to_string())
}

#[tauri::command]
fn open_library() -> Result<(), String> {
    let dir = library_dir();
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        let _ = std::process::Command::new("explorer")
            .arg(dir.as_os_str())
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 老库搬家前先把原始 JSON 原封不动留一份，出问题还能人工救。
#[tauri::command]
fn backup_legacy(json: String) -> Result<(), String> {
    let dir = exe_dir().join("数据");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let path = dir.join("旧库备份.json");
    if !path.exists() {
        fs::write(&path, json).map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// 记住上次的窗口几何（逻辑坐标，放进 exe 旁的「数据」目录，跟着程序走）
#[derive(Clone, Copy, Debug)]
struct Geom {
    w: f64,
    h: f64,
    x: f64,
    y: f64,
}

fn read_geom(path: &Path) -> Option<Geom> {
    let text = fs::read_to_string(path).ok()?;
    let mut it = text.split_whitespace();
    let w: f64 = it.next()?.parse().ok()?;
    let h: f64 = it.next()?.parse().ok()?;
    let x: f64 = it.next()?.parse().ok()?;
    let y: f64 = it.next()?.parse().ok()?;
    // 文件被改坏或读到半个值时，宁可不认，也别拿离谱的数字去放窗口
    if !(320.0..=20000.0).contains(&w) || !(240.0..=20000.0).contains(&h) {
        return None;
    }
    if !(-20000.0..=20000.0).contains(&x) || !(-20000.0..=20000.0).contains(&y) {
        return None;
    }
    Some(Geom { w, h, x, y })
}

fn save_geom(path: &Path, g: Geom) {
    let _ = fs::write(
        path,
        format!("{:.0} {:.0} {:.0} {:.0}", g.w, g.h, g.x, g.y),
    );
}

/// 目标矩形是否完整落在某个显示器的工作区里。
/// 换显示器、拔掉副屏、改缩放之后，上次的坐标可能已经越界，那就不能直接用。
fn inside_any_work_area(win: &WebviewWindow, x: f64, y: f64, w: f64, h: f64) -> bool {
    let Ok(mons) = win.available_monitors() else {
        return false;
    };
    mons.iter().any(|m| {
        let sf = m.scale_factor();
        let wa = m.work_area();
        let ax = wa.position.x as f64 / sf;
        let ay = wa.position.y as f64 / sf;
        let aw = wa.size.width as f64 / sf;
        let ah = wa.size.height as f64 / sf;
        // 留 4px 容差，边缘贴齐也算在里面
        x >= ax - 4.0 && y >= ay - 4.0 && x + w <= ax + aw + 4.0 && y + h <= ay + ah + 4.0
    })
}

/// build 之前就要知道窗口该多大：先按主显示器的可用区（已扣任务栏）定尺寸，
/// 建窗口时一次到位，就不会出现「先用默认尺寸弹出来、再跳一下」。
fn fit_size(app: &tauri::App, saved: Option<Geom>) -> (f64, f64) {
    let want_w = saved.map_or(1280.0, |g| g.w);
    let want_h = saved.map_or(840.0, |g| g.h);

    let Ok(Some(mon)) = app.primary_monitor() else {
        return (want_w, want_h);
    };
    let sf = mon.scale_factor();
    let wa = mon.work_area();
    let aw = wa.size.width as f64 / sf;
    let ah = wa.size.height as f64 / sf;

    // 这里只能估边框和标题栏的厚度（真实值要建完窗口才拿得到），给宽一点，
    // 让 100%/125%/150% 缩放和 Win10/Win11 的差异都盖得住
    let cap_w = (aw - 28.0).max(320.0);
    let cap_h = (ah - 60.0).max(240.0);

    (
        want_w.min(cap_w).max(320.0),
        want_h.min(cap_h).max(240.0),
    )
}

/// 把窗口摆进主显示器的可用区域：默认居中，上次的位置还在屏幕里就沿用。
fn place_window(win: &WebviewWindow, path: &Path, saved: Option<Geom>) {
    let Ok(Some(mon)) = win.primary_monitor() else {
        // 拿不到显示器信息（极少见）就退回系统居中，总比停在默认偏下的位置好
        let _ = win.center();
        return;
    };
    let sf = mon.scale_factor();
    let wa = mon.work_area();
    let ax = wa.position.x as f64 / sf;
    let ay = wa.position.y as f64 / sf;
    let aw = wa.size.width as f64 / sf;
    let ah = wa.size.height as f64 / sf;

    // 用真实外框（含边框、标题栏）来算，避免窗口贴边时被吃掉几个像素
    let outer = win.outer_size().unwrap_or_default();
    let ow = outer.width as f64 / sf;
    let oh = outer.height as f64 / sf;

    // 上次的位置能用就沿用（换显示器、拔副屏后可能已经越界，那就不要了）
    let (x, y) = match saved {
        Some(g) if inside_any_work_area(win, g.x, g.y, ow, oh) => (g.x, g.y),
        _ => (
            ax + ((aw - ow) * 0.5).max(0.0),
            ay + ((ah - oh) * 0.5).max(0.0),
        ),
    };
    let _ = win.set_position(PhysicalPosition::new(
        (x * sf).round() as i32,
        (y * sf).round() as i32,
    ));

    // 关窗口时把当前几何记下来（存逻辑坐标，换 DPI 也不失真）
    let win2 = win.clone();
    let path = path.to_path_buf();
    win.on_window_event(move |event| {
        if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
            if win2.is_minimized().unwrap_or(false) || win2.is_maximized().unwrap_or(false) {
                return; // 这两个状态下的尺寸不是用户想要的常态，别覆盖
            }
            let (Ok(size), Ok(pos)) = (win2.inner_size(), win2.outer_position()) else {
                return;
            };
            let sf = win2.scale_factor().unwrap_or(1.0);
            save_geom(
                &path,
                Geom {
                    w: (size.width as f64 / sf).round(),
                    h: (size.height as f64 / sf).round(),
                    x: (pos.x as f64 / sf).round(),
                    y: (pos.y as f64 / sf).round(),
                },
            );
        }
    });
}

fn main() {
    // WebView2 的用户数据（localStorage 就住这儿）也放到 exe 旁边，
    // 否则换台机器拷走 exe，谱就没了。
    let data_dir = exe_dir().join("数据");
    let _ = fs::create_dir_all(&data_dir);
    let geom_path = data_dir.join("window.txt");
    let saved = read_geom(&geom_path);

    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![
            save_song_file,
            import_song,
            save_image,
            load_library,
            list_folders,
            create_folder,
            rename_folder,
            move_song,
            trash_song,
            trash_folder,
            open_library,
            backup_legacy,
            set_window_theme,
            list_system_fonts
        ])
        .setup(move |app| {
            let (w, h) = fit_size(app, saved);
            let win = tauri::WebviewWindowBuilder::new(app.handle(), "main", tauri::WebviewUrl::default())
                .title("Capova")
                .inner_size(w, h)
                // 最小尺寸不能设太大：小屏笔记本上它会被系统当成硬下限，反而把窗口顶出屏幕
                .min_inner_size(640.0, 420.0)
                .visible(false)
                .data_directory(data_dir.clone())
                .build()?;
            // 先摆好再显示：位置要等窗口建完才知道边框多厚，隐藏着摆不会看到闪动
            place_window(&win, &geom_path, saved);
            win.show()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn saves_new_song_and_sanitizes_names() {
        let dir = std::env::temp_dir().join("capova_lib_test_new");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let rel = save_into(&dir, "", "{title: x}", "a/b:c", "").unwrap();
        assert_eq!(rel, "a_b_c.chordpro");
        assert_eq!(fs::read_to_string(dir.join(&rel)).unwrap(), "{title: x}");

        let blank = save_into(&dir, "", "y", "   ", "").unwrap();
        assert_eq!(blank, "未命名.chordpro");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn duplicate_titles_get_numbered_not_overwritten() {
        let dir = std::env::temp_dir().join("capova_lib_test_dup");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let a = save_into(&dir, "", "one", "成都", "").unwrap();
        let b = save_into(&dir, "", "two", "成都", "").unwrap();
        let c = save_into(&dir, "", "three", "成都", "").unwrap();
        assert_eq!(a, "成都.chordpro");
        assert_eq!(b, "成都 (2).chordpro");
        assert_eq!(c, "成都 (3).chordpro");
        assert_eq!(fs::read_to_string(dir.join(&a)).unwrap(), "one");
        assert_eq!(fs::read_to_string(dir.join(&b)).unwrap(), "two");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn renames_only_auto_named_files() {
        let dir = std::env::temp_dir().join("capova_lib_test_rename");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        // 自动命名的文件跟着标题走
        let rel = save_into(&dir, "", "v1", "晚风", "晚风").unwrap();
        let moved = save_into(&dir, &rel, "v2", "晚风 2024", "晚风").unwrap();
        assert_eq!(moved, "晚风 2024.chordpro");
        assert!(!dir.join("晚风.chordpro").exists());
        assert_eq!(fs::read_to_string(dir.join(&moved)).unwrap(), "v2");

        // 用户手动改过名（stem 与 file_title 不符）就不动文件名
        let manual = save_into(&dir, "自己起的名字.chordpro", "v3", "晚风", "晚风 2024").unwrap();
        assert_eq!(manual, "自己起的名字.chordpro");
        assert_eq!(fs::read_to_string(dir.join(&manual)).unwrap(), "v3");

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_path_escape() {
        assert!(safe_rel("../evil.chordpro").is_err());
        assert!(safe_rel("a/../../evil.chordpro").is_err());
        assert!(safe_rel("C:/Windows/evil.chordpro").is_err());
        assert!(safe_rel("/etc/passwd").is_err());
        assert!(safe_rel("").is_err());
        assert_eq!(
            safe_rel("歌手/成都.chordpro")
                .unwrap()
                .to_string_lossy()
                .replace('\\', "/"),
            "歌手/成都.chordpro"
        );
        assert!(safe_rel("./成都.chordpro").is_ok());
    }

    #[test]
    fn creates_nested_folders_and_numbers_duplicates() {
        let dir = std::env::temp_dir().join("capova_lib_test_folder");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        let a = make_folder(&dir, "民谣").unwrap();
        assert!(dir.join(&a).is_dir());

        // 同名不合并：第二次数到 (2)
        let b = make_folder(&dir, "民谣").unwrap();
        assert_ne!(a, b);
        assert!(dir.join(&b).is_dir());

        // 子目录：父目录不存在也要能建出来
        let c = make_folder(&dir, "民谣/老歌").unwrap();
        assert_eq!(c.to_string_lossy().replace('\\', "/"), "民谣/老歌");
        assert!(dir.join(&c).is_dir());

        // 非法字符替换掉（冒号在 Windows 上是盘符，会被 safe_rel 挡掉，这里用星号），
        // `..` 同样被挡在 safe_rel
        let d = make_folder(&dir, "a*b").unwrap();
        assert!(dir.join(&d).is_dir());
        assert!(make_folder(&dir, "../逃逸").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn renames_folder_in_place_with_duplicates() {
        let dir = std::env::temp_dir().join("capova_lib_test_rename");
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).unwrap();

        fs::create_dir_all(dir.join("民谣/老歌")).unwrap();
        fs::write(dir.join("民谣/老歌/成都.chordpro"), "keep me").unwrap();
        fs::create_dir_all(dir.join("摇滚")).unwrap();

        // 改名之后曲谱原封在里头
        let to = rename_folder_in(&dir, "民谣", "民谣弹唱").unwrap();
        assert_eq!(to.to_string_lossy().replace('\\', "/"), "民谣弹唱");
        assert!(!dir.join("民谣").exists());
        assert_eq!(
            fs::read_to_string(dir.join("民谣弹唱/老歌/成都.chordpro")).unwrap(),
            "keep me"
        );

        // 子目录改名留在父目录里，不会跑到根上
        let sub = rename_folder_in(&dir, "民谣弹唱/老歌", "旧歌").unwrap();
        assert_eq!(sub.to_string_lossy().replace('\\', "/"), "民谣弹唱/旧歌");

        // 撞名加序号，不覆盖已有的「摇滚」
        let clash = rename_folder_in(&dir, "民谣弹唱", "摇滚").unwrap();
        assert_eq!(clash.to_string_lossy().replace('\\', "/"), "摇滚 (2)");
        assert!(dir.join("摇滚").is_dir());

        // 名字没变 = 原样返回，不动磁盘
        let same = rename_folder_in(&dir, "摇滚", "摇滚").unwrap();
        assert_eq!(same.to_string_lossy().replace('\\', "/"), "摇滚");

        // 不存在的目录 / 越界路径都得挡住
        assert!(rename_folder_in(&dir, "没有这个夹", "随便").is_err());
        assert!(rename_folder_in(&dir, "../逃逸", "随便").is_err());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn trash_moves_instead_of_deleting() {
        let dir = std::env::temp_dir().join("capova_lib_test_trash");
        let bin = std::env::temp_dir().join("capova_lib_test_bin");
        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&bin);
        fs::create_dir_all(&dir).unwrap();

        let rel = save_into(&dir, "", "keep me", "旧吉他", "").unwrap();
        let moved = trash_into(&bin, &dir, &rel).unwrap();
        assert!(!dir.join(&rel).exists());
        assert_eq!(fs::read_to_string(&moved).unwrap(), "keep me");

        // 同名再删一次也不能覆盖回收站里的第一份
        let rel2 = save_into(&dir, "", "second", "旧吉他", "").unwrap();
        let moved2 = trash_into(&bin, &dir, &rel2).unwrap();
        assert_ne!(moved, moved2);
        assert_eq!(fs::read_to_string(&moved2).unwrap(), "second");

        let _ = fs::remove_dir_all(&dir);
        let _ = fs::remove_dir_all(&bin);
    }

    #[test]
    fn base64_encodes_with_padding() {
        assert_eq!(b64_encode(b"PNG\x01\x02"), "UE5HAQI=");
        assert_eq!(b64_encode(b"ab"), "YWI=");
        assert_eq!(b64_encode(b"abc"), "YWJj");
        assert_eq!(b64_encode("曲".as_bytes()), "5puy");
    }

    #[test]
    fn base64_roundtrip_and_png_write() {
        // "PNG\x01\x02" 的 base64，带换行，模拟前端 toDataURL 去掉前缀后的样子
        let bytes = b64_decode("UE5HAQI=").unwrap();
        assert_eq!(bytes, b"PNG\x01\x02");

        let base = std::env::temp_dir().join("tabdesk_image_test");
        let _ = fs::remove_dir_all(&base);

        let single = write_image(&base, "晚风/v1", 0, &bytes).unwrap();
        assert!(single.ends_with("图片/晚风_v1.png"), "path={single:?}");

        let page = write_image(&base, "晚风", 2, &bytes).unwrap();
        assert!(page.ends_with("图片/晚风-2.png"), "path={page:?}");
        assert_eq!(fs::read(&page).unwrap(), bytes);

        assert!(b64_decode("不是 base64").is_err());
        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn lists_system_fonts_deduped_and_named() {
        let fonts = list_system_fonts();
        assert!(!fonts.is_empty(), "本机不可能一个字体都没有");
        // 族名唯一（已按小写去重），展示名不空
        let mut seen = std::collections::HashSet::new();
        for (family, name, aliases) in &fonts {
            assert!(!family.is_empty() && !name.is_empty());
            assert!(seen.insert(family.to_lowercase()), "重复族名: {family}");
            assert!(aliases.iter().all(|a| !a.eq_ignore_ascii_case(family)));
        }
        // Windows 上这几款一定在
        let names: Vec<&str> = fonts.iter().map(|(f, _, _)| f.as_str()).collect();
        for expect in ["Microsoft YaHei", "SimSun"] {
            assert!(
                names.iter().any(|n| n.eq_ignore_ascii_case(expect)),
                "缺 {expect}"
            );
        }
    }
}
