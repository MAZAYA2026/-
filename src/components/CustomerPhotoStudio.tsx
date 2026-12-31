import React, { useState, useRef, useEffect, useMemo, useCallback } from "react";
import {
  Camera,
  Upload,
  RefreshCw,
  Download,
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
  Send,
  Phone,
  MessageCircle,
  ScanFace,
  ChevronLeft,
  ChevronRight,
  ArrowUp,
  ArrowDown,
  X,
  Maximize2,
  ZoomIn,
  ZoomOut,
  Crop,
} from "lucide-react";
import { AppSettings, Invoice, PotentialCustomer } from "../types";
import {
  detectPortraitFace,
  DetectedPortraitGeometry,
  enhancePassportPhotoWithAI,
  enhancePassportPhotoWithArtguru,
  fetchAvailableOpenAiImageModels,
  PassportPhotoProvider,
  PassportPhotoSuitStyle,
  sendCustomerPhotoViaMojeebTemplate,
} from "../lib/api";
import {
  AlignedFaceRegion,
  alignOriginalToPassportFrame,
  applyProStudioFinish,
  composeHighResPassportCard,
  composeHighResPrintSheetPng,
  ensureCompactUploadDataUrl,
  MAZAYA_CARD_LOGO_URL,
  optimizePortraitForUpload,
} from "../lib/passportPhotoEngine";

interface CustomerPhotoStudioProps {
  invoices: Invoice[];
  potentialCustomers: PotentialCustomer[];
  settings?: AppSettings;
}

type PipelineStepId = "art_bg" | "openai_bg" | "openai_enhance" | "art_enhance" | "openai_all";

const VALID_PIPELINE_STEPS: PipelineStepId[] = [
  "art_bg",
  "openai_bg",
  "openai_enhance",
  "art_enhance",
  "openai_all",
];

const DEFAULT_PIPELINE_STEPS: PipelineStepId[] = ["art_bg", "art_enhance"];

const PIPELINE_STEP_META: Record<
  PipelineStepId,
  {
    label: string;
    shortLabel: string;
    subtitle: string;
    engine: "artguru" | "openai";
    activeBtnClass: string;
    badgeClass: string;
    fullWidth?: boolean;
  }
> = {
  art_bg: {
    label: "خلفية بيضاء Art",
    shortLabel: "خلفية بيضاء Art",
    subtitle: "عزل خلفية عبر Artguru (توفير)",
    engine: "artguru",
    activeBtnClass: "bg-teal-600 text-white border-teal-600 shadow-xs",
    badgeClass: "bg-teal-100 text-teal-900 border-teal-300",
  },
  openai_bg: {
    label: "خلفية بيضاء OpenAI",
    shortLabel: "خلفية بيضاء OpenAI",
    subtitle: "عزل خلفية عبر OpenAI",
    engine: "openai",
    activeBtnClass: "bg-emerald-700 text-white border-emerald-700 shadow-xs",
    badgeClass: "bg-emerald-100 text-emerald-900 border-emerald-300",
  },
  openai_enhance: {
    label: "تحسين جودة OpenAI",
    shortLabel: "تحسين OpenAI",
    subtitle: "تحسين وتفاصيل عبر OpenAI",
    engine: "openai",
    activeBtnClass: "bg-slate-900 text-white border-slate-900 shadow-xs",
    badgeClass: "bg-slate-200 text-slate-900 border-slate-300",
  },
  art_enhance: {
    label: "تحسين جودة Art",
    shortLabel: "تحسين جودة Art",
    subtitle: "تحسين HD عبر Artguru (توفير)",
    engine: "artguru",
    activeBtnClass: "bg-indigo-600 text-white border-indigo-600 shadow-xs",
    badgeClass: "bg-indigo-100 text-indigo-900 border-indigo-300",
  },
  openai_all: {
    label: "شامل OpenAI (3 في 1 · عملية واحدة)",
    shortLabel: "شامل OpenAI (3×1)",
    subtitle: "خلفية بيضاء + تنفيذ التفاصيل الإضافية إن وُجدت + تحسين الجودة في طلب واحد مخفّض",
    engine: "openai",
    activeBtnClass: "bg-violet-700 text-white border-violet-700 shadow-xs",
    badgeClass: "bg-violet-100 text-violet-900 border-violet-300",
    fullWidth: true,
  },
};

/**
 * Flattens any transparent PNG (e.g. from Artguru remove-bg) onto a pure solid #ffffff canvas
 * so subsequent OpenAI / Artguru enhance steps receive a clean pure-white portrait without dark alpha artifacts.
 */
async function flattenImageOnPureWhite(sourceDataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) {
          resolve(sourceDataUrl);
          return;
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(sourceDataUrl);
          return;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/png"));
      } catch {
        resolve(sourceDataUrl);
      }
    };
    img.onerror = () => resolve(sourceDataUrl);
    img.src = sourceDataUrl;
  });
}

interface SessionPhotoItem {
  id: string;
  customerFullName: string;
  customerPhone?: string;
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
  { value: "keep_original", label: "الإبقاء على الملابس الأصلية", hint: "تغيير الخلفية للأبيض فقط بدون تغيير الملابس" },
  { value: "mens_suit_tie", label: "بدلة رجالي + كرافتة", hint: "بدلة رسمية داكنة وقميص أبيض وكرافتة" },
  { value: "mens_suit_open", label: "بدلة بدون كرافتة", hint: "بدلة رسمية وقميص أبيض مفتوح الياقة" },
  { value: "womens_blazer", label: "بليزر حريمي رسمي", hint: "بليزر داكن مع الحفاظ التام على الحجاب والوجه" },
];

const HIJAB_COLOR_PRESETS: { label: string; promptValue: string; swatch: string }[] = [
  { label: "أسود", promptValue: "solid black", swatch: "#111827" },
  { label: "كحلي", promptValue: "dark navy blue", swatch: "#1e3a5f" },
  { label: "نبيتي", promptValue: "deep burgundy", swatch: "#7f1d1d" },
  { label: "كشمير", promptValue: "soft dusty rose mauve", swatch: "#b57b88" },
  { label: "بيج", promptValue: "warm beige", swatch: "#cbb395" },
  { label: "بني", promptValue: "rich chocolate brown", swatch: "#5c3a21" },
  { label: "رمادي", promptValue: "soft charcoal gray", swatch: "#64748b" },
  { label: "زيتي", promptValue: "dark olive green", swatch: "#4d6245" },
];

// Exact net height inside 4.5 x 5.5 cm (55 mm) photo:
// 0.5 cm (5 mm = 9.1%) clean white headroom above head => EXACTLY 5.0 cm (50 mm) net from bottom to top of head!
const DEFAULT_TOP_MARGIN_PCT = 9.1;

/**
 * Transparent Egyptian Passport (4.5 x 5.5 cm net) Head & Shoulders Alignment Guide Overlay.
 * Calibrated to exact 5.0 cm net from bottom of portrait to top of head (~3.1 cm head height + ~1.9 cm shoulders).
 * Purely visual (pointer-events-none) — NEVER included in printed or exported images.
 * Coordinate system: viewBox 90 x 110 (exact 45 mm x 55 mm at 2 units = 1 mm).
 */
function PassportHeadGuideOverlay({ hasBottomNameStrip = false }: { hasBottomNameStrip?: boolean }) {
  return (
    <div
      dir="rtl"
      className="absolute inset-0 pointer-events-none select-none z-10 overflow-hidden"
      aria-hidden="true"
    >
      {/* Active 4.5 x 5.5 cm Net Portrait Area (84.615% of 4.5 x 6.5 cm card when name strip is shown) */}
      <div
        className="absolute top-0 inset-x-0"
        style={{ height: hasBottomNameStrip ? "84.615%" : "100%" }}
      >
        <svg
          viewBox="0 0 90 110"
          preserveAspectRatio="none"
          className="w-full h-full block"
        >
          {/* Top 0.5 cm (5 mm = y 0..10) white headroom band => leaves exact 5.0 cm (50 mm = y 10..110) net person height */}
          <rect x="0" y="0" width="90" height="10" fill="rgba(16, 185, 129, 0.09)" />

          {/* Vertical 5.0 cm Net Ruler Bracket on Right Edge (y=10 to y=109) */}
          <line x1="85.5" y1="10" x2="85.5" y2="109" stroke="rgba(255,255,255,0.85)" strokeWidth="1.5" />
          <line x1="85.5" y1="10" x2="85.5" y2="109" stroke="#059669" strokeWidth="0.8" />
          <line x1="83" y1="10" x2="88" y2="10" stroke="#059669" strokeWidth="0.9" />
          <line x1="83" y1="109" x2="88" y2="109" stroke="#059669" strokeWidth="0.9" />

          {/* Vertical Center Symmetry Line */}
          <line
            x1="45"
            y1="3"
            x2="45"
            y2="108"
            stroke="rgba(255,255,255,0.65)"
            strokeWidth="1.1"
            strokeDasharray="2 2.5"
          />
          <line
            x1="45"
            y1="3"
            x2="45"
            y2="108"
            stroke="rgba(5, 150, 105, 0.55)"
            strokeWidth="0.6"
            strokeDasharray="2 2.5"
          />

          {/* Top-of-Head Horizontal Guide (y=10 => exactly 5.0 cm from bottom edge) */}
          <line x1="4" y1="10" x2="86" y2="10" stroke="rgba(255,255,255,0.85)" strokeWidth="1.5" strokeDasharray="2.5 2" />
          <line x1="4" y1="10" x2="86" y2="10" stroke="#059669" strokeWidth="0.85" strokeDasharray="2.5 2" />

          {/* Outer Soft Tolerance Oval (Up to ~3.4 cm head height for fuller hair / hijab) */}
          <ellipse
            cx="45"
            cy="42"
            rx="25"
            ry="34"
            fill="none"
            stroke="rgba(13, 148, 136, 0.42)"
            strokeWidth="0.65"
            strokeDasharray="1.8 2.2"
          />

          {/* Primary Ideal Egyptian Passport Head Oval (y=10..72 => 3.1 cm head height + 1.9 cm shoulders = 5.0 cm net) */}
          <ellipse
            cx="45"
            cy="41"
            rx="22.5"
            ry="31"
            fill="rgba(16, 185, 129, 0.04)"
            stroke="rgba(255,255,255,0.85)"
            strokeWidth="1.8"
            strokeDasharray="3.2 2"
          />
          <ellipse
            cx="45"
            cy="41"
            rx="22.5"
            ry="31"
            fill="none"
            stroke="#059669"
            strokeWidth="1"
            strokeDasharray="3.2 2"
          />

          {/* Eye-Level Horizontal Guide (y=41 => ~3.45 cm from bottom) */}
          <line x1="16" y1="41" x2="74" y2="41" stroke="rgba(255,255,255,0.8)" strokeWidth="1.3" strokeDasharray="2 2" />
          <line x1="16" y1="41" x2="74" y2="41" stroke="#0284c7" strokeWidth="0.7" strokeDasharray="2 2" />

          {/* Chin Horizontal Guide (y=72 => 1.9 cm above bottom edge) */}
          <line x1="26" y1="72" x2="64" y2="72" stroke="rgba(255,255,255,0.85)" strokeWidth="1.4" />
          <line x1="26" y1="72" x2="64" y2="72" stroke="#059669" strokeWidth="0.8" />

          {/* Shoulders / Collar Contour Guide (bottom 1.9 cm) */}
          <path
            d="M 2 109 Q 13 83 30 78 M 88 109 Q 77 83 60 78"
            fill="none"
            stroke="rgba(255,255,255,0.75)"
            strokeWidth="1.5"
            strokeDasharray="3 2.5"
          />
          <path
            d="M 2 109 Q 13 83 30 78 M 88 109 Q 77 83 60 78"
            fill="none"
            stroke="rgba(5, 150, 105, 0.72)"
            strokeWidth="0.85"
            strokeDasharray="3 2.5"
          />
        </svg>

        {/* Crisp miniature Arabic reference labels positioned outside the face */}
        <span
          className="absolute right-1.5 text-[9px] font-extrabold text-emerald-900 bg-white/85 px-1 py-0.5 rounded shadow-2xs leading-none"
          style={{ top: "2%" }}
        >
          أعلى الرأس · صافي 5.0 سم
        </span>
        <span
          className="absolute left-1.5 text-[9px] font-extrabold text-sky-900 bg-white/85 px-1 py-0.5 rounded shadow-2xs leading-none -translate-y-1/2"
          style={{ top: "37.3%" }}
        >
          العين
        </span>
        <span
          className="absolute left-1.5 text-[9px] font-extrabold text-emerald-900 bg-white/85 px-1 py-0.5 rounded shadow-2xs leading-none -translate-y-1/2"
          style={{ top: "65.5%" }}
        >
          الذقن
        </span>
      </div>

      {/* Subtle boundary marker above the 1.0 cm bottom Arabic name strip */}
      {hasBottomNameStrip && (
        <div
          className="absolute inset-x-0 border-t border-dashed border-emerald-600/60"
          style={{ top: "84.615%" }}
        />
      )}
    </div>
  );
}

export default function CustomerPhotoStudio({
  invoices,
  potentialCustomers,
  settings,
}: CustomerPhotoStudioProps) {
  // Ordered Processing Pipeline Steps (persisted in localStorage — default Artguru-only to minimize OpenAI usage)
  const [pipelineSteps, setPipelineSteps] = useState<PipelineStepId[]>(() => {
    try {
      const raw = localStorage.getItem("mazaya_photo_pipeline_steps");
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          const valid = parsed.filter(
            (s): s is PipelineStepId => typeof s === "string" && (VALID_PIPELINE_STEPS as string[]).includes(s)
          );
          if (valid.length > 0) return Array.from(new Set(valid));
        }
      }
    } catch {}
    return DEFAULT_PIPELINE_STEPS;
  });

  const savePipelineSteps = useCallback((next: PipelineStepId[]) => {
    setPipelineSteps(next);
    try {
      localStorage.setItem("mazaya_photo_pipeline_steps", JSON.stringify(next));
    } catch {}
  }, []);

  const handleTogglePipelineStep = useCallback(
    (stepId: PipelineStepId) => {
      setPipelineSteps((prev) => {
        let next: PipelineStepId[];
        if (prev.includes(stepId)) {
          next = prev.filter((s) => s !== stepId);
        } else if (stepId === "openai_all") {
          // 3-in-1 OpenAI already covers openai_bg + openai_enhance + custom details in one single request
          next = [...prev.filter((s) => s !== "openai_bg" && s !== "openai_enhance"), "openai_all"];
        } else if (stepId === "openai_bg" || stepId === "openai_enhance") {
          next = [...prev.filter((s) => s !== "openai_all"), stepId];
        } else {
          next = [...prev, stepId];
        }
        try {
          localStorage.setItem("mazaya_photo_pipeline_steps", JSON.stringify(next));
        } catch {}
        return next;
      });
    },
    []
  );

  const handleMovePipelineStep = useCallback((index: number, direction: -1 | 1) => {
    setPipelineSteps((prev) => {
      const target = index + direction;
      if (target < 0 || target >= prev.length) return prev;
      const next = [...prev];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      try {
        localStorage.setItem("mazaya_photo_pipeline_steps", JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const [openAiModel, setOpenAiModel] = useState<string>(() => {
    try {
      const saved = (localStorage.getItem("mazaya_photo_openai_model") || "").trim();
      return saved || "gpt-image-2.6-sunburst";
    } catch {
      return "gpt-image-2.6-sunburst";
    }
  });
  const [availableOpenAiModels, setAvailableOpenAiModels] = useState<string[]>([]);

  useEffect(() => {
    let cancelled = false;
    void fetchAvailableOpenAiImageModels().then((models) => {
      if (cancelled || models.length === 0) return;
      setAvailableOpenAiModels(models);
      setOpenAiModel((current) => {
        const trimmed = current.trim();
        if (trimmed && models.includes(trimmed)) return current;
        const bestModel = models[0];
        try {
          localStorage.setItem("mazaya_photo_openai_model", bestModel);
        } catch {}
        return bestModel;
      });
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const handleChangeOpenAiModel = (nextModel: string) => {
    setOpenAiModel(nextModel);
    try {
      localStorage.setItem("mazaya_photo_openai_model", nextModel.trim());
    } catch {}
  };

  // Customer Name, WhatsApp Phone & Two-Word Caption
  const [customerFullName, setCustomerFullName] = useState<string>("");
  const [customerPhone, setCustomerPhone] = useState<string>("");
  const [twoWordCaption, setTwoWordCaption] = useState<string>("");
  const [captionManuallyEdited, setCaptionManuallyEdited] = useState<boolean>(false);
  const [showNameBelow, setShowNameBelow] = useState<boolean>(true);
  const [showLogoBelow, setShowLogoBelow] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem("mazaya_photo_show_logo");
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });
  const [customerSearch, setCustomerSearch] = useState<string>("");
  const [showCustomerPicker, setShowCustomerPicker] = useState<boolean>(false);

  // Mojeeb WhatsApp Photo Dispatch State (supports both Free Media Message <24h & Approved Meta Template)
  const savedSettingsPhotoTpl = settings?.mojeebTemplates?.customerPhoto;
  const DEFAULT_FREE_PHOTO_CAPTION =
    "مرحباً أستاذ/ة {الاسم} 🌷\nمرفق لحضرتك صورتك الشخصية الرسمية جاهزة من {اسم_المكتب}.";
  const [showMojeebPanel, setShowMojeebPanel] = useState<boolean>(false);
  const [mojeebSendMode, setMojeebSendMode] = useState<"free_media" | "template">(() => {
    if (savedSettingsPhotoTpl?.photoSendMode === "free_media") return "free_media";
    if (savedSettingsPhotoTpl?.photoSendMode === "template") return "template";
    try {
      const saved = localStorage.getItem("mazaya_photo_mojeeb_send_mode");
      if (saved === "free_media" || saved === "template") return saved;
    } catch {}
    return "template";
  });
  const [mojeebFreeCaption, setMojeebFreeCaption] = useState<string>(() => {
    if (typeof savedSettingsPhotoTpl?.freeMediaCaption === "string") {
      return savedSettingsPhotoTpl.freeMediaCaption;
    }
    try {
      const saved = localStorage.getItem("mazaya_photo_mojeeb_free_caption");
      if (saved !== null) return saved;
    } catch {}
    return DEFAULT_FREE_PHOTO_CAPTION;
  });
  const [mojeebTemplateName, setMojeebTemplateName] = useState<string>(() => {
    const fromSettings = (savedSettingsPhotoTpl?.name || "").trim();
    if (fromSettings) return fromSettings;
    try {
      return (localStorage.getItem("mazaya_photo_mojeeb_tpl_name") || "").trim();
    } catch {
      return "";
    }
  });
  const [mojeebTemplateLang, setMojeebTemplateLang] = useState<string>(() => {
    const fromSettings = (savedSettingsPhotoTpl?.language || "").trim();
    if (fromSettings) return fromSettings;
    try {
      return (localStorage.getItem("mazaya_photo_mojeeb_tpl_lang") || "ar").trim() || "ar";
    } catch {
      return "ar";
    }
  });
  const [mojeebIncludeNameParam, setMojeebIncludeNameParam] = useState<boolean>(() => {
    if (savedSettingsPhotoTpl?.parameters && savedSettingsPhotoTpl.parameters.length > 0) return true;
    try {
      const saved = localStorage.getItem("mazaya_photo_mojeeb_include_name");
      return saved === null ? true : saved === "true";
    } catch {
      return true;
    }
  });
  const [isSendingMojeeb, setIsSendingMojeeb] = useState<boolean>(false);
  const [mojeebResult, setMojeebResult] = useState<{
    type: "success" | "error";
    text: string;
    suggestTemplateSwitch?: boolean;
  } | null>(null);

  useEffect(() => {
    if (savedSettingsPhotoTpl?.name?.trim()) {
      setMojeebTemplateName(savedSettingsPhotoTpl.name.trim());
    }
    if (savedSettingsPhotoTpl?.language?.trim()) {
      setMojeebTemplateLang(savedSettingsPhotoTpl.language.trim());
    }
    if (savedSettingsPhotoTpl?.photoSendMode === "free_media" || savedSettingsPhotoTpl?.photoSendMode === "template") {
      setMojeebSendMode(savedSettingsPhotoTpl.photoSendMode);
    }
    if (typeof savedSettingsPhotoTpl?.freeMediaCaption === "string") {
      setMojeebFreeCaption(savedSettingsPhotoTpl.freeMediaCaption);
    }
  }, [
    savedSettingsPhotoTpl?.name,
    savedSettingsPhotoTpl?.language,
    savedSettingsPhotoTpl?.photoSendMode,
    savedSettingsPhotoTpl?.freeMediaCaption,
  ]);

  // Pipeline Options: Framing (default manual instant centering — no upload delay) + Free Details + Optional Suit/Hijab
  const [centerFraming, setCenterFraming] = useState<boolean>(false);
  const [suitStyle, setSuitStyle] = useState<PassportPhotoSuitStyle>("keep_original");
  const [straightenHead, setStraightenHead] = useState<boolean>(false);
  const [changeHijabColor, setChangeHijabColor] = useState<boolean>(false);
  const [hijabColor, setHijabColor] = useState<string>("أسود");
  const [customDetails, setCustomDetails] = useState<string>("");

  // Stage 1: Original + Pre-Framing Geometry
  const [originalImage, setOriginalImage] = useState<string | null>(null);
  const [detectedGeometry, setDetectedGeometry] = useState<DetectedPortraitGeometry | null>(null);
  const [isDetectingFace, setIsDetectingFace] = useState<boolean>(false);
  const [alignZoom, setAlignZoom] = useState<number>(1.0);
  const [alignOffsetX, setAlignOffsetX] = useState<number>(0);
  const [alignOffsetY, setAlignOffsetY] = useState<number>(0);
  const [showAlignControls, setShowAlignControls] = useState<boolean>(true);
  const [isCroppedTo4x6, setIsCroppedTo4x6] = useState<boolean>(false);
  const cropDragRef = useRef<{
    startX: number;
    startY: number;
    origOffsetX: number;
    origOffsetY: number;
    boxW: number;
    boxH: number;
  } | null>(null);

  const [alignedHighRes, setAlignedHighRes] = useState<string | null>(null);
  const [alignedAiPng, setAlignedAiPng] = useState<string | null>(null);
  const [alignedRegion, setAlignedRegion] = useState<AlignedFaceRegion | null>(null);

  // Processed Output
  const [aiRawImage, setAiRawImage] = useState<string | null>(null);
  const [lastUsedProvider, setLastUsedProvider] = useState<PassportPhotoProvider | null>(null);
  const [lastUsedModel, setLastUsedModel] = useState<string>("");

  // Full-Screen Large Customer Preview Lightbox (before printing / WhatsApp)
  const [showCustomerFullscreenPreview, setShowCustomerFullscreenPreview] = useState<boolean>(false);
  const [previewZoom, setPreviewZoom] = useState<number>(1);
  const [previewTarget, setPreviewTarget] = useState<"card" | "portrait">("card");

  const openCustomerFullscreenPreview = useCallback((target: "card" | "portrait" = "card") => {
    setPreviewTarget(target);
    setPreviewZoom(1);
    setShowCustomerFullscreenPreview(true);
  }, []);

  useEffect(() => {
    if (!showCustomerFullscreenPreview) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowCustomerFullscreenPreview(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [showCustomerFullscreenPreview]);

  // Live Instant Pro Studio Finish Controls (pure 0 neutral defaults + automatic true-color match to original photo!)
  const [skinGlow, setSkinGlow] = useState<number>(0);               // 0..100
  const [detailClarity, setDetailClarity] = useState<number>(0);     // 0..100
  const [exposure, setExposure] = useState<number>(0);               // -20..25
  const [contrast, setContrast] = useState<number>(0);               // -15..25
  const [saturation, setSaturation] = useState<number>(0);           // -45..20
  const [naturalColorMatch, setNaturalColorMatch] = useState<boolean>(false);
  const [portraitScale, setPortraitScale] = useState<number>(1.0);   // 0.70..1.50 instant head size fine-tune
  const [topMarginPct, setTopMarginPct] = useState<number>(DEFAULT_TOP_MARGIN_PCT); // 18.2% = 1.0 cm top margin => 4.5 cm net from bottom to top of head
  const [portraitOffsetX, setPortraitOffsetX] = useState<number>(0); // -180..180 px instant horizontal shift
  const [faceBlendStrength, setFaceBlendStrength] = useState<number>(0); // 0% default (prevents double-face ghosting)
  const [maskScale, setMaskScale] = useState<number>(1.0);
  const [compositeOffsetX, setCompositeOffsetX] = useState<number>(0);
  const [compositeOffsetY, setCompositeOffsetY] = useState<number>(0);
  const [showAdvancedAlign, setShowAdvancedAlign] = useState<boolean>(false);

  // Preview Comparison Mode ("side_by_side" | "slider") + Transparent Head Guide Overlay
  const [viewMode, setViewMode] = useState<"side_by_side" | "slider">("side_by_side");
  const [compareSplit, setCompareSplit] = useState<number>(50); // 0..100%
  const [showHeadGuide, setShowHeadGuide] = useState<boolean>(true);

  // Finished Portrait (without text strip, for exact before/after slider) & Final 4.5x6.5 Card (with caption)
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
  const customerNameInputRef = useRef<HTMLInputElement | null>(null);
  const photoNameInputRef = useRef<HTMLInputElement | null>(null);
  const hasExistingPhotoRef = useRef<boolean>(false);
  hasExistingPhotoRef.current = Boolean(originalImage || composedCardImage);
  const [nameRequiredError, setNameRequiredError] = useState<boolean>(false);

  const isPhotoNameMissing = showNameBelow && !twoWordCaption.trim();

  useEffect(() => {
    if (!isPhotoNameMissing && nameRequiredError) {
      setNameRequiredError(false);
    }
  }, [isPhotoNameMissing, nameRequiredError]);

  const ensurePhotoNameIfRequired = useCallback((): boolean => {
    if (!showNameBelow) return true;
    if (twoWordCaption.trim()) {
      setNameRequiredError(false);
      return true;
    }
    setNameRequiredError(true);
    setErrorNotice(
      "مطلوب كتابة اسم العميل على الصورة أولاً طالما علامة «إظهار الاسم» نشطة (أو قم بإلغاء تفعيل «إظهار الاسم»)."
    );
    const targetInput = !customerFullName.trim()
      ? customerNameInputRef.current
      : photoNameInputRef.current;
    if (targetInput) {
      targetInput.scrollIntoView({ behavior: "smooth", block: "center" });
      setTimeout(() => targetInput.focus(), 180);
    }
    return false;
  }, [showNameBelow, twoWordCaption, customerFullName]);

  // Processing & Notices
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [processingStageLabel, setProcessingStageLabel] = useState<string>("");
  const [errorNotice, setErrorNotice] = useState<string | null>(null);
  const [infoNotice, setInfoNotice] = useState<string | null>(null);

  // Current Shift Gallery
  const [sessionPhotos, setSessionPhotos] = useState<SessionPhotoItem[]>([]);

  // Recent unique customers from Invoices + Potential Customers (inheriting family/invoice primary phone for all family members!)
  const customerSuggestions = useMemo(() => {
    const map = new Map<string, { name: string; phone: string; source: string }>();
    for (const inv of invoices.slice(0, 120)) {
      const invoicePrimaryPhone = (
        inv.customers?.find((x) => (x.phone || "").trim())?.phone || ""
      ).trim();
      for (const c of inv.customers || []) {
        const n = (c.arabicName || "").trim();
        const ph = (c.phone || "").trim() || invoicePrimaryPhone;
        if (!n) continue;
        const existing = map.get(n);
        if (!existing || (!existing.phone && ph)) {
          map.set(n, { name: n, phone: ph || existing?.phone || "", source: `فاتورة #${inv.invoiceId}` });
        }
      }
    }
    const familyPhoneByGroup = new Map<string, string>();
    for (const p of potentialCustomers) {
      if (p.familyGroupId && (p.phone || "").trim() && !familyPhoneByGroup.has(p.familyGroupId)) {
        familyPhoneByGroup.set(p.familyGroupId, (p.phone || "").trim());
      }
    }
    for (const p of potentialCustomers) {
      const n = (p.arabicName || "").trim();
      const ph =
        (p.phone || "").trim() ||
        (p.familyGroupId ? familyPhoneByGroup.get(p.familyGroupId) || "" : "");
      if (!n) continue;
      const existing = map.get(n);
      if (!existing || (!existing.phone && ph)) {
        map.set(n, { name: n, phone: ph || existing?.phone || "", source: "عميل محتمل" });
      }
    }
    const all = Array.from(map.values());
    const q = customerSearch.trim().toLowerCase();
    if (!q) return all.slice(0, 25);
    return all
      .filter((item) => item.name.toLowerCase().includes(q) || item.phone.toLowerCase().includes(q))
      .slice(0, 30);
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
      setPortraitScale(1.0);
      setTopMarginPct(DEFAULT_TOP_MARGIN_PCT);
      setPortraitOffsetX(0);
      setCompositeOffsetX(0);
      setCompositeOffsetY(0);
      try {
        const res = await detectPortraitFace({
          image: srcDataUrl,
          preferredProvider: "openai",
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
    [suitStyle]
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
        saturation,
        naturalColorMatch,
        topMarginPct,
        portraitScale,
        portraitOffsetX,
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
    saturation,
    naturalColorMatch,
    topMarginPct,
    portraitScale,
    portraitOffsetX,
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
    composeHighResPassportCard(finishedPortrait, twoWordCaption, showNameBelow, showLogoBelow).then((composed) => {
      if (!cancelled) {
        setComposedCardImage(composed);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [finishedPortrait, twoWordCaption, showNameBelow, showLogoBelow]);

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
        if (!useCamera && hasExistingPhotoRef.current) {
          setCustomerFullName("");
          setTwoWordCaption("");
          setCaptionManuallyEdited(false);
          setNameRequiredError(false);
          setCustomerPhone("");
          setCustomerSearch("");
          setMojeebResult(null);
          setOriginalImage(null);
          setDetectedGeometry(null);
          setAlignedHighRes(null);
          setAlignedAiPng(null);
          setAlignedRegion(null);
          setAiRawImage(null);
          setFinishedPortrait(null);
          setComposedCardImage(null);
          setInfoNotice("تم مسح اسم العميل السابق تلقائياً للاستعداد لتصوير عميل جديد.");
        }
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
    [facingMode, useCamera]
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
      const hadExistingPhoto = hasExistingPhotoRef.current;
      if (hadExistingPhoto) {
        setCustomerFullName("");
        setTwoWordCaption("");
        setCaptionManuallyEdited(false);
        setNameRequiredError(false);
        setCustomerPhone("");
        setCustomerSearch("");
        setMojeebResult(null);
      }
      // Instant load for fast manual centering — skip slow remote AI face-detection call on upload
      setDetectedGeometry(DEFAULT_GEOMETRY);
      setIsDetectingFace(false);
      setAlignZoom(1.0);
      setAlignOffsetX(0);
      setAlignOffsetY(0);
      setIsCroppedTo4x6(false);
      setPortraitScale(1.0);
      setTopMarginPct(DEFAULT_TOP_MARGIN_PCT);
      setPortraitOffsetX(0);
      setCompositeOffsetX(0);
      setCompositeOffsetY(0);
      setOriginalImage(optimized);
      setAiRawImage(null);
      setFinishedPortrait(null);
      setComposedCardImage(null);
      setViewMode("side_by_side");
      setErrorNotice(null);
      setInfoNotice(
        notice ||
          (hadExistingPhoto
            ? "تم مسح اسم العميل السابق تلقائياً — اضبط أبعاد الصورة داخل إطار 4×6 ثم اضغط «اقتصاص وتأكيد مقاس 4×6» لتنشيط زر التحسين."
            : "اضبط أبعاد الصورة داخل إطار 4×6 ثم اضغط «اقتصاص وتأكيد مقاس 4×6» لتنشيط زر التنفيذ والتحسين.")
      );
      stopCamera();
    },
    [stopCamera]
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

  // Commit the current framed 4x6 crop directly onto originalImage before AI enhancement
  const handleCommit4x6Crop = useCallback(async () => {
    if (!originalImage || isProcessing || isCroppedTo4x6) return;
    const geo = detectedGeometry || DEFAULT_GEOMETRY;
    const cropped = await alignOriginalToPassportFrame(originalImage, geo, {
      zoomAdjust: alignZoom,
      offsetX: alignOffsetX,
      offsetY: alignOffsetY,
      autoCenter: centerFraming,
    });
    setOriginalImage(cropped.alignedHighResDataUrl);
    setAlignedHighRes(cropped.alignedHighResDataUrl);
    setAlignedAiPng(cropped.alignedAiPngDataUrl);
    setAlignedRegion(cropped.region);
    setDetectedGeometry(DEFAULT_GEOMETRY);
    setCenterFraming(false);
    setAlignZoom(1.0);
    setAlignOffsetX(0);
    setAlignOffsetY(0);
    setIsCroppedTo4x6(true);
    setErrorNotice(null);
    setInfoNotice("تم تأكيد اقتصاص الصورة لمقاس 4×6 سم (1200×1800) بنجاح — تم تنشيط زر التنفيذ للتحسين عبر OpenAI أو Art.");
  }, [originalImage, isProcessing, isCroppedTo4x6, detectedGeometry, alignZoom, alignOffsetX, alignOffsetY, centerFraming]);

  // Execute user-selected ordered processing pipeline (Artguru BG / OpenAI BG / OpenAI Enhance & Details / Artguru HD)
  const handleProcessPhoto = async (overrideSteps?: PipelineStepId[]) => {
    if (!originalImage || isProcessing) return;
    if (!isCroppedTo4x6) {
      setErrorNotice("يرجى تأكيد اقتصاص الصورة بمقاس 4×6 أولاً بالضغط على زر «اقتصاص وتأكيد مقاس 4×6 قبل التحسين» لتنشيط المعالجة.");
      return;
    }
    if (!ensurePhotoNameIfRequired()) return;

    const activeSteps = overrideSteps || pipelineSteps;
    const activeHijabColor = changeHijabColor ? hijabColor.trim() : "";
    const extraPromptParts: string[] = [];
    if (straightenHead) {
      extraPromptParts.push(
        "Straighten and level the person's head and shoulders upright facing straight forward toward the camera while strictly preserving their exact facial features and identity."
      );
    }
    if (activeHijabColor) {
      const matchedPreset = HIJAB_COLOR_PRESETS.find((c) => c.label === activeHijabColor);
      const colorDesc = matchedPreset ? `${matchedPreset.promptValue} (${activeHijabColor})` : activeHijabColor;
      extraPromptParts.push(
        `Change the color of the woman's hijab/headscarf to ${colorDesc}, keeping the exact same hijab wrapping style, natural fabric texture, folds, face, and identity unchanged.`
      );
    }
    if (customDetails.trim()) {
      extraPromptParts.push(customDetails.trim());
    }
    const combinedCustomPrompt = extraPromptParts.join(" ").trim();
    const hasCustomDetailsOrSuit = Boolean(combinedCustomPrompt || suitStyle !== "keep_original");

    if (activeSteps.length === 0 && !hasCustomDetailsOrSuit) {
      setErrorNotice("يرجى تفعيل مرحلة معالجة واحدة على الأقل (خلفية بيضاء أو تحسين جودة) أو كتابة تفاصيل إضافية.");
      return;
    }

    type ExecGroup =
      | { kind: "art_bg" }
      | { kind: "art_enhance" }
      | { kind: "openai"; whiteBackground: boolean; enhanceQuality: boolean; includeCustom: boolean };

    const execGroups: ExecGroup[] = [];
    for (const stepId of activeSteps) {
      if (stepId === "art_bg") {
        execGroups.push({ kind: "art_bg" });
      } else if (stepId === "art_enhance") {
        execGroups.push({ kind: "art_enhance" });
      } else if (stepId === "openai_all") {
        const prev = execGroups[execGroups.length - 1];
        if (prev && prev.kind === "openai") {
          prev.whiteBackground = true;
          prev.enhanceQuality = true;
          prev.includeCustom = true;
        } else {
          execGroups.push({
            kind: "openai",
            whiteBackground: true,
            enhanceQuality: true,
            includeCustom: true,
          });
        }
      } else {
        const prev = execGroups[execGroups.length - 1];
        if (prev && prev.kind === "openai") {
          // Merge adjacent OpenAI steps into ONE single OpenAI call to save tokens/cost
          if (stepId === "openai_bg") prev.whiteBackground = true;
          if (stepId === "openai_enhance") prev.enhanceQuality = true;
        } else {
          execGroups.push({
            kind: "openai",
            whiteBackground: stepId === "openai_bg",
            enhanceQuality: stepId === "openai_enhance",
            includeCustom: false,
          });
        }
      }
    }

    if (hasCustomDetailsOrSuit) {
      const preferredOpenAiGroup =
        execGroups.find((g) => g.kind === "openai" && g.includeCustom) ||
        execGroups.find((g) => g.kind === "openai" && g.enhanceQuality) ||
        execGroups.find((g) => g.kind === "openai");
      if (preferredOpenAiGroup && preferredOpenAiGroup.kind === "openai") {
        preferredOpenAiGroup.includeCustom = true;
      } else {
        const customGroup: ExecGroup = {
          kind: "openai",
          whiteBackground: false,
          enhanceQuality: false,
          includeCustom: true,
        };
        const artBgIdx = execGroups.findIndex((g) => g.kind === "art_bg");
        const artEnhIdx = execGroups.findIndex((g) => g.kind === "art_enhance");
        if (artBgIdx >= 0) {
          execGroups.splice(artBgIdx + 1, 0, customGroup);
        } else if (artEnhIdx >= 0) {
          execGroups.splice(artEnhIdx, 0, customGroup);
        } else {
          execGroups.push(customGroup);
        }
      }
    }

    setIsProcessing(true);
    setErrorNotice(null);
    setInfoNotice(null);

    try {
      const totalSteps = execGroups.length + 1;
      setProcessingStageLabel(`1/${totalSteps} جاري اقتصاص الصورة لمقاس 4×6 سم (1200×1800) قبل إرسالها للتحسين...`);
      let geo = detectedGeometry || DEFAULT_GEOMETRY;
      if (centerFraming && !detectedGeometry) {
        const det = await detectPortraitFace({
          image: originalImage,
          preferredProvider: "openai",
        });
        geo = det.geometry || DEFAULT_GEOMETRY;
        setDetectedGeometry(geo);
      }

      // Strictly crop the captured photo to exact 4x6 portrait (1200x1800) BEFORE any OpenAI or Artguru call
      const stage1 = await alignOriginalToPassportFrame(originalImage, geo, {
        zoomAdjust: alignZoom,
        offsetX: alignOffsetX,
        offsetY: alignOffsetY,
        autoCenter: centerFraming,
      });

      // Lock the cropped 4x6 portrait as the active pre-enhancement image so the full captured shot is discarded
      setOriginalImage(stage1.alignedHighResDataUrl);
      setAlignedHighRes(stage1.alignedHighResDataUrl);
      setAlignedAiPng(stage1.alignedAiPngDataUrl);
      setAlignedRegion(stage1.region);
      setCenterFraming(false);
      setAlignZoom(1.0);
      setAlignOffsetX(0);
      setAlignOffsetY(0);
      setIsCroppedTo4x6(true);

      let currentImage = stage1.alignedHighResDataUrl;
      const executedLabels: string[] = [];
      let usedOpenAi = false;
      let usedArtguru = false;
      let extraNotice = "";

      for (let i = 0; i < execGroups.length; i++) {
        const group = execGroups[i];
        const stepNum = i + 2;
        const prefix = `${stepNum}/${totalSteps}`;

        if (group.kind === "art_bg") {
          setProcessingStageLabel(`${prefix} جاري إزالة الخلفية البيضاء عبر Artguru...`);
          const compactInput = await ensureCompactUploadDataUrl(currentImage);
          const artBgRes = await enhancePassportPhotoWithArtguru({
            image: compactInput,
            artguruMode: "enhance",
            artguruStage: "remove_bg_only",
            whiteBackground: true,
            enhanceLighting: false,
            skinRetouch: false,
            detailSharpening: false,
            progressPrefix: prefix,
            onProgress: (label) => setProcessingStageLabel(label),
          });
          currentImage = await flattenImageOnPureWhite(artBgRes.image);
          executedLabels.push("خلفية بيضاء Art");
          usedArtguru = true;
        } else if (group.kind === "art_enhance") {
          setProcessingStageLabel(`${prefix} جاري تحسين الجودة عبر Artguru (HD)...`);
          const compactInput = await ensureCompactUploadDataUrl(currentImage);
          const artEnhRes = await enhancePassportPhotoWithArtguru({
            image: compactInput,
            artguruMode: "enhance",
            artguruStage: "enhance_only",
            whiteBackground: false,
            enhanceLighting: true,
            skinRetouch: true,
            detailSharpening: true,
            progressPrefix: prefix,
            onProgress: (label) => setProcessingStageLabel(label),
          });
          currentImage = artEnhRes.image;
          executedLabels.push("تحسين جودة Art");
          usedArtguru = true;
        } else {
          const actionParts: string[] = [];
          if (group.whiteBackground) actionParts.push("خلفية بيضاء");
          if (group.includeCustom && hasCustomDetailsOrSuit) actionParts.push("التفاصيل الإضافية");
          if (group.enhanceQuality) actionParts.push("تحسين جودة");
          const actionSummary = actionParts.join(" + ") || "تعديل";

          setProcessingStageLabel(`${prefix} جاري تنفيذ (${actionSummary}) عبر OpenAI في طلب واحد...`);
          const compactInput = await ensureCompactUploadDataUrl(currentImage);
          const activeOpenAiModel = openAiModel.trim() || availableOpenAiModels[0] || "gpt-image-2.6-sunburst";
          const aiResult = await enhancePassportPhotoWithAI({
            image: compactInput,
            preferredProvider: "openai",
            openAiModel: activeOpenAiModel,
            whiteBackground: group.whiteBackground,
            enhanceQuality: group.enhanceQuality,
            centerFraming,
            suitStyle: group.includeCustom ? suitStyle : "keep_original",
            customOpenAiPrompt: group.includeCustom ? combinedCustomPrompt || undefined : undefined,
            allowFallback: false,
            onProgress: (label) => setProcessingStageLabel(label),
          });
          currentImage = aiResult.image;
          executedLabels.push(`${actionSummary} OpenAI`);
          usedOpenAi = true;
          if (aiResult.fallbackNotice) {
            extraNotice = aiResult.fallbackNotice;
          }
        }
      }

      const usedProvider: PassportPhotoProvider = usedOpenAi ? "openai" : "artguru";
      const usedModelLabel = executedLabels.join(" ← ");

      setAiRawImage(currentImage);
      setLastUsedProvider(usedProvider);
      setLastUsedModel(usedModelLabel);
      setCompositeOffsetX(0);
      setCompositeOffsetY(0);

      setProcessingStageLabel("تجهيز معاينة كارت 4.5×6.5 سم فائق الدقة...");
      const finished = await applyProStudioFinish(
        currentImage,
        stage1.alignedHighResDataUrl,
        stage1.region,
        {
          skinGlow,
          detailClarity,
          exposure,
          contrast,
          saturation,
          naturalColorMatch,
          topMarginPct,
          portraitScale,
          portraitOffsetX,
          faceBlendEnabled: faceBlendStrength > 0,
          faceBlendStrength: faceBlendStrength / 100,
          maskScale,
          offsetX: 0,
          offsetY: 0,
          autoMatchLighting: true,
        }
      );

      setFinishedPortrait(finished);
      const finalCard = await composeHighResPassportCard(finished, twoWordCaption, showNameBelow, showLogoBelow);
      setComposedCardImage(finalCard);

      const displayTwoWord = twoWordCaption.trim() || extractTwoWordArabicName(customerFullName) || "عميل";
      setSessionPhotos((prev) => [
        {
          id: `photo-${Date.now()}`,
          customerFullName: customerFullName.trim() || displayTwoWord,
          customerPhone: customerPhone.trim() || undefined,
          twoWordName: displayTwoWord,
          originalImage,
          geometry: geo,
          alignedHighRes: stage1.alignedHighResDataUrl,
          aiRawImage: currentImage,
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
      } else {
        const savingsSuffix =
          usedArtguru && !usedOpenAi
            ? " (توفير كامل — بدون استهلاك OpenAI)"
            : "";
        setInfoNotice(
          `تم تنفيذ المراحل بنجاح (${usedModelLabel})${savingsSuffix} — يمكنك ضبط التفتيح والنضارة باليد أو الطباعة والإرسال مباشرة.`
        );
      }
    } catch (err: any) {
      setErrorNotice(err?.message || "تعذر معالجة الصورة حالياً، يرجى إعادة المحاولة.");
    } finally {
      setIsProcessing(false);
      setProcessingStageLabel("");
    }
  };

  // Standardized download filename: Customer Name + Phone Number ONLY (no extra prefixes/suffixes)
  const buildDownloadFilename = (fallbackName?: string): string => {
    const rawName = (customerFullName.trim() || twoWordCaption.trim() || fallbackName || "عميل")
      .replace(/[\\/:*?"<>|]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    const cleanPhone = customerPhone
      .trim()
      .replace(/[٠-٩]/g, (d) => "٠١٢٣٤٥٦٧٨٩".indexOf(d).toString())
      .replace(/[^0-9+]/g, "");
    const base = [rawName, cleanPhone].filter(Boolean).join(" - ") || "عميل";
    return `${base}.png`;
  };

  // Download Single 4.5x6.5 Ultra-HD PNG (1620x2340)
  const handleDownloadSingle = () => {
    if (!composedCardImage) return;
    if (!ensurePhotoNameIfRequired()) return;
    const link = document.createElement("a");
    link.href = composedCardImage;
    link.download = buildDownloadFilename();
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Download Printable Sheet PNG (600 DPI 10x15 with 4 cards + crop guides)
  const handleDownloadSheet = async (layout: "10x15_4" | "a4_8") => {
    if (!composedCardImage) return;
    if (!ensurePhotoNameIfRequired()) return;
    const sheetUrl = await composeHighResPrintSheetPng(composedCardImage, layout);
    const link = document.createElement("a");
    link.href = sheetUrl;
    link.download = buildDownloadFilename();
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleResetAll = () => {
    stopCamera();
    setCustomerFullName("");
    setTwoWordCaption("");
    setCaptionManuallyEdited(false);
    setNameRequiredError(false);
    setCustomerPhone("");
    setCustomerSearch("");
    setOriginalImage(null);
    setDetectedGeometry(null);
    setAlignedHighRes(null);
    setAlignedAiPng(null);
    setAlignedRegion(null);
    setAiRawImage(null);
    setSuitStyle("keep_original");
    setCustomDetails("");
    setFinishedPortrait(null);
    setComposedCardImage(null);
    setLastUsedProvider(null);
    setLastUsedModel("");
    setAlignZoom(1.0);
    setAlignOffsetX(0);
    setAlignOffsetY(0);
    setIsCroppedTo4x6(false);
    setPortraitScale(1.0);
    setTopMarginPct(DEFAULT_TOP_MARGIN_PCT);
    setPortraitOffsetX(0);
    setCompositeOffsetX(0);
    setCompositeOffsetY(0);
    setViewMode("side_by_side");
    setErrorNotice(null);
    setInfoNotice(null);
    setMojeebResult(null);
  };

  const handleSendPhotoViaMojeeb = async () => {
    const captionForCard = twoWordCaption.trim() || extractTwoWordArabicName(customerFullName);
    if (!captionForCard) {
      setNameRequiredError(true);
      setMojeebResult({
        type: "error",
        text: "يرجى كتابة اسم العميل أولاً ليتم إرساله مكتوباً على الصورة عبر واتساب.",
      });
      const targetInput = !customerFullName.trim()
        ? customerNameInputRef.current
        : photoNameInputRef.current;
      if (targetInput) {
        targetInput.scrollIntoView({ behavior: "smooth", block: "center" });
        setTimeout(() => targetInput.focus(), 180);
      }
      return;
    }

    if (!composedCardImage && !finishedPortrait) {
      setMojeebResult({ type: "error", text: "يرجى تجهيز ومعالجة الصورة أولاً قبل الإرسال عبر واتساب." });
      return;
    }

    const cleanPhone = customerPhone.trim();
    if (!cleanPhone) {
      setMojeebResult({
        type: "error",
        text: "يرجى اختيار العميل من القائمة أو كتابة رقم واتساب العميل أولاً.",
      });
      return;
    }

    const cleanTplName = mojeebTemplateName.trim();
    const cleanTplLang = mojeebTemplateLang.trim() || "ar";
    if (mojeebSendMode === "template" && !cleanTplName) {
      setMojeebResult({
        type: "error",
        text: "يرجى كتابة اسم قالب واتساب المعتمد في مجيب (أو التبديل إلى «رسالة وسائط حرة» إذا كانت المحادثة نشطة خلال 24 ساعة).",
      });
      return;
    }

    try {
      localStorage.setItem("mazaya_photo_mojeeb_send_mode", mojeebSendMode);
      localStorage.setItem("mazaya_photo_mojeeb_free_caption", mojeebFreeCaption);
      if (cleanTplName) localStorage.setItem("mazaya_photo_mojeeb_tpl_name", cleanTplName);
      localStorage.setItem("mazaya_photo_mojeeb_tpl_lang", cleanTplLang);
      localStorage.setItem("mazaya_photo_mojeeb_include_name", String(mojeebIncludeNameParam));
    } catch {}

    setIsSendingMojeeb(true);
    setMojeebResult(null);

    try {
      // Always guarantee the sent photo & auto-downloaded 4-split sheet include the customer's name
      const cardWithName =
        showNameBelow && composedCardImage
          ? composedCardImage
          : finishedPortrait
            ? await composeHighResPassportCard(finishedPortrait, captionForCard, true, showLogoBelow)
            : composedCardImage!;

      // Automatically download the 4-split print sheet (10x15 · 4 cards with crop guides) upon sending
      try {
        const sheetUrl = await composeHighResPrintSheetPng(cardWithName, "10x15_4");
        const link = document.createElement("a");
        link.href = sheetUrl;
        link.download = buildDownloadFilename(captionForCard);
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
      } catch {
        // Do not block WhatsApp delivery if browser download encounters an error
      }

      // Encode as crisp high-res JPEG (<5MB) for fast Meta/WhatsApp delivery
      const compactPhoto = await ensureCompactUploadDataUrl(cardWithName);

      const resolvedName =
        customerFullName.trim() || captionForCard || "العميل الكريم";
      const templateVars: Record<string, string> = {
        "{الاسم}": resolvedName,
        "{اسم_العميل}": resolvedName,
        "{الاسم_الثنائي}": captionForCard || resolvedName,
        "{اسم_المكتب}": settings?.headerText || "مكتب مزايا",
        "{رقم_التواصل}": settings?.contactPhone || "",
      };

      const resolveTokens = (raw: string) => {
        let val = raw;
        for (const [token, rep] of Object.entries(templateVars)) {
          val = val.split(token).join(rep);
        }
        return val.trim();
      };

      let res;
      if (mojeebSendMode === "free_media") {
        const resolvedCaption = resolveTokens(mojeebFreeCaption);
        res = await sendCustomerPhotoViaMojeebTemplate({
          image: compactPhoto,
          to: cleanPhone,
          sendMode: "free_media",
          caption: resolvedCaption || undefined,
          idempotencyKey: `photo-free-${Date.now()}-${cleanPhone.replace(/\D/g, "").slice(-6)}`,
        });
      } else {
        const parameters: Record<string, string> = {};
        const configuredParams = savedSettingsPhotoTpl?.parameters;
        if (
          savedSettingsPhotoTpl?.name?.trim() === cleanTplName &&
          Array.isArray(configuredParams) &&
          configuredParams.length > 0
        ) {
          for (const p of configuredParams) {
            const k = String(p.key || "").trim();
            if (!k) continue;
            parameters[k] = resolveTokens(String(p.value || "")) || "-";
          }
        } else if (mojeebIncludeNameParam) {
          parameters["1"] = resolvedName;
        }

        res = await sendCustomerPhotoViaMojeebTemplate({
          image: compactPhoto,
          to: cleanPhone,
          sendMode: "template",
          templateName: cleanTplName,
          templateLanguage: cleanTplLang,
          parameters: Object.keys(parameters).length > 0 ? parameters : undefined,
          idempotencyKey: `photo-${Date.now()}-${cleanPhone.replace(/\D/g, "").slice(-6)}`,
        });
      }

      if (!res.success) {
        const errText =
          res.error ||
          (mojeebSendMode === "free_media"
            ? "تعذر إرسال الصورة كرسالة وسائط حرة عبر مجيب."
            : "تعذر إرسال الصورة عبر قالب واتساب مجيب.");
        const is24hWindowErr =
          mojeebSendMode === "free_media" &&
          /24|نافذة|قالب|window|re-?engage|expired/i.test(`${res.code || ""} ${errText}`);
        setMojeebResult({
          type: "error",
          text: errText,
          suggestTemplateSwitch: is24hWindowErr,
        });
      } else {
        setMojeebResult({
          type: "success",
          text:
            res.message
              ? `${res.message} — وتم تحميل كارت التقسيم (4 صور) تلقائياً ✅`
              : `تم إرسال الصورة بالاسم إلى ${cleanPhone} عبر مجيب وتحميل كارت التقسيم (4 صور) تلقائياً ✅`,
        });
      }
    } catch (err: any) {
      setMojeebResult({
        type: "error",
        text: err?.message || "حدث خطأ غير متوقع أثناء إرسال الصورة عبر مجيب.",
      });
    } finally {
      setIsSendingMojeeb(false);
    }
  };

  const handleResetStudioFinish = () => {
    setSkinGlow(0);
    setDetailClarity(0);
    setExposure(0);
    setContrast(0);
    setSaturation(0);
    setNaturalColorMatch(false);
    setPortraitScale(1.0);
    setTopMarginPct(DEFAULT_TOP_MARGIN_PCT);
    setPortraitOffsetX(0);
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
            اختر مراحل المعالجة وترتيبها بحرية (Artguru / OpenAI) ← ضبط التفتيح والنضارة باليد ← طباعة وإرسال واتساب
          </p>
        </div>

        {/* OpenAI Model Selector (used whenever an OpenAI step or custom details are active) */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 bg-slate-800 border border-emerald-500/40 rounded-xl px-2.5 py-1">
            <label
              htmlFor="openai-model-input"
              className="text-[11px] font-bold text-emerald-300 whitespace-nowrap"
            >
              موديل OpenAI:
            </label>
            <input
              id="openai-model-input"
              type="text"
              dir="ltr"
              list="openai-image-model-suggestions"
              disabled={isProcessing}
              value={openAiModel}
              onChange={(e) => handleChangeOpenAiModel(e.target.value)}
              placeholder="gpt-image-2.6-sunburst"
              className="w-44 sm:w-52 bg-slate-900 border border-slate-700 focus:border-emerald-400 rounded-lg px-2 py-1 text-[11px] font-mono text-white placeholder-slate-500 outline-none disabled:opacity-60"
            />
            <datalist id="openai-image-model-suggestions">
              {Array.from(
                new Set([
                  ...availableOpenAiModels,
                  "gpt-image-2.6-sunburst",
                  "gpt-image-2.6-flare",
                  "gpt-image-2.5-sunburst",
                  "gpt-image-1.5",
                  "chatgpt-image-latest",
                ])
              ).map((modelId) => (
                <option key={modelId} value={modelId} />
              ))}
            </datalist>
          </div>
        </div>
      </div>

      {/* Notices */}
      {errorNotice && (
        <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-bold">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{errorNotice}</span>
          </div>
          {originalImage && isCroppedTo4x6 && !isProcessing && (
            <button
              type="button"
              onClick={() => void handleProcessPhoto(["art_bg", "art_enhance"])}
              className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-extrabold whitespace-nowrap cursor-pointer self-end sm:self-center"
            >
              التجربة عبر Artguru فقط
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
                    placeholder="ابحث باسم العميل أو رقم الهاتف من الفواتير أو المحتملين..."
                    className="w-full bg-white border border-slate-300 rounded-lg pr-9 pl-3 py-2 text-xs font-bold text-black focus:outline-hidden focus:border-indigo-500"
                  />
                </div>
                <div className="max-h-40 overflow-y-auto divide-y divide-slate-200 bg-white rounded-lg border border-slate-200">
                  {customerSuggestions.length === 0 ? (
                    <div className="p-3 text-center text-xs text-slate-500">لا توجد نتائج مطابقة</div>
                  ) : (
                    customerSuggestions.map((c) => (
                      <button
                        key={c.name}
                        type="button"
                        onClick={() => {
                          setCustomerFullName(c.name);
                          if (c.phone) setCustomerPhone(c.phone);
                          setCaptionManuallyEdited(false);
                          setTwoWordCaption(extractTwoWordArabicName(c.name));
                          setMojeebResult(null);
                          setShowCustomerPicker(false);
                        }}
                        className="w-full px-3 py-2 text-right hover:bg-indigo-50 flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors"
                      >
                        <div className="min-w-0">
                          <span className="font-bold text-slate-900 truncate block">{c.name}</span>
                          {c.phone && (
                            <span dir="ltr" className="text-[11px] font-mono font-bold text-emerald-700 block text-right">
                              {c.phone}
                            </span>
                          )}
                        </div>
                        <span className="text-[11px] text-slate-500 shrink-0">{c.source}</span>
                      </button>
                    ))
                  )}
                </div>
              </div>
            )}

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700 flex items-center justify-between gap-2">
                <span>
                  اسم العميل الكامل {showNameBelow && <span className="text-rose-600 font-black">*</span>}
                </span>
                {showNameBelow && !twoWordCaption.trim() && (
                  <span className="text-[11px] font-extrabold text-rose-600">مطلوب للطباعة</span>
                )}
              </label>
              <input
                ref={customerNameInputRef}
                type="text"
                value={customerFullName}
                onChange={(e) => {
                  setCustomerFullName(e.target.value);
                  setCaptionManuallyEdited(false);
                  if (nameRequiredError) setNameRequiredError(false);
                }}
                placeholder="مثال: أحمد محمد محمود علي"
                className={`w-full rounded-xl px-3.5 py-2.5 text-sm font-bold text-black focus:outline-hidden transition-all ${
                  nameRequiredError && isPhotoNameMissing
                    ? "bg-rose-50/50 border-2 border-rose-500 ring-2 ring-rose-200"
                    : "bg-white border border-slate-300 focus:border-slate-900"
                }`}
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-700 flex items-center gap-1.5">
                <Phone className="w-3.5 h-3.5 text-emerald-600" />
                <span>رقم واتساب العميل (لإرسال الصورة عبر قالب مجيب)</span>
              </label>
              <input
                type="tel"
                dir="ltr"
                value={customerPhone}
                onChange={(e) => {
                  setCustomerPhone(e.target.value);
                  setMojeebResult(null);
                }}
                placeholder="010xxxxxxxx"
                className="w-full bg-white border border-slate-300 rounded-xl px-3.5 py-2 text-sm font-mono font-bold text-black text-right focus:outline-hidden focus:border-emerald-600"
              />
            </div>

            <div className="space-y-1.5 pt-1">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-bold text-slate-700">
                  الاسم الثنائي أسفل الصورة{" "}
                  {showNameBelow && <span className="text-rose-600 font-black">*</span>}
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={showNameBelow}
                    onChange={(e) => {
                      setShowNameBelow(e.target.checked);
                      if (!e.target.checked) {
                        setNameRequiredError(false);
                        setErrorNotice(null);
                      }
                    }}
                    className="w-4 h-4 accent-slate-900 rounded cursor-pointer"
                  />
                  <span>إظهار الاسم</span>
                </label>
              </div>
              <input
                ref={photoNameInputRef}
                type="text"
                value={twoWordCaption}
                disabled={!showNameBelow}
                onChange={(e) => {
                  setTwoWordCaption(e.target.value);
                  setCaptionManuallyEdited(true);
                  if (nameRequiredError && e.target.value.trim()) {
                    setNameRequiredError(false);
                  }
                }}
                placeholder="يُستخرج تلقائياً (مثال: أحمد محمد)"
                className={`w-full rounded-xl px-3.5 py-2.5 text-sm font-black text-black disabled:opacity-50 focus:outline-hidden transition-all ${
                  nameRequiredError && isPhotoNameMissing
                    ? "bg-rose-50/50 border-2 border-rose-500 ring-2 ring-rose-200"
                    : "bg-slate-50 border border-slate-300 focus:bg-white focus:border-slate-900"
                }`}
              />
              {nameRequiredError && isPhotoNameMissing && (
                <p className="text-xs font-extrabold text-rose-700 flex items-center gap-1">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>يجب كتابة اسم العميل على الصورة أولاً أو إلغاء تفعيل علامة «إظهار الاسم».</span>
                </p>
              )}
            </div>

            <label className="flex items-center justify-between gap-2.5 p-2.5 rounded-xl border border-slate-200 bg-slate-50/70 hover:bg-slate-100/80 cursor-pointer select-none transition-colors">
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={showLogoBelow}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setShowLogoBelow(checked);
                    try {
                      localStorage.setItem("mazaya_photo_show_logo", String(checked));
                    } catch {}
                  }}
                  className="w-4 h-4 accent-slate-900 rounded cursor-pointer"
                />
                <span className="text-xs font-bold text-slate-900">إظهار لوجو مكتب مزايا أسفل الصورة</span>
              </div>
              <img
                src={MAZAYA_CARD_LOGO_URL}
                alt="لوجو مكتب مزايا"
                className="h-6 w-auto object-contain rounded bg-white px-1 border border-slate-200"
              />
            </label>
          </div>

          <hr className="border-slate-200" />

          {/* Modular Ordered Processing Pipeline Controls (Toggleable Artguru / OpenAI Steps + Reordering + Free Details Box) */}
          <div className="space-y-3.5">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-black text-slate-900">
                  2. مراحل المعالجة وترتيب التنفيذ
                </h3>
                <p className="text-[11px] font-semibold text-emerald-800 mt-0.5">
                  نشّط المراحل المطلوبة فقط ورتّب تسلسلها — الاعتماد على Artguru يوفر استهلاك OpenAI.
                </p>
              </div>
              <button
                type="button"
                disabled={isProcessing}
                onClick={() => savePipelineSteps(["art_bg", "art_enhance"])}
                className="text-[11px] font-extrabold text-teal-700 hover:text-teal-950 underline whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                title="الوضع الاقتصادي: خلفية بيضاء Art ثم تحسين جودة Art بدون استهلاك OpenAI"
              >
                توفير (Art فقط)
              </button>
            </div>

            {/* Modular Step Toggle Buttons (4 Individual + 1 Combined 3-in-1 OpenAI) */}
            <div className="grid grid-cols-2 gap-2">
              {VALID_PIPELINE_STEPS.map((stepId) => {
                const meta = PIPELINE_STEP_META[stepId];
                const orderIdx = pipelineSteps.indexOf(stepId);
                const isActive = orderIdx >= 0;

                return (
                  <button
                    key={stepId}
                    type="button"
                    disabled={isProcessing}
                    onClick={() => handleTogglePipelineStep(stepId)}
                    className={`${meta.fullWidth ? "col-span-2" : ""} px-3 py-2.5 rounded-xl border-2 text-right transition-all cursor-pointer disabled:opacity-60 flex items-center justify-between gap-2 ${
                      isActive
                        ? meta.activeBtnClass
                        : meta.fullWidth
                          ? "bg-violet-50/70 text-violet-950 border-violet-200 hover:bg-violet-100/70"
                          : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100"
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="block text-xs font-black truncate">{meta.label}</span>
                      <span
                        className={`block text-[10px] font-semibold truncate mt-0.5 ${
                          isActive ? "text-white/85" : "text-slate-500"
                        }`}
                      >
                        {meta.subtitle}
                      </span>
                    </div>
                    <span
                      className={`w-6 h-6 rounded-lg text-[11px] font-mono font-black flex items-center justify-center shrink-0 ${
                        isActive
                          ? "bg-white/25 text-white"
                          : "bg-slate-200/90 text-slate-500"
                      }`}
                    >
                      {isActive ? orderIdx + 1 : "+"}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Ordered Execution Sequence Panel (Reorder Steps 1 -> 2 -> 3 -> 4) */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/80 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-black text-slate-800">
                  ترتيب التنفيذ المختار ({pipelineSteps.length} {pipelineSteps.length === 1 ? "مرحلة" : "مراحل"}):
                </span>
                {pipelineSteps.length > 1 && (
                  <span className="text-[10px] font-bold text-slate-500">
                    استخدم الأسهم لتغيير الترتيب
                  </span>
                )}
              </div>

              {pipelineSteps.length === 0 ? (
                <p className="text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-2">
                  لم يتم تفعيل أي مرحلة بعد — اضغط على الأزرار بالأعلى لاختيار المراحل المطلوبة.
                </p>
              ) : (
                <div className="space-y-1.5">
                  {pipelineSteps.map((stepId, idx) => {
                    const meta = PIPELINE_STEP_META[stepId];
                    return (
                      <div
                        key={stepId}
                        className="flex items-center justify-between gap-2 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="w-5 h-5 rounded-md bg-slate-900 text-white text-[11px] font-mono font-black flex items-center justify-center shrink-0">
                            {idx + 1}
                          </span>
                          <span className="text-xs font-extrabold text-slate-900 truncate">
                            {meta.label}
                          </span>
                          <span
                            className={`text-[10px] font-black px-1.5 py-0.5 rounded border whitespace-nowrap ${meta.badgeClass}`}
                          >
                            {meta.engine === "artguru" ? "Artguru" : "OpenAI"}
                          </span>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            disabled={isProcessing || idx === 0}
                            onClick={() => handleMovePipelineStep(idx, -1)}
                            title="تقديم هذه الخطوة للأول"
                            className="p-1 rounded-md bg-slate-100 hover:bg-slate-200 disabled:opacity-35 text-slate-800 cursor-pointer disabled:cursor-not-allowed transition-colors"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isProcessing || idx === pipelineSteps.length - 1}
                            onClick={() => handleMovePipelineStep(idx, 1)}
                            title="تأخير هذه الخطوة للخطوة التالية"
                            className="p-1 rounded-md bg-slate-100 hover:bg-slate-200 disabled:opacity-35 text-slate-800 cursor-pointer disabled:cursor-not-allowed transition-colors"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isProcessing}
                            onClick={() => handleTogglePipelineStep(stepId)}
                            title="إلغاء هذه المرحلة"
                            className="p-1 rounded-md text-rose-500 hover:bg-rose-50 hover:text-rose-700 cursor-pointer disabled:opacity-40 transition-colors"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {pipelineSteps.some((step, idx) => {
                const next = pipelineSteps[idx + 1];
                return (
                  next &&
                  PIPELINE_STEP_META[step].engine === "openai" &&
                  PIPELINE_STEP_META[next].engine === "openai"
                );
              }) && (
                <p className="text-[10.5px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-1">
                  سيتم دمج خطوتي OpenAI المتجاورتين في طلب واحد تلقائياً لتوفير الاستهلاك.
                </p>
              )}
            </div>

            {/* Always-Visible Free Details Input Box */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="openai-free-details"
                  className="block text-xs font-extrabold text-slate-800"
                >
                  تفاصيل إضافية مطلوبة في الصورة (اختياري):
                </label>
                {customDetails.trim() && (
                  <button
                    type="button"
                    onClick={() => setCustomDetails("")}
                    className="text-[10px] font-bold text-rose-600 hover:underline cursor-pointer"
                  >
                    مسح
                  </button>
                )}
              </div>
              <textarea
                id="openai-free-details"
                rows={3}
                disabled={isProcessing}
                value={customDetails}
                onChange={(e) => setCustomDetails(e.target.value)}
                placeholder="اكتب هنا أي تفاصيل تريدها في الصورة بحرية (مثال: بدلة كحلي بكرافتة، تعديل الإضاءة، إزالة لمعة النظارة، قميص أبيض...)"
                className="w-full bg-slate-50 border border-slate-300 focus:border-slate-900 focus:bg-white rounded-xl px-3 py-2 text-xs font-bold text-slate-900 placeholder-slate-400 outline-none resize-y disabled:opacity-60"
              />
              {(customDetails.trim() ||
                suitStyle !== "keep_original" ||
                straightenHead ||
                (changeHijabColor && hijabColor.trim())) &&
                !pipelineSteps.includes("openai_all") &&
                !pipelineSteps.includes("openai_enhance") &&
                !pipelineSteps.includes("openai_bg") && (
                  <p className="text-[10.5px] font-bold text-indigo-800 bg-indigo-50 border border-indigo-200 rounded-lg px-2.5 py-1">
                    ستُنفّذ التفاصيل الإضافية / الملابس / اعتدال الرأس أو لون الطرحة تلقائياً عبر OpenAI ضمن الترتيب (أو فعّل زر OpenAI للتحكم في موضعها).
                  </p>
                )}
            </div>

            {/* Quick Suit & Adjustments Presets (Optional) */}
            <div className="space-y-2">
              <span className="block text-[11px] font-bold text-slate-600">
                اختيار سريع للملابس وتعديلات سريعة (اختياري):
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {SUIT_OPTIONS.map((opt) => {
                  const selected = suitStyle === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      disabled={isProcessing}
                      onClick={() => setSuitStyle(opt.value)}
                      className={`px-2.5 py-2 rounded-xl border text-right transition-all cursor-pointer disabled:opacity-60 ${
                        selected
                          ? "bg-slate-900 text-white border-slate-900 shadow-xs"
                          : "bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200"
                      }`}
                    >
                      <span className="block text-[11px] font-black">{opt.label}</span>
                    </button>
                  );
                })}

                {/* Optional Straighten Head Posture Toggle */}
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => setStraightenHead((v) => !v)}
                  className={`px-2.5 py-2 rounded-xl border text-right transition-all cursor-pointer disabled:opacity-60 flex items-center justify-between gap-1.5 ${
                    straightenHead
                      ? "bg-indigo-700 text-white border-indigo-700 shadow-xs"
                      : "bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200"
                  }`}
                  title="تصحيح ميل الرأس لتصبح مستقيمة ومواجهة للكاميرا"
                >
                  <div className="min-w-0">
                    <span className="block text-[11px] font-black truncate">اعتدال وضعية الرأس</span>
                    <span className={`block text-[9.5px] font-semibold truncate ${straightenHead ? "text-indigo-100" : "text-slate-500"}`}>
                      تعديل ميل الرأس بشكل مستقيم
                    </span>
                  </div>
                  <span className={`text-[10px] font-black px-1.5 py-0.5 rounded shrink-0 ${straightenHead ? "bg-white/20 text-white" : "bg-slate-200 text-slate-600"}`}>
                    {straightenHead ? "مفعّل" : "اختياري"}
                  </span>
                </button>

                {/* Optional Women's Hijab Color Change Toggle */}
                <button
                  type="button"
                  disabled={isProcessing}
                  onClick={() => setChangeHijabColor((v) => !v)}
                  className={`px-2.5 py-2 rounded-xl border text-right transition-all cursor-pointer disabled:opacity-60 flex items-center justify-between gap-1.5 ${
                    changeHijabColor
                      ? "bg-rose-700 text-white border-rose-700 shadow-xs"
                      : "bg-slate-50 hover:bg-slate-100 text-slate-800 border-slate-200"
                  }`}
                  title="تغيير لون الطرحة للسيدات مع الحفاظ على نفس لفة الطرحة والملامح"
                >
                  <div className="min-w-0">
                    <span className="block text-[11px] font-black truncate">تغيير لون الطرحة (سيدات)</span>
                    <span className={`block text-[9.5px] font-semibold truncate ${changeHijabColor ? "text-rose-100" : "text-slate-500"}`}>
                      {changeHijabColor && hijabColor.trim() ? `اللون المختار: ${hijabColor.trim()}` : "اختيار لون طرحة جديد"}
                    </span>
                  </div>
                  <span className={`text-[10px] font-black px-1.5 py-0.5 rounded shrink-0 ${changeHijabColor ? "bg-white/20 text-white" : "bg-slate-200 text-slate-600"}`}>
                    {changeHijabColor ? "مفعّل" : "اختياري"}
                  </span>
                </button>
              </div>

              {/* Hijab Color Picker Panel (shown when changeHijabColor is toggled on) */}
              {changeHijabColor && (
                <div className="p-2.5 rounded-xl bg-rose-50/70 border border-rose-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-extrabold text-rose-950">
                      اختر لون الطرحة المطلوب:
                    </span>
                    <button
                      type="button"
                      disabled={isProcessing}
                      onClick={() => setChangeHijabColor(false)}
                      className="text-[10px] font-bold text-rose-700 hover:underline cursor-pointer"
                    >
                      إلغاء
                    </button>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {HIJAB_COLOR_PRESETS.map((preset) => {
                      const isPicked = hijabColor.trim() === preset.label;
                      return (
                        <button
                          key={preset.label}
                          type="button"
                          disabled={isProcessing}
                          onClick={() => setHijabColor(preset.label)}
                          className={`px-2 py-1 rounded-lg border text-[11px] font-bold flex items-center gap-1.5 transition-all cursor-pointer ${
                            isPicked
                              ? "bg-rose-700 text-white border-rose-700 shadow-2xs"
                              : "bg-white hover:bg-rose-50 text-slate-800 border-rose-200"
                          }`}
                        >
                          <span
                            className="w-3 h-3 rounded-full border border-white/80 shadow-2xs shrink-0"
                            style={{ backgroundColor: preset.swatch }}
                          />
                          <span>{preset.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <input
                    type="text"
                    disabled={isProcessing}
                    value={hijabColor}
                    onChange={(e) => setHijabColor(e.target.value)}
                    placeholder="أو اكتب لون طرحة مخصص (مثال: أوف وايت، أزرق سماوي، موف...)"
                    className="w-full bg-white border border-rose-200 focus:border-rose-600 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-900 placeholder-slate-400 outline-none"
                  />
                </div>
              )}
            </div>

            <label className="flex items-center gap-2.5 p-2.5 rounded-xl border border-slate-200 hover:bg-slate-50 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={centerFraming}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setCenterFraming(checked);
                  setIsCroppedTo4x6(false);
                  if (checked && originalImage) {
                    void runFaceDetectionForSource(originalImage);
                  }
                }}
                className="w-4 h-4 accent-slate-900 rounded cursor-pointer"
              />
              <span className="text-xs font-bold text-slate-900">
                توسيط تلقائي بالذكاء الاصطناعي (اختياري — مُعطَّل افتراضياً للتحميل الفوري والتوسيط اليدوي)
              </span>
            </label>
          </div>

          {/* Mandatory Name Reminder when "إظهار الاسم" is checked and name is empty */}
          {originalImage && isPhotoNameMissing && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs font-extrabold text-amber-950 flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                خيار «إظهار الاسم» نشط — يرجى كتابة اسم العميل بالأعلى قبل معالجة أو طباعة الصورة.
              </span>
            </div>
          )}

          {/* Mandatory 4x6 Crop Confirmation Reminder before enabling AI enhancement */}
          {originalImage && !isCroppedTo4x6 && !isProcessing && !isDetectingFace && (
            <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs font-extrabold text-amber-950 flex items-center gap-2">
              <Crop className="w-4 h-4 text-amber-700 shrink-0" />
              <span>
                يرجى ضبط الصورة داخل إطار 4×6 ثم الضغط على «اقتصاص وتأكيد مقاس 4×6 قبل التحسين» لتنشيط زر التنفيذ.
              </span>
            </div>
          )}

          {/* Primary Pipeline Execution Action */}
          <button
            type="button"
            disabled={
              !originalImage ||
              !isCroppedTo4x6 ||
              isProcessing ||
              isDetectingFace ||
              (pipelineSteps.length === 0 &&
                !customDetails.trim() &&
                suitStyle === "keep_original" &&
                !straightenHead &&
                !(changeHijabColor && hijabColor.trim()))
            }
            onClick={() => void handleProcessPhoto()}
            className="w-full py-3.5 px-5 bg-slate-950 hover:bg-slate-800 disabled:bg-slate-300 disabled:text-slate-600 disabled:cursor-not-allowed text-white rounded-xl text-sm font-black flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer"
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
            ) : originalImage && !isCroppedTo4x6 ? (
              <>
                <Crop className="w-5 h-5 shrink-0" />
                <span className="truncate">يلزم تأكيد اقتصاص مقاس 4×6 أولاً لتنشيط التنفيذ</span>
              </>
            ) : (
              <>
                <Sparkles className="w-5 h-5 text-amber-400 shrink-0" />
                <span className="truncate">
                  {pipelineSteps.length > 0
                    ? `تنفيذ: ${pipelineSteps.map((s) => PIPELINE_STEP_META[s].shortLabel).join(" ← ")}`
                    : "تنفيذ التفاصيل المطلوبة عبر OpenAI"}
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
                <div className="relative w-full max-w-sm aspect-[9/11] rounded-2xl overflow-hidden bg-black border-2 border-slate-900 shadow-lg">
                  <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />
                  <div className="absolute inset-0 pointer-events-none flex flex-col items-center justify-center">
                    <div className="w-[50%] h-[56%] -mt-2 rounded-full border-2 border-dashed border-emerald-400/90" />
                    <div className="w-[90%] h-[20%] mt-2 rounded-t-full border-t-2 border-x-2 border-dashed border-white/60" />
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
                  <span>دعم اللصق السريع (Ctrl + V) — يدعم دقة 2K وطباعة 600 DPI</span>
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                {/* View Mode + Transparent Head Guide Toggle Bar */}
                <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {finishedPortrait && !isProcessing && (
                      <>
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
                      </>
                    )}

                    <button
                      type="button"
                      onClick={() => setShowHeadGuide((v) => !v)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 cursor-pointer transition-colors border ${
                        showHeadGuide
                          ? "bg-emerald-600 text-white border-emerald-600 shadow-2xs"
                          : "bg-white text-slate-700 border-slate-300 hover:bg-slate-100"
                      }`}
                    >
                      <ScanFace className="w-3.5 h-3.5" />
                      <span>{showHeadGuide ? "الإطار الإرشادي: ظاهر" : "إظهار الإطار الإرشادي"}</span>
                    </button>

                    {composedCardImage && !isProcessing && (
                      <button
                        type="button"
                        onClick={() => openCustomerFullscreenPreview("card")}
                        className="px-2.5 py-1.5 rounded-lg text-xs font-extrabold border border-slate-900 bg-slate-900 hover:bg-slate-800 text-white flex items-center gap-1.5 transition-colors cursor-pointer shadow-2xs"
                        title="عرض النتيجة النهائية بحجم كبير للعميل على الشاشة"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                        <span>عرض كبير للعميل</span>
                      </button>
                    )}
                  </div>

                  {lastUsedProvider ? (
                    <span className="text-[11px] font-mono font-bold text-slate-600">
                      {lastUsedModel || (lastUsedProvider === "artguru" ? "Artguru" : "OpenAI")} · 4.5×6.5 سم
                    </span>
                  ) : (
                    <span className="text-[11px] font-bold text-emerald-800">
                      دليل مقاس الرأس لجواز السفر المصري (للمعاينة فقط — لا يُطبع)
                    </span>
                  )}
                </div>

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
                      {/* Transparent Egyptian Passport Head Placement Guide */}
                      {showHeadGuide && <PassportHeadGuideOverlay />}
                      {/* Divider Line */}
                      <div
                        className="absolute top-0 bottom-0 w-0.5 bg-white shadow-[0_0_8px_rgba(0,0,0,0.65)] pointer-events-none z-20"
                        style={{ left: `${compareSplit}%` }}
                      >
                        <div className="w-8 h-8 -ml-4 top-1/2 -translate-y-1/2 absolute rounded-full bg-slate-950 text-white border-2 border-white flex items-center justify-center shadow-md">
                          <SplitSquareHorizontal className="w-4 h-4" />
                        </div>
                      </div>
                      {/* Labels */}
                      <span className="absolute top-2.5 left-2.5 bg-slate-950/75 text-white text-[11px] font-bold px-2.5 py-1 rounded-lg pointer-events-none z-20">
                        الأصل (قبل)
                      </span>
                      <span className="absolute top-2.5 right-2.5 bg-emerald-600/90 text-white text-[11px] font-bold px-2.5 py-1 rounded-lg pointer-events-none z-20">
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
                        className="absolute inset-0 w-full h-full opacity-0 cursor-ew-resize z-30"
                      />
                    </div>
                    <p className="text-[11px] text-center text-slate-500 font-bold">
                      اسحب يميناً أو يساراً فوق الصورة للتحقق من ثبات الملامح وصقل البشرة والتفاصيل
                    </p>
                  </div>
                ) : (
                  /* SIDE BY SIDE VIEW */
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-start">
                    {/* Original Pre-Framed 4x6 Portrait (Cropped strictly to 4x6 before OpenAI / Artguru) */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-2 text-xs font-bold text-slate-700">
                        <span className="flex items-center gap-1.5">
                          <span>إطار القص (مقاس 4×6 سم)</span>
                          {isCroppedTo4x6 && (
                            <span className="px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-300 text-[10px] font-black">
                              تم القص 4×6 ✓
                            </span>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowAlignControls((v) => !v)}
                          className="text-[11px] font-bold text-indigo-700 hover:text-indigo-900 flex items-center gap-1 cursor-pointer"
                        >
                          <SlidersHorizontal className="w-3.5 h-3.5" />
                          <span>{showAlignControls ? "إخفاء الإطار" : "ضبط التمركز"}</span>
                        </button>
                      </div>

                      <div
                        onPointerDown={(e) => {
                          if (isProcessing || isDetectingFace) return;
                          const rect = e.currentTarget.getBoundingClientRect();
                          e.currentTarget.setPointerCapture(e.pointerId);
                          cropDragRef.current = {
                            startX: e.clientX,
                            startY: e.clientY,
                            origOffsetX: alignOffsetX,
                            origOffsetY: alignOffsetY,
                            boxW: rect.width || 290,
                            boxH: rect.height || 435,
                          };
                        }}
                        onPointerMove={(e) => {
                          if (!cropDragRef.current) return;
                          const drag = cropDragRef.current;
                          const movedPx = Math.hypot(e.clientX - drag.startX, e.clientY - drag.startY);
                          if (movedPx < 3) return;
                          const dxFrac = (e.clientX - drag.startX) / drag.boxW;
                          const dyFrac = (e.clientY - drag.startY) / drag.boxH;
                          setAlignOffsetX(
                            Math.max(-0.8, Math.min(0.8, Number((drag.origOffsetX + dxFrac).toFixed(3))))
                          );
                          setAlignOffsetY(
                            Math.max(-0.8, Math.min(0.8, Number((drag.origOffsetY + dyFrac).toFixed(3))))
                          );
                          setIsCroppedTo4x6(false);
                        }}
                        onPointerUp={() => {
                          cropDragRef.current = null;
                        }}
                        onPointerCancel={() => {
                          cropDragRef.current = null;
                        }}
                        title="اسحب الصورة بالماوس أو الإصبع لضبط تمركز الوجه داخل مقاس 4×6"
                        className="aspect-[2/3] w-full max-w-[290px] mx-auto bg-slate-100 border-2 border-indigo-300 rounded-xl overflow-hidden flex items-center justify-center relative select-none touch-none cursor-grab active:cursor-grabbing"
                      >
                        <img
                          src={alignedHighRes || originalImage}
                          alt="الصورة المقتصة 4×6"
                          draggable={false}
                          className="w-full h-full object-cover bg-white pointer-events-none"
                        />
                        {showHeadGuide && !isDetectingFace && <PassportHeadGuideOverlay hasBottomNameStrip />}
                        {isDetectingFace && (
                          <div className="absolute inset-0 bg-slate-950/45 flex flex-col items-center justify-center text-white gap-2 z-20">
                            <RefreshCw className="w-7 h-7 animate-spin" />
                            <span className="text-xs font-bold">جاري توسيط الوجه تلقائياً...</span>
                          </div>
                        )}
                        <span className="absolute bottom-1.5 right-1.5 z-20 px-2 py-0.5 rounded bg-slate-950/75 text-white text-[10px] font-bold pointer-events-none">
                          مقاس 4×6 (اسحب للتوسيط)
                        </span>
                      </div>

                      {showAlignControls && (
                        <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-2.5 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <span className="font-black text-slate-800">ضبط واقتصاص مقاس 4×6 قبل التحسين</span>
                            <div className="flex items-center gap-2">
                              {originalImage && (
                                <button
                                  type="button"
                                  disabled={isDetectingFace || isProcessing}
                                  onClick={() => {
                                    setCenterFraming(true);
                                    setIsCroppedTo4x6(false);
                                    void runFaceDetectionForSource(originalImage);
                                  }}
                                  className="px-2 py-0.5 rounded-md bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-[10.5px] font-bold text-emerald-800 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                                  title="تشغيل التوسيط التلقائي بالذكاء الاصطناعي عند الحاجة فقط"
                                >
                                  <ScanFace className="w-3 h-3" />
                                  <span>توسيط تلقائي</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  setCenterFraming(false);
                                  setAlignZoom(1.0);
                                  setAlignOffsetX(0);
                                  setAlignOffsetY(0);
                                  setIsCroppedTo4x6(false);
                                }}
                                className="text-[11px] font-bold text-indigo-700 hover:underline cursor-pointer"
                              >
                                إعادة ضبط
                              </button>
                            </div>
                          </div>

                          {/* Head Size / Zoom Controls (50% .. 300%) */}
                          <div className="space-y-1.5">
                            <div className="flex justify-between text-[11px] font-bold text-slate-700">
                              <span>تقريب واقتصاص الصورة (50% – 300%)</span>
                              <span className="font-mono text-slate-900">{Math.round(alignZoom * 100)}%</span>
                            </div>
                            <input
                              type="range"
                              min={0.5}
                              max={3.0}
                              step={0.02}
                              value={alignZoom}
                              onChange={(e) => {
                                setAlignZoom(Number(e.target.value));
                                setIsCroppedTo4x6(false);
                              }}
                              className="w-full accent-indigo-600 cursor-pointer"
                            />
                            <div dir="ltr" className="grid grid-cols-3 gap-1.5 items-center">
                              <button
                                type="button"
                                disabled={alignZoom <= 0.5}
                                onClick={() => {
                                  setAlignZoom((v) => Math.max(0.5, Number((v - 0.05).toFixed(2))));
                                  setIsCroppedTo4x6(false);
                                }}
                                className="py-1.5 px-2 bg-white hover:bg-slate-100 active:scale-95 disabled:opacity-40 border border-slate-300 rounded-lg text-[11px] font-black text-slate-900 flex items-center justify-center gap-1 cursor-pointer transition-all"
                                title="تصغير حجم الرأس"
                              >
                                <ChevronLeft className="w-4 h-4 shrink-0" />
                                <span>تصغير</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setAlignZoom(1.0);
                                  setIsCroppedTo4x6(false);
                                }}
                                title="اضغط للرجوع إلى 100%"
                                className="py-1.5 px-2 bg-slate-900 text-white rounded-lg text-xs font-mono font-black text-center cursor-pointer hover:bg-slate-800"
                              >
                                {Math.round(alignZoom * 100)}%
                              </button>
                              <button
                                type="button"
                                disabled={alignZoom >= 3.0}
                                onClick={() => {
                                  setAlignZoom((v) => Math.min(3.0, Number((v + 0.05).toFixed(2))));
                                  setIsCroppedTo4x6(false);
                                }}
                                className="py-1.5 px-2 bg-white hover:bg-slate-100 active:scale-95 disabled:opacity-40 border border-slate-300 rounded-lg text-[11px] font-black text-slate-900 flex items-center justify-center gap-1 cursor-pointer transition-all"
                                title="تكبير حجم الرأس"
                              >
                                <span>تكبير</span>
                                <ChevronRight className="w-4 h-4 shrink-0" />
                              </button>
                            </div>
                          </div>

                          <div className="grid grid-cols-2 gap-2">
                            {/* Horizontal Shift Left/Right Arrows */}
                            <div className="space-y-1">
                              <div className="flex justify-between text-[11px] font-bold text-slate-600">
                                <span>تحريك يمين / يسار</span>
                                <span className="font-mono">{Math.round(alignOffsetX * 100)}</span>
                              </div>
                              <div dir="ltr" className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={alignOffsetX <= -0.8}
                                  onClick={() => {
                                    setAlignOffsetX((v) => Math.max(-0.8, Number((v - 0.03).toFixed(2))));
                                    setIsCroppedTo4x6(false);
                                  }}
                                  className="flex-1 py-1.5 bg-white hover:bg-slate-100 active:scale-95 disabled:opacity-40 border border-slate-300 rounded-lg text-slate-900 flex items-center justify-center cursor-pointer"
                                  title="تحريك لليسار"
                                >
                                  <ChevronLeft className="w-4 h-4" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setAlignOffsetX(0);
                                    setIsCroppedTo4x6(false);
                                  }}
                                  className="px-2 py-1.5 bg-slate-200 hover:bg-slate-300 rounded-lg text-[10px] font-mono font-bold text-slate-800 cursor-pointer"
                                  title="توسيط"
                                >
                                  0
                                </button>
                                <button
                                  type="button"
                                  disabled={alignOffsetX >= 0.8}
                                  onClick={() => {
                                    setAlignOffsetX((v) => Math.min(0.8, Number((v + 0.03).toFixed(2))));
                                    setIsCroppedTo4x6(false);
                                  }}
                                  className="flex-1 py-1.5 bg-white hover:bg-slate-100 active:scale-95 disabled:opacity-40 border border-slate-300 rounded-lg text-slate-900 flex items-center justify-center cursor-pointer"
                                  title="تحريك لليمين"
                                >
                                  <ChevronRight className="w-4 h-4" />
                                </button>
                              </div>
                            </div>

                            {/* Vertical Shift Up/Down Arrows */}
                            <div className="space-y-1">
                              <div className="flex justify-between text-[11px] font-bold text-slate-600">
                                <span>أعلى / أسفل</span>
                                <span className="font-mono">{Math.round(alignOffsetY * 100)}</span>
                              </div>
                              <div dir="ltr" className="flex items-center gap-1">
                                <button
                                  type="button"
                                  disabled={alignOffsetY <= -0.8}
                                  onClick={() => {
                                    setAlignOffsetY((v) => Math.max(-0.8, Number((v - 0.03).toFixed(2))));
                                    setIsCroppedTo4x6(false);
                                  }}
                                  className="flex-1 py-1.5 bg-white hover:bg-slate-100 active:scale-95 disabled:opacity-40 border border-slate-300 rounded-lg text-[10px] font-bold text-slate-900 flex items-center justify-center gap-0.5 cursor-pointer"
                                  title="رفع الرأس للأعلى"
                                >
                                  <ChevronLeft className="w-3.5 h-3.5" />
                                  <span>أعلى</span>
                                </button>
                                <button
                                  type="button"
                                  disabled={alignOffsetY >= 0.8}
                                  onClick={() => {
                                    setAlignOffsetY((v) => Math.min(0.8, Number((v + 0.03).toFixed(2))));
                                    setIsCroppedTo4x6(false);
                                  }}
                                  className="flex-1 py-1.5 bg-white hover:bg-slate-100 active:scale-95 disabled:opacity-40 border border-slate-300 rounded-lg text-[10px] font-bold text-slate-900 flex items-center justify-center gap-0.5 cursor-pointer"
                                  title="إنزال الرأس للأسفل"
                                >
                                  <span>أسفل</span>
                                  <ChevronRight className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        </div>
                      )}

                      {/* Explicit 4x6 Crop Confirmation Button (Always visible — disables after success until photo is moved) */}
                      <div className="space-y-1.5">
                        <button
                          type="button"
                          disabled={!originalImage || isProcessing || isDetectingFace || isCroppedTo4x6}
                          onClick={() => void handleCommit4x6Crop()}
                          className={`w-full py-2.5 px-3 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition-all shadow-sm ${
                            isCroppedTo4x6
                              ? "bg-emerald-50 text-emerald-800 border-2 border-emerald-400 cursor-not-allowed opacity-90"
                              : "bg-indigo-600 hover:bg-indigo-700 text-white ring-2 ring-amber-400 ring-offset-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                          }`}
                        >
                          {isCroppedTo4x6 ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                          ) : (
                            <Crop className="w-4 h-4 shrink-0" />
                          )}
                          <span>
                            {isCroppedTo4x6
                              ? "تم تأكيد الاقتصاص لمقاس 4×6 بنجاح ✓"
                              : "اقتصاص وتأكيد مقاس 4×6 قبل التحسين"}
                          </span>
                        </button>
                        <p className="text-[10.5px] font-bold text-slate-500 text-center">
                          {isCroppedTo4x6
                            ? "تم تنفيذ الاقتصاص بنجاح — الزر معطّل لمنع التكرار، ويعود للتنشيط تلقائياً عند تحريك أو تقريب الصورة."
                            : "اضغط لتأكيد الاقتصاص بمقاس 4×6 أولاً حتى يتم تنشيط زر التنفيذ والتحسين."}
                        </p>
                      </div>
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
                          <div
                            role="button"
                            tabIndex={0}
                            onClick={() => openCustomerFullscreenPreview("card")}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                openCustomerFullscreenPreview("card");
                              }
                            }}
                            title="اضغط لعرض الصورة بحجم كبير للعميل على الشاشة"
                            className="w-full h-full relative group cursor-zoom-in"
                          >
                            <img
                              src={composedCardImage}
                              alt="الصورة الشخصية الجاهزة فائقة الدقة"
                              className="w-full h-full object-contain bg-white"
                            />
                            {showHeadGuide && (
                              <PassportHeadGuideOverlay
                                hasBottomNameStrip={Boolean((showNameBelow && twoWordCaption.trim()) || showLogoBelow)}
                              />
                            )}
                            <span className="absolute bottom-2 left-2 z-20 px-2.5 py-1 rounded-lg bg-slate-950/80 group-hover:bg-slate-950 text-white text-[11px] font-extrabold flex items-center gap-1 shadow-md transition-all">
                              <Maximize2 className="w-3.5 h-3.5" />
                              <span>تكبير للعميل</span>
                            </span>
                          </div>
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

                {/* MANUAL HAND FINISHING (SKIN BRIGHTNESS & FRESHNESS BY HAND!) */}
                {aiRawImage && !isProcessing && (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <SlidersHorizontal className="w-4 h-4 text-slate-900" />
                        <h4 className="text-xs sm:text-sm font-black text-slate-900">
                          تفتيح البشرة والنضارة باليد (تحديث فوري لحظي)
                        </h4>
                      </div>
                      <button
                        type="button"
                        onClick={handleResetStudioFinish}
                        className="text-[11px] font-bold text-indigo-700 hover:underline cursor-pointer"
                      >
                        تصفير التعديلات اليدوية
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 text-xs">
                      {/* Instant Egyptian Passport Head Size (up to 150%), Top Headroom & Left/Right Arrow Steppers */}
                      <div className="sm:col-span-2 bg-white border border-emerald-200 rounded-xl p-3 grid grid-cols-1 sm:grid-cols-3 gap-3">
                        {/* Head Size in Final Result (70% .. 150%) */}
                        <div className="space-y-1.5">
                          <div className="flex justify-between text-[11px] font-extrabold text-emerald-950">
                            <span>حجم الرأس (حتى 150%)</span>
                            <span className="font-mono">{Math.round(portraitScale * 100)}%</span>
                          </div>
                          <div dir="ltr" className="grid grid-cols-3 gap-1 items-center">
                            <button
                              type="button"
                              disabled={portraitScale <= 0.70}
                              onClick={() => setPortraitScale((v) => Math.max(0.70, Number((v - 0.02).toFixed(2))))}
                              className="py-2 px-1.5 bg-emerald-50 hover:bg-emerald-100 active:scale-95 disabled:opacity-40 border border-emerald-300 rounded-lg text-[11px] font-black text-emerald-950 flex items-center justify-center gap-0.5 cursor-pointer transition-all"
                              title="تصغير حجم الرأس"
                            >
                              <ChevronLeft className="w-4 h-4 shrink-0" />
                              <span>تصغير</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setPortraitScale(1.0)}
                              title="اضغط للرجوع إلى 100%"
                              className="py-2 px-1 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-mono font-black text-center cursor-pointer"
                            >
                              {Math.round(portraitScale * 100)}%
                            </button>
                            <button
                              type="button"
                              disabled={portraitScale >= 1.50}
                              onClick={() => setPortraitScale((v) => Math.min(1.50, Number((v + 0.02).toFixed(2))))}
                              className="py-2 px-1.5 bg-emerald-50 hover:bg-emerald-100 active:scale-95 disabled:opacity-40 border border-emerald-300 rounded-lg text-[11px] font-black text-emerald-950 flex items-center justify-center gap-0.5 cursor-pointer transition-all"
                              title="تكبير حجم الرأس"
                            >
                              <span>تكبير</span>
                              <ChevronRight className="w-4 h-4 shrink-0" />
                            </button>
                          </div>
                        </div>

                        {/* Top White Headroom / Net Person Height Stepper (Default: 4.5 cm net from bottom to top of head) */}
                        <div className="space-y-1.5">
                          <div className="flex justify-between text-[11px] font-extrabold text-emerald-950">
                            <span>صافي من الأسفل لأعلى الرأس</span>
                            <span className="font-mono">{(((100 - topMarginPct) / 100) * 5.5).toFixed(1)} سم</span>
                          </div>
                          <div dir="ltr" className="grid grid-cols-3 gap-1 items-center">
                            <button
                              type="button"
                              disabled={topMarginPct <= 1}
                              onClick={() => setTopMarginPct((v) => Math.max(1, Number((v - 0.9).toFixed(1))))}
                              className="py-2 px-1.5 bg-emerald-50 hover:bg-emerald-100 active:scale-95 disabled:opacity-40 border border-emerald-300 rounded-lg text-[11px] font-black text-emerald-950 flex items-center justify-center gap-0.5 cursor-pointer transition-all"
                              title="رفع الرأس للأعلى (زيادة الارتفاع الصافي)"
                            >
                              <ChevronLeft className="w-4 h-4 shrink-0" />
                              <span>أعلى</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setTopMarginPct(DEFAULT_TOP_MARGIN_PCT)}
                              title="اضغط للرجوع إلى صافي 5.0 سم القياسي"
                              className="py-2 px-1 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-[11px] font-mono font-black text-center cursor-pointer"
                            >
                              {(((100 - topMarginPct) / 100) * 5.5).toFixed(1)}
                            </button>
                            <button
                              type="button"
                              disabled={topMarginPct >= 28}
                              onClick={() => setTopMarginPct((v) => Math.min(28, Number((v + 0.9).toFixed(1))))}
                              className="py-2 px-1.5 bg-emerald-50 hover:bg-emerald-100 active:scale-95 disabled:opacity-40 border border-emerald-300 rounded-lg text-[11px] font-black text-emerald-950 flex items-center justify-center gap-0.5 cursor-pointer transition-all"
                              title="إنزال الرأس للأسفل (تقليل الارتفاع الصافي)"
                            >
                              <span>أسفل</span>
                              <ChevronRight className="w-4 h-4 shrink-0" />
                            </button>
                          </div>
                        </div>

                        {/* Horizontal Shift Left/Right Stepper */}
                        <div className="space-y-1.5">
                          <div className="flex justify-between text-[11px] font-extrabold text-emerald-950">
                            <span>تحريك يمين / يسار</span>
                            <span className="font-mono">{portraitOffsetX > 0 ? `+${portraitOffsetX}` : portraitOffsetX}</span>
                          </div>
                          <div dir="ltr" className="grid grid-cols-3 gap-1 items-center">
                            <button
                              type="button"
                              disabled={portraitOffsetX <= -180}
                              onClick={() => setPortraitOffsetX((v) => Math.max(-180, v - 18))}
                              className="py-2 px-1.5 bg-emerald-50 hover:bg-emerald-100 active:scale-95 disabled:opacity-40 border border-emerald-300 rounded-lg text-[11px] font-black text-emerald-950 flex items-center justify-center gap-0.5 cursor-pointer transition-all"
                              title="تحريك لليسار"
                            >
                              <ChevronLeft className="w-4 h-4 shrink-0" />
                              <span>يسار</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setPortraitOffsetX(0)}
                              title="اضغط للتوسيط"
                              className="py-2 px-1 bg-slate-900 hover:bg-slate-800 text-white rounded-lg text-xs font-mono font-black text-center cursor-pointer"
                            >
                              {portraitOffsetX === 0 ? "وسط" : portraitOffsetX}
                            </button>
                            <button
                              type="button"
                              disabled={portraitOffsetX >= 180}
                              onClick={() => setPortraitOffsetX((v) => Math.min(180, v + 18))}
                              className="py-2 px-1.5 bg-emerald-50 hover:bg-emerald-100 active:scale-95 disabled:opacity-40 border border-emerald-300 rounded-lg text-[11px] font-black text-emerald-950 flex items-center justify-center gap-0.5 cursor-pointer transition-all"
                              title="تحريك لليمين"
                            >
                              <span>يمين</span>
                              <ChevronRight className="w-4 h-4 shrink-0" />
                            </button>
                          </div>
                        </div>
                      </div>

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
                          <span>تفتيح الإضاءة (Exposure)</span>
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

                      <div className="space-y-1 sm:col-span-2 pt-1 border-t border-slate-200/80">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold text-slate-700">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-emerald-900 font-extrabold">
                            <input
                              type="checkbox"
                              checked={naturalColorMatch}
                              onChange={(e) => setNaturalColorMatch(e.target.checked)}
                              className="w-3.5 h-3.5 accent-emerald-700 rounded cursor-pointer"
                            />
                            <span>تثبيت الألوان الطبيعية من الصورة الأصلية تلقائياً (منع المبالغة في الألوان)</span>
                          </label>
                          <span className="font-mono text-slate-700">
                            تشبّع الألوان: {saturation > 0 ? `+${saturation}%` : `${saturation}%`}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={-45}
                          max={20}
                          step={2}
                          value={saturation}
                          onChange={(e) => setSaturation(Number(e.target.value))}
                          className="w-full accent-emerald-700"
                        />
                      </div>
                    </div>

                    {/* Optional Smooth Original Facial Likeness Anchor */}
                    <div className="pt-2.5 border-t border-slate-200 space-y-2">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[11px] font-black text-slate-800">
                          دمج الوجه الأصلي يدوياً (اختياري):{" "}
                          <span className="font-mono text-emerald-700">{faceBlendStrength}%</span>
                        </span>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {[
                            { val: 0, label: "0% بدون دمج" },
                            { val: 25, label: "25%" },
                            { val: 60, label: "60%" },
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

                {/* STAGE 3: EXPORT & PRINT ACTION STRIP (Unchanged Printing Workflow) */}
                {composedCardImage && !isProcessing && (
                  <div className="border-t border-slate-200 pt-4 space-y-2.5">
                    <div className="text-xs font-black text-slate-800">
                      التحميل والإرسال (4.5×6.5 سم · صافي الشخص 4.5×5.5 سم)
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => openCustomerFullscreenPreview("card")}
                        className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shadow-xs"
                      >
                        <Maximize2 className="w-4 h-4" />
                        <span>عرض كبير للعميل (ملء الشاشة)</span>
                      </button>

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
                        onClick={() => void handleDownloadSheet("10x15_4")}
                        className="px-3.5 py-2.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-800 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>تحميل كارت 4 صور (بعلامات القص)</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setShowMojeebPanel((v) => !v);
                          setMojeebResult(null);
                        }}
                        className={`px-4 py-2.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 cursor-pointer shadow-xs transition-colors ${
                          showMojeebPanel
                            ? "bg-green-700 text-white"
                            : "bg-green-600 hover:bg-green-700 text-white"
                        }`}
                      >
                        <MessageCircle className="w-4 h-4" />
                        <span>إرسال الصورة عبر واتساب (مجيب)</span>
                      </button>
                    </div>

                    {/* Inline Mojeeb WhatsApp Photo Dispatch Panel (Free Media <24h or Approved Template) */}
                    {showMojeebPanel && (
                      <div className="mt-3 p-4 rounded-2xl border-2 border-green-300 bg-green-50/70 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <h4 className="text-xs sm:text-sm font-black text-green-950 flex items-center gap-1.5">
                            <Send className="w-4 h-4 text-green-700 shrink-0" />
                            <span>إرسال الصورة الشخصية للعميل عبر واتساب (مجيب API)</span>
                          </h4>
                          {customerFullName.trim() && (
                            <span className="text-[11px] font-bold text-green-900 bg-white border border-green-200 rounded-lg px-2.5 py-0.5">
                              العميل: {customerFullName.trim()}
                            </span>
                          )}
                        </div>

                        {/* Send Mode Toggle */}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              setMojeebSendMode("free_media");
                              setMojeebResult(null);
                              try {
                                localStorage.setItem("mazaya_photo_mojeeb_send_mode", "free_media");
                              } catch {}
                            }}
                            className={`px-3 py-2 rounded-xl border-2 text-right transition-all cursor-pointer ${
                              mojeebSendMode === "free_media"
                                ? "bg-sky-700 text-white border-sky-700 shadow-xs"
                                : "bg-white text-slate-800 border-green-200 hover:bg-sky-50"
                            }`}
                          >
                            <div className="text-xs font-black flex items-center justify-between gap-1">
                              <span>💬 رسالة وسائط حرة (محادثة نشطة &lt; 24 ساعة)</span>
                              {mojeebSendMode === "free_media" && <CheckCircle2 className="w-4 h-4 text-sky-200 shrink-0" />}
                            </div>
                            <span className={`block text-[10px] mt-0.5 ${mojeebSendMode === "free_media" ? "text-sky-100" : "text-slate-500"}`}>
                              ترسل الصورة مباشرة بدون قالب طالما راسلك العميل خلال آخر 24 ساعة
                            </span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setMojeebSendMode("template");
                              setMojeebResult(null);
                              try {
                                localStorage.setItem("mazaya_photo_mojeeb_send_mode", "template");
                              } catch {}
                            }}
                            className={`px-3 py-2 rounded-xl border-2 text-right transition-all cursor-pointer ${
                              mojeebSendMode === "template"
                                ? "bg-green-700 text-white border-green-700 shadow-xs"
                                : "bg-white text-slate-800 border-green-200 hover:bg-green-50"
                            }`}
                          >
                            <div className="text-xs font-black flex items-center justify-between gap-1">
                              <span>📋 قالب معتمد من ميتا (في أي وقت)</span>
                              {mojeebSendMode === "template" && <CheckCircle2 className="w-4 h-4 text-green-200 shrink-0" />}
                            </div>
                            <span className={`block text-[10px] mt-0.5 ${mojeebSendMode === "template" ? "text-green-100" : "text-slate-500"}`}>
                              يعمل حتى لو مرّ أكثر من 24 ساعة أو لأول تواصل مع العميل
                            </span>
                          </button>
                        </div>

                        {mojeebSendMode === "free_media" ? (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <div className="space-y-1">
                              <label className="block text-[11px] font-extrabold text-green-950">
                                رقم واتساب العميل
                              </label>
                              <input
                                type="tel"
                                dir="ltr"
                                value={customerPhone}
                                onChange={(e) => {
                                  setCustomerPhone(e.target.value);
                                  setMojeebResult(null);
                                }}
                                placeholder="010xxxxxxxx"
                                className="w-full bg-white border border-sky-300 focus:border-sky-700 rounded-xl px-3 py-2 text-xs font-mono font-bold text-black text-right outline-none"
                              />
                            </div>

                            <div className="sm:col-span-2 space-y-1">
                              <label className="block text-[11px] font-extrabold text-green-950">
                                النص المرافق للصورة (اختياري — يُستبدل {"{الاسم}"} و{"{اسم_المكتب}"} تلقائياً)
                              </label>
                              <input
                                type="text"
                                value={mojeebFreeCaption}
                                onChange={(e) => {
                                  setMojeebFreeCaption(e.target.value);
                                  setMojeebResult(null);
                                }}
                                placeholder="اتركه فارغاً لإرسال الصورة وحدها، أو اكتب رسالة مرافقة..."
                                className="w-full bg-white border border-sky-300 focus:border-sky-700 rounded-xl px-3 py-2 text-xs font-bold text-black outline-none"
                              />
                            </div>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <div className="space-y-1">
                              <label className="block text-[11px] font-extrabold text-green-950">
                                رقم واتساب العميل
                              </label>
                              <input
                                type="tel"
                                dir="ltr"
                                value={customerPhone}
                                onChange={(e) => {
                                  setCustomerPhone(e.target.value);
                                  setMojeebResult(null);
                                }}
                                placeholder="010xxxxxxxx"
                                className="w-full bg-white border border-green-300 focus:border-green-700 rounded-xl px-3 py-2 text-xs font-mono font-bold text-black text-right outline-none"
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="block text-[11px] font-extrabold text-green-950">
                                اسم القالب المعتمد في مجيب
                              </label>
                              <input
                                type="text"
                                dir="ltr"
                                value={mojeebTemplateName}
                                onChange={(e) => {
                                  setMojeebTemplateName(e.target.value);
                                  setMojeebResult(null);
                                }}
                                placeholder="customer_photo_ready"
                                className="w-full bg-white border border-green-300 focus:border-green-700 rounded-xl px-3 py-2 text-xs font-mono font-bold text-black outline-none"
                              />
                            </div>

                            <div className="space-y-1">
                              <label className="block text-[11px] font-extrabold text-green-950">
                                لغة القالب
                              </label>
                              <input
                                type="text"
                                dir="ltr"
                                value={mojeebTemplateLang}
                                onChange={(e) => setMojeebTemplateLang(e.target.value)}
                                placeholder="ar"
                                className="w-full bg-white border border-green-300 focus:border-green-700 rounded-xl px-3 py-2 text-xs font-mono font-bold text-black outline-none"
                              />
                            </div>
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <div className="inline-flex items-center gap-1.5 bg-white border border-green-300 text-green-900 rounded-xl px-3 py-1.5 text-[11px] font-extrabold">
                              <CheckCircle2 className="w-3.5 h-3.5 text-green-700 shrink-0" />
                              <span>إرسال الكارت بالاسم (4.5×6.5) + تحميل كارت التقسيم 4 تلقائياً</span>
                            </div>

                            {mojeebSendMode === "template" &&
                              !(
                                savedSettingsPhotoTpl?.name?.trim() === mojeebTemplateName.trim() &&
                                savedSettingsPhotoTpl?.parameters &&
                                savedSettingsPhotoTpl.parameters.length > 0
                              ) && (
                                <label className="inline-flex items-center gap-1.5 text-[11px] font-bold text-green-950 cursor-pointer select-none">
                                  <input
                                    type="checkbox"
                                    checked={mojeebIncludeNameParam}
                                    onChange={(e) => setMojeebIncludeNameParam(e.target.checked)}
                                    className="w-4 h-4 accent-green-700 rounded cursor-pointer"
                                  />
                                  <span>إرسال اسم العميل كمتغيّر {"{{1}}"}</span>
                                </label>
                              )}
                          </div>

                          <button
                            type="button"
                            disabled={isSendingMojeeb}
                            onClick={() => void handleSendPhotoViaMojeeb()}
                            className={`px-5 py-2.5 disabled:opacity-60 text-white rounded-xl text-xs font-black flex items-center gap-2 shadow-xs cursor-pointer ${
                              mojeebSendMode === "free_media"
                                ? "bg-sky-700 hover:bg-sky-800"
                                : "bg-green-700 hover:bg-green-800"
                            }`}
                          >
                            {isSendingMojeeb ? (
                              <>
                                <RefreshCw className="w-4 h-4 animate-spin" />
                                <span>جاري رفع وإرسال الصورة...</span>
                              </>
                            ) : (
                              <>
                                <Send className="w-4 h-4" />
                                <span>
                                  {mojeebSendMode === "free_media"
                                    ? "إرسال الصورة كرسالة حرة الآن"
                                    : "إرسال الصورة عبر القالب الآن"}
                                </span>
                              </>
                            )}
                          </button>
                        </div>

                        {mojeebResult && (
                          <div
                            className={`p-3 rounded-xl text-xs font-bold flex flex-wrap items-center justify-between gap-2 ${
                              mojeebResult.type === "success"
                                ? "bg-emerald-100 border border-emerald-300 text-emerald-950"
                                : "bg-rose-100 border border-rose-300 text-rose-950"
                            }`}
                          >
                            <div className="flex items-start gap-2">
                              {mojeebResult.type === "success" ? (
                                <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
                              ) : (
                                <AlertCircle className="w-4 h-4 text-rose-700 shrink-0 mt-0.5" />
                              )}
                              <span>{mojeebResult.text}</span>
                            </div>
                            {mojeebResult.suggestTemplateSwitch && (
                              <button
                                type="button"
                                onClick={() => {
                                  setMojeebSendMode("template");
                                  setMojeebResult(null);
                                }}
                                className="px-3 py-1 bg-white hover:bg-rose-50 text-rose-900 border border-rose-300 rounded-lg text-[11px] font-extrabold cursor-pointer shrink-0"
                              >
                                التبديل إلى قالب معتمد
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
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
                      if (item.customerPhone) setCustomerPhone(item.customerPhone);
                      setTwoWordCaption(item.twoWordName);
                      setCaptionManuallyEdited(true);
                      setMojeebResult(null);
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
                      {item.model.includes("Art") && item.model.includes("OpenAI")
                        ? "Art+OpenAI"
                        : item.provider === "openai"
                          ? "OpenAI"
                          : "Artguru"}{" "}
                      · {item.createdAt}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Full-Screen Customer Showcase Lightbox (Before Printing / WhatsApp) */}
      {showCustomerFullscreenPreview && (composedCardImage || finishedPortrait) && (
        <div
          dir="rtl"
          role="dialog"
          aria-modal="true"
          aria-label="عرض النتيجة النهائية للصورة بحجم كبير للعميل"
          onClick={() => setShowCustomerFullscreenPreview(false)}
          className="fixed inset-0 z-[100] bg-slate-950/95 backdrop-blur-sm flex flex-col justify-between p-3 sm:p-5"
        >
          {/* Top Bar */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex flex-wrap items-center justify-between gap-2.5 bg-slate-900/90 border border-slate-700/80 rounded-2xl px-4 py-2.5 text-white shrink-0"
          >
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <span className="text-sm sm:text-base font-black text-white">
                معاينة النتيجة النهائية للعميل
              </span>
              {(customerFullName.trim() || twoWordCaption.trim()) && (
                <span className="text-xs font-extrabold bg-emerald-500/20 text-emerald-200 border border-emerald-400/30 rounded-lg px-2.5 py-0.5 truncate max-w-[220px]">
                  {customerFullName.trim() || twoWordCaption.trim()}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {composedCardImage && finishedPortrait && (
                <div className="flex items-center bg-slate-800 rounded-xl p-0.5 border border-slate-700">
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewTarget("card");
                      setPreviewZoom(1);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                      previewTarget === "card"
                        ? "bg-white text-slate-950"
                        : "text-slate-300 hover:text-white"
                    }`}
                  >
                    الكارت النهائي (بالاسم)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setPreviewTarget("portrait");
                      setPreviewZoom(1);
                    }}
                    className={`px-2.5 py-1 rounded-lg text-xs font-extrabold transition-colors cursor-pointer ${
                      previewTarget === "portrait"
                        ? "bg-white text-slate-950"
                        : "text-slate-300 hover:text-white"
                    }`}
                  >
                    الصورة الشخصية فقط
                  </button>
                </div>
              )}

              {/* Zoom Controls */}
              <div dir="ltr" className="flex items-center gap-1 bg-slate-800 rounded-xl px-1.5 py-1 border border-slate-700">
                <button
                  type="button"
                  disabled={previewZoom <= 0.75}
                  onClick={() => setPreviewZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
                  className="p-1 rounded-lg hover:bg-slate-700 disabled:opacity-35 text-white cursor-pointer"
                  title="تصغير العرض"
                >
                  <ZoomOut className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewZoom(1)}
                  className="px-2 py-0.5 text-xs font-mono font-black text-white hover:bg-slate-700 rounded-md cursor-pointer"
                  title="إعادة لحجم 100%"
                >
                  {Math.round(previewZoom * 100)}%
                </button>
                <button
                  type="button"
                  disabled={previewZoom >= 2.25}
                  onClick={() => setPreviewZoom((z) => Math.min(2.25, Number((z + 0.25).toFixed(2))))}
                  className="p-1 rounded-lg hover:bg-slate-700 disabled:opacity-35 text-white cursor-pointer"
                  title="تكبير العرض"
                >
                  <ZoomIn className="w-4 h-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={() => setShowCustomerFullscreenPreview(false)}
                className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                <X className="w-4 h-4" />
                <span>إغلاق</span>
              </button>
            </div>
          </div>

          {/* Center Full-Size Photo Viewport */}
          <div className="flex-1 min-h-0 flex items-center justify-center overflow-auto py-3">
            <div
              onClick={(e) => e.stopPropagation()}
              className="flex items-center justify-center transition-transform duration-150 origin-center"
              style={{ transform: `scale(${previewZoom})` }}
            >
              <img
                src={
                  previewTarget === "portrait" && finishedPortrait
                    ? finishedPortrait
                    : composedCardImage || finishedPortrait || ""
                }
                alt="معاينة الصورة النهائية للعميل"
                className="max-h-[76vh] max-w-[92vw] w-auto h-auto object-contain rounded-2xl bg-white shadow-[0_20px_70px_rgba(0,0,0,0.75)] ring-4 ring-white/20 select-none"
              />
            </div>
          </div>

          {/* Bottom Approval Quick Actions */}
          <div
            onClick={(e) => e.stopPropagation()}
            className="flex flex-wrap items-center justify-center gap-2.5 bg-slate-900/90 border border-slate-700/80 rounded-2xl px-4 py-2.5 shrink-0"
          >
            <button
              type="button"
              onClick={() => {
                setShowCustomerFullscreenPreview(false);
                void handleDownloadSheet("10x15_4");
              }}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span>موافقة وتحميل كارت 4 صور</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setShowCustomerFullscreenPreview(false);
                setShowMojeebPanel(true);
                setMojeebResult(null);
              }}
              className="px-4 py-2 bg-green-600 hover:bg-green-700 text-white rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer"
            >
              <MessageCircle className="w-4 h-4" />
              <span>موافقة وإرسال واتساب (مجيب)</span>
            </button>

            <button
              type="button"
              onClick={() => setShowCustomerFullscreenPreview(false)}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-600 rounded-xl text-xs font-bold cursor-pointer"
            >
              العودة للتعديل
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
