import React, { useState, useRef, useEffect, useMemo, useCallback } from "react";
import {
  Camera,
  Upload,
  RefreshCw,
  Download,
  Printer,
  CheckCircle2,
  AlertCircle,
  Video,
  VideoOff,
  RotateCcw,
  Clipboard,
  User,
  Search,
  Sparkles,
  Trash2,
  SlidersHorizontal,
  Columns2,
  SplitSquareHorizontal,
} from "lucide-react";
import { Invoice, PotentialCustomer } from "../types";
import {
  ArtguruEnhanceMode,
  detectPortraitFace,
  DetectedPortraitGeometry,
  enhancePassportPhotoWithAI,
  enhancePassportPhotoWithArtguru,
  PassportPhotoProvider,
  PassportPhotoResolution,
  PassportPhotoSuitStyle,
} from "../lib/api";
import {
  AlignedFaceRegion,
  alignOriginalToPassportFrame,
  applyProStudioFinish,
  composeHighResPassportCard,
  composeHighResPrintSheetPng,
  compositePortraitOnPureWhite,
  optimizePortraitForUpload,
} from "../lib/passportPhotoEngine";

interface CustomerPhotoStudioProps {
  invoices: Invoice[];
  potentialCustomers: PotentialCustomer[];
}

interface SessionPhotoItem {
  id: string;
  customerFullName: string;
  twoWordName: string;
  originalImage: string;
  geometry: DetectedPortraitGeometry;
  alignedHighRes: string;
  aiRawImage: string;
  region: AlignedFaceRegion;
  composedImage: string;
  provider: PassportPhotoProvider;
  model: string;
  suitStyle: PassportPhotoSuitStyle;
  createdAt: string;
}

const COMPOUND_PREFIXES = new Set(["عبد", "أبو", "ابو", "أم", "ام", "أبي", "ابي", "آل", "ال"]);

/**
 * Extracts a clean two-word Arabic name (الاسم الثنائي) while respecting compound Arabic names
 * like "عبد الله", "عبد الرحمن", "أبو بكر" as a single logical name part.
 */
export function extractTwoWordArabicName(fullName: string): string {
  const words = (fullName || "").trim().replace(/\s+/g, " ").split(" ").filter(Boolean);
  if (words.length <= 2) return words.join(" ");

  const parts: string[] = [];
  let i = 0;
  while (i < words.length && parts.length < 2) {
    const w = words[i];
    if (COMPOUND_PREFIXES.has(w) && i + 1 < words.length) {
      parts.push(`${w} ${words[i + 1]}`);
      i += 2;
    } else {
      parts.push(w);
      i += 1;
    }
  }
  return parts.join(" ");
}

const DEFAULT_GEOMETRY: DetectedPortraitGeometry = {
  faceCenterX: 500,
  eyesY: 420,
  headTopY: 130,
  faceTopY: 220,
  chinY: 580,
  faceLeftX: 340,
  faceRightX: 660,
  neckBottomY: 675,
  hasHijab: false,
};

const SUIT_OPTIONS: { value: PassportPhotoSuitStyle; label: string; hint: string }[] = [
  { value: "mens_suit_tie", label: "بدلة رجالي + كرافتة", hint: "بدلة رسمية داكنة وقميص أبيض وكرافتة" },
  { value: "mens_suit_open", label: "بدلة بدون كرافتة", hint: "بدلة رسمية وقميص أبيض مفتوح الياقة" },
  { value: "womens_blazer", label: "بليزر حريمي رسمي", hint: "بليزر داكن مع الحفاظ على الحجاب إن وُجد" },
  { value: "keep_original", label: "الإبقاء على الملابس", hint: "بدون تغيير الملابس الأصلية" },
];

export default function CustomerPhotoStudio({
  invoices,
  potentialCustomers,
}: CustomerPhotoStudioProps) {
  // Core Engine: Artguru is ALWAYS the foundation (BG removal + Final HD Finish).
  // suitProvider (OpenAI Sunburst 2.6 or Gemini 2K/4K) is ONLY invoked when dressing the customer in a formal suit!
  const [suitProvider, setSuitProvider] = useState<"openai" | "gemini">(() => {
    try {
      const saved = localStorage.getItem("mazaya_photo_suit_provider");
      return saved === "gemini" ? "gemini" : "openai";
    } catch {
      return "openai";
    }
  });
  const [artguruMode, setArtguruMode] = useState<ArtguruEnhanceMode>(() => {
    try {
      const saved = localStorage.getItem("mazaya_photo_artguru_mode");
      if (saved === "unblur" || saved === "upscale" || saved === "enhance") return saved;
      return "enhance";
    } catch {
      return "enhance";
    }
  });
  const [resolution, setResolution] = useState<PassportPhotoResolution>(() => {
    try {
      const saved = localStorage.getItem("mazaya_photo_resolution");
      return saved === "4K" ? "4K" : "2K";
    } catch {
      return "2K";
    }
  });
  const [allowFallback, setAllowFallback] = useState<boolean>(true);

  const handleSelectSuitProvider = (next: "openai" | "gemini") => {
    setSuitProvider(next);
    try {
      localStorage.setItem("mazaya_photo_suit_provider", next);
    } catch {}
  };

  const handleSelectArtguruMode = (next: ArtguruEnhanceMode) => {
    setArtguruMode(next);
    try {
      localStorage.setItem("mazaya_photo_artguru_mode", next);
    } catch {}
  };

  const handleSelectResolution = (next: PassportPhotoResolution) => {
    setResolution(next);
    try {
      localStorage.setItem("mazaya_photo_resolution", next);
    } catch {}
  };

  // Customer Name & Two-Word Caption
  const [customerFullName, setCustomerFullName] = useState<string>("");
  const [twoWordCaption, setTwoWordCaption] = useState<string>("");
  const [captionManuallyEdited, setCaptionManuallyEdited] = useState<boolean>(false);
  const [showNameBelow, setShowNameBelow] = useState<boolean>(true);
  const [customerSearch, setCustomerSearch] = useState<string>("");
  const [showCustomerPicker, setShowCustomerPicker] = useState<boolean>(false);

  // Studio Retouching Options (Default: keep_original -> 100% Artguru!)
  const [whiteBackground, setWhiteBackground] = useState<boolean>(true);
  const [enhanceLighting, setEnhanceLighting] = useState<boolean>(true);
  const [skinRetouch, setSkinRetouch] = useState<boolean>(true);
  const [detailSharpening, setDetailSharpening] = useState<boolean>(true);
  const [centerFraming, setCenterFraming] = useState<boolean>(true);
  const [suitStyle, setSuitStyle] = useState<PassportPhotoSuitStyle>("keep_original");

  // Stage 1: Original + Pre-Framing Geometry
  const [originalImage, setOriginalImage] = useState<string | null>(null);
  const [detectedGeometry, setDetectedGeometry] = useState<DetectedPortraitGeometry | null>(null);
  const [isDetectingFace, setIsDetectingFace] = useState<boolean>(false);
  const [alignZoom, setAlignZoom] = useState<number>(1.0);
  const [alignOffsetX, setAlignOffsetX] = useState<number>(0);
  const [alignOffsetY, setAlignOffsetY] = useState<number>(0);
  const [showAlignControls, setShowAlignControls] = useState<boolean>(false);

  const [alignedHighRes, setAlignedHighRes] = useState<string | null>(null);
  const [alignedAiPng, setAlignedAiPng] = useState<string | null>(null);
  const [alignedRegion, setAlignedRegion] = useState<AlignedFaceRegion | null>(null);

  // Stage 2: Raw AI Retouched Result
  const [aiRawImage, setAiRawImage] = useState<string | null>(null);
  const [lastUsedProvider, setLastUsedProvider] = useState<PassportPhotoProvider | null>(null);
  const [lastUsedModel, setLastUsedModel] = useState<string>("");

  // Stage 3: Live Instant Pro Studio Finish Controls (1600x2400, zero API wait!)
  const [skinGlow, setSkinGlow] = useState<number>(22);             // 0..100
  const [detailClarity, setDetailClarity] = useState<number>(40);   // 0..100
  const [exposure, setExposure] = useState<number>(2);              // -20..25
  const [contrast, setContrast] = useState<number>(6);              // -15..25
  const [faceBlendStrength, setFaceBlendStrength] = useState<number>(0); // 0% default (prevents double-face ghosting)
  const [maskScale, setMaskScale] = useState<number>(1.0);
  const [compositeOffsetX, setCompositeOffsetX] = useState<number>(0);
  const [compositeOffsetY, setCompositeOffsetY] = useState<number>(0);
  const [showAdvancedAlign, setShowAdvancedAlign] = useState<boolean>(false);

  // Preview Comparison Mode ("side_by_side" | "slider")
  const [viewMode, setViewMode] = useState<"side_by_side" | "slider">("side_by_side");
  const [compareSplit, setCompareSplit] = useState<number>(50); // 0..100%

  // Finished Portrait (without text strip, for exact before/after slider) & Final 4x6 Card (with caption)
  const [finishedPortrait, setFinishedPortrait] = useState<string | null>(null);
  const [composedCardImage, setComposedCardImage] = useState<string | null>(null);

  // Camera State
  const [useCamera, setUseCamera] = useState<boolean>(false);
  const [facingMode, setFacingMode] = useState<"user" | "environment">("user");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);

  // Processing & Notices
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [processingStageLabel, setProcessingStageLabel] = useState<string>("");
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);

  // Current Shift Gallery
  const [sessionPhotos, setSessionPhotos] = useState<SessionPhotoItem[]>([]);

  // Recent unique customers from Invoices + Potential Customers
  const customerSuggestions = useMemo(() => {
    const map = new Map<string, { name: string; source: string }>();
    for (const p of potentialCustomers) {
      const n = (p.arabicName || "").trim();
      if (n && !map.has(n)) {
        map.set(n, { name: n, source: "عميل محتمل" });
      }
    }
    for (const inv of invoices.slice(0, 80)) {
      for (const c of inv.customers || []) {
        const n = (c.arabicName || "").trim();
        if (n && !map.has(n)) {
          map.set(n, { name: n, source: `فاتورة #${inv.invoiceId}` });
        }
      }
    }
    const all = Array.from(map.values());
    const q = customerSearch.trim().toLowerCase();
    if (!q) return all.slice(0, 20);
    return all.filter((item) => item.name.toLowerCase().includes(q)).slice(0, 25);
  }, [invoices, potentialCustomers, customerSearch]);

  // Auto-sync two-word Arabic caption
  useEffect(() => {
    if (!captionManuallyEdited) {
      setTwoWordCaption(extractTwoWordArabicName(customerFullName));
    }
  }, [customerFullName, captionManuallyEdited]);

  // Automatic Face Detection when a new source image is captured/uploaded
  const runFaceDetectionForSource = useCallback(
    async (srcDataUrl: string) => {
      setIsDetectingFace(true);
      setDetectedGeometry(null);
      setAlignZoom(1.0);
      setAlignOffsetX(0);
      setAlignOffsetY(0);
      setCompositeOffsetX(0);
      setCompositeOffsetY(0);
      try {
        const res = await detectPortraitFace({
          image: srcDataUrl,
          preferredProvider: suitProvider,
        });
        setDetectedGeometry(res.geometry || DEFAULT_GEOMETRY);
        if (res.geometry?.hasHijab && suitStyle === "mens_suit_tie") {
          setSuitStyle("womens_blazer");
        }
      } catch {
        setDetectedGeometry(DEFAULT_GEOMETRY);
      } finally {
        setIsDetectingFace(false);
      }
    },
    [suitProvider, suitStyle]
  );

  // Stage 1: Pre-frame original to exact 2:3 official passport proportions BEFORE AI call
  useEffect(() => {
    let cancelled = false;
    if (!originalImage) {
      setAlignedHighRes(null);
      setAlignedAiPng(null);
      setAlignedRegion(null);
      return;
    }

    const geo = detectedGeometry || DEFAULT_GEOMETRY;
    alignOriginalToPassportFrame(originalImage, geo, {
      zoomAdjust: alignZoom,
      offsetX: alignOffsetX,
      offsetY: alignOffsetY,
      autoCenter: centerFraming,
    })
      .then((res) => {
        if (cancelled) return;
        setAlignedHighRes(res.alignedHighResDataUrl);
        setAlignedAiPng(res.alignedAiPngDataUrl);
        setAlignedRegion(res.region);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [originalImage, detectedGeometry, alignZoom, alignOffsetX, alignOffsetY, centerFraming]);

  // Stage 3: Live Pro Studio Finishing (Skin Glow + Optical Detail Sharpen + Exposure/Contrast + Feathered Original Face Blend)
  useEffect(() => {
    let cancelled = false;
    if (!aiRawImage) {
      setFinishedPortrait(null);
      return;
    }

    const timer = setTimeout(() => {
      applyProStudioFinish(aiRawImage, alignedHighRes, alignedRegion, {
        skinGlow,
        detailClarity,
        exposure,
        contrast,
        faceBlendEnabled: faceBlendStrength > 0,
        faceBlendStrength: faceBlendStrength / 100,
        maskScale,
        offsetX: compositeOffsetX,
        offsetY: compositeOffsetY,
        autoMatchLighting: true,
      })
        .then((finished) => {
          if (!cancelled) {
            setFinishedPortrait(finished);
          }
        })
        .catch(() => {
          if (!cancelled) setFinishedPortrait(aiRawImage);
        });
    }, 35);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    aiRawImage,
    alignedHighRes,
    alignedRegion,
    skinGlow,
    detailClarity,
    exposure,
    contrast,
    faceBlendStrength,
    maskScale,
    compositeOffsetX,
    compositeOffsetY,
  ]);

  // Final High-Res 4x6 Card (1600x2400) with crisp two-word Arabic caption underneath
  useEffect(() => {
    let cancelled = false;
    if (!finishedPortrait) {
      setComposedCardImage(null);
      return;
    }
    composeHighResPassportCard(finishedPortrait, twoWordCaption, showNameBelow).then((composed) => {
      if (!cancelled) {
        setComposedCardImage(composed);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [finishedPortrait, twoWordCaption, showNameBelow]);

  // Camera controls
  const stopCamera = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setUseCamera(false);
  }, []);

  const startCamera = useCallback(
    async (mode: "user" | "environment" = facingMode) => {
      setCameraError(null);
      if (!navigator?.mediaDevices?.getUserMedia) {
        setCameraError("المتصفح لا يدعم تشغيل الكاميرا المباشرة هنا. يمكنك رفع صورة من الجهاز أو كاميرا الهاتف.");
        return;
      }
      try {
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
        }
        let stream: MediaStream;
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: mode }, width: { ideal: 1920 }, height: { ideal: 1080 } },
            audio: false,
          });
        } catch {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        }
        streamRef.current = stream;
        setFacingMode(mode);
        setUseCamera(true);
        setTimeout(() => {
          if (videoRef.current && streamRef.current) {
            videoRef.current.srcObject = streamRef.current;
            videoRef.current.play().catch(() => {});
          }
        }, 40);
      } catch {
        setCameraError("تعذر تشغيل الكاميرا المباشرة. تأكد من منح المتصفح صلاحية الكاميرا، أو ارفع الصورة من الجهاز.");
        setUseCamera(false);
      }
    },
    [facingMode]
  );

  useEffect(() => {
    return () => stopCamera();
  }, [stopCamera]);

  useEffect(() => {
    if (useCamera && streamRef.current && videoRef.current) {
      videoRef.current.srcObject = streamRef.current;
      videoRef.current.play().catch(() => {});
    }
  }, [useCamera]);

  const acceptNewSourceImage = useCallback(
    async (optimized: string, notice?: string) => {
      setOriginalImage(optimized);
      setAiRawImage(null);
      setFinishedPortrait(null);
      setComposedCardImage(null);
      setViewMode("side_by_side");
      setErrorNotice(null);
      setInfoNotice(notice || null);
      stopCamera();
      void runFaceDetectionForSource(optimized);
    },
    [runFaceDetectionForSource, stopCamera]
  );

  const handleCaptureFromCamera = async () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const w = video.videoWidth || 1600;
    const h = video.videoHeight || 1200;
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, w, h);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.96);
    const optimized = await optimizePortraitForUpload(dataUrl);
    if (optimized) {
      await acceptNewSourceImage(optimized);
    }
  };

  const handleFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const optimized = await optimizePortraitForUpload(file);
      if (optimized) {
        await acceptNewSourceImage(optimized);
      }
    } finally {
      e.target.value = "";
    }
  };

  // Support Ctrl+V pasting directly from WhatsApp Desktop
  useEffect(() => {
    const onPaste = async (e: ClipboardEvent) => {
      if (isProcessing) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          const file = items[i].getAsFile();
          if (file) {
            e.preventDefault();
            const optimized = await optimizePortraitForUpload(file);
            if (optimized) {
              await acceptNewSourceImage(
                optimized,
                "تم لصق صورة العميل بدقة عالية — تم ضبط إطار 4×6 تلقائياً وجاهزة للمعالجة."
              );
            }
            return;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [isProcessing, acceptNewSourceImage]);

  // Execute Artguru-First Studio Pipeline:
  // - Keep Original Clothing: 100% Artguru (Enhance + Remove BG -> Pure White #FFFFFF)
  // - Formal Suit Needed: Step 1 Artguru Remove BG -> Step 2 OpenAI/Gemini Attire-Only Suit -> Step 3 Artguru Final HD Finish!
  const handleProcessPhoto = async (overrideSuitProvider?: "openai" | "gemini") => {
    if (!originalImage || isProcessing) return;
    const activeSuitProvider = overrideSuitProvider || suitProvider;
    if (overrideSuitProvider) {
      handleSelectSuitProvider(overrideSuitProvider);
    }

    const needsSuitChange = suitStyle !== "keep_original";

    setIsProcessing(true);
    setErrorNotice(null);
    setInfoNotice(null);

    try {
      setProcessingStageLabel(
        needsSuitChange
          ? "1/4 ضبط إطار 4.5×5.5 سم وتوسيط الوجه..."
          : "1/3 ضبط إطار 4.5×5.5 سم وتوسيط الوجه..."
      );
      let geo = detectedGeometry;
      if (!geo) {
        const det = await detectPortraitFace({
          image: originalImage,
          preferredProvider: activeSuitProvider,
        });
        geo = det.geometry || DEFAULT_GEOMETRY;
        setDetectedGeometry(geo);
      }

      const stage1 = await alignOriginalToPassportFrame(originalImage, geo, {
        zoomAdjust: alignZoom,
        offsetX: alignOffsetX,
        offsetY: alignOffsetY,
        autoCenter: centerFraming,
      });

      setAlignedHighRes(stage1.alignedHighResDataUrl);
      setAlignedAiPng(stage1.alignedAiPngDataUrl);
      setAlignedRegion(stage1.region);

      let finalRawImage = "";
      let usedProvider: PassportPhotoProvider = "artguru";
      let usedModelLabel = "";
      let extraNotice = "";

      if (!needsSuitChange) {
        // 100% Artguru Pipeline (Zero OpenAI/Gemini cost, 100% original face)
        const artResult = await enhancePassportPhotoWithArtguru({
          image: stage1.alignedHighResDataUrl,
          artguruMode,
          artguruStage: "full",
          whiteBackground,
          enhanceLighting,
          skinRetouch,
          detailSharpening,
          progressPrefix: "2/3",
          onProgress: (label) => setProcessingStageLabel(label),
        });
        finalRawImage = artResult.image;
        usedProvider = "artguru";
        usedModelLabel = artResult.model;
      } else {
        // Hybrid 3-Stage Studio Pipeline:
        // Stage A: Artguru Background Removal -> spotless pure white #FFFFFF
        let suitInputImage = stage1.alignedHighResDataUrl;
        const pipelineSteps: string[] = [];

        if (whiteBackground) {
          const bgCutout = await enhancePassportPhotoWithArtguru({
            image: stage1.alignedHighResDataUrl,
            artguruMode,
            artguruStage: "remove_bg_only",
            whiteBackground: true,
            progressPrefix: "2/4",
            onProgress: (label) => setProcessingStageLabel(label),
          });
          // Flatten Artguru's transparent cutout cleanly onto pure #FFFFFF studio white
          suitInputImage = await compositePortraitOnPureWhite(
            bgCutout.image,
            activeSuitProvider === "openai" ? 1024 : 1620,
            activeSuitProvider === "openai" ? 1252 : 1980,
            activeSuitProvider === "openai"
          );
          pipelineSteps.push("Artguru BG");
        } else if (activeSuitProvider === "openai") {
          suitInputImage = await compositePortraitOnPureWhite(stage1.alignedHighResDataUrl, 1024, 1252, true);
        }

        // Stage B: OpenAI or Gemini — STRICTLY Attire-Only (clothes below neck/hijab only, zero touch to face/BG)
        setProcessingStageLabel(
          activeSuitProvider === "openai"
            ? "3/4 تلبيس البدلة الرسمية فقط عبر OpenAI (بدون لمس الوجه أو الخلفية)..."
            : `3/4 تلبيس البدلة الرسمية فقط عبر Gemini (${resolution}) (بدون لمس الوجه أو الخلفية)...`
        );

        const suitResult = await enhancePassportPhotoWithAI({
          image: suitInputImage,
          preferredProvider: activeSuitProvider,
          openAiModel: "gpt-image-2.6-sunburst",
          resolution,
          whiteBackground: false,
          enhanceLighting: false,
          skinRetouch: false,
          detailSharpening: false,
          centerFraming: false,
          suitStyle,
          allowFallback,
          faceLockMode: true,
          attireOnlyMode: true,
        });

        usedProvider = suitResult.provider;
        pipelineSteps.push(suitResult.provider === "openai" ? "OpenAI Suit" : `Gemini Suit (${resolution})`);
        if (suitResult.fallbackNotice) {
          extraNotice = suitResult.fallbackNotice;
        }

        // Stage C: Artguru Final HD Enhancement (الفينيش النهائي للوجه والبدلة معاً)
        const shouldRunFinalArtguruFinish = Boolean(enhanceLighting || skinRetouch || detailSharpening);
        if (shouldRunFinalArtguruFinish) {
          try {
            const artFinish = await enhancePassportPhotoWithArtguru({
              image: suitResult.image,
              artguruMode,
              artguruStage: "enhance_only",
              whiteBackground: false,
              enhanceLighting: true,
              skinRetouch: true,
              detailSharpening: true,
              progressPrefix: "4/4",
              onProgress: (label) => setProcessingStageLabel(label),
            });
            finalRawImage = artFinish.image;
            pipelineSteps.push(`Artguru ${artguruMode}`);
          } catch {
            // Preserve the suited photo gracefully if final Artguru polish hits a transient blip
            finalRawImage = suitResult.image;
            extraNotice = extraNotice || "تم تلبيس البدلة بنجاح وتعذر الفينيش الأخير عبر Artguru مؤقتاً، تم حفظ النتيجة بدقة عالية.";
          }
        } else {
          finalRawImage = suitResult.image;
        }

        usedModelLabel = pipelineSteps.join(" → ");
      }

      setAiRawImage(finalRawImage);
      setLastUsedProvider(usedProvider);
      setLastUsedModel(usedModelLabel);
      setCompositeOffsetX(0);
      setCompositeOffsetY(0);

      setProcessingStageLabel("تطبيق الصقل النهائي وتجهيز كارت 4.5×6.5 سم فائق الدقة...");
      const finished = await applyProStudioFinish(
        finalRawImage,
        stage1.alignedHighResDataUrl,
        stage1.region,
        {
          skinGlow,
          detailClarity,
          exposure,
          contrast,
          faceBlendEnabled: faceBlendStrength > 0,
          faceBlendStrength: faceBlendStrength / 100,
          maskScale,
          offsetX: 0,
          offsetY: 0,
          autoMatchLighting: true,
        }
      );

      setFinishedPortrait(finished);
      const finalCard = await composeHighResPassportCard(finished, twoWordCaption, showNameBelow);
      setComposedCardImage(finalCard);

      const displayTwoWord = twoWordCaption.trim() || extractTwoWordArabicName(customerFullName) || "عميل";
      setSessionPhotos((prev) => [
        {
          id: `photo-${Date.now()}`,
          customerFullName: customerFullName.trim() || displayTwoWord,
          twoWordName: displayTwoWord,
          originalImage,
          geometry: geo,
          alignedHighRes: stage1.alignedHighResDataUrl,
          aiRawImage: finalRawImage,
          region: stage1.region,
          composedImage: finalCard,
          provider: usedProvider,
          model: usedModelLabel,
          suitStyle,
          createdAt: new Date().toLocaleTimeString("ar-EG", { hour: "2-digit", minute: "2-digit" }),
        },
        ...prev.slice(0, 11),
      ]);

      if (extraNotice) {
        setInfoNotice(extraNotice);
      } else if (!needsSuitChange) {
        setInfoNotice(
          "تم تجهيز الصورة بالكامل عبر Artguru (عزل الخلفية + تحسين الجودة HD بدون تغيير الملامح) بمقاس 4.5×6.5 سم."
        );
      } else {
        setInfoNotice(
          `تم تنفيذ المسار الهجين بنجاح (${usedModelLabel}) بمقاس 4.5×6.5 سم مع الحفاظ التام على ملامح الوجه الأصلية.`
        );
      }
    } catch (err: any) {
      setErrorNotice(err?.message || "تعذر معالجة الصورة حالياً، يرجى إعادة المحاولة.");
    } finally {
      setIsProcessing(false);
      setProcessingStageLabel("");
    }
  };

  // Download Single 4.5x6.5 Ultra-HD PNG (1620x2340)
  const handleDownloadSingle = () => {
    if (!composedCardImage) return;
    const safeName = (twoWordCaption.trim() || "عميل").replace(/[^\u0600-\u06FFa-zA-Z0-9\s_-]/g, "").replace(/\s+/g, "_");
    const link = document.createElement("a");
    link.href = composedCardImage;
    link.download = `صورة_${safeName}_4.5x6.5_HD.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Download Printable Sheet PNG (600 DPI 10x15 with 4 cards + crop guides or 300 DPI A4 with 8 cards)
  const handleDownloadSheet = async (layout: "10x15_4" | "a4_8") => {
    if (!composedCardImage) return;
    const sheetUrl = await composeHighResPrintSheetPng(composedCardImage, layout);
    const safeName = (twoWordCaption.trim() || "عميل").replace(/[^\u0600-\u06FFa-zA-Z0-9\s_-]/g, "").replace(/\s+/g, "_");
    const suffix = layout === "10x15_4" ? "10x15_4صور_4.5x6.5_بعلامات_قص" : "A4_8صور_4.5x6.5";
    const link = document.createElement("a");
    link.href = sheetUrl;
    link.download = `طباعة_${safeName}_${suffix}.png`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Direct Native Browser Print
  const handlePrintSheet = async (layout: "10x15_4" | "a4_8") => {
    if (!composedCardImage) return;
    const sheetUrl = await composeHighResPrintSheetPng(composedCardImage, layout);
    const is10x15 = layout === "10x15_4";

    const existingDiv = document.getElementById("print-photo-studio-container");
    if (existingDiv) existingDiv.remove();
    const existingStyle = document.getElementById("print-photo-studio-style");
    if (existingStyle) existingStyle.remove();

    const printDiv = document.createElement("div");
    printDiv.id = "print-photo-studio-container";
    printDiv.innerHTML = `<img src="${sheetUrl}" style="width: ${is10x15 ? "100mm" : "210mm"}; height: ${is10x15 ? "150mm" : "297mm"}; display: block; margin: 0 auto;" />`;

    const style = document.createElement("style");
    style.id = "print-photo-studio-style";
    style.innerHTML = `
      @media print {
        @page {
          size: ${is10x15 ? "100mm 150mm" : "A4 portrait"};
          margin: 0;
        }
        body {
          margin: 0 !important;
          padding: 0 !important;
          background: #ffffff !important;
        }
        body > *:not(#print-photo-studio-container) {
          display: none !important;
        }
        #print-photo-studio-container {
          display: block !important;
          width: ${is10x15 ? "100mm" : "210mm"} !important;
          height: ${is10x15 ? "150mm" : "297mm"} !important;
          margin: 0 !important;
          padding: 0 !important;
          background: #ffffff !important;
        }
      }
    `;

    document.head.appendChild(style);
    document.body.appendChild(printDiv);

    setTimeout(() => {
      window.print();
      setTimeout(() => {
        printDiv.remove();
        style.remove();
      }, 1200);
    }, 150);
  };

  const handleResetAll = () => {
    stopCamera();
    setOriginalImage(null);
    setDetectedGeometry(null);
    setAlignedHighRes(null);
    setAlignedAiPng(null);
    setAlignedRegion(null);
    setAiRawImage(null);
    setFinishedPortrait(null);
    setComposedCardImage(null);
    setLastUsedProvider(null);
    setLastUsedModel("");
    setAlignZoom(1.0);
    setAlignOffsetX(0);
    setAlignOffsetY(0);
    setCompositeOffsetX(0);
    setCompositeOffsetY(0);
    setViewMode("side_by_side");
    setErrorNotice(null);
    setInfoNotice(null);
  };

  const handleResetStudioFinish = () => {
    setSkinGlow(22);
    setDetailClarity(40);
    setExposure(2);
    setContrast(6);
    setFaceBlendStrength(0);
    setMaskScale(1.0);
    setCompositeOffsetX(0);
    setCompositeOffsetY(0);
  };

  return (
    <div dir="rtl" className="space-y-4 font-cairo">
      {/* Studio Top Bar */}
      <div className="bg-slate-900 text-white rounded-2xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base sm:text-lg font-black text-white">
            استوديو الصور الشخصية للعملاء (4.5×6.5 سم · صافي الشخص 4.5×5.5 سم)
          </h2>
          <p className="text-xs text-slate-300 mt-0.5">
            الأساس دائماً Artguru (عزل الخلفية + تحسين الجودة النهائي) — ويُستخدم OpenAI أو Gemini فقط عند اختيار بدلة رسمية
          </p>
        </div>

        {/* Artguru Quality Mode (Always Active Core) + Suit Engine Selector (Used Only When Suit Selected) */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center bg-slate-800 border border-slate-700 rounded-xl p-1">
            <span className="px-2 text-[11px] font-black text-teal-300">Artguru:</span>
            {(
              [
                { id: "enhance", label: "تحسين HD" },
                { id: "unblur", label: "إزالة ضبابية" },
                { id: "upscale", label: "تكبير 4K" },
              ] as { id: ArtguruEnhanceMode; label: string }[]
            ).map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={isProcessing}
                onClick={() => handleSelectArtguruMode(m.id)}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer disabled:opacity-60 ${
                  artguruMode === m.id
                    ? "bg-teal-400 text-slate-950"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="flex items-center bg-slate-800 border border-slate-700 rounded-xl p-1">
            <span className="px-2 text-[11px] font-bold text-slate-400">محرك البدلة:</span>
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => handleSelectSuitProvider("openai")}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer disabled:opacity-60 ${
                suitProvider === "openai"
                  ? "bg-emerald-500 text-slate-950 shadow-xs"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              OpenAI (2.6)
            </button>
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => handleSelectSuitProvider("gemini")}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-extrabold transition-colors cursor-pointer disabled:opacity-60 ${
                suitProvider === "gemini"
                  ? "bg-blue-500 text-white shadow-xs"
                  : "text-slate-300 hover:text-white"
              }`}
            >
              Gemini ({resolution})
            </button>
          </div>

          {suitProvider === "gemini" && (
            <div className="flex items-center bg-slate-800 border border-slate-700 rounded-xl p-1">
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => handleSelectResolution("2K")}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black font-mono transition-colors cursor-pointer disabled:opacity-60 ${
                  resolution === "2K"
                    ? "bg-amber-400 text-slate-950"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                2K
              </button>
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => handleSelectResolution("4K")}
                className={`px-2.5 py-1.5 rounded-lg text-[11px] font-black font-mono transition-colors cursor-pointer disabled:opacity-60 ${
                  resolution === "4K"
                    ? "bg-amber-400 text-slate-950"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                4K
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Notices */}
      {errorNotice && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-bold">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorNotice}</span>
          </div>
          {originalImage && !isProcessing && suitStyle !== "keep_original" && (
            <button
              type="button"
              onClick={() => void handleProcessPhoto(suitProvider === "openai" ? "gemini" : "openai")}
              className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-extrabold whitespace-nowrap cursor-pointer self-end sm:self-center"
            >
              {suitProvider === "openai"
                ? `إعادة تجربة البدلة عبر Gemini (${resolution})`
                : "إعادة تجربة البدلة عبر OpenAI (2.6)"}
            </button>
          )}
        </div>
      )}

      {infoNotice && !errorNotice && (
        <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-bold text-emerald-900 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          <span>{infoNotice}</span>
        </div>
      )}

      {/* Main 2-Column Studio Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* RIGHT COLUMN (5 cols): Customer Name + Studio Retouch Settings + Process Button */}
        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-2xl p-5 space-y-5">
          {/* Customer Name & Two-Word Caption */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-sm font-black text-slate-900">1. بيانات اسم العميل (للكتابة أسفل الصورة)</label>
              <button
                type="button"
                onClick={() => setShowCustomerPicker((v) => !v)}
                className="text-xs font-bold text-indigo-700 hover:text-indigo-900 underline cursor-pointer"
              >
                {showCustomerPicker ? "إخفاء القائمة" : "اختيار من العملاء"}
              </button>
            </div>

            {showCustomerPicker && (
              <div className="border border-slate-200 rounded-xl p-2.5 bg-slate-50 space-y-2">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute right-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={customerSearch}
                    onChange={(e) => setCustomerSearch(e.target.value)}
                    placeholder="ابحث باسم العميل من الفواتير أو المحتملين..."
                    className="w-full bg-white border border-slate-300 rounded-lg pr-9 pl-3 py-2 text-xs font-bold text-black focus:outline-hidden focus:border-indigo-500"
                  />
                </div>
                <div className="max-h-36 overflow-y-auto divide-y divide-slate-200 bg-white rounded-lg border border-slate-200">
                  {customerSuggestions.length === 0 ? (
                    <div className="p-3 text-center text-xs text-slate-500">لا توجد نتائج مطابقة</div>
                  ) : (
                    customerSuggestions.map((c) => (
                      <button
                        key={c.name}
                        type="button"
                        onClick={() => {
                          setCustomerFullName(c.name);
                          setCaptionManuallyEdited(false);
                          setTwoWordCaption(extractTwoWordArabicName(c.name));
                          setShowCustomerPicker(false);
                        }}
                        className="w-full px-3 py-2 text-right hover:bg-indigo-50 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors"
                      >
                        <span className="font-bold text-slate-900 truncate">{c.name}</span>
                        <span className="text-[11px] text-slate-500 shrink-0">{c.source}</span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700 block">اسم العميل الكامل</label>
              <input
                type="text"
                value={customerFullName}
                onChange={(e) => {
                  setCustomerFullName(e.target.value);
                  setCaptionManuallyEdited(false);
                }}
                placeholder="مثال: أحمد محمد محمود علي"
                className="w-full bg-white border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm font-bold text-black focus:outline-hidden focus:border-slate-900"
              />
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-700">الاسم الثنائي أسفل الصورة</label>
                <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showNameBelow}
                    onChange={(e) => setShowNameBelow(e.target.checked)}
                    className="w-4 h-4 accent-slate-900 rounded cursor-pointer"
                  />
                  <span>إظهار الاسم</span>
                </label>
              </div>
              <input
                type="text"
                value={twoWordCaption}
                disabled={!showNameBelow}
                onChange={(e) => {
                  setTwoWordCaption(e.target.value);
                  setCaptionManuallyEdited(true);
                }}
                placeholder="يُستخرج تلقائياً (مثال: أحمد محمد)"
                className="w-full bg-slate-50 border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm font-black text-black disabled:opacity-50 focus:outline-hidden focus:bg-white focus:border-slate-900"
              />
            </div>
          </div>

          <hr className="border-slate-200" />

          {/* Studio Retouching & Enhancement Settings */}
          <div className="space-y-3.5">
            <h3 className="text-sm font-black text-slate-900">2. إعدادات صقل البشرة والتفاصيل والملابس</h3>

            <div className="grid grid-cols-1 gap-2">
              <label className="flex items-start gap-2.5 p-2.5 rounded-xl border border-blue-200 bg-blue-50/50 hover:bg-blue-50 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={skinRetouch}
                  onChange={(e) => setSkinRetouch(e.target.checked)}
                  className="w-4 h-4 mt-0.5 accent-blue-700 rounded cursor-pointer"
                />
                <span className="text-xs leading-relaxed">
                  <strong className="font-black text-slate-900 block">تعزيز البشرة والريتاتش الاستوديو الطبيعي</strong>
                  <span className="text-[11px] text-slate-600">
                    توحيد اللون وإزالة اللمعان وظلال تحت العين مع بقاء مسام البشرة الحقيقية
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={detailSharpening}
                  onChange={(e) => setDetailSharpening(e.target.checked)}
                  className="w-4 h-4 mt-0.5 accent-slate-900 rounded cursor-pointer"
                />
                <span className="text-xs leading-relaxed">
                  <strong className="font-black text-slate-900 block">صقل التفاصيل الدقيقة ووضوح الطباعة</strong>
                  <span className="text-[11px] text-slate-600">
                    إبراز حدة العيون والرموش والشعر ونسيج البدلة وإزالة التشويش
                  </span>
                </span>
              </label>

              <label className="flex items-center gap-2.5 p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={whiteBackground}
                  onChange={(e) => setWhiteBackground(e.target.checked)}
                  className="w-4 h-4 accent-slate-900 rounded cursor-pointer"
                />
                <span className="text-xs font-bold text-slate-900">تغيير الخلفية إلى أبيض نقي قياسي للجوازات</span>
              </label>

              <label className="flex items-center gap-2.5 p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={enhanceLighting}
                  onChange={(e) => setEnhanceLighting(e.target.checked)}
                  className="w-4 h-4 accent-slate-900 rounded cursor-pointer"
                />
                <span className="text-xs font-bold text-slate-900">توازن إضاءة الاستوديو الاحترافية (Dual Softbox)</span>
              </label>

              <label className="flex items-center gap-2.5 p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={centerFraming}
                  onChange={(e) => setCenterFraming(e.target.checked)}
                  className="w-4 h-4 accent-slate-900 rounded cursor-pointer"
                />
                <span className="text-xs font-bold text-slate-900">تأطير وتوسيط 4×6 تلقائياً قبل المعالجة (لتثبيت الملامح)</span>
              </label>
            </div>

            {/* Suit Style Selector + Live Pipeline Indicator */}
            <div className="space-y-2 pt-1">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <label className="text-xs font-bold text-slate-700 block">اختيار الملابس (تحديد مسار المعالجة):</label>
                {suitStyle === "keep_original" ? (
                  <span className="text-[10px] font-extrabold text-teal-900 bg-teal-50 border border-teal-200 rounded-md px-2 py-0.5">
                    المسار: Artguru فقط (اقتصادي · بدون OpenAI)
                  </span>
                ) : (
                  <span className="text-[10px] font-extrabold text-indigo-900 bg-indigo-50 border border-indigo-200 rounded-md px-2 py-0.5">
                    1) عزل Artguru ← 2) بدلة {suitProvider === "openai" ? "OpenAI" : "Gemini"} ← 3) فينيش Artguru
                  </span>
                )}
              </div>
              <div className="grid grid-cols-2 gap-2">
                {SUIT_OPTIONS.map((opt) => {
                  const active = suitStyle === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setSuitStyle(opt.value)}
                      className={`p-2.5 rounded-xl border text-right transition-all cursor-pointer ${
                        active
                          ? "bg-slate-900 text-white border-slate-900 shadow-xs"
                          : "bg-white text-slate-800 border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <span className="block text-xs font-extrabold">{opt.label}</span>
                      <span className={`block text-[10px] mt-0.5 ${active ? "text-slate-300" : "text-slate-500"}`}>
                        {opt.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {suitStyle !== "keep_original" && (
              <label className="flex items-center gap-2 text-xs font-semibold text-slate-600 cursor-pointer select-none pt-1">
                <input
                  type="checkbox"
                  checked={allowFallback}
                  onChange={(e) => setAllowFallback(e.target.checked)}
                  className="w-4 h-4 accent-slate-900 rounded cursor-pointer"
                />
                <span>التبديل التلقائي بين OpenAI و Gemini لتلبيس البدلة في حال تعذر أحدهما</span>
              </label>
            )}
          </div>

          {/* Primary Process Action */}
          <button
            type="button"
            disabled={!originalImage || isProcessing || isDetectingFace}
            onClick={() => void handleProcessPhoto()}
            className="w-full py-3.5 px-5 bg-slate-950 hover:bg-slate-800 disabled:bg-slate-300 disabled:text-slate-500 disabled:cursor-not-allowed text-white rounded-xl text-sm font-black flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer"
          >
            {isProcessing ? (
              <>
                <RefreshCw className="w-5 h-5 animate-spin shrink-0" />
                <span className="truncate">{processingStageLabel || "جاري معالجة الصورة..."}</span>
              </>
            ) : isDetectingFace ? (
              <>
                <RefreshCw className="w-5 h-5 animate-spin shrink-0" />
                <span>جاري ضبط إطار الوجه تلقائياً...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-5 h-5 text-amber-400 shrink-0" />
                <span>
                  {suitStyle === "keep_original"
                    ? "معالجة كاملة عبر Artguru (عزل الخلفية + تحسين الجودة)"
                    : `عزل Artguru + تلبيس البدلة (${suitProvider === "openai" ? "OpenAI" : "Gemini"}) + فينيش Artguru`}
                </span>
              </>
            )}
          </button>
        </div>

        {/* LEFT COLUMN (7 cols): Capture + Before/After Slider + Live Pro Studio Finish + Export */}
        <div className="lg:col-span-7 space-y-4">
          <div className="bg-white border border-slate-200 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-black text-slate-900">
                {composedCardImage ? "المعاينة والمقارنة (4.5×6.5 سم · دقة 1620×2340)" : "3. تصوير العميل أو رفع الصورة"}
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                {!useCamera ? (
                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={() => void startCamera("user")}
                    className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Video className="w-4 h-4" />
                    <span>تشغيل الكاميرا</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => void startCamera(facingMode === "user" ? "environment" : "user")}
                      className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      قلب الكاميرا
                    </button>
                    <button
                      type="button"
                      onClick={stopCamera}
                      className="px-3 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <VideoOff className="w-3.5 h-3.5" />
                      <span>إيقاف</span>
                    </button>
                  </>
                )}

                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => nativeCameraInputRef.current?.click()}
                  className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>كاميرا الهاتف</span>
                </button>

                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-2 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>رفع صورة</span>
                </button>

                {(originalImage || composedCardImage) && (
                  <button
                    type="button"
                    disabled={isProcessing}
                    onClick={handleResetAll}
                    className="px-3 py-2 bg-white border border-rose-200 text-rose-700 hover:bg-rose-50 rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>صورة جديدة</span>
                  </button>
                )}
              </div>
            </div>

            {cameraError && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs font-bold text-amber-950">
                {cameraError}
              </div>
            )}

            {/* Viewport: Live Camera OR Empty Upload Prompt OR Comparison Workspace */}
            {useCamera ? (
              <div className="flex flex-col items-center space-y-3">
                <div className="relative w-full max-w-sm aspect-[2/3] rounded-2xl overflow-hidden bg-black border-2 border-slate-900 shadow-lg">
                  <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
                  <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
                    <div className="w-[54%] h-[44%] -mt-12 rounded-full border-2 border-dashed border-emerald-400/90" />
                    <div className="w-[82%] h-[18%] mt-3 rounded-t-full border-t-2 border-x-2 border-dashed border-white/60" />
                  </div>
                  <div className="absolute bottom-3 inset-x-3 text-center pointer-events-none">
                    <span className="inline-block bg-slate-950/80 text-white text-xs font-bold px-3 py-1 rounded-lg">
                      ضع الوجه داخل الإطار البيضاوي وانظر مباشرة للكاميرا
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleCaptureFromCamera()}
                  className="px-7 py-3 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white rounded-xl text-sm font-black flex items-center gap-2 shadow-md cursor-pointer transition-all"
                >
                  <Camera className="w-5 h-5" />
                  <span>التقاط صورة العميل الآن</span>
                </button>
              </div>
            ) : !originalImage ? (
              <div className="border-2 border-dashed border-slate-300 rounded-2xl bg-slate-50 py-14 px-6 text-center space-y-4">
                <div className="w-16 h-16 mx-auto rounded-2xl bg-white border border-slate-200 flex items-center justify-center text-slate-700 shadow-2xs">
                  <User className="w-8 h-8" />
                </div>
                <div className="space-y-1 max-w-md mx-auto">
                  <p className="text-sm font-black text-slate-900">التقط صورة العميل بالكاميرا أو ارفعها من الجهاز</p>
                  <p className="text-xs text-slate-500">
                    يمكنك أيضاً لصق صورة العميل مباشرة من واتساب بالضغط على <kbd className="font-mono font-bold text-slate-800">Ctrl + V</kbd>
                  </p>
                </div>
                <div className="flex flex-wrap items-center justify-center gap-2.5 pt-1">
                  <button
                    type="button"
                    onClick={() => void startCamera("user")}
                    className="px-5 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-extrabold flex items-center gap-2 cursor-pointer"
                  >
                    <Video className="w-4 h-4" />
                    <span>تصوير بالكاميرا المباشرة</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="px-5 py-2.5 bg-white border border-slate-300 hover:bg-slate-100 text-slate-800 rounded-xl text-xs font-extrabold flex items-center gap-2 cursor-pointer"
                  >
                    <Upload className="w-4 h-4" />
                    <span>اختيار صورة من الجهاز</span>
                  </button>
                </div>
                <p className="text-[11px] text-slate-400 flex items-center justify-center gap-1">
                  <Clipboard className="w-3.5 h-3.5" />
                  <span>دعم اللصق السريع (Ctrl + V) — يدعم دقة 2K / 4K وطباعة 600 DPI</span>
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* View Mode Toggle once processed */}
                {finishedPortrait && !isProcessing && (
                  <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setViewMode("side_by_side")}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                          viewMode === "side_by_side"
                            ? "bg-slate-900 text-white"
                            : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-100"
                        }`}
                      >
                        <Columns2 className="w-3.5 h-3.5" />
                        <span>قبل وبعد جنباً إلى جنب</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewMode("slider")}
                        className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                          viewMode === "slider"
                            ? "bg-slate-900 text-white"
                            : "bg-white text-slate-700 border border-slate-200 hover:bg-slate-100"
                        }`}
                      >
                        <SplitSquareHorizontal className="w-3.5 h-3.5" />
                        <span>مقارنة تفاعلية بالسلايدر</span>
                      </button>
                    </div>
                    {lastUsedProvider && (
                      <span className="text-[11px] font-mono font-bold text-slate-600">
                        {lastUsedModel ||
                          (lastUsedProvider === "artguru"
                            ? "Artguru"
                            : lastUsedProvider === "gemini"
                              ? "Gemini"
                              : "OpenAI")}{" "}
                        · 4.5×6.5 سم
                      </span>
                    )}
                  </div>
                )}

                {viewMode === "slider" && finishedPortrait && alignedHighRes && !isProcessing ? (
                  /* INTERACTIVE BEFORE / AFTER COMPARISON SLIDER */
                  <div className="space-y-3">
                    <div
                      dir="ltr"
                      className="relative aspect-[9/11] w-full max-w-[360px] mx-auto rounded-2xl overflow-hidden border-2 border-slate-900 shadow-md bg-white select-none"
                    >
                      {/* After (Finished Pro Studio Portrait) */}
                      <img
                        src={finishedPortrait}
                        alt="بعد الصقل"
                        className="absolute inset-0 w-full h-full object-cover pointer-events-none"
                      />
                      {/* Before (Pre-Framed Original) clipped by compareSplit */}
                      <div
                        className="absolute inset-0 overflow-hidden pointer-events-none"
                        style={{ clipPath: `inset(0 ${100 - compareSplit}% 0 0)` }}
                      >
                        <img
                          src={alignedHighRes}
                          alt="قبل المعالجة"
                          className="w-full h-full object-cover"
                        />
                      </div>
                      {/* Divider Line */}
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.65)] pointer-events-none"
                        style={{ left: `${compareSplit}%` }}
                      >
                        <div className="w-8 h-8 -ml-4 top-1/2 -translate-y-1/2 absolute rounded-full bg-slate-950 text-white border-2 border-white flex items-center justify-center shadow-md">
                          <SplitSquareHorizontal className="w-4 h-4" />
                        </div>
                      </div>
                      {/* Labels */}
                      <span className="absolute top-2.5 left-2.5 bg-slate-950/75 text-white text-[11px] font-bold px-2.5 py-1 rounded-lg pointer-events-none">
                        الأصل (قبل)
                      </span>
                      <span className="absolute top-2.5 right-2.5 bg-emerald-600/90 text-white text-[11px] font-bold px-2.5 py-1 rounded-lg pointer-events-none">
                        النتيجة (بعد)
                      </span>
                      {/* Full-Overlay Range Input for silky mouse + touch scrubbing */}
                      <input
                        type="range"
                        min={0}
                        max={100}
                        value={compareSplit}
                        onChange={(e) => setCompareSplit(Number(e.target.value))}
                        aria-label="شريط المقارنة قبل وبعد"
                        className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize"
                      />
                    </div>
                    <p className="text-[11px] text-center text-slate-500 font-bold">
                      اسحب يميناً أو يساراً فوق الصورة للتحقق من ثبات الملامح وصقل البشرة والتفاصيل
                    </p>
                  </div>
                ) : (
                  /* SIDE BY SIDE VIEW */
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                    {/* Original Pre-Framed Portrait */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-700">
                        <span>الصورة الأصلية (صافي 4.5×5.5 سم)</span>
                        <button
                          type="button"
                          onClick={() => setShowAlignControls((v) => !v)}
                          className="text-[11px] font-bold text-indigo-700 hover:text-indigo-900 flex items-center gap-1 cursor-pointer"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span>{showAlignControls ? "إخفاء الإطار" : "ضبط التمركز"}</span>
                        </button>
                      </div>

                      <div className="aspect-[9/11] w-full max-w-[290px] mx-auto bg-slate-100 border border-slate-200 rounded-xl overflow-hidden flex items-center justify-center relative">
                        <img
                          src={alignedHighRes || originalImage}
                          alt="الصورة الأصلية"
                          className="w-full h-full object-contain bg-white"
                        />
                        {isDetectingFace && (
                          <div className="absolute inset-0 bg-slate-950/45 flex flex-col items-center justify-center text-white gap-2">
                            <RefreshCw className="w-7 h-7 animate-spin" />
                            <span className="text-xs font-bold">جاري توسيط الوجه تلقائياً...</span>
                          </div>
                        )}
                      </div>

                      {showAlignControls && (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5 text-xs">
                          <div className="flex items-center justify-between">
                            <span className="font-black text-slate-800">ضبط إطار 4.5×5.5 سم قبل المعالجة</span>
                            <button
                              type="button"
                              onClick={() => {
                                setAlignZoom(1.0);
                                setAlignOffsetX(0);
                                setAlignOffsetY(0);
                              }}
                              className="text-[11px] font-bold text-indigo-700 hover:underline cursor-pointer"
                            >
                              إعادة ضبط
                            </button>
                          </div>
                          <div className="space-y-1">
                            <div className="flex justify-between text-[11px] font-bold text-slate-600">
                              <span>تكبير / تصغير</span>
                              <span className="font-mono">{Math.round(alignZoom * 100)}%</span>
                            </div>
                            <input
                              type="range"
                              min={0.78}
                              max={1.32}
                              step={0.02}
                              value={alignZoom}
                              onChange={(e) => setAlignZoom(Number(e.target.value))}
                              className="w-full accent-slate-900"
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-1">
                              <div className="flex justify-between text-[11px] font-bold text-slate-600">
                                <span>يمين / يسار</span>
                                <span className="font-mono">{Math.round(alignOffsetX * 100)}</span>
                              </div>
                              <input
                                type="range"
                                min={-0.2}
                                max={0.2}
                                step={0.01}
                                value={alignOffsetX}
                                onChange={(e) => setAlignOffsetX(Number(e.target.value))}
                                className="w-full accent-slate-900"
                              />
                            </div>
                            <div className="space-y-1">
                              <div className="flex justify-between text-[11px] font-bold text-slate-600">
                                <span>أعلى / أسفل</span>
                                <span className="font-mono">{Math.round(alignOffsetY * 100)}</span>
                              </div>
                              <input
                                type="range"
                                min={-0.2}
                                max={0.2}
                                step={0.01}
                                value={alignOffsetY}
                                onChange={(e) => setAlignOffsetY(Number(e.target.value))}
                                className="w-full accent-slate-900"
                              />
                            </div>
                          </div>
                        </div>
                      )}
                    </div>

                    {/* Final 4.5x6.5 cm High-Res Card with Two-Word Arabic Name */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs font-bold text-slate-800">
                        <span>النتيجة النهائية (4.5×6.5 سم)</span>
                        {composedCardImage && (
                          <span className="text-emerald-700 font-mono text-[11px]">1620×2340 PNG</span>
                        )}
                      </div>
                      <div className="aspect-[9/13] w-full max-w-[290px] mx-auto bg-white border-2 border-slate-300 rounded-xl overflow-hidden flex items-center justify-center relative shadow-sm">
                        {isProcessing ? (
                          <div className="p-6 text-center space-y-3">
                            <RefreshCw className="w-10 h-10 text-slate-900 animate-spin mx-auto" />
                            <p className="text-xs font-black text-slate-900">
                              {processingStageLabel || "جاري صقل البشرة والتفاصيل وتجهيز البدلة..."}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              يتم الحفاظ على الملامح الأصلية وإخراج الصورة بدقة طباعة فائقة
                            </p>
                          </div>
                        ) : composedCardImage ? (
                          <img
                            src={composedCardImage}
                            alt="الصورة الشخصية الجاهزة فائقة الدقة"
                            className="w-full h-full object-contain bg-white"
                          />
                        ) : (
                          <div className="p-6 text-center space-y-2 text-slate-500">
                            <Sparkles className="w-8 h-8 mx-auto text-slate-400" />
                            <p className="text-xs font-bold">
                              اضغط على «معالجة وصقل الصورة» لعرض النتيجة عالية الدقة هنا
                            </p>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* LIVE INSTANT PRO STUDIO FINISHING BAR (No AI Wait / Zero Extra API Cost!) */}
                {aiRawImage && !isProcessing && (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <SlidersHorizontal className="w-4 h-4 text-slate-900" />
                        <h4 className="text-xs font-black text-slate-900">
                          صقل الاستوديو الفوري وتثبيت الملامح (تحديث لحظي بدون إعادة معالجة)
                        </h4>
                      </div>
                      <button
                        type="button"
                        onClick={handleResetStudioFinish}
                        className="text-[11px] font-bold text-indigo-700 hover:underline cursor-pointer"
                      >
                        إعادة ضبط افتراضي
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] font-bold text-slate-700">
                          <span>نضارة وتفتيح البشرة (Skin Glow)</span>
                          <span className="font-mono">{skinGlow}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={2}
                          value={skinGlow}
                          onChange={(e) => setSkinGlow(Number(e.target.value))}
                          className="w-full accent-blue-600"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] font-bold text-slate-700">
                          <span>صقل التفاصيل والحدّة (Clarity & Sharpen)</span>
                          <span className="font-mono">{detailClarity}%</span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={100}
                          step={2}
                          value={detailClarity}
                          onChange={(e) => setDetailClarity(Number(e.target.value))}
                          className="w-full accent-slate-900"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] font-bold text-slate-700">
                          <span>إضاءة الاستوديو (Exposure)</span>
                          <span className="font-mono">{exposure >= 0 ? `+${exposure}` : exposure}</span>
                        </div>
                        <input
                          type="range"
                          min={-20}
                          max={25}
                          step={1}
                          value={exposure}
                          onChange={(e) => setExposure(Number(e.target.value))}
                          className="w-full accent-slate-900"
                        />
                      </div>

                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] font-bold text-slate-700">
                          <span>التباين والعمق (Contrast)</span>
                          <span className="font-mono">{contrast >= 0 ? `+${contrast}` : contrast}</span>
                        </div>
                        <input
                          type="range"
                          min={-15}
                          max={25}
                          step={1}
                          value={contrast}
                          onChange={(e) => setContrast(Number(e.target.value))}
                          className="w-full accent-slate-900"
                        />
                      </div>
                    </div>

                    {/* Smooth Original Facial Likeness Anchor */}
                    <div className="pt-2.5 border-t border-slate-200 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-black text-slate-800">
                          دمج ملامح الوجه الأصلي (لتعزيز التطابق):{" "}
                          <span className="font-mono text-emerald-700">{faceBlendStrength}%</span>
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {[
                            { val: 0, label: "0% ريتاتش 2K/4K" },
                            { val: 25, label: "25% توازن استوديو" },
                            { val: 60, label: "60% تثبيت قوي" },
                            { val: 100, label: "100% وجه أصلي" },
                          ].map((preset) => (
                            <button
                              key={preset.val}
                              type="button"
                              onClick={() => setFaceBlendStrength(preset.val)}
                              className={`px-2 py-1 rounded-md text-[10px] font-bold border transition-colors cursor-pointer ${
                                faceBlendStrength === preset.val
                                  ? "bg-slate-900 text-white border-slate-900"
                                  : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
                              }`}
                            >
                              {preset.label}
                            </button>
                          ))}
                        </div>
                      </div>

                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={5}
                        value={faceBlendStrength}
                        onChange={(e) => setFaceBlendStrength(Number(e.target.value))}
                        className="w-full accent-emerald-700"
                      />

                      {faceBlendStrength > 0 && (
                        <div className="flex items-center justify-end">
                          <button
                            type="button"
                            onClick={() => setShowAdvancedAlign((v) => !v)}
                            className="text-[11px] font-bold text-slate-600 hover:text-slate-900 underline cursor-pointer"
                          >
                            {showAdvancedAlign ? "إخفاء مطابقة الإزاحة (X / Y)" : "مطابقة إزاحة الوجه الدقيقة (إن لزم)"}
                          </button>
                        </div>
                      )}

                      {faceBlendStrength > 0 && showAdvancedAlign && (
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 pt-1 text-[11px]">
                          <div className="space-y-1">
                            <div className="flex justify-between font-bold text-slate-600">
                              <span>نطاق الدمج</span>
                              <span className="font-mono">{Math.round(maskScale * 100)}%</span>
                            </div>
                            <input
                              type="range"
                              min={0.82}
                              max={1.2}
                              step={0.02}
                              value={maskScale}
                              onChange={(e) => setMaskScale(Number(e.target.value))}
                              className="w-full accent-slate-900"
                            />
                          </div>
                          <div className="space-y-1">
                            <div className="flex justify-between font-bold text-slate-600">
                              <span>إزاحة أفقية (X)</span>
                              <span className="font-mono">{compositeOffsetX}px</span>
                            </div>
                            <input
                              type="range"
                              min={-40}
                              max={40}
                              step={2}
                              value={compositeOffsetX}
                              onChange={(e) => setCompositeOffsetX(Number(e.target.value))}
                              className="w-full accent-slate-900"
                            />
                          </div>
                          <div className="space-y-1">
                            <div className="flex justify-between font-bold text-slate-600">
                              <span>إزاحة رأسية (Y)</span>
                              <span className="font-mono">{compositeOffsetY}px</span>
                            </div>
                            <input
                              type="range"
                              min={-40}
                              max={40}
                              step={2}
                              value={compositeOffsetY}
                              onChange={(e) => setCompositeOffsetY(Number(e.target.value))}
                              className="w-full accent-slate-900"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                )}

                {/* Export & Print Action Strip */}
                {composedCardImage && !isProcessing && (
                  <div className="border-t border-slate-200 pt-4 space-y-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={handleDownloadSingle}
                        className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shadow-xs"
                      >
                        <Download className="w-4 h-4" />
                        <span>تحميل 4.5×6.5 فائق الدقة (PNG)</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handlePrintSheet("10x15_4")}
                        className="px-4 py-2.5 bg-slate-950 hover:bg-slate-800 text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shadow-xs"
                      >
                        <Printer className="w-4 h-4" />
                        <span>طباعة كارت 10×15 (4 صور + علامات قص)</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handlePrintSheet("a4_8")}
                        className="px-4 py-2.5 bg-slate-800 hover:bg-slate-700 text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shadow-xs"
                      >
                        <Printer className="w-4 h-4" />
                        <span>طباعة ورقة A4 (8 صور + علامات قص)</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleDownloadSheet("10x15_4")}
                        className="px-3.5 py-2.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>تحميل كارت 4 صور (بعلامات القص)</span>
                      </button>

                      {suitStyle !== "keep_original" && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleProcessPhoto(
                              suitProvider === "openai" ? "gemini" : "openai"
                            )
                          }
                          className="px-3.5 py-2.5 bg-white border border-indigo-200 hover:bg-indigo-50 text-indigo-800 rounded-xl text-xs font-bold cursor-pointer mr-auto"
                        >
                          {suitProvider === "openai"
                            ? `تجربة البدلة عبر Gemini (${resolution}) + فينيش Artguru`
                            : "تجربة البدلة عبر OpenAI + فينيش Artguru"}
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Hidden File Inputs */}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileSelected}
              className="hidden"
            />
            <input
              ref={nativeCameraInputRef}
              type="file"
              accept="image/*"
              capture="user"
              onChange={handleFileSelected}
              className="hidden"
            />
          </div>

          {/* Current Session Photo History */}
          {sessionPhotos.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h4 className="text-xs font-black text-slate-900">
                  صور الوردية الحالية ({sessionPhotos.length})
                </h4>
                <button
                  type="button"
                  onClick={() => setSessionPhotos([])}
                  className="text-[11px] font-bold text-rose-600 hover:text-rose-800 flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>مسح السجل</span>
                </button>
              </div>
              <div className="flex items-center gap-3 overflow-x-auto pb-1">
                {sessionPhotos.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setCustomerFullName(item.customerFullName);
                      setTwoWordCaption(item.twoWordName);
                      setCaptionManuallyEdited(true);
                      setOriginalImage(item.originalImage);
                      setDetectedGeometry(item.geometry);
                      setAlignedHighRes(item.alignedHighRes);
                      setAlignedRegion(item.region);
                      setAiRawImage(item.aiRawImage);
                      setLastUsedProvider(item.provider);
                      setLastUsedModel(item.model);
                      setSuitStyle(item.suitStyle);
                      setCompositeOffsetX(0);
                      setCompositeOffsetY(0);
                      setErrorNotice(null);
                    }}
                    className="shrink-0 w-24 text-center group cursor-pointer"
                    title="اضغط لاستعراض وإعادة طباعة هذه الصورة"
                  >
                    <div className="aspect-[2/3] w-24 rounded-lg overflow-hidden border border-slate-200 group-hover:border-slate-900 bg-white shadow-2xs transition-colors">
                      <img src={item.composedImage} alt={item.twoWordName} className="w-full h-full object-contain" />
                    </div>
                    <span className="block text-[11px] font-bold text-slate-800 truncate mt-1">
                      {item.twoWordName}
                    </span>
                    <span className="block text-[10px] text-slate-400">
                      {item.suitStyle === "keep_original"
                        ? "Artguru"
                        : item.provider === "openai"
                          ? "Art+OpenAI"
                          : "Art+Gemini"}{" "}
                      · {item.createdAt}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
