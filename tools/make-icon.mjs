// 生成 512x512 应用图标（纯几何绘制 + PNG 编码，不依赖字体/画布库）
import zlib from "node:zlib";
import fs from "node:fs";

const S = 512;
const SS = 2;
const W = S * SS;

const bg = [26, 26, 25];
const teal = [93, 202, 165];
const ink = [10, 52, 42];

const buf = new Float32Array(W * W * 3);
const put = (i, c) => {
  buf[i * 3] = c[0];
  buf[i * 3 + 1] = c[1];
  buf[i * 3 + 2] = c[2];
};

for (let i = 0; i < W * W; i += 1) put(i, bg);

const cx = W / 2;
const cy = W / 2;
const R = W * 0.39;

for (let y = 0; y < W; y += 1) {
  for (let x = 0; x < W; x += 1) {
    const dx = x - cx;
    const dy = y - cy;
    if (dx * dx + dy * dy <= R * R) put(y * W + x, teal);
  }
}

// 圆形内画一个简化的和弦指法图：4 根竖弦 + 3 根横品
const gx0 = cx - R * 0.56;
const gx1 = cx + R * 0.56;
const gy0 = cy - R * 0.5;
const gy1 = cy + R * 0.5;
const lw = W * 0.013;

const inCircle = (x, y) => {
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= (R - lw) * (R - lw);
};

for (let y = 0; y < W; y += 1) {
  for (let x = 0; x < W; x += 1) {
    if (!inCircle(x, y)) continue;
    let hit = false;
    for (let k = 0; k < 4; k += 1) {
      const vx = gx0 + ((gx1 - gx0) * k) / 3;
      if (Math.abs(x - vx) <= lw / 2 && y >= gy0 && y <= gy1) hit = true;
    }
    for (let k = 0; k < 3; k += 1) {
      const hy = gy0 + ((gy1 - gy0) * (k + 0.35)) / 3;
      if (Math.abs(y - hy) <= lw / 2 && x >= gx0 && x <= gx1) hit = true;
    }
    if (hit) put(y * W + x, ink);
  }
}

// 超采样降采样
const out = Buffer.alloc(S * S * 4);
for (let y = 0; y < S; y += 1) {
  for (let x = 0; x < S; x += 1) {
    let r = 0;
    let g = 0;
    let b = 0;
    for (let sy = 0; sy < SS; sy += 1) {
      for (let sx = 0; sx < SS; sx += 1) {
        const i = (y * SS + sy) * W + (x * SS + sx);
        r += buf[i * 3];
        g += buf[i * 3 + 1];
        b += buf[i * 3 + 2];
      }
    }
    const n = SS * SS;
    const o = (y * S + x) * 4;
    out[o] = Math.round(r / n);
    out[o + 1] = Math.round(g / n);
    out[o + 2] = Math.round(b / n);
    out[o + 3] = 255;
  }
}

// PNG 编码
const raw = Buffer.alloc(S * (S * 4 + 1));
for (let y = 0; y < S; y += 1) {
  raw[y * (S * 4 + 1)] = 0;
  out.copy(raw, y * (S * 4 + 1) + 1, y * S * 4, (y + 1) * S * 4);
}

const crcTable = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(b) {
  let c = -1;
  for (let i = 0; i < b.length; i += 1) c = crcTable[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(S, 0);
ihdr.writeUInt32BE(S, 4);
ihdr[8] = 8;
ihdr[9] = 6;
const png = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  chunk("IHDR", ihdr),
  chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
  chunk("IEND", Buffer.alloc(0)),
]);

fs.writeFileSync("tmp/icon-src.png", png);
console.log(`icon-src.png ${png.length} bytes`);
