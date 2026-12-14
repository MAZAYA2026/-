import { DetectedPortraitGeometry } from "./api";

// Exact physical print proportions at 360 px/cm:
// - Net portrait subject area: 4.5 cm x 5.5 cm -> 1620 x 1980 px (9:11)
// - Outer card with 1.0 cm Arabic name strip: 4.5 cm x 6.5 cm -> 1620 x 2340 px (9:13)
export const MASTER_W = 1620;
export const MASTER_H = 1980;
export const CARD_W = 1620;
export const CARD_H = 2340;
export const AI_WORK_W = 1024;
export const AI_WORK_H = 1536;

export interface AlignedFaceRegion {
  faceCenterX: number; // 0..1 inside aligned 2:3 frame
  eyesY: number;       // 0..1
  headTopY: number;    // 0..1
  faceTopY: number;    // 0..1
  chinY: number;       // 0..1
  faceLeftX: number;   // 0..1
  faceRightX: number;  // 0..1
  neckBottomY: number; // 0..1
  hasHijab: boolean;
}

export interface Stage1AlignmentOptions {
  zoomAdjust: number;   // default 1.0 (0.75 .. 1.35)
  offsetX: number;      // -0.25 .. +0.25 of crop width
  offsetY: number;      // -0.25 .. +0.25 of crop height
  autoCenter: boolean;
}

export interface Stage1AlignmentResult {
  alignedHighResDataUrl: string;  // Full native un-downsized portrait (never shrunk below original crop pixels!)
  alignedAiPngDataUrl: string;    // Same full native resolution (PNG when <= 24MB, else high-quality JPEG at exact native dims)
  nativeWidth: number;            // Exact pixel width of alignedNative image (for 1:1 matching OpenAI mask)
  nativeHeight: number;           // Exact pixel height of alignedNative image (for 1:1 matching OpenAI mask)
  region: AlignedFaceRegion;
}

export interface StudioFinishOptions {
  // Pro Studio Photographic Finishing (applied across the portrait while protecting pure white BG)
  skinGlow: number;           // 0..100
  detailClarity: number;      // 0..100
  exposure: number;           // -20..25
  contrast: number;           // -15..25
  saturation?: number;        // -45..25 (0 = natural)
  naturalColorMatch?: boolean; // Automatically pulls exaggerated AI saturation & tint back to original photo's true colors
  // Egyptian Passport Proportions Fine-Tune (Stage 3 instant live controls)
  topMarginPct?: number;      // 1..28% white headroom above hair/hijab (default 9.1% = 0.5 cm => 5.0 cm net from bottom to top of head)
  portraitScale?: number;     // 0.70..1.50 instant head/portrait scale (default 1.0)
  portraitOffsetX?: number;   // -180..180 px horizontal fine-tune in master space (default 0)
  // Optional Feathered Original Face Blend (0..100%)
  faceBlendEnabled: boolean;
  faceBlendStrength: number;  // 0..1 (e.g. 0.0, 0.35, 1.0)
  maskScale: number;          // 0.80..1.22 (default 1.0)
  offsetX: number;            // -50..50 px (in master space)
  offsetY: number;            // -50..50 px (in master space)
  autoMatchLighting: boolean;
}

export function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("تعذر تحميل الصورة للمعالجة."));
    img.src = src;
  });
}

/**
 * Places a transparent cutout (e.g., from Artguru Remove Background) onto a pure studio white (#FFFFFF) canvas
 * while preserving exact aspect ratio, ready to send to OpenAI/Gemini for attire-only suit dressing.
 */
export async function compositePortraitOnPureWhite(
  sourceDataUrl: string,
  targetW = MASTER_W,
  targetH = MASTER_H,
  asPng = false
): Promise<string> {
  const img = await loadImageElement(sourceDataUrl);
  const canvas = document.createElement("canvas");
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return sourceDataUrl;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, targetW, targetH);

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const scale = Math.min(targetW / srcW, targetH / srcH);
  const drawW = Math.round(srcW * scale);
  const drawH = Math.round(srcH * scale);
  const dx = Math.round((targetW - drawW) / 2);
  const dy = targetH - drawH; // Keep shoulders anchored cleanly at the bottom edge
  ctx.drawImage(img, dx, dy, drawW, drawH);

  return asPng ? canvas.toDataURL("image/png") : canvas.toDataURL("image/jpeg", 0.96);
}

/**
 * Preserves the ORIGINAL uploaded photo at 100% native pixel dimensions (ZERO downsizing!).
 * Reads File directly as a DataURL without shrinking width/height or re-compressing.
 */
export async function optimizePortraitForUpload(
  fileOrDataUrl: File | string
): Promise<string> {
  if (typeof fileOrDataUrl === "string") {
    return fileOrDataUrl;
  }
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve((e.target?.result as string) || "");
    reader.onerror = () => resolve("");
    reader.readAsDataURL(fileOrDataUrl);
  });
}

/**
 * Keeps 100% native pixel dimensions (ZERO downsizing) while converting bulky multi-megabyte PNGs
 * into crisp 0.95 JPEG (~300KB-1.2MB) so uploads never exceed proxy transfer thresholds.
 */
export async function ensureCompactUploadDataUrl(
  sourceDataUrl: string,
  maxBase64Chars = 2_400_000
): Promise<string> {
  if (!sourceDataUrl || sourceDataUrl.length <= maxBase64Chars) {
    return sourceDataUrl;
  }
  try {
    const img = await loadImageElement(sourceDataUrl);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) return sourceDataUrl;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return sourceDataUrl;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    let compact = canvas.toDataURL("image/jpeg", 0.95);
    if (compact.length > 5_500_000) {
      compact = canvas.toDataURL("image/jpeg", 0.90);
    }
    return compact;
  } catch {
    return sourceDataUrl;
  }
}

/**
 * Creates a lightweight preview copy ONLY for fast face-coordinate JSON detection (0..1000)
 * so the actual original photo is NEVER downsized before editing.
 */
export async function createDetectionPreviewDataUrl(
  sourceDataUrl: string,
  maxDim = 1024
): Promise<string> {
  try {
    const img = await loadImageElement(sourceDataUrl);
    let width = img.naturalWidth || img.width;
    let height = img.naturalHeight || img.height;
    if (width <= maxDim && height <= maxDim) return sourceDataUrl;
    if (width > height) {
      height = Math.round((height * maxDim) / width);
      width = maxDim;
    } else {
      width = Math.round((width * maxDim) / height);
      height = maxDim;
    }
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return sourceDataUrl;
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(img, 0, 0, width, height);
    return canvas.toDataURL("image/jpeg", 0.88);
  } catch {
    return sourceDataUrl;
  }
}

function drawCropSafe(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
  dstW: number,
  dstH: number
) {
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, dstW, dstH);

  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;

  const visLeft = Math.max(0, cropX);
  const visTop = Math.max(0, cropY);
  const visRight = Math.min(srcW, cropX + cropW);
  const visBottom = Math.min(srcH, cropY + cropH);

  if (visRight <= visLeft || visBottom <= visTop) return;

  const sx = visLeft;
  const sy = visTop;
  const sw = visRight - visLeft;
  const sh = visBottom - visTop;

  const scaleX = dstW / cropW;
  const scaleY = dstH / cropH;

  const dx = (visLeft - cropX) * scaleX;
  const dy = (visTop - cropY) * scaleY;
  const dw = sw * scaleX;
  const dh = sh * scaleY;

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(img, sx, sy, sw, sh, dx, dy, dw, dh);
}

/**
 * Stage 1: Pre-frames and centers the original portrait onto exact 2:3 official passport proportions
 * BEFORE AI retouching so the AI does not need to rotate, zoom, or warp facial geometry.
 */
export async function alignOriginalToPassportFrame(
  sourceDataUrl: string,
  geometry: DetectedPortraitGeometry,
  options: Stage1AlignmentOptions
): Promise<Stage1AlignmentResult> {
  const img = await loadImageElement(sourceDataUrl);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  const targetRatio = MASTER_W / MASTER_H;

  let cropX = 0;
  let cropY = 0;
  let cropW = srcW;
  let cropH = srcH;

  if (options.autoCenter) {
    const rawHeadTop = (geometry.headTopY / 1000) * srcH;
    const rawChin = (geometry.chinY / 1000) * srcH;
    const rawFaceCenterX = (geometry.faceCenterX / 1000) * srcW;

    const headHeightPx = Math.max(srcH * 0.14, Math.min(srcH * 0.82, rawChin - rawHeadTop));
    // Calibrated directly to 5.0 cm net from bottom of photo to top of head inside 4.5 x 5.5 cm (45 x 55 mm) net area:
    // - Bottom of photo to top of head = EXACTLY 5.0 cm (50 mm = 90.9% of 55 mm), leaving 0.5 cm (9.09%) clean white headroom above head.
    // - Head height (top of hair/hijab to chin) = ~3.1 cm (31 mm = 56.5% of 55 mm) + ~1.9 cm neck/shoulders = 5.0 cm net!
    const desiredHeadFraction = Math.max(0.24, Math.min(0.82, 0.565 * options.zoomAdjust));

    cropH = headHeightPx / desiredHeadFraction;
    cropW = cropH * targetRatio;

    cropX = rawFaceCenterX - cropW * 0.5 - options.offsetX * cropW;
    cropY = rawHeadTop - cropH * 0.0909 - options.offsetY * cropH;

    // Bottom-edge safety guard: if the original photo ends before cropY + cropH, gently reclaim up to 4%
    // top headroom and shrink cropH cleanly so the torso never floats above a white strip at the bottom.
    if (Math.abs(options.offsetY) < 0.001 && cropY + cropH > srcH) {
      const overflow = cropY + cropH - srcH;
      const maxSafeShiftUp = Math.max(0, cropH * 0.04);
      cropY -= Math.min(overflow, maxSafeShiftUp);
      if (cropY + cropH > srcH) {
        const availableH = srcH - cropY;
        const minAllowedCropH = headHeightPx / 0.82;
        if (availableH >= minAllowedCropH) {
          cropH = availableH;
          cropW = cropH * targetRatio;
          cropX = rawFaceCenterX - cropW * 0.5 - options.offsetX * cropW;
        }
      }
    }
  } else {
    const srcRatio = srcW / srcH;
    if (srcRatio > targetRatio) {
      cropH = srcH / options.zoomAdjust;
      cropW = cropH * targetRatio;
    } else {
      cropW = srcW / options.zoomAdjust;
      cropH = cropW / targetRatio;
    }
    cropX = (srcW - cropW) / 2 - options.offsetX * cropW;
    cropY = (srcH - cropH) * 0.0909 - options.offsetY * cropH;
  }

  // Preserve FULL native resolution of the cropped original portrait — NEVER downsize!
  const nativeWidth = Math.max(MASTER_W, Math.round(cropW));
  const nativeHeight = Math.max(MASTER_H, Math.round(cropH));

  const masterCanvas = document.createElement("canvas");
  masterCanvas.width = nativeWidth;
  masterCanvas.height = nativeHeight;
  const masterCtx = masterCanvas.getContext("2d");
  if (!masterCtx) throw new Error("تعذر تهيئة لوحة المعالجة عالية الدقة.");
  drawCropSafe(masterCtx, img, cropX, cropY, cropW, cropH, nativeWidth, nativeHeight);

  // Preserve FULL native pixel dimensions (NEVER downsize!) while encoding as high-quality JPEG
  // so uploads stay compact (~400KB-1.5MB instead of 10-20MB uncompressed PNG) and never trip proxy size/timeout limits.
  let nativeEditDataUrl = masterCanvas.toDataURL("image/jpeg", 0.95);
  if (nativeEditDataUrl.length > 6_000_000) {
    nativeEditDataUrl = masterCanvas.toDataURL("image/jpeg", 0.90);
  }

  const mapX = (norm1000: number) => {
    const px = (norm1000 / 1000) * srcW;
    return Math.max(0.02, Math.min(0.98, (px - cropX) / cropW));
  };
  const mapY = (norm1000: number) => {
    const py = (norm1000 / 1000) * srcH;
    return Math.max(0.02, Math.min(0.98, (py - cropY) / cropH));
  };

  const faceLeftX = mapX(geometry.faceLeftX);
  const faceRightX = Math.max(faceLeftX + 0.08, mapX(geometry.faceRightX));
  const faceCenterX = mapX(geometry.faceCenterX);
  const headTopY = mapY(geometry.headTopY);
  const faceTopY = mapY(geometry.faceTopY);
  const chinY = Math.max(faceTopY + 0.1, mapY(geometry.chinY));
  const eyesY = Math.max(faceTopY, Math.min(chinY, mapY(geometry.eyesY)));
  const neckBottomY = Math.max(chinY + 0.03, Math.min(0.95, mapY(geometry.neckBottomY)));

  return {
    alignedHighResDataUrl: nativeEditDataUrl,
    alignedAiPngDataUrl: nativeEditDataUrl,
    nativeWidth,
    nativeHeight,
    region: {
      faceCenterX,
      eyesY,
      headTopY,
      faceTopY,
      chinY,
      faceLeftX,
      faceRightX,
      neckBottomY,
      hasHijab: geometry.hasHijab,
    },
  };
}

function computeProtectedEllipses(region: AlignedFaceRegion, w: number, h: number, scale = 1.0) {
  const cx = region.faceCenterX * w;
  const faceTopPx = region.faceTopY * h;
  const chinPx = region.chinY * h;
  const faceH = Math.max(h * 0.14, chinPx - faceTopPx);
  const faceW = Math.max(w * 0.18, (region.faceRightX - region.faceLeftX) * w);

  const faceCy = faceTopPx + faceH * 0.51;
  const faceRx = (faceW * 0.51) * scale;
  const faceRy = (faceH * 0.54) * scale;

  const neckSpan = Math.max(h * 0.03, (region.neckBottomY - region.chinY) * h);
  const neckCy = chinPx + neckSpan * 0.28;
  const neckRx = faceRx * 0.48;
  const neckRy = Math.max(faceRy * 0.24, neckSpan * 0.42);

  return { cx, faceCy, faceRx, faceRy, neckCy, neckRx, neckRy };
}

/**
 * Generates an exact-dimension RGBA Face-Exclusion Mask PNG for OpenAI `/v1/images/edits`:
 * - Transparent (alpha = 0): Editable background + clothing below the neck/collar
 * - Opaque (alpha = 255): Protected face area strictly excluded from editing
 */
export function generateOpenAiEditMaskPng(
  region: AlignedFaceRegion,
  width = AI_WORK_W,
  height = AI_WORK_H,
  maskScale = 1.0
): string {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  // Entire canvas transparent (alpha = 0) -> Background & Clothing are editable
  ctx.clearRect(0, 0, width, height);

  const { cx, faceCy, faceRx, faceRy } = computeProtectedEllipses(
    region,
    width,
    height,
    maskScale
  );

  // Opaque solid mask (alpha = 255) strictly excluding the entire face from modification
  // (stays slightly inside outer hair/hijab edge so background cutout remains razor-clean)
  ctx.fillStyle = "rgba(0, 0, 0, 1)";
  ctx.beginPath();
  ctx.ellipse(cx, faceCy, faceRx * 0.96, faceRy * 0.98, 0, 0, Math.PI * 2);
  ctx.fill();

  return canvas.toDataURL("image/png");
}

function sampleCoreFaceRgb(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number
): { r: number; g: number; b: number; lum: number; chroma: number } {
  const x0 = Math.max(0, Math.round(cx - rx * 0.55));
  const y0 = Math.max(0, Math.round(cy - ry * 0.5));
  const sw = Math.max(8, Math.min(ctx.canvas.width - x0, Math.round(rx * 1.1)));
  const sh = Math.max(8, Math.min(ctx.canvas.height - y0, Math.round(ry * 1.0)));

  const data = ctx.getImageData(x0, y0, sw, sh).data;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let chromaSum = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 16) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (r >= 245 && g >= 245 && b >= 245) continue;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    if (lum < 25) continue;
    rSum += r;
    gSum += g;
    bSum += b;
    chromaSum += (Math.abs(r - lum) + Math.abs(g - lum) + Math.abs(b - lum)) / Math.max(40, lum);
    count += 1;
  }
  if (!count) return { r: 128, g: 128, b: 128, lum: 128, chroma: 0.25 };
  const r = rSum / count;
  const g = gSum / count;
  const b = bSum / count;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  const chroma = chromaSum / count;
  return { r, g, b, lum, chroma };
}

/**
 * Calibrates AI portrait saturation & skin-tone chromaticity back to the original photo's authentic natural colors,
 * plus applies any manual user saturation adjustment while locking pure white (#FFFFFF) background pixels untouched.
 */
function applyNaturalColorCalibration(
  ctx: CanvasRenderingContext2D,
  origCtx: CanvasRenderingContext2D | null,
  region: AlignedFaceRegion | null,
  enableAutoMatch: boolean,
  manualSaturation: number
) {
  let autoSatFactor = 1.0;
  let rTint = 1.0;
  let gTint = 1.0;
  let bTint = 1.0;

  if (enableAutoMatch && origCtx) {
    const w = ctx.canvas.width;
    const h = ctx.canvas.height;
    const cx = region ? region.faceCenterX * w : w * 0.5;
    const cy = region ? ((region.faceTopY + region.chinY) * 0.5) * h : h * 0.36;
    const rx = region ? Math.max(w * 0.14, ((region.faceRightX - region.faceLeftX) * 0.5) * w) : w * 0.18;
    const ry = region ? Math.max(h * 0.12, ((region.chinY - region.faceTopY) * 0.5) * h) : h * 0.18;

    const aiStats = sampleCoreFaceRgb(ctx, cx, cy, rx, ry);
    const origStats = sampleCoreFaceRgb(origCtx, cx, cy, rx, ry);

    // 1. Pull back AI over-saturation smoothly toward original natural chroma
    if (aiStats.chroma > 0.05 && origStats.chroma > 0.03 && aiStats.chroma > origStats.chroma * 1.03) {
      const targetRatio = Math.max(0.56, Math.min(1.0, origStats.chroma / aiStats.chroma));
      autoSatFactor = 1 - (1 - targetRatio) * 0.85;
    }

    // 2. Neutralize AI warm/orange/reddish skin-tone cast back toward original photo chromaticity
    if (aiStats.lum > 30 && origStats.lum > 30) {
      const aiRN = aiStats.r / aiStats.lum;
      const aiGN = aiStats.g / aiStats.lum;
      const aiBN = aiStats.b / aiStats.lum;
      const orRN = origStats.r / origStats.lum;
      const orGN = origStats.g / origStats.lum;
      const orBN = origStats.b / origStats.lum;

      const clampGain = (raw: number) => Math.max(0.86, Math.min(1.14, 1 + (raw - 1) * 0.72));
      rTint = aiRN > 0.1 ? clampGain(orRN / aiRN) : 1.0;
      gTint = aiGN > 0.1 ? clampGain(orGN / aiGN) : 1.0;
      bTint = aiBN > 0.1 ? clampGain(orBN / aiBN) : 1.0;

      // Keep overall luminance neutral so tint correction never darkens/brightens exposure
      const lumScale = 0.299 * rTint + 0.587 * gTint + 0.114 * bTint;
      if (lumScale > 0.5) {
        rTint /= lumScale;
        gTint /= lumScale;
        bTint /= lumScale;
      }
    }
  }

  const manualSatFactor = Math.max(0.45, Math.min(1.3, 1 + manualSaturation / 100));
  const finalSat = autoSatFactor * manualSatFactor;

  if (
    Math.abs(finalSat - 1.0) < 0.015 &&
    Math.abs(rTint - 1.0) < 0.008 &&
    Math.abs(gTint - 1.0) < 0.008 &&
    Math.abs(bTint - 1.0) < 0.008
  ) {
    return;
  }

  const { width: w, height: h } = ctx.canvas;
  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  for (let i = 0; i < data.length; i += 4) {
    const r0 = data[i];
    const g0 = data[i + 1];
    const b0 = data[i + 2];
    // Lock pure studio white (#FFFFFF) background untouched
    if (r0 >= 244 && g0 >= 244 && b0 >= 244) continue;

    // Gentle roll-off near bright highlights (220..244) so edges stay halo-free
    const maxCh = r0 > g0 ? (r0 > b0 ? r0 : b0) : g0 > b0 ? g0 : b0;
    const minCh = r0 < g0 ? (r0 < b0 ? r0 : b0) : g0 < b0 ? g0 : b0;
    const edgeWeight = minCh > 215 ? Math.max(0, (244 - minCh) / 29) : 1.0;

    // Apply chromaticity white-balance anchor first
    const rt = r0 * (1 + (rTint - 1) * edgeWeight);
    const gt = g0 * (1 + (gTint - 1) * edgeWeight);
    const bt = b0 * (1 + (bTint - 1) * edgeWeight);

    // Apply natural saturation scaling around perceptual luminance Y
    const y = 0.299 * rt + 0.587 * gt + 0.114 * bt;
    // Extra subtle protection on very vivid clothing patches (e.g. neon reds) while preserving skin warmth
    const satEff = 1 + (finalSat - 1) * (maxCh > 30 ? edgeWeight : 0.6);

    const nr = y + (rt - y) * satEff;
    const ng = y + (gt - y) * satEff;
    const nb = y + (bt - y) * satEff;

    data[i] = nr < 0 ? 0 : nr > 255 ? 255 : Math.round(nr);
    data[i + 1] = ng < 0 ? 0 : ng > 255 ? 255 : Math.round(ng);
    data[i + 2] = nb < 0 ? 0 : nb > 255 ? 255 : Math.round(nb);
  }

  ctx.putImageData(imgData, 0, 0);
}

function drawFeatheredEllipse(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  innerStop = 0.68
) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(rx, ry);
  const grad = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
  grad.addColorStop(0, "rgba(0, 0, 0, 1)");
  grad.addColorStop(innerStop, "rgba(0, 0, 0, 1)");
  grad.addColorStop(innerStop + (1 - innerStop) * 0.45, "rgba(0, 0, 0, 0.55)");
  grad.addColorStop(innerStop + (1 - innerStop) * 0.78, "rgba(0, 0, 0, 0.16)");
  grad.addColorStop(1, "rgba(0, 0, 0, 0)");
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 1, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Photographic Pro Studio Finishing Pass (runs at 1600x2400 in ~35ms):
 * 1. Skin Glow & Shadow Lift: lifts dark under-eye shadows & adds clean healthy warmth to portrait midtones,
 *    while locking pure studio white (#FFFFFF) background untouched.
 * 2. Optical Exposure & S-Curve Contrast polish.
 * 3. Optical Micro-Detail Sharpening (3x3 unsharp mask skipping white BG so hair edges stay halo-free).
 */
function applyPhotographicStudioFinish(
  ctx: CanvasRenderingContext2D,
  options: { skinGlow: number; detailClarity: number; exposure: number; contrast: number }
) {
  const { width: w, height: h } = ctx.canvas;
  const glowNorm = Math.max(0, Math.min(1, options.skinGlow / 100));
  const sharpenNorm = Math.max(0, Math.min(1, options.detailClarity / 100));
  const exposureOffset = options.exposure * 1.15;
  const contrastFactor = 1 + options.contrast / 110;

  if (glowNorm < 0.01 && sharpenNorm < 0.01 && Math.abs(exposureOffset) < 0.5 && Math.abs(options.contrast) < 0.5) {
    return;
  }

  const imgData = ctx.getImageData(0, 0, w, h);
  const data = imgData.data;

  // Build fast 256-entry LUT for exposure + shadow-lift glow + studio contrast (preserving pure white BG)
  const rLut = new Uint8ClampedArray(256);
  const gLut = new Uint8ClampedArray(256);
  const bLut = new Uint8ClampedArray(256);

  for (let v = 0; v < 256; v++) {
    // Protect studio pure white background (values >= 247 stay pristine white)
    if (v >= 247) {
      rLut[v] = v;
      gLut[v] = v;
      bLut[v] = v;
      continue;
    }

    const n = v / 255;
    // Gentle midtone/shadow lift for healthy skin glow without washing out blacks
    const shadowLift = glowNorm * 0.14 * Math.sin(Math.PI * Math.pow(n, 0.85));
    let base = (n + shadowLift) * 255 + exposureOffset;

    // Studio S-curve contrast around mid-gray (128)
    base = (base - 128) * contrastFactor + 128;

    // Subtle warm skin vitality when skinGlow > 0 (micro +2.5 R, +0.8 G, -1.2 B on midtones only)
    const midWeight = Math.sin(Math.PI * n);
    const rVal = base + glowNorm * 4.5 * midWeight;
    const gVal = base + glowNorm * 1.4 * midWeight;
    const bVal = base - glowNorm * 2.2 * midWeight;

    rLut[v] = rVal < 0 ? 0 : rVal > 255 ? 255 : Math.round(rVal);
    gLut[v] = gVal < 0 ? 0 : gVal > 255 ? 255 : Math.round(gVal);
    bLut[v] = bVal < 0 ? 0 : bVal > 255 ? 255 : Math.round(bVal);
  }

  // Pass 1: Apply LUT cleanly (skip pure white background pixels where R,G,B are all >= 245)
  for (let i = 0; i < data.length; i += 4) {
    const r = data[i];
    const g = data[i + 1];
    const b = data[i + 2];
    if (r >= 245 && g >= 245 && b >= 245) continue;
    data[i] = rLut[r];
    data[i + 1] = gLut[g];
    data[i + 2] = bLut[b];
  }

  // Pass 2: Optical 3x3 Micro-Detail Unsharp Mask (skips pure white BG to avoid halo artifacts)
  if (sharpenNorm > 0.01) {
    const src = new Uint8ClampedArray(data);
    const amount = sharpenNorm * 0.85;
    const rowStride = w * 4;
    for (let row = 1; row < h - 1; row++) {
      const rowOff = row * rowStride;
      for (let col = 1; col < w - 1; col++) {
        const idx = rowOff + col * 4;
        const r0 = src[idx];
        const g0 = src[idx + 1];
        const b0 = src[idx + 2];
        // Skip white background pixels
        if (r0 >= 244 && g0 >= 244 && b0 >= 244) continue;

        for (let ch = 0; ch < 3; ch++) {
          const c = src[idx + ch];
          const blur =
            (src[idx - rowStride + ch] +
              src[idx + rowStride + ch] +
              src[idx - 4 + ch] +
              src[idx + 4 + ch] +
              c * 2) /
            6;
          const diff = c - blur;
          // Ignore tiny sensor noise (<2) while crisping real edges (eyes, lashes, hair, lapel)
          if (Math.abs(diff) < 1.5) continue;
          const out = c + diff * amount;
          data[idx + ch] = out < 0 ? 0 : out > 255 ? 255 : out;
        }
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * Scans downward from the top edge of an AI portrait on a white background to find
 * the exact fractional Y position (0..0.34) where the customer's head/hair/hijab begins.
 */
function detectTopOfSubjectFraction(img: HTMLImageElement): number {
  try {
    const probeW = 180;
    const srcW = img.naturalWidth || img.width || 1;
    const srcH = img.naturalHeight || img.height || 1;
    const probeH = Math.max(120, Math.min(300, Math.round((probeW * srcH) / srcW)));

    const c = document.createElement("canvas");
    c.width = probeW;
    c.height = probeH;
    const ctx = c.getContext("2d", { willReadFrequently: true });
    if (!ctx) return 0;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, probeW, probeH);
    ctx.drawImage(img, 0, 0, probeW, probeH);

    const data = ctx.getImageData(0, 0, probeW, probeH).data;
    const xStart = Math.floor(probeW * 0.14);
    const xEnd = Math.ceil(probeW * 0.86);
    const maxScanY = Math.floor(probeH * 0.42);
    const minNonWhitePixels = Math.max(4, Math.round((xEnd - xStart) * 0.03));

    let consecutiveHitRows = 0;
    let firstHitRow = -1;

    for (let y = 0; y < maxScanY; y++) {
      let nonWhiteCount = 0;
      const rowOffset = y * probeW * 4;
      for (let x = xStart; x < xEnd; x++) {
        const idx = rowOffset + x * 4;
        const r = data[idx];
        const g = data[idx + 1];
        const b = data[idx + 2];
        const a = data[idx + 3];
        if (a > 128 && (r < 240 || g < 240 || b < 240)) {
          nonWhiteCount++;
          if (nonWhiteCount >= minNonWhitePixels) break;
        }
      }

      if (nonWhiteCount >= minNonWhitePixels) {
        if (consecutiveHitRows === 0) firstHitRow = y;
        consecutiveHitRows++;
        if (consecutiveHitRows >= 2) {
          // Cap trim safely at 34% so bright white headwear is never over-cropped
          return Math.max(0, Math.min(0.34, firstHitRow / probeH));
        }
      } else {
        consecutiveHitRows = 0;
        firstHitRow = -1;
      }
    }
    return 0;
  } catch {
    return 0;
  }
}

/**
 * Full High-Resolution (1620x1980) Pro Studio Finishing + Smart Top-of-Head Alignment + Optional Feathered Face Blend.
 */
export async function applyProStudioFinish(
  aiEditedDataUrl: string,
  alignedOriginalHighRes: string | null,
  region: AlignedFaceRegion | null,
  options: StudioFinishOptions
): Promise<string> {
  const aiImg = await loadImageElement(aiEditedDataUrl);

  const baseCanvas = document.createElement("canvas");
  baseCanvas.width = MASTER_W;
  baseCanvas.height = MASTER_H;
  const baseCtx = baseCanvas.getContext("2d");
  if (!baseCtx) return aiEditedDataUrl;

  baseCtx.imageSmoothingEnabled = true;
  baseCtx.imageSmoothingQuality = "high";
  baseCtx.fillStyle = "#ffffff";
  baseCtx.fillRect(0, 0, MASTER_W, MASTER_H);

  // Preserve exact 1:1 facial aspect ratio calibrated to 5.0 cm net from bottom edge to top of head
  // (0.5 cm = 9.1% top white headroom inside 5.5 cm net area), plus live Stage 3 controls.
  const srcW = aiImg.naturalWidth || aiImg.width;
  const srcH = aiImg.naturalHeight || aiImg.height;
  const detectedTopFrac = detectTopOfSubjectFraction(aiImg);
  const topMarginFrac = Math.max(0.01, Math.min(0.28, (options.topMarginPct ?? 9.1) / 100));
  const targetTopPx = Math.round(MASTER_H * topMarginFrac);

  const minScaleForWidth = MASTER_W / srcW;
  const availableSubjectFrac = Math.max(0.65, 1 - detectedTopFrac);
  const minScaleForHeight = (MASTER_H - targetTopPx) / (availableSubjectFrac * srcH);
  const baseScale = Math.max(minScaleForWidth, minScaleForHeight);

  const userPortraitScale = Math.max(0.70, Math.min(1.50, options.portraitScale ?? 1.0));
  const scale = baseScale * userPortraitScale;

  const drawW = Math.round(srcW * scale);
  const drawH = Math.round(srcH * scale);
  const userOffsetX = Math.max(-180, Math.min(180, Math.round(options.portraitOffsetX ?? 0)));
  const dx = Math.round((MASTER_W - drawW) / 2) + userOffsetX;
  const desiredDy = Math.round(targetTopPx - detectedTopFrac * drawH);

  // Keep bottom anchored flush with zero white gap underneath shoulders; allow shifting down cleanly
  // into pure white top headroom up to targetTopPx when the source head sits too close to the top edge.
  let dy: number;
  if (drawH <= MASTER_H) {
    dy = MASTER_H - drawH;
  } else {
    dy = Math.min(targetTopPx, Math.max(MASTER_H - drawH, desiredDy));
  }

  // If user scaled portrait smaller than MASTER_W or nudged horizontally, seamlessly extend the outermost
  // side strip (pure white above shoulders + outer suit/shirt edge at bottom) so shoulders reach borders cleanly.
  const edgeSamplePx = Math.max(2, Math.min(6, Math.round(srcW * 0.004)));
  if (dx > 0) {
    baseCtx.drawImage(aiImg, 0, 0, edgeSamplePx, srcH, 0, dy, dx + 2, drawH);
  }
  if (dx + drawW < MASTER_W) {
    baseCtx.drawImage(
      aiImg,
      srcW - edgeSamplePx,
      0,
      edgeSamplePx,
      srcH,
      dx + drawW - 2,
      dy,
      MASTER_W - (dx + drawW) + 2,
      drawH
    );
  }
  baseCtx.drawImage(aiImg, dx, dy, drawW, drawH);

  // Automatic True-Color Calibration (pulls exaggerated AI saturation & skin-tone shift back to original photo)
  const shouldCalibrateColor = Boolean(options.naturalColorMatch !== false) || Math.abs(options.saturation || 0) >= 1;
  if (shouldCalibrateColor) {
    let origCtx: CanvasRenderingContext2D | null = null;
    if (options.naturalColorMatch !== false && alignedOriginalHighRes) {
      try {
        const origImgForColor = await loadImageElement(alignedOriginalHighRes);
        const origCanvas = document.createElement("canvas");
        origCanvas.width = MASTER_W;
        origCanvas.height = MASTER_H;
        const c = origCanvas.getContext("2d");
        if (c) {
          c.drawImage(origImgForColor, 0, 0, MASTER_W, MASTER_H);
          origCtx = c;
        }
      } catch {}
    }
    applyNaturalColorCalibration(
      baseCtx,
      origCtx,
      region,
      options.naturalColorMatch !== false,
      options.saturation || 0
    );
  }

  // Optional: Silky Feathered Original Face Restoration Blend (0% .. 100%)
  if (
    options.faceBlendEnabled &&
    options.faceBlendStrength > 0.01 &&
    alignedOriginalHighRes &&
    region
  ) {
    const origImg = await loadImageElement(alignedOriginalHighRes);

    const faceCanvas = document.createElement("canvas");
    faceCanvas.width = MASTER_W;
    faceCanvas.height = MASTER_H;
    const faceCtx = faceCanvas.getContext("2d");

    if (faceCtx) {
      faceCtx.imageSmoothingEnabled = true;
      faceCtx.imageSmoothingQuality = "high";
      faceCtx.drawImage(origImg, options.offsetX, options.offsetY, MASTER_W, MASTER_H);

      const { cx, faceCy, faceRx, faceRy, neckCy, neckRx, neckRy } = computeProtectedEllipses(
        region,
        MASTER_W,
        MASTER_H,
        options.maskScale
      );

      // Auto-match original face brightness & white balance smoothly to the AI studio lighting
      if (options.autoMatchLighting) {
        const aiSample = sampleCoreFaceRgb(baseCtx, cx, faceCy, faceRx, faceRy);
        const origSample = sampleCoreFaceRgb(faceCtx, cx + options.offsetX, faceCy + options.offsetY, faceRx, faceRy);

        const rawLumRatio = origSample.lum > 18 ? aiSample.lum / origSample.lum : 1;
        const clampedLumRatio = Math.max(0.84, Math.min(1.26, rawLumRatio));
        const lumGain = 1 + (clampedLumRatio - 1) * 0.65;

        const rRatio = origSample.r > 15 ? (aiSample.r / origSample.r) / clampedLumRatio : 1;
        const gRatio = origSample.g > 15 ? (aiSample.g / origSample.g) / clampedLumRatio : 1;
        const bRatio = origSample.b > 15 ? (aiSample.b / origSample.b) / clampedLumRatio : 1;
        const clampTint = (v: number) => Math.max(0.94, Math.min(1.06, 1 + (v - 1) * 0.3));

        const rGain = lumGain * clampTint(rRatio);
        const gGain = lumGain * clampTint(gRatio);
        const bGain = lumGain * clampTint(bRatio);

        const pad = 44;
        const bx = Math.max(0, Math.floor(cx - faceRx * 1.15 - pad));
        const by = Math.max(0, Math.floor(faceCy - faceRy * 1.15 - pad));
        const bw = Math.min(MASTER_W - bx, Math.ceil(faceRx * 2.3 + pad * 2));
        const bh = Math.min(MASTER_H - by, Math.ceil(Math.max(faceRy * 2.3, neckCy + neckRy - (faceCy - faceRy)) + pad * 2));

        if (bw > 8 && bh > 8) {
          const fd = faceCtx.getImageData(bx, by, bw, bh);
          const d = fd.data;
          for (let i = 0; i < d.length; i += 4) {
            const nr = d[i] * rGain;
            const ng = d[i + 1] * gGain;
            const nb = d[i + 2] * bGain;
            d[i] = nr > 255 ? 255 : nr;
            d[i + 1] = ng > 255 ? 255 : ng;
            d[i + 2] = nb > 255 ? 255 : nb;
          }
          faceCtx.putImageData(fd, bx, by);
        }
      }

      const maskCanvas = document.createElement("canvas");
      maskCanvas.width = MASTER_W;
      maskCanvas.height = MASTER_H;
      const maskCtx = maskCanvas.getContext("2d");
      if (maskCtx) {
        drawFeatheredEllipse(
          maskCtx,
          cx + options.offsetX,
          faceCy + options.offsetY,
          faceRx * 1.05,
          faceRy * 1.05,
          0.66
        );
        drawFeatheredEllipse(
          maskCtx,
          cx + options.offsetX,
          neckCy + options.offsetY,
          neckRx * 0.9,
          neckRy * 0.8,
          0.42
        );
        faceCtx.globalCompositeOperation = "destination-in";
        faceCtx.drawImage(maskCanvas, 0, 0);

        baseCtx.save();
        baseCtx.globalAlpha = Math.max(0, Math.min(1, options.faceBlendStrength));
        baseCtx.drawImage(faceCanvas, 0, 0);
        baseCtx.restore();
      }
    }
  }

  // Apply Pro Studio Finishing (Skin Glow + Optical Detail Sharpening + Exposure/Contrast) across final portrait
  applyPhotographicStudioFinish(baseCtx, {
    skinGlow: options.skinGlow,
    detailClarity: options.detailClarity,
    exposure: options.exposure,
    contrast: options.contrast,
  });

  return baseCanvas.toDataURL("image/png");
}

export const MAZAYA_CARD_LOGO_URL = "/assets/aistudio/____________________________2027__1__14e408c9.png";

let cachedMazayaLogoPromise: Promise<HTMLImageElement | null> | null = null;

function loadMazayaCardLogo(): Promise<HTMLImageElement | null> {
  if (!cachedMazayaLogoPromise) {
    cachedMazayaLogoPromise = new Promise((resolve) => {
      const logoImg = new Image();
      logoImg.crossOrigin = "anonymous";
      logoImg.onload = () => resolve(logoImg);
      logoImg.onerror = () => {
        cachedMazayaLogoPromise = null;
        resolve(null);
      };
      logoImg.src = MAZAYA_CARD_LOGO_URL;
    });
  }
  return cachedMazayaLogoPromise;
}

/**
 * Composes an ultra-high-resolution 4.5 x 6.5 cm (1620 x 2340 px at 360 px/cm) passport card PNG:
 * - Net subject photo area: exact 4.5 x 5.5 cm (1620 x 1980 px) — 100% pure, untouched portrait
 * - Bottom 1.0 cm strip (1620 x 360 px): customer two-word Arabic name + Mazaya Office logo badge
 */
export async function composeHighResPassportCard(
  sourceDataUrl: string,
  captionText: string,
  showCaption: boolean,
  showLogo = true
): Promise<string> {
  if (document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {}
  }

  const logoImg = showLogo ? await loadMazayaCardLogo() : null;

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const cardW = CARD_W;
      const cardH = CARD_H;
      const canvas = document.createElement("canvas");
      canvas.width = cardW;
      canvas.height = cardH;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(sourceDataUrl);
        return;
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, cardW, cardH);

      const cleanCaption = showCaption ? captionText.trim() : "";
      const hasLogo = Boolean(showLogo && logoImg && (logoImg.naturalWidth || logoImg.width) > 0);
      const hasBottomStrip = Boolean(cleanCaption || hasLogo);

      // Exact 5.5 cm photo height (1980 px) + 1.0 cm bottom strip (360 px) = 6.5 cm outer frame (2340 px)
      const captionStripH = hasBottomStrip ? cardH - MASTER_H : 0;
      const photoAreaH = cardH - captionStripH;

      const srcW = img.naturalWidth || img.width;
      const srcH = img.naturalHeight || img.height;

      if (hasBottomStrip) {
        // Anchor the top of the 4.5 x 5.5 cm portrait directly at y = 0 (top edge of the frame)
        const scale = Math.max(cardW / srcW, photoAreaH / srcH);
        const drawW = Math.round(srcW * scale);
        const drawH = Math.round(srcH * scale);
        const dx = Math.round((cardW - drawW) / 2);
        const dy = 0;
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, cardW, photoAreaH);
        ctx.clip();
        ctx.drawImage(img, dx, dy, drawW, drawH);
        ctx.restore();
      } else {
        // When both name & logo are hidden, anchor portrait directly at the top edge (y = 0)
        const scale = Math.min(cardW / srcW, cardH / srcH);
        const drawW = Math.round(srcW * scale);
        const drawH = Math.round(srcH * scale);
        const dx = Math.round((cardW - drawW) / 2);
        const dy = 0;
        ctx.drawImage(img, dx, dy, drawW, drawH);
      }

      if (hasBottomStrip) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, photoAreaH, cardW, captionStripH);

        // Subtle separator line between 4.5x5.5 cm pure photo and 1.0 cm bottom info/logo strip
        ctx.strokeStyle = "#cbd5e1";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(42, photoAreaH + 2);
        ctx.lineTo(cardW - 42, photoAreaH + 2);
        ctx.stroke();

        const drawLogoInBox = (boxX: number, boxY: number, boxW: number, boxH: number) => {
          if (!logoImg) return;
          const lw = logoImg.naturalWidth || logoImg.width;
          const lh = logoImg.naturalHeight || logoImg.height;
          if (!lw || !lh) return;
          const lScale = Math.min(boxW / lw, boxH / lh);
          const dw = Math.round(lw * lScale);
          const dh = Math.round(lh * lScale);
          const lx = Math.round(boxX + (boxW - dw) / 2);
          const ly = Math.round(boxY + (boxH - dh) / 2);
          ctx.drawImage(logoImg, lx, ly, dw, dh);
        };

        if (cleanCaption && hasLogo) {
          // Balanced RTL split inside 1.0 cm strip:
          // Left side: Mazaya Office Logo badge | Subtle vertical divider | Right side: Customer Two-Word Name
          drawLogoInBox(34, photoAreaH + 42, 728, captionStripH - 80);

          ctx.strokeStyle = "#cbd5e1";
          ctx.lineWidth = 3;
          ctx.beginPath();
          ctx.moveTo(790, photoAreaH + 68);
          ctx.lineTo(790, photoAreaH + captionStripH - 60);
          ctx.stroke();

          ctx.fillStyle = "#000000";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          (ctx as any).direction = "rtl";

          let fontSize = 114;
          const maxWidth = cardW - 842; // Right half box width (~778 px)
          while (fontSize > 48) {
            ctx.font = `800 ${fontSize}px "Cairo", "Segoe UI", Tahoma, sans-serif`;
            if (ctx.measureText(cleanCaption).width <= maxWidth) break;
            fontSize -= 4;
          }

          ctx.fillText(cleanCaption, 790 + (cardW - 790) / 2 - 6, photoAreaH + captionStripH / 2 + 8);
        } else if (hasLogo) {
          // Logo-only centered cleanly in the 1.0 cm bottom strip
          drawLogoInBox(160, photoAreaH + 38, cardW - 320, captionStripH - 72);
        } else if (cleanCaption) {
          // Name-only centered cleanly in the 1.0 cm bottom strip
          ctx.fillStyle = "#000000";
          ctx.textAlign = "center";
          ctx.textBaseline = "middle";
          (ctx as any).direction = "rtl";

          let fontSize = 122;
          const maxWidth = cardW - 104;
          while (fontSize > 52) {
            ctx.font = `800 ${fontSize}px "Cairo", "Segoe UI", Tahoma, sans-serif`;
            if (ctx.measureText(cleanCaption).width <= maxWidth) break;
            fontSize -= 4;
          }

          ctx.fillText(cleanCaption, cardW / 2, photoAreaH + captionStripH / 2 + 6);
        }
      }

      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => resolve(sourceDataUrl);
    img.src = sourceDataUrl;
  });
}

/**
 * Draws crisp lab-grade cutting/crop guide marks with spotless white stapling margins above every photo:
 * - Zero marks above any photo (no top outline, no top corner marks, no top paper-edge ticks).
 * - Horizontal cut guide sits right along the exact bottom edge of the upper row photos so cutting
 *   there trims the top photos cleanly and leaves a full clean white margin above every lower photo.
 */
function drawPrecisionCutGuides(
  ctx: CanvasRenderingContext2D,
  sheetW: number,
  sheetH: number,
  cols: number,
  rows: number,
  startX: number,
  startY: number,
  cellW: number,
  cellH: number,
  gapX: number,
  gapY: number,
  is600Dpi: boolean
) {
  const markLen = is600Dpi ? 52 : 26;
  const markGap = is600Dpi ? 8 : 4;
  const solidWidth = is600Dpi ? 3.5 : 2;
  const dashWidth = is600Dpi ? 2.5 : 1.5;

  // 1. Subtle dashed left, right, and bottom outline around each card (open top for clean white top space)
  ctx.save();
  ctx.strokeStyle = "#94a3b8";
  ctx.lineWidth = dashWidth;
  ctx.setLineDash(is600Dpi ? [14, 12] : [7, 6]);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const left = startX + c * (cellW + gapX);
      const top = startY + r * (cellH + gapY);
      const right = left + cellW;
      const bottom = top + cellH;

      ctx.beginPath();
      ctx.moveTo(left, top);
      ctx.lineTo(left, bottom);
      ctx.lineTo(right, bottom);
      ctx.lineTo(right, top);
      ctx.stroke();
    }
  }
  ctx.restore();

  // 2. Crisp dark bottom-corner crop marks only (never above any photo, and never protruding into the next row's top margin)
  ctx.save();
  ctx.strokeStyle = "#0f172a";
  ctx.lineWidth = solidWidth;
  ctx.lineCap = "square";

  for (let r = 0; r < rows; r++) {
    const isLastRow = r === rows - 1;
    for (let c = 0; c < cols; c++) {
      const left = startX + c * (cellW + gapX);
      const top = startY + r * (cellH + gapY);
      const right = left + cellW;
      const bottom = top + cellH;

      const hLenLeft = Math.min(markLen, Math.max(12, (c === 0 ? left : gapX / 2) - markGap));
      const hLenRight = Math.min(markLen, Math.max(12, (c === cols - 1 ? sheetW - right : gapX / 2) - markGap));
      const vLenBottom = Math.min(markLen, Math.max(12, sheetH - bottom - markGap));

      ctx.beginPath();
      // Bottom-left horizontal tick
      ctx.moveTo(left - markGap - hLenLeft, bottom);
      ctx.lineTo(left - markGap, bottom);
      // Bottom-right horizontal tick
      ctx.moveTo(right + markGap, bottom);
      ctx.lineTo(right + markGap + hLenRight, bottom);

      // Downward vertical ticks only on the bottom row (waste margin below last row)
      if (isLastRow) {
        ctx.moveTo(left, bottom + markGap);
        ctx.lineTo(left, bottom + markGap + vLenBottom);
        ctx.moveTo(right, bottom + markGap);
        ctx.lineTo(right, bottom + markGap + vLenBottom);
      }
      ctx.stroke();
    }
  }

  // 3. Paper-edge guillotine guide ticks: bottom edge only for vertical cuts, and bottom-of-row only for horizontal cuts
  ctx.strokeStyle = "#334155";
  ctx.lineWidth = is600Dpi ? 3 : 1.5;
  const edgeTick = is600Dpi ? 44 : 22;

  const verticalCuts: number[] = [];
  for (let c = 0; c < cols; c++) {
    const left = startX + c * (cellW + gapX);
    verticalCuts.push(left, left + cellW);
  }
  const horizontalBottomCuts: number[] = [];
  for (let r = 0; r < rows; r++) {
    const top = startY + r * (cellH + gapY);
    horizontalBottomCuts.push(top + cellH);
  }

  ctx.beginPath();
  for (const vx of verticalCuts) {
    // Bottom paper edge tick only (top paper edge stays spotless white for stapling margin)
    ctx.moveTo(vx, sheetH);
    ctx.lineTo(
      vx,
      sheetH - Math.min(edgeTick, Math.max(10, sheetH - (startY + rows * cellH + (rows - 1) * gapY) - markGap))
    );
  }
  for (const hy of horizontalBottomCuts) {
    // Left paper edge tick at bottom of each row
    ctx.moveTo(0, hy);
    ctx.lineTo(Math.min(edgeTick, Math.max(10, startX - markGap)), hy);
    // Right paper edge tick at bottom of each row
    ctx.moveTo(sheetW, hy);
    ctx.lineTo(sheetW - Math.min(edgeTick, Math.max(10, sheetW - (startX + cols * cellW + (cols - 1) * gapX) - markGap)), hy);
  }
  ctx.stroke();

  // 4. Divider guide lines:
  //    - Vertical divider down the center gap between columns
  //    - Horizontal cut line placed right along the exact bottom edge of the upper row photos
  ctx.strokeStyle = "#475569";
  ctx.lineWidth = is600Dpi ? 3 : 1.75;
  ctx.setLineDash(is600Dpi ? [18, 14] : [10, 8]);
  ctx.beginPath();
  for (let c = 0; c < cols - 1; c++) {
    const midX = Math.round(startX + (c + 1) * cellW + c * gapX + gapX / 2);
    ctx.moveTo(midX, is600Dpi ? 24 : 12);
    ctx.lineTo(midX, sheetH - (is600Dpi ? 24 : 12));
  }
  for (let r = 0; r < rows - 1; r++) {
    const upperRowBottomY = Math.round(startY + (r + 1) * cellH + r * gapY);
    ctx.moveTo(0, upperRowBottomY);
    ctx.lineTo(sheetW, upperRowBottomY);
  }
  ctx.stroke();
  ctx.restore();
}

/**
 * Generates lab-grade printable sheet PNG of exact 4.5 x 6.5 cm cards (subject 4.5 x 5.5 cm) with cutting guides:
 * - "10x15_4": 600 DPI (2362x3543 px = 100x150 mm) photo paper with 4 cards (each exact 1063x1535 px = 45x65 mm!)
 *   and identical 7.0 mm clean white top stapling margin above both upper and lower rows.
 * - "a4_8": 300 DPI (2480x3508 px = 210x297 mm) A4 paper with 8 cards (each exact 531x768 px = 45x65 mm!)
 */
export async function composeHighResPrintSheetPng(
  cardDataUrl: string,
  layout: "10x15_4" | "a4_8"
): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const is10x15 = layout === "10x15_4";
      const sheetW = is10x15 ? 2362 : 2480;
      const sheetH = is10x15 ? 3543 : 3508;
      // Exact 4.5 x 6.5 cm physical dimensions:
      // 600 DPI (23.622 px/mm): 45mm = 1063px, 65mm = 1535px
      // 300 DPI (11.811 px/mm): 45mm = 531px,  65mm = 768px
      const cellW = is10x15 ? 1063 : 531;
      const cellH = is10x15 ? 1535 : 768;
      const cols = is10x15 ? 2 : 4;
      const rows = 2;
      // 10x15: 3mm outer L/R margins + 4mm center gap (71 + 1063 + 94 + 1063 + 71 = 2362 px)
      //        7.0mm clean white top margin above Row 0 (165 px) + 7.0mm clean white top margin above Row 1 (gapY = 165 px)
      //        + 6.0mm bottom trim margin (143 px): 165 + 1535 + 165 + 1535 + 143 = 3543 px
      const gapX = is10x15 ? 94 : 71;
      const gapY = is10x15 ? 165 : 94;

      const totalGridW = cols * cellW + (cols - 1) * gapX;
      const startX = Math.round((sheetW - totalGridW) / 2);
      const startY = is10x15 ? 165 : 142;

      const canvas = document.createElement("canvas");
      canvas.width = sheetW;
      canvas.height = sheetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        resolve(cardDataUrl);
        return;
      }

      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = "high";
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, sheetW, sheetH);

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = startX + c * (cellW + gapX);
          const y = startY + r * (cellH + gapY);
          ctx.drawImage(img, x, y, cellW, cellH);
        }
      }

      drawPrecisionCutGuides(
        ctx,
        sheetW,
        sheetH,
        cols,
        rows,
        startX,
        startY,
        cellW,
        cellH,
        gapX,
        gapY,
        is10x15
      );

      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => resolve(cardDataUrl);
    img.src = cardDataUrl;
  });
}
