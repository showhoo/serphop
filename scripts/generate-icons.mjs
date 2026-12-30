#!/usr/bin/env node
/**
 * Pure Node.js PNG icon generator for SerpHop (zero native C++ dependencies).
 * Generates crisp 4x-supersampled SDF vector icons at exact 16x16, 32x32, 48x48, and 128x128 dimensions
 * using built-in node:zlib and IEEE 802.3 CRC32.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import zlib from "node:zlib";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const iconsDir = path.join(rootDir, "public", "icons");

const CRC_TABLE = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(typeStr, dataBuf) {
  const typeBuf = Buffer.from(typeStr, "ascii");
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(dataBuf.length, 0);
  const crcInput = Buffer.concat([typeBuf, dataBuf]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, crcInput, crcBuf]);
}

export function encodePngRgba(width, height, rgba) {
  if (rgba.length !== width * height * 4) {
    throw new Error(`Invalid RGBA buffer size for ${width}x${height}`);
  }
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit depth
  ihdr[9] = 6; // RGBA color type
  ihdr[10] = 0; // deflate compression
  ihdr[11] = 0; // adaptive filter
  ihdr[12] = 0; // non-interlaced

  const stride = width * 4;
  const rawScanlines = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    rawScanlines[rowStart] = 0; // Filter type 0 (None)
    rgba.copy(rawScanlines, rowStart + 1, y * stride, (y + 1) * stride);
  }

  const compressed = zlib.deflateSync(rawScanlines, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0)),
  ]);
}

function clamp01(v) {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  const t = lenSq > 0 ? clamp01((wx * vx + wy * vy) / lenSq) : 0;
  const dx = px - (ax + t * vx);
  const dy = py - (ay + t * vy);
  return Math.hypot(dx, dy);
}

function sdRoundedBox(px, py, cx, cy, halfW, halfH, radius) {
  const qx = Math.abs(px - cx) - (halfW - radius);
  const qy = Math.abs(py - cy) - (halfH - radius);
  const outDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inDist = Math.min(Math.max(qx, qy), 0);
  return outDist + inDist - radius;
}

/**
 * Samples normalized [0..1]x[0..1] SerpHop emblem:
 * - Deep slate squircle badge with subtle emerald/cyan border
 * - 3-node ascending redirect hop trajectory (origin dot -> intermediate amber hop -> emerald landing beacon + arrow)
 */
function sampleIconNormalized(u, v) {
  const bgDist = sdRoundedBox(u, v, 0.5, 0.5, 0.46, 0.46, 0.21);
  if (bgDist > 0.005) {
    return [0, 0, 0, 0];
  }

  // Smooth background gradient: #0B1220 -> #15233D
  const gradT = clamp01((u * 0.45 + v * 0.75));
  let r = lerp(11, 22, gradT);
  let g = lerp(18, 38, gradT);
  let b = lerp(34, 66, gradT);

  // Inner rim glow (#10B981 -> #06B6D4)
  const rimDist = Math.abs(bgDist + 0.025);
  if (rimDist < 0.026) {
    const rimAlpha = clamp01(1 - rimDist / 0.026) * 0.7;
    const rimR = lerp(16, 6, u);
    const rimG = lerp(185, 182, u);
    const rimB = lerp(129, 212, u);
    r = lerp(r, rimR, rimAlpha);
    g = lerp(g, rimG, rimAlpha);
    b = lerp(b, rimB, rimAlpha);
  }

  // Subtle radar grid ring around destination beacon
  const ringDist = Math.abs(Math.hypot(u - 0.73, v - 0.30) - 0.16);
  if (ringDist < 0.018) {
    const ringA = clamp01(1 - ringDist / 0.018) * 0.25;
    r = lerp(r, 56, ringA);
    g = lerp(g, 189, ringA);
    b = lerp(b, 248, ringA);
  }

  // Hop trajectory polyline: P0(0.24, 0.73) -> P1(0.47, 0.43) -> P2(0.73, 0.30)
  const seg1 = distToSegment(u, v, 0.24, 0.73, 0.47, 0.43);
  const seg2 = distToSegment(u, v, 0.47, 0.43, 0.73, 0.30);
  // Arrowhead wings at P2(0.73, 0.30)
  const wing1 = distToSegment(u, v, 0.73, 0.30, 0.59, 0.27);
  const wing2 = distToSegment(u, v, 0.73, 0.30, 0.69, 0.44);
  const pathDist = Math.min(seg1, seg2, wing1, wing2);

  const strokeWidth = 0.043;
  if (pathDist < strokeWidth) {
    const pathA = clamp01((strokeWidth - pathDist) / 0.014);
    const hopColorT = clamp01((u - 0.24) / 0.5);
    const pr = lerp(245, 16, hopColorT);
    const pg = lerp(158, 215, hopColorT);
    const pb = lerp(11, 155, hopColorT);
    r = lerp(r, pr, pathA);
    g = lerp(g, pg, pathA);
    b = lerp(b, pb, pathA);
  }

  // Origin node P0 (Amber #F59E0B)
  const d0 = Math.hypot(u - 0.24, v - 0.73);
  if (d0 < 0.075) {
    const a0 = clamp01((0.075 - d0) / 0.014);
    r = lerp(r, 251, a0);
    g = lerp(g, 191, a0);
    b = lerp(b, 36, a0);
  }

  // Intermediate hop node P1 (Cyan #38BDF8)
  const d1 = Math.hypot(u - 0.47, v - 0.43);
  if (d1 < 0.065) {
    const a1 = clamp01((0.065 - d1) / 0.014);
    r = lerp(r, 56, a1);
    g = lerp(g, 189, a1);
    b = lerp(b, 248, a1);
  }

  // Destination 200 OK node P2 (Crisp White core + Emerald halo #10B981)
  const d2 = Math.hypot(u - 0.73, v - 0.30);
  if (d2 < 0.088) {
    const a2 = clamp01((0.088 - d2) / 0.014);
    r = lerp(r, 16, a2);
    g = lerp(g, 185, a2);
    b = lerp(b, 129, a2);
  }
  if (d2 < 0.044) {
    const aCore = clamp01((0.044 - d2) / 0.012);
    r = lerp(r, 255, aCore);
    g = lerp(g, 255, aCore);
    b = lerp(b, 255, aCore);
  }

  const edgeAlpha = clamp01(-bgDist / 0.012) * 255;
  return [Math.round(r), Math.round(g), Math.round(b), Math.round(edgeAlpha)];
}

export function renderIconPng(size) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = 4; // 4x4 supersampling for crisp anti-aliasing at 16px..128px
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let accR = 0;
      let accG = 0;
      let accB = 0;
      let accA = 0;
      for (let sy = 0; sy < samples; sy++) {
        const v = (y + (sy + 0.5) / samples) / size;
        for (let sx = 0; sx < samples; sx++) {
          const u = (x + (sx + 0.5) / samples) / size;
          const [r, g, b, a] = sampleIconNormalized(u, v);
          const alphaWeight = a / 255;
          accR += r * alphaWeight;
          accG += g * alphaWeight;
          accB += b * alphaWeight;
          accA += a;
        }
      }
      const totalSamples = samples * samples;
      const finalA = Math.round(accA / totalSamples);
      const weightSum = accA / 255;
      const idx = (y * size + x) * 4;
      if (finalA > 0 && weightSum > 0) {
        rgba[idx] = Math.min(255, Math.round(accR / weightSum));
        rgba[idx + 1] = Math.min(255, Math.round(accG / weightSum));
        rgba[idx + 2] = Math.min(255, Math.round(accB / weightSum));
        rgba[idx + 3] = finalA;
      }
    }
  }
  return encodePngRgba(size, size, rgba);
}

export function generateAllIcons(targetDir = iconsDir) {
  fs.mkdirSync(targetDir, { recursive: true });
  const sizes = [16, 32, 48, 128];
  const generated = [];
  for (const size of sizes) {
    const pngBuf = renderIconPng(size);
    const outPath = path.join(targetDir, `icon-${size}.png`);
    fs.writeFileSync(outPath, pngBuf);
    generated.push({ size, path: outPath, bytes: pngBuf.length });
  }
  return generated;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const results = generateAllIcons();
  for (const item of results) {
    console.log(`Generated icon-${item.size}.png (${item.size}x${item.size}, ${item.bytes} bytes)`);
  }
}
