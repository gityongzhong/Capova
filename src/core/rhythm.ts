// 节奏型 / 扫弦型。
//
// 记法：空格分拍，一拍一组字符。
//   D 下扫   U 上扫   X 切音   - 休止   T/1/2/3/4 分解指法（拇指、食、中、无名、小指）
// 4/4 的经典写法是 `D DU UDU` —— 第 1 拍下、第 2 拍下上、第 3 拍上下上、第 4 拍空。
//
// 一拍里的字符数决定细分：1 个是正拍，2 个是八分，3 个是三连/切分，4 个是十六分。
// 这样写谱的人不用去数十六个格子，代价是「八个连续的八分下扫」必须写成 `DU DU DU DU`
// 而不是 `DUDUDUDU`（后者会被读成一拍八下，超出 4 个的部分丢掉）。
//
// 这个模块只出数据，不碰 DOM 也不碰 Canvas。节奏带画出来的东西全是普通文字
// （箭头、叉、数字），所以谱面和分享图走的是同一套文字测量与绘制，不会出现
// 「屏幕上一个样、图上另一个样」。这里只负责把一行字解析成拍。

/** 一格里能出现的东西；空串表示休止符占位（不画，但位置留着） */
export type Slot = "D" | "U" | "X" | "T" | "1" | "2" | "3" | "4" | "";

export interface RhythmBeat {
  slots: Slot[];
}

export interface Rhythm {
  /** 原文，写回源码 / 存进 data 属性用 */
  raw: string;
  beats: RhythmBeat[];
}

const WANTED = "DUXT1234";
/** 一拍最多切四份，再多画出来也看不清 */
const MAX_SLOTS = 4;

/** 把一条指令值解析成拍。没有任何有效字符时返回 null（等于没写） */
export function parseRhythm(raw: string, beatsPerBar = 4): Rhythm | null {
  const tokens = raw
    .replace(/[|｜]/g, " ")
    .trim()
    .split(/[\s、,，]+/)
    .filter(Boolean);

  let any = false;
  const beats: RhythmBeat[] = tokens.slice(0, Math.max(1, beatsPerBar)).map((tok) => {
    const slots: Slot[] = [];
    for (const ch of tok) {
      const up = ch.toUpperCase();
      if (up === "-" || up === "0") {
        slots.push("");
        continue;
      }
      if (WANTED.includes(up) && up !== "") {
        slots.push(up as Slot);
        any = true;
      }
      // 其它字符（注释、标点）直接忽略，不报错
      if (slots.length >= MAX_SLOTS) break;
    }
    return { slots };
  });

  if (!any) return null;

  // 组数不足补空拍：3/4 写了 4 组会被截断，4/4 写了 3 组则第 4 拍空着
  const n = Math.max(1, beatsPerBar);
  while (beats.length < n) beats.push({ slots: [] });
  return { raw: raw.trim(), beats: beats.slice(0, n) };
}

/** 一个格子画成什么字符。箭头用文字而不是图形，屏幕和分享图才能长得一样 */
export function glyphChar(s: Slot): string {
  if (s === "D") return "↓";
  if (s === "U") return "↑";
  if (s === "X") return "×";
  return s;
}

/** 第 beat 拍、第 idx 格的中心，占这一拍宽度的比例（0–1） */
export function slotCenter(idx: number, total: number): number {
  return (idx + 0.5) / Math.max(1, total);
}

/** 从 `{time: 3/4}` 里取每小节拍数 */
export function beatsOfTime(time: string | undefined): number {
  const n = Number((time ?? "").split("/")[0]);
  return Number.isFinite(n) && n >= 2 && n <= 12 ? Math.round(n) : 4;
}
