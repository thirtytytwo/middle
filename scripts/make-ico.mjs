import fs from 'node:fs';
import zlib from 'node:zlib';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function crc32(buf) {
  let c = -1;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ -1) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crcBuf]);
}

function encodePng(w, h, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 6; // RGBA
  const raw = Buffer.alloc(h * (1 + w * 4));
  for (let y = 0; y < h; y++) {
    raw[y * (1 + w * 4)] = 0;
    rgba.copy(raw, y * (1 + w * 4) + 1, y * w * 4, (y + 1) * w * 4);
  }
  const idat = zlib.deflateSync(raw);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', idat), pngChunk('IEND', Buffer.alloc(0))]);
}

function inTri(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const neg = d1 < 0 || d2 < 0 || d3 < 0;
  const pos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(neg && pos);
}

function renderIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const s = size / 64;
  const r = 14 * s;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4;
      // rounded rect check
      const cx = Math.max(r, Math.min(size - r, x + 0.5));
      const cy = Math.max(r, Math.min(size - r, y + 0.5));
      const dist = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      if (dist > r) continue;
      // background #18181b
      let R = 24, G = 24, B = 27, A = 255;
      const px = (x + 0.5) / s;
      const py = (y + 0.5) / s;
      // subtle border
      if (dist > r - 1.5 * s || px < 1.5 || px > 62.5 || py < 1.5 || py > 62.5) {
        R = 48; G = 48; B = 56;
      }
      // cyan triangle (16,16)-(36,28)-(16,40)
      if (inTri(px, py, 16, 16, 38, 28, 16, 40)) {
        R = 34; G = 211; B = 238;
      }
      // pink triangle (30,26)-(50,38)-(30,50)
      if (inTri(px, py, 30, 26, 50, 38, 30, 50)) {
        R = 244; G = 114; B = 182;
      }
      buf[idx] = R;
      buf[idx + 1] = G;
      buf[idx + 2] = B;
      buf[idx + 3] = A;
    }
  }
  return encodePng(size, size, buf);
}

const sizes = [32, 64, 128];
const pngs = sizes.map(renderIcon);
const header = Buffer.alloc(6 + sizes.length * 16);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(sizes.length, 4);

let offset = header.length;
sizes.forEach((sz, i) => {
  const p = pngs[i];
  const o = 6 + i * 16;
  header[o] = sz === 256 ? 0 : sz;
  header[o + 1] = sz === 256 ? 0 : sz;
  header[o + 2] = 0;
  header[o + 3] = 0;
  header.writeUInt16LE(1, o + 4);
  header.writeUInt16LE(32, o + 6);
  header.writeUInt32LE(p.length, o + 8);
  header.writeUInt32LE(offset, o + 12);
  offset += p.length;
});

const out = path.join(__dirname, 'app.ico');
fs.writeFileSync(out, Buffer.concat([header, ...pngs]));
console.log('Generated icon:', out);
