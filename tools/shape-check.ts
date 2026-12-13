// 和弦指法查找的自检：别名归一、降级链、斜杠和弦、非法输入
import { lookupShape, collectChords } from "../src/core/shape";
import { SHAPE_COUNT } from "../src/data/shapes";

let fail = 0;
function ok(label: string, cond: boolean, extra = "") {
  if (!cond) fail += 1;
  console.log(`${cond ? "OK  " : "FAIL"} ${label}${extra ? " | " + extra : ""}`);
}

const fretsOf = (name: string) => lookupShape(name)?.shape[0] ?? null;
const same = (a: number[] | null, b: number[]) => JSON.stringify(a) === JSON.stringify(b);

console.log(`库里共 ${SHAPE_COUNT} 个手型\n`);

// 基本手型
ok("C = x32010", same(fretsOf("C"), [-1, 3, 2, 0, 1, 0]));
ok("Am = x02210", same(fretsOf("Am"), [-1, 0, 2, 2, 1, 0]));
ok("F 大横按 = 133211", same(fretsOf("F"), [1, 3, 3, 2, 1, 1]));
ok("Bm7b5 存在", fretsOf("Bm7b5") !== null, JSON.stringify(fretsOf("Bm7b5")));
ok("F#m 存在", fretsOf("F#m") !== null);
ok("Bb 存在", fretsOf("Bb") !== null);

// 别名归一
ok("CMaj7 = Cmaj7", same(fretsOf("CMaj7"), fretsOf("Cmaj7")));
ok("CΔ7 = Cmaj7", same(fretsOf("CΔ7"), fretsOf("Cmaj7")));
ok("C- = Cm", same(fretsOf("C-"), fretsOf("Cm")));
ok("Cmin = Cm", same(fretsOf("Cmin"), fretsOf("Cm")));
ok("C° = Cdim", same(fretsOf("C°"), fretsOf("Cdim")));
ok("C+ = Caug", same(fretsOf("C+"), fretsOf("Caug")));
ok("Csus = Csus4", same(fretsOf("Csus"), fretsOf("Csus4")));

// 库里有自己手型的，直接用，不该被降级
ok("Cmaj9 有独立手型", fretsOf("Cmaj9") !== null && !same(fretsOf("Cmaj9"), fretsOf("Cmaj7")));
ok("Cadd9 有独立手型", fretsOf("Cadd9") !== null && !same(fretsOf("Cadd9"), fretsOf("C")));
ok("C6 有独立手型", fretsOf("C6") !== null && !same(fretsOf("C6"), fretsOf("C")));

// 降级链：库里没有的品质要落到能画的近似手型上，不能空白
ok("C11 降级到 7 系", fretsOf("C11") !== null);
ok("C13 降级到 7 系", fretsOf("C13") !== null);
ok("C7sus4 降级到 C7", same(fretsOf("C7sus4"), fretsOf("C7")));
ok("Cm13 降级到 m7 系", fretsOf("Cm13") !== null);
ok("Cmaj13 降级到 maj7 系", fretsOf("Cmaj13") !== null);
ok("C7b9 降级到 C7", same(fretsOf("C7b9"), fretsOf("C7")));
ok("C69 降级到 C6", same(fretsOf("C69"), fretsOf("C6")));
ok("C7#5 有手型", fretsOf("C7#5") !== null);
ok("CmM7 = mmaj7", same(fretsOf("CmM7"), fretsOf("Cmmaj7")));
ok("不认识的品质不瞎猜", lookupShape("Cxyz") === null);

// 斜杠和弦：借用根音手型，但低音要被记录下来
const gb = lookupShape("G/B");
ok("G/B 有手型", gb !== null);
ok("G/B 借 G 的手型", same(gb?.shape[0] ?? null, fretsOf("G")));
ok("G/B 记录了低音", gb?.bass === 11, String(gb?.bass));

// 非法输入
ok("'H7' 返回 null", lookupShape("H7") === null);
ok("空串返回 null", lookupShape("") === null);

// 去重：同名异写只保留第一次出现的写法
const uniq = collectChords(["C", "Am", "C", "Cmaj7", "C", "Am", "CMaj7"]);
ok("去重保持首现顺序", uniq.join(",") === "C,Am,Cmaj7", uniq.join(","));

// 同音异名视为同一个和弦
const enh = collectChords(["C#", "Db"]);
ok("C# 与 Db 视为同音", enh.length === 1, enh.join(","));

console.log(fail ? `\n${fail} 项未通过` : "\n全部通过");
process.exitCode = fail ? 1 : 0;
