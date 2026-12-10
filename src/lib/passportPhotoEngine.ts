import { DetectedPortraitGeometry } from "./api";

export const MASTER_W = 1600;
export const MASTER_H = 2400;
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
  alignedHighResDataUrl: string; // 1600x2400 PNG (master for high-res studio finishing & Gemini 2K/4K input)
  alignedAiPngDataUrl: string;   // 1024x1536 PNG (exact pixel match for OpenAI mask)
  region: AlignedFaceRegion;
}

export interface StudioFinishOptions {
  // Pro Studio Photographic Finishing (applied across the 1600x2400 portrait while protecting pure white BG)
  skinGlow: number;           // 0..100 (default 22 — lifts under-eye shadows & adds clean studio vitality)
  detailClarity: number;      // 0..100 (default 40 — crisp 3x3 optical sharpening for eyes, hair & suit)
  exposure: number;           // -20..25 (default 2)
  contrast: number;           // -15..25 (default 6)
  // Optional Feathered Original Face Blend (0..100%)
  faceBlendEnabled: boolean;
  faceBlendStrength: number;  // 0..1 (e.g. 0.0, 0.35, 1.0)
  maskScale: number;          // 0.80..1.22 (default 1.0)
  offsetX: number;            // -50..50 px (in 1600w master space)
  offsetY: number;            // -50..50 px (in 1600h master space)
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
 * Preserves high-resolution camera detail (up to 2400px at 96% JPEG quality) so
 * pre-framing and 2K/4K AI studio retouching retain crisp real facial pixels.
 */
export async function optimizePortraitForUpload(
  fileOrDataUrl: File | string,
  maxDim = 2400
): Promise<string> {
  return new Promise((resolve) => {
    const processImage = (img: HTMLImageElement) => {
      try {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(typeof fileOrDataUrl === "string" ? fileOrDataUrl : "");
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", 0.96));
      } catch {
        resolve(typeof fileOrDataUrl === "string" ? fileOrDataUrl : "");
      }
    };

    const img = new Image();
    img.onload = () => processImage(img);
    img.onerror = () => resolve(typeof fileOrDataUrl === "string" ? fileOrDataUrl : "");

    if (typeof fileOrDataUrl === "string") {
      img.src = fileOrDataUrl;
    } else {
      const reader = new FileReader();
      reader.onload = (e) => {
        img.src = (e.target?.result as string) || "";
      };
      reader.onerror = () => resolve("");
      reader.readAsDataURL(fileOrDataUrl);
    }
  });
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
    const desiredHeadFraction = Math.max(0.28, Math.min(0.68, 0.45 * options.zoomAdjust));

    cropH = headHeightPx / desiredHeadFraction;
    cropW = cropH * targetRatio;

    cropX = rawFaceCenterX - cropW * 0.5 - options.offsetX * cropW;
    cropY = rawHeadTop - cropH * 0.11 - options.offsetY * cropH;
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
    cropY = (srcH - cropH) * 0.25 - options.offsetY * cropH;
  }

  const masterCanvas = document.createElement("canvas");
  masterCanvas.width = MASTER_W;
  masterCanvas.height = MASTER_H;
  const masterCtx = masterCanvas.getContext("2d");
  if (!masterCtx) throw new Error("تعذر تهيئة لوحة المعالجة عالية الدقة.");
  drawCropSafe(masterCtx, img, cropX, cropY, cropW, cropH, MASTER_W, MASTER_H);

  const aiCanvas = document.createElement("canvas");
  aiCanvas.width = AI_WORK_W;
  aiCanvas.height = AI_WORK_H;
  const aiCtx = aiCanvas.getContext("2d");
  if (!aiCtx) throw new Error("تعذر تهيئة نسخة المعالجة.");
  aiCtx.imageSmoothingEnabled = true;
  aiCtx.imageSmoothingQuality = "high";
  aiCtx.drawImage(masterCanvas, 0, 0, AI_WORK_W, AI_WORK_H);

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
    alignedHighResDataUrl: masterCanvas.toDataURL("image/jpeg", 0.96),
    alignedAiPngDataUrl: aiCanvas.toDataURL("image/png"),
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
 * Generates an RGBA Edit Mask PNG (1024x1536) for OpenAI `/v1/images/edits`
 * (Transparent = editable background & suit, Opaque = protected face core).
 */
export function generateOpenAiEditMaskPng(
  region: AlignedFaceRegion,
  maskScale = 1.0
): string {
  const canvas = document.createElement("canvas");
  canvas.width = AI_WORK_W;
  canvas.height = AI_WORK_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "";

  ctx.clearRect(0, 0, AI_WORK_W, AI_WORK_H);

  const { cx, faceCy, faceRx, faceRy, neckCy, neckRx, neckRy } = computeProtectedEllipses(
    region,
    AI_WORK_W,
    AI_WORK_H,
    maskScale
  );

  ctx.fillStyle = "rgba(0, 0, 0, 1)";
  ctx.beginPath();
  ctx.ellipse(cx, faceCy, faceRx, faceRy, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.ellipse(cx, neckCy, neckRx, neckRy, 0, 0, Math.PI * 2);
  ctx.fill();

  return canvas.toDataURL("image/png");
}

function sampleCoreFaceRgb(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number
): { r: number; g: number; b: number; lum: number } {
  const x0 = Math.max(0, Math.round(cx - rx * 0.55));
  const y0 = Math.max(0, Math.round(cy - ry * 0.5));
  const sw = Math.max(8, Math.min(ctx.canvas.width - x0, Math.round(rx * 1.1)));
  const sh = Math.max(8, Math.min(ctx.canvas.height - y0, Math.round(ry * 1.0)));

  const data = ctx.getImageData(x0, y0, sw, sh).data;
  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let count = 0;
  for (let i = 0; i < data.length; i += 16) {
    rSum += data[i];
    gSum += data[i + 1];
    bSum += data[i + 2];
    count += 1;
  }
  if (!count) return { r: 128, g: 128, b: 128, lum: 128 };
  const r = rSum / count;
  const g = gSum / count;
  const b = bSum / count;
  const lum = 0.299 * r + 0.587 * g + 0.114 * b;
  return { r, g, b, lum };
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
 * Full High-Resolution (1600x2400) Pro Studio Finishing + Optional Feathered Original Face Blend.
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
  baseCtx.drawImage(aiImg, 0, 0, MASTER_W, MASTER_H);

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

  // Apply Pro Studio Finishing (Skin Glow + Optical Detail Sharpening + Exposure/Contrast) across final 1600x2400 portrait
  applyPhotographicStudioFinish(baseCtx, {
    skinGlow: options.skinGlow,
    detailClarity: options.detailClarity,
    exposure: options.exposure,
    contrast: options.contrast,
  });

  return baseCanvas.toDataURL("image/png");
}

/**
 * Composes an ultra-high-resolution 4x6 cm (1600x2400) passport card PNG
 * with the customer's crisp black two-word Arabic name cleanly rendered underneath in Cairo font.
 */
export async function composeHighResPassportCard(
  sourceDataUrl: string,
  captionText: string,
  showCaption: boolean
): Promise<string> {
  if (document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {}
  }

  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const cardW = MASTER_W;
      const cardH = MASTER_H;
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
      const captionStripH = cleanCaption ? 250 : 0;
      const photoAreaH = cardH - captionStripH;

      const targetRatio = cardW / photoAreaH;
      const imgRatio = img.width / img.height;
      let sx = 0;
      let sy = 0;
      let sw = img.width;
      let sh = img.height;

      if (imgRatio > targetRatio) {
        sw = img.height * targetRatio;
        sx = (img.width - sw) / 2;
      } else {
        sh = img.width / targetRatio;
        sy = Math.max(0, (img.height - sh) * 0.14);
      }

      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, cardW, photoAreaH);

      if (cleanCaption) {
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, photoAreaH, cardW, captionStripH);

        ctx.strokeStyle = "#e2e8f0";
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(44, photoAreaH + 2);
        ctx.lineTo(cardW - 44, photoAreaH + 2);
        ctx.stroke();

        ctx.fillStyle = "#000000";
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        (ctx as any).direction = "rtl";

        let fontSize = 108;
        const maxWidth = cardW - 96;
        while (fontSize > 48) {
          ctx.font = `800 ${fontSize}px "Cairo", "Segoe UI", Tahoma, sans-serif`;
          if (ctx.measureText(cleanCaption).width <= maxWidth) break;
          fontSize -= 4;
        }

        ctx.fillText(cleanCaption, cardW / 2, photoAreaH + captionStripH / 2 + 4);
      }

      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => resolve(sourceDataUrl);
    img.src = sourceDataUrl;
  });
}

/**
 * Generates lab-grade printable sheet PNG of 4x6 cm photos:
 * - "10x15_4": 600 DPI (2362x3543 px) photo paper with 4 photos (each 945x1417 px!)
 * - "a4_8": 300 DPI (2480x3508 px) A4 paper with 8 photos (each 472x709 px)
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
      const cellW = is10x15 ? 945 : 472;
      const cellH = is10x15 ? 1417 : 709;
      const cols = is10x15 ? 2 : 4;
      const rows = 2;
      const gapX = is10x15 ? 144 : 76;
      const gapY = is10x15 ? 192 : 96;

      const totalGridW = cols * cellW + (cols - 1) * gapX;
      const totalGridH = rows * cellH + (rows - 1) * gapY;
      const startX = Math.round((sheetW - totalGridW) / 2);
      const startY = is10x15 ? Math.round((sheetH - totalGridH) / 2) : 140;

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

          ctx.save();
          ctx.strokeStyle = "#94a3b8";
          ctx.lineWidth = is10x15 ? 3 : 2;
          ctx.setLineDash(is10x15 ? [14, 14] : [8, 8]);
          ctx.strokeRect(x - 1, y - 1, cellW + 2, cellH + 2);
          ctx.restore();
        }
      }

      resolve(canvas.toDataURL("image/png"));
    };
    img.onerror = () => resolve(cardDataUrl);
    img.src = cardDataUrl;
  });
}
