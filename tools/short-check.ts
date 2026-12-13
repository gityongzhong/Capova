import { parseSong } from "../src/core/chordpro";

const src = `{title: 测试}
{sov: 主歌 1}
[C]第一句
{eov}
{soc: 副歌}
[F]副歌第一句
{eoc}
{soi}
[C] [G]
{eoi}`;

const s = parseSong(src, "t");
console.log(s.sections.map((x) => `${x.type}/${x.name ?? "-"}/${x.lines.length}行`).join(" | "));
