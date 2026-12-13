// 从 chords-db（MIT）生成项目用的精简和弦指法库。
// 输入 tmp/chords/guitar.json，输出 src/data/shapes.ts。
// 只保留弹唱常用品质，每个和弦取第一个（最常规）把位。

import { readFileSync, writeFileSync } from "node:fs";

const raw = JSON.parse(readFileSync("tmp/chords/guitar.json", "utf8"));

// chords-db 的根音键名 -> 半音序号
const ROOT_PC = {
  C: 0, Csharp: 1, D: 2, Eb: 3, E: 4, F: 5,
  Fsharp: 6, G: 7, Ab: 8, A: 9, Bb: 10, B: 11,
};

// chords-db 的 suffix -> 选中的项目品质名（也是优先级顺序）
const WANTED = [
  "major", "minor", "7", "maj7", "m7", "m7b5", "dim", "dim7",
  "sus4", "sus2", "6", "m6", "9", "maj9", "m9", "add9",
  "aug", "5", "mmaj7",
];

// 输出时用的短品质名（和 chord.ts 的 quality 直方对齐）
const SUFFIX_OUT = {
  major: "",
  minor: "m",
  "7": "7",
  maj7: "maj7",
  m7: "m7",
  m7b5: "m7b5",
  dim: "dim",
  dim7: "dim7",
  sus4: "sus4",
  sus2: "sus2",
  "6": "6",
  m6: "m6",
  "9": "9",
  maj9: "maj9",
  m9: "m9",
  add9: "add9",
  aug: "aug",
  "5": "5",
  mmaj7: "mmaj7",
};

const out = {};
let count = 0;

for (const [rootKey, pc] of Object.entries(ROOT_PC)) {
  const list = raw.chords[rootKey];
  if (!list) {
    console.error(`缺根音 ${rootKey}`);
    continue;
  }
  for (const entry of list) {
    if (!WANTED.includes(entry.suffix)) continue;
    const pos = entry.positions?.[0];
    if (!pos) continue;

    const q = SUFFIX_OUT[entry.suffix];
    // 值格式：[六弦..一弦品位(-1闷 0空), baseFret, barres]
    out[`${pc}:${q}`] = [
      pos.frets,
      pos.baseFret ?? 1,
      pos.barres ?? [],
    ];
    count += 1;
  }
}

// 校验几个必会用到的手型，防止上游数据结构变了却静默出错
const checks = [
  ["0:", [-1, 3, 2, 0, 1, 0], "C"],
  ["9:m", [-1, 0, 2, 2, 1, 0], "Am"],
  ["5:", [1, 3, 3, 2, 1, 1], "F"],
  ["7:", [3, 2, 0, 0, 0, 3], "G"],
  ["2:", [-1, -1, 0, 2, 3, 2], "D"],
  ["4:", [0, 2, 2, 1, 0, 0], "E"],
];
for (const [k, want, name] of checks) {
  const got = out[k]?.[0];
  if (JSON.stringify(got) !== JSON.stringify(want)) {
    console.error(`手型校验失败 ${name}(${k}): 期望 ${JSON.stringify(want)} 实际 ${JSON.stringify(got)}`);
    process.exitCode = 1;
  }
}

const body = Object.entries(out)
  .map(([k, v]) => `  ${JSON.stringify(k)}: [[${v[0].join(",")}], ${v[1]}, [${v[2].join(",")}]],`)
  .join("\n");

const ts = `// 由 tools/gen-shapes.mjs 生成，请勿手改。
// 指法数据来源：chords-db (https://github.com/tombatossals/chords-db)，MIT License，
// Copyright (c) 2015 Tombatossals。已按本项目需要裁剪为弹唱常用和弦。
//
// 键："<根音半音>:<品质>"，如 "0:" = C， "9:m" = Am。
// 值：[六弦..一弦的品位（-1 闷弦 / 0 空弦 / 正数为相对 baseFret 的格数）, baseFret, 横按品列表]

export type Shape = [number[], number, number[]];

export const SHAPES: Record<string, Shape> = {
${body}
};

export const SHAPE_COUNT = ${count};
`;

writeFileSync("src/data/shapes.ts", ts, "utf8");
console.log(`生成 ${count} 个和弦手型 -> src/data/shapes.ts`);
