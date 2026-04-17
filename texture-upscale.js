#!/usr/bin/env node
/**
 * texture-upscale.js
 *
 * Texture-aware upscaling pipeline.
 * Extracts overlapping tiles → upscales via Gemini with material prompts →
 * crops each tile to its grid cell center → applies cosine alpha blend on
 * interior edges → composites seamlessly.
 *
 * Usage:
 *   node texture-upscale.js --image input.png --materials-file /tmp/materials.json
 *   node texture-upscale.js --stitch-only --image input.png --materials-file /tmp/materials.json
 */

import { GoogleGenAI } from '@google/genai';
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';

const TILE_CACHE_DIR = '/tmp/texture_upscale_tiles';

// ── Parse Args ──
function parseArgs() {
  const args = process.argv.slice(2);
  const parsed = { cols: 2, rows: 2, overlap: 64, blendMargin: 40 };
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--image' && args[i + 1]) parsed.image = args[++i];
    if (args[i] === '--materials' && args[i + 1]) parsed.materials = JSON.parse(args[++i]);
    if (args[i] === '--materials-file' && args[i + 1]) parsed.materials = JSON.parse(fs.readFileSync(args[++i], 'utf8'));
    if (args[i] === '--cols' && args[i + 1]) parsed.cols = parseInt(args[++i]);
    if (args[i] === '--rows' && args[i + 1]) parsed.rows = parseInt(args[++i]);
    if (args[i] === '--overlap' && args[i + 1]) parsed.overlap = parseInt(args[++i]);
    if (args[i] === '--blend-margin' && args[i + 1]) parsed.blendMargin = parseInt(args[++i]);
    if (args[i] === '--output' && args[i + 1]) parsed.output = args[++i];
    if (args[i] === '--model' && args[i + 1]) parsed.model = args[++i];
    if (args[i] === '--api-key' && args[i + 1]) parsed.apiKey = args[++i];
    if (args[i] === '--stitch-only') parsed.stitchOnly = true;
  }
  return parsed;
}

function getMimeType(fp) {
  const ext = path.extname(fp).toLowerCase();
  return { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }[ext] || 'image/png';
}

// Cosine ramp: smoothly goes 0→1 over `len` pixels
function cosineRamp(pos, len) {
  if (len <= 0) return 1.0;
  const t = Math.min(1.0, Math.max(0.0, pos / len));
  return 0.5 - 0.5 * Math.cos(Math.PI * t);
}

async function main() {
  const args = parseArgs();
  if (!args.image || !args.materials) {
    console.error('Usage: node texture-upscale.js --image input.png --materials-file /tmp/materials.json');
    process.exit(1);
  }

  const apiKey = args.apiKey || process.env.GEMINI_API_KEY;
  if (!apiKey && !args.stitchOnly) { console.error('[ERROR] No GEMINI_API_KEY'); process.exit(1); }

  const imagePath = path.resolve(args.image);
  const model = args.model || 'gemini-3.1-flash-image-preview';
  const meta = await sharp(imagePath).metadata();
  const { width, height } = meta;
  const { cols, rows, overlap, blendMargin } = args;
  const materials = args.materials;

  console.log('═══════════════════════════════════════════════════════');
  console.log('  TEXTURE-AWARE UPSCALING');
  console.log('═══════════════════════════════════════════════════════');
  console.log(`[INFO] Source: ${width}x${height} (${(width * height / 1e6).toFixed(1)}MP)`);
  console.log(`[INFO] Grid: ${cols}x${rows}, overlap: ${overlap}px, blend: ${blendMargin}px`);
  console.log(`[INFO] Mode: ${args.stitchOnly ? 'STITCH-ONLY (cached tiles)' : 'FULL (API + stitch)'}`);

  // ══════════════════════════════════════════════════════════════
  // TILE EXTRACTION — DO NOT MODIFY THIS FORMULA
  // This exact clamping logic produces correct tile coordinates.
  // Tested and verified working. Any change breaks the bottom-left quadrant.
  // ══════════════════════════════════════════════════════════════
  const tileW = Math.ceil(width / cols) + overlap;
  const tileH = Math.ceil(height / rows) + overlap;
  const tiles = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = Math.max(0, Math.min(col * Math.ceil(width / cols) - overlap / 2, width - tileW));
      const y = Math.max(0, Math.min(row * Math.ceil(height / rows) - overlap / 2, height - tileH));
      const w = Math.min(tileW, width - x);
      const h = Math.min(tileH, height - y);
      tiles.push({ row, col, x, y, w, h });
    }
  }

  // ── Material matching ──
  function getMaterialsForTile(t) {
    const xMin = t.x / width, xMax = (t.x + t.w) / width;
    const yMin = t.y / height, yMax = (t.y + t.h) / height;
    return materials.regions.filter(r => {
      const rx0 = r.position?.x_start || 0, rx1 = r.position?.x_end || 1;
      const ry0 = r.position?.y_start || 0, ry1 = r.position?.y_end || 1;
      return rx0 < xMax && rx1 > xMin && ry0 < yMax && ry1 > yMin;
    });
  }

  function buildPrompt(tileMaterials) {
    const desc = tileMaterials.map(m => `- ${m.material}: ${m.texture_prompt}`).join('\n');
    return `Upscale this image tile to the highest possible resolution. Do NOT change ANY content, colors, lighting, composition, or any visual element. The output must be identical to the input, just at higher resolution.

IMPORTANT: When upscaling, enhance the sharpness and micro-detail of these specific materials present in this tile:
${desc}

For each material, ensure the higher resolution reveals physically appropriate texture detail rather than smooth interpolation. But do NOT alter the image content — only enhance the resolution and texture clarity of what already exists.

This is one tile of a larger image — preserve exact edge pixel values for seamless stitching.`;
  }

  // ══════════════════════════════════════════════════════════════
  // TILE GENERATION (or load from cache)
  // ══════════════════════════════════════════════════════════════
  const upscaledTiles = [];

  if (args.stitchOnly) {
    console.log(`\n[...] Loading cached tiles from ${TILE_CACHE_DIR}...\n`);
    for (const t of tiles) {
      const cachePath = path.join(TILE_CACHE_DIR, `tile_${t.row}_${t.col}.png`);
      if (!fs.existsSync(cachePath)) {
        console.log(`  [ERROR] Missing: ${cachePath}`);
        process.exit(1);
      }
      const buffer = fs.readFileSync(cachePath);
      const upMeta = await sharp(buffer).metadata();
      console.log(`  [${t.row},${t.col}]: ${upMeta.width}x${upMeta.height}`);
      upscaledTiles.push({ ...t, buffer, upW: upMeta.width, upH: upMeta.height });
    }
  } else {
    const ai = new GoogleGenAI({ apiKey });
    if (!fs.existsSync(TILE_CACHE_DIR)) fs.mkdirSync(TILE_CACHE_DIR, { recursive: true });

    console.log(`\n[...] Processing ${tiles.length} tiles (caching to ${TILE_CACHE_DIR})...\n`);
    const startTime = Date.now();

    for (let i = 0; i < tiles.length; i++) {
      const t = tiles[i];
      const tileMats = getMaterialsForTile(t);
      const prompt = buildPrompt(tileMats);

      const tileBuffer = await sharp(imagePath)
        .extract({ left: t.x, top: t.y, width: t.w, height: t.h })
        .png()
        .toBuffer();

      const matNames = tileMats.map(m => m.material).slice(0, 3).join(', ');
      process.stdout.write(`  Tile ${i + 1}/${tiles.length} [${t.row},${t.col}] (${matNames})...`);

      try {
        const response = await ai.models.generateContent({
          model,
          contents: [{ role: 'user', parts: [
            { inlineData: { mimeType: 'image/png', data: tileBuffer.toString('base64') } },
            { text: prompt }
          ]}],
          config: {
            responseModalities: ['TEXT', 'IMAGE'],
            temperature: 0.3,
            imageConfig: { imageSize: '4K' }
          }
        });

        let resultBuf = null;
        for (const part of response.candidates[0].content.parts) {
          if (part.inlineData) resultBuf = Buffer.from(part.inlineData.data, 'base64');
        }

        if (resultBuf) {
          const upMeta = await sharp(resultBuf).metadata();
          console.log(` → ${upMeta.width}x${upMeta.height} (${(upMeta.width / t.w).toFixed(1)}x)`);
          fs.writeFileSync(path.join(TILE_CACHE_DIR, `tile_${t.row}_${t.col}.png`), resultBuf);
          upscaledTiles.push({ ...t, buffer: resultBuf, upW: upMeta.width, upH: upMeta.height });
        } else {
          console.log(` → FAILED`);
        }
      } catch (err) {
        console.log(` → ERROR: ${err.message.substring(0, 60)}`);
      }
    }

    const elapsed = Math.round((Date.now() - startTime) / 1000);
    console.log(`\n[OK] ${upscaledTiles.length}/${tiles.length} tiles in ${elapsed}s`);
    fs.writeFileSync(path.join(TILE_CACHE_DIR, 'meta.json'),
      JSON.stringify({ width, height, cols, rows, overlap }));
  }

  if (upscaledTiles.length === 0) { console.log('[ERROR] No tiles.'); process.exit(1); }

  // ══════════════════════════════════════════════════════════════
  // STITCHING — CROP-TO-CENTER + COSINE ALPHA BLEND
  //
  // This combines two proven approaches:
  // 1. Crop each upscaled tile to its grid cell center (proven working)
  // 2. Extend the crop by blendMargin on interior edges
  // 3. Apply cosine alpha fade on those margins
  // 4. Composite with sharp — alpha handles the smooth transition
  //
  // DO NOT change the crop-to-center logic. It is the proven fix for
  // tile boundary artifacts.
  // ══════════════════════════════════════════════════════════════
  const cellW = Math.ceil(width / cols);
  const cellH = Math.ceil(height / rows);
  const fixedScale = 2;
  const outW = width * fixedScale;
  const outH = height * fixedScale;

  console.log(`[INFO] Scale: ${fixedScale}x → ${outW}x${outH} (${(outW * outH / 1e6).toFixed(1)}MP)`);
  console.log(`[INFO] Blend margin: ${blendMargin}px cosine gradient on interior edges`);
  console.log('[...] Stitching...');

  const compositeOps = [];

  for (const t of upscaledTiles) {
    // Grid cell in source coordinates
    const gx = t.col * cellW;
    const gy = t.row * cellH;
    const gw = Math.min(cellW, width - gx);
    const gh = Math.min(cellH, height - gy);

    // Crop offset within the upscaled tile to isolate the grid cell
    const scaleX = t.upW / t.w;
    const scaleY = t.upH / t.h;
    const baseCropLeft = Math.round((gx - t.x) * scaleX);
    const baseCropTop = Math.round((gy - t.y) * scaleY);
    const baseCropW = Math.round(gw * scaleX);
    const baseCropH = Math.round(gh * scaleY);

    // Extend crop by blendMargin on interior edges (where neighbors exist)
    const extL = (t.col > 0) ? blendMargin : 0;
    const extR = (t.col < cols - 1) ? blendMargin : 0;
    const extT = (t.row > 0) ? blendMargin : 0;
    const extB = (t.row < rows - 1) ? blendMargin : 0;

    const cropX = Math.max(0, baseCropLeft - extL);
    const cropY = Math.max(0, baseCropTop - extT);
    const cropW = Math.min(baseCropW + extL + extR, t.upW - cropX);
    const cropH = Math.min(baseCropH + extT + extB, t.upH - cropY);

    // Target size in output
    const outTileW = gw * fixedScale + extL + extR;
    const outTileH = gh * fixedScale + extT + extB;
    const outX = Math.max(0, gx * fixedScale - extL);
    const outY = Math.max(0, gy * fixedScale - extT);

    // Get raw RGB pixels
    const rgbRaw = await sharp(t.buffer)
      .extract({ left: cropX, top: cropY, width: cropW, height: cropH })
      .resize(outTileW, outTileH, { fit: 'fill' })
      .removeAlpha()
      .raw()
      .toBuffer();

    // Build cosine alpha mask: fully opaque in center, fades on blend margins
    const rgbaBuf = Buffer.alloc(outTileW * outTileH * 4);
    for (let j = 0; j < outTileW * outTileH; j++) {
      const px = j % outTileW;
      const py = Math.floor(j / outTileW);

      let alpha = 1.0;
      if (extL > 0 && px < extL) alpha = Math.min(alpha, cosineRamp(px, extL));
      if (extR > 0 && px >= outTileW - extR) alpha = Math.min(alpha, cosineRamp(outTileW - 1 - px, extR));
      if (extT > 0 && py < extT) alpha = Math.min(alpha, cosineRamp(py, extT));
      if (extB > 0 && py >= outTileH - extB) alpha = Math.min(alpha, cosineRamp(outTileH - 1 - py, extB));

      rgbaBuf[j * 4]     = rgbRaw[j * 3];
      rgbaBuf[j * 4 + 1] = rgbRaw[j * 3 + 1];
      rgbaBuf[j * 4 + 2] = rgbRaw[j * 3 + 2];
      rgbaBuf[j * 4 + 3] = Math.round(alpha * 255);
    }

    const tilePng = await sharp(rgbaBuf, { raw: { width: outTileW, height: outTileH, channels: 4 } })
      .png()
      .toBuffer();

    compositeOps.push({ input: tilePng, left: outX, top: outY, blend: 'over' });
    console.log(`  [${t.row},${t.col}] crop(${cropX},${cropY},${cropW}x${cropH}) → ${outTileW}x${outTileH} → place(${outX},${outY})`);
  }

  const outputPath = args.output || path.join(
    path.dirname(imagePath),
    `${path.parse(imagePath).name}_TEXTURE_UPSCALED_${new Date().toISOString().replace(/[:.]/g, '-').substring(0, 19)}.png`
  );

  await sharp({
    create: { width: outW, height: outH, channels: 3, background: { r: 0, g: 0, b: 0 } }
  })
    .composite(compositeOps)
    .png({ compressionLevel: 6 })
    .toFile(outputPath);

  const outSize = fs.statSync(outputPath).size;
  console.log(`\n[OK] Saved: ${outputPath} (${Math.round(outSize / 1024 / 1024)}MB)`);

  try {
    const dims = execSync(`sips -g pixelWidth -g pixelHeight "${outputPath}" 2>/dev/null`).toString();
    const w = dims.match(/pixelWidth:\s*(\d+)/);
    const h = dims.match(/pixelHeight:\s*(\d+)/);
    if (w && h) console.log(`[INFO] Resolution: ${w[1]}x${h[1]} (${(w[1] * h[1] / 1e6).toFixed(1)}MP)`);
  } catch {}

  console.log(`[INFO] Cost: ~$${(upscaledTiles.length * 0.067).toFixed(2)} (${upscaledTiles.length} tiles × $0.067)`);
  console.log('[DONE]');
}

main().catch(err => { console.error('[ERROR]', err.message); process.exit(1); });
