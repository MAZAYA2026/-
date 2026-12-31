import React, { useState, useRef, useEffect } from "react";
import { Camera, Upload, RefreshCw, CheckCircle2, AlertCircle, X, User, ArrowRight, Video, Zap, Clipboard, FileText, Copy, ChevronDown, ChevronUp, Keyboard, Sparkles } from "lucide-react";
import { scanDocumentWithAI, parseExtractedIdTextWithAI, OcrProvider } from "../lib/api";
import { PotentialCustomer, DictionaryItem, DEFAULT_APPLICANT_CAPACITIES } from "../types";
import { breakdownArabicName } from "../lib/dictionary";
import { extractBirthDateFromNationalId, normalizeDigits } from "../lib/fastCustomerParser";
import OnScreenEnglishKeyboard from "./OnScreenEnglishKeyboard";

// Client-side image optimizer: keeps crisp high-resolution JPEG (up to 2200px, quality 0.96) without destructive contrast clipping so AI Vision OCR reads every Arabic dot, hamza, and digit accurately
async function optimizeImageForOcr(fileOrBase64: File | string, maxDimension = 2200, quality = 0.96): Promise<string> {
  return new Promise((resolve) => {
    const processImg = (img: HTMLImageElement) => {
      try {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(typeof fileOrBase64 === "string" ? fileOrBase64 : "");
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL("image/jpeg", quality));
      } catch (e) {
        console.warn("Canvas compression failed, returning original image", e);
        resolve(typeof fileOrBase64 === "string" ? fileOrBase64 : "");
      }
    };

    const img = new Image();
    img.onload = () => processImg(img);
    img.onerror = () => {
      resolve(typeof fileOrBase64 === "string" ? fileOrBase64 : "");
    };

    if (typeof fileOrBase64 === "string") {
      img.src = fileOrBase64;
    } else {
      const reader = new FileReader();
      reader.onload = (e) => {
        img.src = (e.target?.result as string) || "";
      };
      reader.onerror = () => resolve("");
      reader.readAsDataURL(fileOrBase64);
    }
  });
}

export interface DocumentScanMeta {
  fromPassportEnglish?: boolean;
}

interface DocumentScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSaveCustomer: (customer: Partial<PotentialCustomer>, useImmediately?: boolean, meta?: DocumentScanMeta) => void;
  dictionary?: DictionaryItem[];
  applicantCapacities?: string[];
  allowDirectUse?: boolean;
  invoiceDirectMode?: boolean;
  targetCustomerLabel?: string;
  confirmButtonLabel?: string;
}

type IdStep = "front" | "back" | "verify";

export default function DocumentScannerModal({
  isOpen,
  onClose,
  onSaveCustomer,
  dictionary = [],
  applicantCapacities = DEFAULT_APPLICANT_CAPACITIES,
  allowDirectUse = false,
  invoiceDirectMode = false,
  targetCustomerLabel,
  confirmButtonLabel,
}: DocumentScannerModalProps) {
  const [idStep, setIdStep] = useState<IdStep>("front");

  const [ocrProvider, setOcrProvider] = useState<OcrProvider>(() => {
    try {
      const saved = localStorage.getItem("mazaya_id_ocr_provider");
      if (saved === "openai" || saved === "gemini") return saved;
    } catch {}
    return "gemini";
  });
  const [lastUsedProvider, setLastUsedProvider] = useState<OcrProvider | null>(null);
  const [lastUsedModel, setLastUsedModel] = useState<string | null>(null);
  const [nidVerificationState, setNidVerificationState] = useState<"matched" | "from_back" | "mismatch" | null>(null);
  const [mismatchBackNid, setMismatchBackNid] = useState<string>("");
  const [rawFrontText, setRawFrontText] = useState<string>("");
  const [rawBackText, setRawBackText] = useState<string>("");
  const [showRawTextPanel, setShowRawTextPanel] = useState<boolean>(false);
  const [isReparsingText, setIsReparsingText] = useState<boolean>(false);
  const [copiedRawText, setCopiedRawText] = useState<boolean>(false);

  const ocrProviderLabel = (p: OcrProvider) => (p === "gemini" ? "Gemini" : "OpenAI");

  const handleSelectOcrProvider = (nextProvider: OcrProvider) => {
    if (nextProvider === ocrProvider || isScanning) return;
    setOcrProvider(nextProvider);
    try {
      localStorage.setItem("mazaya_id_ocr_provider", nextProvider);
    } catch {}
    // Invalidate any speculative front scan started with the previous provider
    frontScanIdRef.current++;
    frontScanPromiseRef.current = null;
  };

  // Media / Camera State
  const [useCamera, setUseCamera] = useState<boolean>(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [activeStream, setActiveStream] = useState<MediaStream | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  // File picker & native mobile camera capture refs
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement | null>(null);

  // Scanned Images previews (Front + Back captured BEFORE showing verify form)
  const [frontImage, setFrontImage] = useState<string | null>(null);
  const [backImage, setBackImage] = useState<string | null>(null);
  const [zoomedPreview, setZoomedPreview] = useState<{ src: string; label: string } | null>(null);

  // Speculative background OCR promise for front side (runs silently while user flips card to back!)
  const frontScanIdRef = useRef<number>(0);
  const frontScanPromiseRef = useRef<Promise<Awaited<ReturnType<typeof scanDocumentWithAI>> | null> | null>(null);

  // Loading & Scanning Status
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanMessage, setScanMessage] = useState<string>("");
  const [errorNotice, setErrorNotice] = useState<string | null>(null);

  // Extracted Data Form
  const [arabicName, setArabicName] = useState<string>("");
  const [englishName, setEnglishName] = useState<string>("");
  const [showEnKeyboard, setShowEnKeyboard] = useState<boolean>(false);
  const [nationalId, setNationalId] = useState<string>("");
  const [birthDate, setBirthDate] = useState<string>("");
  const [profession, setProfession] = useState<string>("");
  const [phone, setPhone] = useState<string>("");
  const [applicantCapacity, setApplicantCapacity] = useState<string>("");

  // Start Live WebRTC Camera
  const startCamera = async () => {
    setCameraError(null);

    if (!navigator?.mediaDevices?.getUserMedia) {
      setCameraError("المتصفح لا يدعم البث المباشر للكاميرا هنا. يمكنك استخدام زر كاميرا الهاتف أو اختيار صورة من الجهاز.");
      setUseCamera(false);
      return;
    }

    try {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
      }

      let stream: MediaStream | null = null;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: "environment" },
            width: { ideal: 2560 },
            height: { ideal: 1440 },
          },
          audio: false,
        });
      } catch (err1) {
        try {
          stream = await navigator.mediaDevices.getUserMedia({
            video: {
              facingMode: { ideal: "environment" },
              width: { ideal: 1920 },
              height: { ideal: 1080 },
            },
            audio: false,
          });
        } catch (err2) {
          console.warn("HD environment camera failed, falling back to generic video:", err1, err2);
          stream = await navigator.mediaDevices.getUserMedia({
            video: true,
            audio: false,
          });
        }
      }

      streamRef.current = stream;
      setActiveStream(stream);
      setUseCamera(true);
    } catch (err: any) {
      console.warn("Live camera access failed:", err);
      setCameraError("تعذر تشغيل بث الكاميرا المباشر. تأكد من إعطاء إذن الكاميرا للمتصفح، أو استخدم كاميرا الهاتف / رفع صورة.");
      setUseCamera(false);
    }
  };

  // Attach active video stream once mounted
  useEffect(() => {
    if (useCamera && activeStream && videoRef.current) {
      videoRef.current.srcObject = activeStream;
      videoRef.current.play().catch((err) => {
        console.warn("Video auto-play warning:", err);
      });
    }
  }, [useCamera, activeStream]);

  // Stop Camera
  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    setActiveStream(null);
    setUseCamera(false);
  };

  // Start live camera when modal opens (and keep it running smoothly across front -> back)
  useEffect(() => {
    if (!isOpen) {
      stopCamera();
    } else if (idStep !== "verify" && !streamRef.current) {
      startCamera();
    }
  }, [isOpen, idStep]);

  // Capture snapshot from live video
  const capturePhoto = async (): Promise<string | null> => {
    if (!videoRef.current) return null;
    const video = videoRef.current;
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const rawData = canvas.toDataURL("image/jpeg", 0.97);
    return await optimizeImageForOcr(rawData, 2200, 0.96);
  };

  // Auto-translate Arabic Name using Dictionary
  const autoTranslateName = (name: string) => {
    if (!name || !name.trim()) return;
    try {
      const breakdown = breakdownArabicName(name, dictionary);
      if (breakdown && breakdown.assembledEnglish) {
        setEnglishName(breakdown.assembledEnglish.toUpperCase());
      }
    } catch {}
  };

  // Start silent background OCR on the front photo immediately while user flips the card (zero UI blocking)
  const startBackgroundFrontScan = (frontBase64: string, providerOverride?: OcrProvider) => {
    const activeProv = providerOverride || ocrProvider;
    const scanId = ++frontScanIdRef.current;
    frontScanPromiseRef.current = scanDocumentWithAI({
      frontImage: frontBase64,
      documentType: "national_id_front",
      preferredProvider: activeProv,
    })
      .then((res) => (frontScanIdRef.current === scanId ? res : null))
      .catch((err) => {
        console.warn("Background front OCR failed, will retry on final step:", err?.message || err);
        return null;
      });
  };

  // Batch OCR: Merge already-running Front scan with fast Back-only scan in parallel via selected provider (Gemini / OpenAI)
  const runBatchOcr = async (
    frontBase64: string,
    backBase64: string | null,
    forceFreshRetry: boolean = false,
    providerOverride?: OcrProvider
  ) => {
    const activeProv = providerOverride || ocrProvider;
    const activeLabel = ocrProviderLabel(activeProv);
    stopCamera();
    setIsScanning(true);
    setErrorNotice(null);
    setNidVerificationState(null);
    setMismatchBackNid("");
    setScanMessage(
      backBase64
        ? `جاري استخراج النص الكامل من وجه وظهر البطاقة وتعبئة الخانات عبر ${activeLabel}...`
        : `جاري استخراج النص الكامل من وجه البطاقة وتعبئة الخانات عبر ${activeLabel}...`
    );

    try {
      const existingFrontPromise =
        forceFreshRetry || providerOverride ? null : frontScanPromiseRef.current;
      const frontPromise = existingFrontPromise
        ? existingFrontPromise.then((res) =>
            res
              ? res
              : scanDocumentWithAI({
                  frontImage: frontBase64,
                  documentType: "national_id_front",
                  preferredProvider: activeProv,
                })
          )
        : scanDocumentWithAI({
            frontImage: frontBase64,
            documentType: "national_id_front",
            preferredProvider: activeProv,
          });

      const backPromise = backBase64
        ? scanDocumentWithAI({
            backImage: backBase64,
            documentType: "national_id_back",
            preferredProvider: activeProv,
          })
        : Promise.resolve(null);

      const [frontRes, backRes] = await Promise.all([frontPromise, backPromise]);
      setLastUsedProvider(frontRes?.provider || backRes?.provider || activeProv);
      setLastUsedModel(frontRes?.model || backRes?.model || null);
      setRawFrontText(frontRes?.rawText?.front || "");
      setRawBackText(backRes?.rawText?.back || "");

      const isValidEgyptianId = (nid: string) =>
        /^[23]\d{13}$/.test(nid) && Boolean(extractBirthDateFromNationalId(nid));

      const frontNid = normalizeDigits(frontRes?.extracted?.nationalId || "").replace(/\D/g, "");
      const backNid = normalizeDigits(backRes?.extracted?.nationalIdFromBack || "").replace(/\D/g, "");
      const frontNidValid = isValidEgyptianId(frontNid);
      const backNidValid = isValidEgyptianId(backNid);

      let resolvedNid = frontNid;
      let resolvedNidState: "matched" | "from_back" | "mismatch" | null = null;
      let resolvedMismatchBack = "";

      if (frontNidValid && backNidValid) {
        if (frontNid === backNid) {
          resolvedNid = frontNid;
          resolvedNidState = "matched";
        } else {
          resolvedNid = frontNid;
          resolvedNidState = "mismatch";
          resolvedMismatchBack = backNid;
        }
      } else if (!frontNidValid && backNidValid) {
        resolvedNid = backNid;
        resolvedNidState = "from_back";
      } else if (!frontNid && backNid) {
        resolvedNid = backNid;
        resolvedNidState = "from_back";
      }

      setNidVerificationState(resolvedNidState);
      setMismatchBackNid(resolvedMismatchBack);

      const ext = {
        ...(frontRes?.extracted || {}),
        ...(backRes?.extracted?.profession ? { profession: backRes.extracted.profession } : {}),
      };

      // Reset stale OCR values before applying fresh extraction results
      if (ext.arabicName) {
        setArabicName(ext.arabicName);
        autoTranslateName(ext.arabicName);
      } else if (forceFreshRetry) {
        setArabicName("");
        setEnglishName("");
      }

      if (resolvedNid) {
        setNationalId(resolvedNid);
      } else if (forceFreshRetry) {
        setNationalId("");
      }

      const derivedBirthDate = resolvedNid.length === 14 ? extractBirthDateFromNationalId(resolvedNid) : "";
      if (derivedBirthDate) {
        setBirthDate(derivedBirthDate);
      } else if (ext.birthDate) {
        setBirthDate(ext.birthDate);
      } else if (forceFreshRetry) {
        setBirthDate("");
      }

      if (backBase64) {
        setProfession(ext.profession || "");
      } else if (ext.profession) {
        setProfession(ext.profession);
      }

      setIdStep("verify");
      setScanMessage("");
    } catch (err: any) {
      console.error(err);
      setErrorNotice(err.message || "حدث خطأ أثناء قراءة البطاقة.");
      if (idStep !== "verify") {
        setIdStep("back");
      }
    } finally {
      setIsScanning(false);
    }
  };

  // Handle a newly captured/selected/pasted image according to current step:
  // Step 1 (front): save front immediately (NO waiting!), jump to Step 2, and silently pre-read front in background.
  // Step 2 (back): save back, scan back in parallel with the already-running front scan, and display all fields together!
  const handleImageReceived = async (base64Image: string) => {
    setErrorNotice(null);
    if (idStep === "front") {
      setFrontImage(base64Image);
      startBackgroundFrontScan(base64Image);
      setIdStep("back");
    } else if (idStep === "back") {
      setBackImage(base64Image);
      const front = frontImage;
      if (front) {
        await runBatchOcr(front, base64Image);
      } else {
        setFrontImage(base64Image);
        startBackgroundFrontScan(base64Image);
        setIdStep("back");
      }
    }
  };

  // Handle Live Camera Capture Button
  const handleCaptureClick = async () => {
    const photo = await capturePhoto();
    if (photo) {
      await handleImageReceived(photo);
    }
  };

  // Handle File / Native Camera Selection
  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const optimizedBase64 = await optimizeImageForOcr(file, 2200, 0.96);
      if (optimizedBase64) {
        await handleImageReceived(optimizedBase64);
      }
    } catch (err: any) {
      setErrorNotice("فشل قراءة الملف: " + (err.message || "حدث خطأ"));
    } finally {
      e.target.value = "";
    }
  };

  // Support pasting an image directly from clipboard (Ctrl+V — e.g. from WhatsApp Desktop)
  useEffect(() => {
    if (!isOpen || idStep === "verify" || isScanning) return;
    const handlePaste = async (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          const blob = items[i].getAsFile();
          if (blob) {
            e.preventDefault();
            const optimized = await optimizeImageForOcr(blob, 2200, 0.96);
            if (optimized) {
              await handleImageReceived(optimized);
            }
            return;
          }
        }
      }
    };
    window.addEventListener("paste", handlePaste);
    return () => window.removeEventListener("paste", handlePaste);
  }, [isOpen, idStep, isScanning, frontImage, ocrProvider]);

  // Read front side only if employee chooses to skip back
  const handleReadFrontOnly = async () => {
    if (!frontImage || isScanning) return;
    await runBatchOcr(frontImage, null);
  };

  // Skip AI and go directly to manual entry
  const handleSkipToFastEntry = () => {
    stopCamera();
    setIsScanning(false);
    setScanMessage("");
    setErrorNotice(null);
    setIdStep("verify");
  };

  // Reset scanner for fresh start
  const handleReset = () => {
    stopCamera();
    frontScanIdRef.current++;
    frontScanPromiseRef.current = null;
    setIdStep("front");
    setFrontImage(null);
    setBackImage(null);
    setZoomedPreview(null);
    setArabicName("");
    setEnglishName("");
    setNationalId("");
    setBirthDate("");
    setProfession("");
    setPhone("");
    setApplicantCapacity("");
    setErrorNotice(null);
    setLastUsedProvider(null);
    setLastUsedModel(null);
    setNidVerificationState(null);
    setMismatchBackNid("");
    setRawFrontText("");
    setRawBackText("");
    setShowRawTextPanel(false);
    setIsReparsingText(false);
    setCopiedRawText(false);
    setIsScanning(false);
  };

  // Re-parse structured ID fields directly from the extracted/edited text via active provider
  const handleReparseFromRawText = async () => {
    if ((!rawFrontText.trim() && !rawBackText.trim()) || isReparsingText) return;
    setIsReparsingText(true);
    setErrorNotice(null);
    try {
      const res = await parseExtractedIdTextWithAI({
        frontText: rawFrontText.trim() || undefined,
        backText: rawBackText.trim() || undefined,
        preferredProvider: ocrProvider,
      });
      const ext = res.extracted || {};
      if (ext.arabicName) {
        setArabicName(ext.arabicName);
        autoTranslateName(ext.arabicName);
      }
      if (ext.nationalId) {
        const cleanNid = normalizeDigits(ext.nationalId).replace(/\D/g, "").slice(0, 14);
        setNationalId(cleanNid);
        const derivedBd = cleanNid.length === 14 ? extractBirthDateFromNationalId(cleanNid) : "";
        if (derivedBd) setBirthDate(derivedBd);
        else if (ext.birthDate) setBirthDate(ext.birthDate);
      } else if (ext.birthDate) {
        setBirthDate(ext.birthDate);
      }
      if (ext.profession) {
        setProfession(ext.profession);
      }
      if (res.provider) {
        setLastUsedProvider(res.provider);
      }
      if (res.model) {
        setLastUsedModel(res.model);
      }
    } catch (err: any) {
      setErrorNotice(err?.message || `تعذر إعادة تحليل النص المستخرج عبر ${ocrProviderLabel(ocrProvider)}.`);
    } finally {
      setIsReparsingText(false);
    }
  };

  const handleCopyRawText = async () => {
    const combined = [
      rawFrontText.trim() ? `— وجه البطاقة —\n${rawFrontText.trim()}` : "",
      rawBackText.trim() ? `— ظهر البطاقة —\n${rawBackText.trim()}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    if (!combined) return;
    try {
      await navigator.clipboard.writeText(combined);
      setCopiedRawText(true);
      setTimeout(() => setCopiedRawText(false), 1800);
    } catch {}
  };

  // Handle Save
  const handleSave = (useImmediately: boolean = false) => {
    if (!arabicName.trim()) {
      setErrorNotice("يرجى إدخال أو مراجعة اسم العميل بالعربية.");
      return;
    }
    if (!invoiceDirectMode && (!nationalId.trim() || nationalId.length !== 14)) {
      setErrorNotice("الرقم القومي يجب أن يتكون من 14 رقماً بالكامل.");
      return;
    }
    if (invoiceDirectMode && nationalId.trim() && nationalId.trim().length !== 14) {
      setErrorNotice("في حال إدخال الرقم القومي يجب أن يتكون من 14 رقماً بالكامل، أو اتركه فارغاً لغير الجوازات.");
      return;
    }

    const newCustomer: Partial<PotentialCustomer> = {
      arabicName: arabicName.trim(),
      englishName: englishName.trim() || undefined,
      nationalId: nationalId.trim() || undefined,
      birthDate: birthDate.trim() || undefined,
      profession: profession.trim() || "",
      documentType: "بطاقة_رقم_قومي",
      phone: phone.trim() || undefined,
      applicantCapacity: applicantCapacity.trim() || undefined,
      cardFrontImage: frontImage || undefined,
      cardBackImage: backImage || undefined,
      status: "جديد",
      createdAt: new Date().toISOString().split("T")[0],
    };

    onSaveCustomer(newCustomer, useImmediately);
    handleReset();
    onClose();
  };

  if (!isOpen) return null;

  return (
    <div dir="rtl" className="fixed inset-0 z-[60] flex items-center justify-center p-2 sm:p-4 bg-slate-950/75 backdrop-blur-xs font-cairo">
      <div className="bg-white rounded-3xl shadow-2xl border border-slate-200 w-[95vw] max-w-5xl max-h-[94vh] flex flex-col overflow-hidden">

        {/* Modal Header */}
        <div className="px-5 py-3.5 bg-linear-to-r from-slate-900 via-slate-800 to-indigo-950 text-white flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-indigo-600/30 rounded-xl border border-indigo-400/30 text-indigo-300">
              <Camera className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold flex flex-wrap items-center gap-2">
                <span>تصوير البطاقة الشخصية (وجه + ظهر)</span>
                {targetCustomerLabel && (
                  <span className="text-[11px] bg-emerald-500/25 text-emerald-200 px-2.5 py-0.5 rounded-full border border-emerald-400/35 font-bold">
                    تعبئة: {targetCustomerLabel}
                  </span>
                )}
              </h2>
              <p className="text-xs text-slate-300">
                التقط وجه البطاقة ثم الظهر مباشرة، وسيتم قراءة جميع البيانات من الصورتين دفعة واحدة
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <div
              className="inline-flex items-center rounded-xl bg-slate-900/70 border border-white/15 p-0.5 text-xs font-extrabold"
              role="group"
              aria-label="اختيار محرك قراءة البطاقة"
            >
              <button
                type="button"
                disabled={isScanning}
                onClick={() => handleSelectOcrProvider("gemini")}
                className={`px-3 py-1 rounded-lg flex items-center gap-1 transition-all cursor-pointer disabled:opacity-50 ${
                  ocrProvider === "gemini"
                    ? "bg-indigo-500 text-white shadow-xs"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Gemini</span>
              </button>
              <button
                type="button"
                disabled={isScanning}
                onClick={() => handleSelectOcrProvider("openai")}
                className={`px-3 py-1 rounded-lg transition-all cursor-pointer disabled:opacity-50 ${
                  ocrProvider === "openai"
                    ? "bg-emerald-500 text-white shadow-xs"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                <span>OpenAI</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                stopCamera();
                onClose();
              }}
              className="p-1.5 text-slate-400 hover:text-white hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Content Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">

          {/* 2-Step Visual Stepper for National ID (Front -> Back -> Batch Read) */}
          {idStep !== "verify" && (
            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 border border-slate-200 rounded-2xl px-4 py-3 text-xs">
              <div className="flex items-center gap-3">
                <span className={`w-11 h-11 rounded-2xl flex items-center justify-center font-mono font-black shadow-sm transition-all ${
                  idStep === "front"
                    ? "bg-indigo-600 text-white text-2xl ring-4 ring-indigo-100"
                    : "bg-emerald-600 text-white text-lg"
                }`}>
                  {idStep === "front" ? "1" : "✓"}
                </span>
                <div className="text-right">
                  <span className={`block text-sm ${idStep === "front" ? "font-black text-indigo-950" : "font-bold text-emerald-700"}`}>
                    الوجه الأول (1)
                  </span>
                  <span className="text-[11px] text-slate-500 font-semibold">تصوير وجه البطاقة</span>
                </div>
                {frontImage && idStep === "back" && (
                  <button
                    type="button"
                    onClick={() => {
                      frontScanIdRef.current++;
                      frontScanPromiseRef.current = null;
                      setFrontImage(null);
                      setBackImage(null);
                      setIdStep("front");
                    }}
                    className="text-[11px] text-indigo-600 hover:underline font-bold mr-1 cursor-pointer"
                  >
                    (إعادة الوجه)
                  </button>
                )}
              </div>

              <ArrowRight className="w-5 h-5 text-slate-400 rotate-180 hidden sm:block" />

              <div className="flex items-center gap-3">
                <span className={`w-11 h-11 rounded-2xl flex items-center justify-center font-mono font-black shadow-sm transition-all ${
                  idStep === "back"
                    ? "bg-emerald-600 text-white text-2xl ring-4 ring-emerald-100"
                    : "bg-slate-200 text-slate-600 text-xl"
                }`}>
                  2
                </span>
                <div className="text-right">
                  <span className={`block text-sm ${idStep === "back" ? "font-black text-emerald-950" : "font-bold text-slate-500"}`}>
                    الوجه الثاني (2)
                  </span>
                  <span className="text-[11px] text-slate-500 font-semibold">تصوير الظهر ثم القراءة دفعة واحدة</span>
                </div>
              </div>
            </div>
          )}

          {/* Captured Front Thumbnail Strip while capturing Back */}
          {idStep === "back" && frontImage && !isScanning && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl px-3.5 py-2 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <img src={frontImage} alt="وجه البطاقة" className="w-14 h-9 object-cover rounded-lg border border-emerald-300 shadow-2xs shrink-0" />
                <div className="text-xs">
                  <p className="font-extrabold text-emerald-900">تم التقاط وجه البطاقة بنجاح</p>
                  <p className="text-[11px] text-emerald-800">اقلب البطاقة الآن لالتقاط الظهر، ثم ستُقرأ البيانات دفعة واحدة.</p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleReadFrontOnly}
                className="px-3 py-1.5 bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-900 rounded-lg text-[11px] font-bold whitespace-nowrap cursor-pointer transition-colors"
              >
                قراءة الوجه فقط
              </button>
            </div>
          )}

          {/* Error Notice */}
          {errorNotice && (
            <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                <span className="font-bold">{errorNotice}</span>
              </div>
              {frontImage && !isScanning && (
                <button
                  type="button"
                  onClick={() => {
                    void runBatchOcr(frontImage, backImage, true, ocrProvider);
                  }}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-xs font-extrabold whitespace-nowrap cursor-pointer shadow-xs transition-colors self-end sm:self-center"
                >
                  إعادة القراءة عبر {ocrProviderLabel(ocrProvider)} الآن
                </button>
              )}
            </div>
          )}

          {/* Camera Error banner */}
          {cameraError && !isScanning && idStep !== "verify" && (
            <div className="p-3.5 bg-amber-50 border border-amber-300 rounded-2xl text-xs text-amber-950 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 shadow-xs">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <p className="font-bold leading-relaxed">{cameraError}</p>
              </div>
              <button
                type="button"
                onClick={startCamera}
                className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 self-end sm:self-center cursor-pointer shrink-0"
              >
                <Video className="w-3.5 h-3.5" />
                <span>إعادة تشغيل الكاميرا</span>
              </button>
            </div>
          )}

          {/* Main Scanning Viewport (Front / Back Capture & Batch OCR Spinner) */}
          {idStep !== "verify" && (
            <div className="relative border-2 border-dashed border-slate-300 rounded-2xl bg-slate-50 overflow-hidden flex flex-col items-center justify-center min-h-[260px] p-4 text-center">

              {isScanning ? (
                <div className="flex flex-col items-center justify-center py-8 space-y-4">
                  {/* Show both captured thumbnails while reading */}
                  <div className="flex items-center justify-center gap-3">
                    {frontImage && (
                      <div className="border-2 border-indigo-200 rounded-xl p-1 bg-white shadow-xs">
                        <img src={frontImage} alt="وجه البطاقة" className="w-24 h-16 object-cover rounded-lg" />
                        <span className="text-[10px] font-bold text-slate-600 block mt-0.5">وجه البطاقة</span>
                      </div>
                    )}
                    {backImage && (
                      <div className="border-2 border-indigo-200 rounded-xl p-1 bg-white shadow-xs">
                        <img src={backImage} alt="ظهر البطاقة" className="w-24 h-16 object-cover rounded-lg" />
                        <span className="text-[10px] font-bold text-slate-600 block mt-0.5">ظهر البطاقة</span>
                      </div>
                    )}
                  </div>

                  <RefreshCw className="w-9 h-9 text-indigo-600 animate-spin" />

                  <div className="space-y-1">
                    <p className="text-sm font-extrabold text-slate-900">{scanMessage}</p>
                    <p className="text-xs text-slate-500">يتم استخراج الاسم والرقم القومي وتاريخ الميلاد والمهنة معاً...</p>
                  </div>

                  <button
                    type="button"
                    onClick={handleSkipToFastEntry}
                    className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                  >
                    <Zap className="w-3.5 h-3.5 text-amber-600" />
                    <span>تخطي والكتابة اليدوية</span>
                  </button>
                </div>
              ) : useCamera ? (
                <div className="w-full flex flex-col items-center space-y-3">
                  <div className={`relative w-full max-w-md rounded-2xl overflow-hidden border-2 bg-black aspect-video flex items-center justify-center shadow-lg ${
                    idStep === "front" ? "border-indigo-500" : "border-emerald-500"
                  }`}>
                    <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-cover" />

                    {/* Large, unmistakable Stage Number Badge (1 = Front, 2 = Back) */}
                    <div className={`absolute top-3 right-3 z-10 flex items-center gap-2.5 px-3.5 py-1.5 rounded-2xl border-2 border-white/90 shadow-xl pointer-events-none ${
                      idStep === "front" ? "bg-indigo-600/95 text-white" : "bg-emerald-600/95 text-white"
                    }`}>
                      <span className="text-4xl sm:text-5xl font-black font-mono leading-none">
                        {idStep === "front" ? "1" : "2"}
                      </span>
                      <div className="text-right leading-tight">
                        <span className="block text-[10px] font-bold opacity-90">المرحلة</span>
                        <span className="block text-xs sm:text-sm font-black whitespace-nowrap">
                          {idStep === "front" ? "الوجه الأول" : "الوجه الثاني"}
                        </span>
                      </div>
                    </div>

                    <div className="absolute inset-4 border-2 border-dashed border-emerald-400/90 rounded-xl pointer-events-none flex items-end justify-center pb-2.5">
                      <span className="text-xs font-extrabold text-white bg-slate-900/85 px-3.5 py-1.5 rounded-lg border border-white/20 shadow-xs">
                        {idStep === "front" ? "1 — ضع وجه البطاقة داخل الإطار" : "2 — اقلب البطاقة وضع الظهر داخل الإطار"}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      type="button"
                      onClick={handleCaptureClick}
                      className={`px-5 py-2.5 active:scale-95 text-white rounded-xl text-xs sm:text-sm font-black flex items-center gap-2 shadow-md cursor-pointer transition-all ${
                        idStep === "front"
                          ? "bg-indigo-600 hover:bg-indigo-700"
                          : "bg-emerald-600 hover:bg-emerald-700"
                      }`}
                    >
                      <Camera className="w-4 h-4" />
                      <span>
                        {idStep === "front"
                          ? "1 — التقاط الوجه الأول (وجه البطاقة)"
                          : "2 — التقاط الوجه الثاني (الظهر) وقراءة البيانات"}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-3.5 py-2.5 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 text-indigo-600" />
                      <span>رفع صورة {idStep === "front" ? "الوجه (1)" : "الظهر (2)"}</span>
                    </button>

                    <button
                      type="button"
                      onClick={stopCamera}
                      className="px-3.5 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-xs font-bold cursor-pointer"
                    >
                      إيقاف الكاميرا
                    </button>
                  </div>

                  <p className="text-[11px] text-slate-500 flex items-center gap-1">
                    <Clipboard className="w-3 h-3 text-slate-400" />
                    <span>يمكنك أيضاً لصق صورة {idStep === "front" ? "الوجه الأول" : "الوجه الثاني"} مباشرة بـ Ctrl + V</span>
                  </p>
                </div>
              ) : (
                <div className="space-y-4 py-6 w-full max-w-lg mx-auto">
                  {/* Large, clear step number indicator for non-camera / upload mode */}
                  <div className={`w-24 h-24 mx-auto rounded-3xl border-4 flex flex-col items-center justify-center shadow-lg ${
                    idStep === "front"
                      ? "bg-indigo-600 border-indigo-200 text-white"
                      : "bg-emerald-600 border-emerald-200 text-white"
                  }`}>
                    <span className="text-5xl font-black font-mono leading-none">
                      {idStep === "front" ? "1" : "2"}
                    </span>
                    <span className="text-[11px] font-extrabold mt-0.5 opacity-95">
                      {idStep === "front" ? "الوجه الأول" : "الوجه الثاني"}
                    </span>
                  </div>

                  <div className="space-y-1 max-w-sm mx-auto">
                    <h3 className="text-base font-black text-slate-900">
                      {idStep === "front"
                        ? "المرحلة 1: تصوير أو اختيار وجه البطاقة الشخصية"
                        : "المرحلة 2: تصوير أو اختيار ظهر البطاقة الشخصية"}
                    </h3>
                    <p className="text-xs text-slate-500">
                      {idStep === "front"
                        ? "بعد التقاط الوجه ستنتقل فوراً لتصوير الظهر بدون انتظار"
                        : "بمجرد التقاط الظهر سيتم قراءة الاسم والرقم القومي وتاريخ الميلاد والمهنة دفعة واحدة"}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2 w-full">
                    <button
                      type="button"
                      onClick={startCamera}
                      className="px-4 py-3 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-md shadow-indigo-600/20 cursor-pointer transition-all"
                    >
                      <Video className="w-4 h-4 text-emerald-300" />
                      <span>بث الكاميرا المباشر</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => nativeCameraInputRef.current?.click()}
                      className="px-4 py-3 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-2 shadow-xs cursor-pointer transition-all"
                    >
                      <Camera className="w-4 h-4" />
                      <span>كاميرا الهاتف ({idStep === "front" ? "الوجه" : "الظهر"})</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="px-4 py-3 bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 rounded-xl text-xs sm:text-sm font-bold flex items-center justify-center gap-1.5 shadow-2xs cursor-pointer transition-all"
                    >
                      <Upload className="w-4 h-4 text-indigo-600" />
                      <span>صورة من الجهاز</span>
                    </button>
                  </div>

                  <p className="text-[11px] text-slate-500 flex items-center justify-center gap-1">
                    <Clipboard className="w-3 h-3 text-slate-400" />
                    <span>أو انسخ صورة {idStep === "front" ? "الوجه" : "الظهر"} من واتساب واضغط Ctrl + V</span>
                  </p>

                  <div className="pt-1 flex flex-wrap items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={handleSkipToFastEntry}
                      className="px-3.5 py-1.5 bg-slate-100 border border-slate-200 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Zap className="w-3.5 h-3.5 text-amber-600" />
                      <span>كتابة يدوية مباشرة</span>
                    </button>
                  </div>
                </div>
              )}

              {/* Always-mounted hidden file & native camera inputs */}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileUpload}
                className="hidden"
              />
              <input
                ref={nativeCameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleFileUpload}
                className="hidden"
              />
            </div>
          )}

          {/* Verification & Extracted Data Form View */}
          {idStep === "verify" && (
            <div className="space-y-4">

              <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-900">
                <div className="flex flex-wrap items-center gap-2 font-bold">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
                  <span>
                    تم استخراج بيانات البطاقة بنجاح عبر {ocrProviderLabel(lastUsedProvider || ocrProvider)}
                    {lastUsedModel ? ` (${lastUsedModel})` : ""}!
                  </span>
                  {nidVerificationState === "matched" && (
                    <span className="inline-flex items-center gap-1 bg-emerald-600 text-white px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold">
                      الرقم القومي مطابق بين الوجه والظهر ✓
                    </span>
                  )}
                  {nidVerificationState === "from_back" && (
                    <span className="inline-flex items-center gap-1 bg-teal-600 text-white px-2.5 py-0.5 rounded-lg text-[11px] font-extrabold">
                      تم استكمال الرقم القومي من ظهر البطاقة تلقائياً
                    </span>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {frontImage && (
                    <>
                      <button
                        type="button"
                        disabled={isScanning}
                        onClick={() => {
                          void runBatchOcr(frontImage, backImage, true, ocrProvider);
                        }}
                        className="px-2.5 py-1 bg-white border border-indigo-200 hover:bg-indigo-50 text-indigo-700 rounded-lg flex items-center gap-1 font-bold text-[11px] cursor-pointer disabled:opacity-50"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${isScanning ? "animate-spin" : ""}`} />
                        <span>إعادة القراءة عبر {ocrProviderLabel(ocrProvider)}</span>
                      </button>
                      {(() => {
                        const altProvider: OcrProvider =
                          (lastUsedProvider || ocrProvider) === "gemini" ? "openai" : "gemini";
                        return (
                          <button
                            type="button"
                            disabled={isScanning}
                            onClick={() => {
                              handleSelectOcrProvider(altProvider);
                              void runBatchOcr(frontImage, backImage, true, altProvider);
                            }}
                            className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg flex items-center gap-1 font-bold text-[11px] cursor-pointer disabled:opacity-50"
                          >
                            <Sparkles className="w-3.5 h-3.5" />
                            <span>تجربة عبر {ocrProviderLabel(altProvider)}</span>
                          </button>
                        );
                      })()}
                    </>
                  )}
                  <button
                    type="button"
                    disabled={isScanning}
                    onClick={handleReset}
                    className="text-slate-600 hover:text-slate-900 flex items-center gap-1 font-bold text-[11px] cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>إعادة التصوير</span>
                  </button>
                </div>
              </div>

              {/* Cross-side National ID mismatch alert (lets employee compare front vs back in 1 click) */}
              {nidVerificationState === "mismatch" && mismatchBackNid && (
                <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 text-xs text-amber-950 flex flex-wrap items-center justify-between gap-2.5">
                  <div className="flex items-center gap-2 font-bold">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      تنبيه مراجعة: قراءة الرقم القومي في الوجه (<span className="font-mono">{nationalId}</span>) تختلف عن الظهر (<span className="font-mono">{mismatchBackNid}</span>). راجع الصورة أو اعتمد رقم الظهر.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setNationalId(mismatchBackNid);
                      const bd = extractBirthDateFromNationalId(mismatchBackNid);
                      if (bd) setBirthDate(bd);
                      setNidVerificationState("from_back");
                      setMismatchBackNid("");
                    }}
                    className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-lg text-[11px] font-extrabold cursor-pointer whitespace-nowrap"
                  >
                    اعتماد رقم الظهر ({mismatchBackNid})
                  </button>
                </div>
              )}

              {/* Quick completeness check banner when any extracted field looks partial */}
              {(() => {
                const nameWordCount = arabicName.trim() ? arabicName.trim().split(/\s+/).length : 0;
                const issues: string[] = [];
                if (frontImage && nameWordCount > 0 && nameWordCount < 4) {
                  issues.push("الاسم أقل من 4 مقاطع — يرجى التأكد من عدم نقص مقطع من السطر الأول أو الثاني");
                }
                if (frontImage && nationalId.trim().length > 0 && nationalId.trim().length !== 14) {
                  issues.push(`الرقم القومي يحتوي على ${nationalId.trim().length} أرقام فقط بدلاً من 14`);
                }
                if (backImage && !profession.trim()) {
                  issues.push("لم يتم التقاط المهنة من ظهر البطاقة — راجع صورة الظهر أو أعد التصوير بإضاءة أوضح");
                }
                if (issues.length === 0) return null;
                return (
                  <div className="bg-amber-50/90 border border-amber-200 rounded-2xl px-3.5 py-2.5 text-xs text-amber-900 space-y-1">
                    {issues.map((issue, idx) => (
                      <div key={idx} className="flex items-center gap-2 font-bold">
                        <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                        <span>{issue}</span>
                      </div>
                    ))}
                  </div>
                );
              })()}

              {/* Form Fields Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">

                {/* Arabic Name */}
                <div className="space-y-1.5">
                  <label className="text-xs sm:text-sm font-extrabold text-black block">
                    الاسم بالكامل (عربي) <span className="text-rose-500">*</span>
                  </label>
                  <input
                    type="text"
                    value={arabicName}
                    onChange={(e) => {
                      setArabicName(e.target.value);
                      autoTranslateName(e.target.value);
                    }}
                    placeholder="الاسم الرباعي كما في البطاقة..."
                    className="w-full bg-white border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm sm:text-base font-bold text-black placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                {/* English Name */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-xs sm:text-sm font-extrabold text-black block">
                      الاسم بالإنجليزي (مترجم تلقائياً)
                    </label>
                    <button
                      type="button"
                      onClick={() => setShowEnKeyboard((v) => !v)}
                      className="px-2 py-0.5 rounded-md bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 text-[10.5px] font-black flex items-center gap-1 cursor-pointer"
                    >
                      <Keyboard className="w-3.5 h-3.5" />
                      <span>{showEnKeyboard ? "إخفاء الحروف" : "لوحة الحروف A-Z"}</span>
                    </button>
                  </div>
                  <input
                    type="text"
                    dir="ltr"
                    value={englishName}
                    onChange={(e) => setEnglishName(e.target.value.toUpperCase())}
                    placeholder="FULL ENGLISH NAME..."
                    className="w-full bg-white border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm sm:text-base font-mono font-bold text-black placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                  />
                  {showEnKeyboard && (
                    <OnScreenEnglishKeyboard
                      compact
                      targetLabel="الاسم بالإنجليزي"
                      onInsertChar={(ch) => setEnglishName((prev) => (prev + ch).toUpperCase())}
                      onBackspace={() => setEnglishName((prev) => prev.slice(0, -1))}
                      onClear={() => setEnglishName("")}
                      onClose={() => setShowEnKeyboard(false)}
                    />
                  )}
                </div>

                {/* National ID */}
                <div className="space-y-1.5">
                  <label className="text-xs sm:text-sm font-extrabold text-black block">
                    الرقم القومي (14 رقم) {!invoiceDirectMode && <span className="text-rose-500">*</span>}
                  </label>
                  <input
                    type="text"
                    maxLength={14}
                    value={nationalId}
                    onChange={(e) => {
                      const val = normalizeDigits(e.target.value).replace(/\D/g, "").slice(0, 14);
                      setNationalId(val);
                      if (val.length === 14) {
                        const bd = extractBirthDateFromNationalId(val);
                        if (bd) setBirthDate(bd);
                      }
                    }}
                    placeholder="29508121601234"
                    className="w-full bg-white border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm sm:text-base font-mono font-bold text-black placeholder:text-slate-400 tracking-wider focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                {/* Birth Date */}
                <div className="space-y-1.5">
                  <label className="text-xs sm:text-sm font-extrabold text-black block">تاريخ الميلاد</label>
                  <input
                    type="date"
                    value={birthDate}
                    onChange={(e) => setBirthDate(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm sm:text-base font-mono font-bold text-black focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                {/* Profession */}
                <div className="space-y-1.5">
                  <label className="text-xs sm:text-sm font-extrabold text-black block">
                    المهنة (من ظهر البطاقة)
                  </label>
                  <input
                    type="text"
                    maxLength={160}
                    value={profession}
                    onChange={(e) => setProfession(e.target.value)}
                    placeholder="المهنة (مثال: محاسب، طالب، ربة منزل...)"
                    className="w-full bg-white border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm sm:text-base font-bold text-black placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                {/* Phone Number (Optional) */}
                <div className="space-y-1.5">
                  <label className="text-xs sm:text-sm font-extrabold text-black block">رقم الهاتف (اختياري)</label>
                  <input
                    type="tel"
                    maxLength={11}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value.replace(/\D/g, ""))}
                    placeholder="01XXXXXXXXX"
                    className="w-full bg-white border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm sm:text-base font-mono font-bold text-black placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                  />
                </div>

                {/* Applicant Capacity */}
                <div className="space-y-1.5 sm:col-span-2">
                  <label className="text-xs sm:text-sm font-extrabold text-black block">صفة مقدم الطلب (اختياري)</label>
                  <select
                    value={applicantCapacity}
                    onChange={(e) => setApplicantCapacity(e.target.value)}
                    className="w-full bg-white border border-slate-300 rounded-xl px-3.5 py-2.5 text-sm sm:text-base font-bold text-black focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="">-- اختر صفة مقدم الطلب إن رغبت --</option>
                    {applicantCapacities.map((cap) => (
                      <option key={cap} value={cap} className="text-black font-bold">
                        {cap}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              {/* Scanned images preview strip (click to zoom for easy verification) */}
              {(frontImage || backImage) && (
                <div className="space-y-2 pt-1">
                  <div className="flex flex-wrap items-center gap-3">
                    {frontImage && (
                      <button
                        type="button"
                        onClick={() => setZoomedPreview({ src: frontImage, label: "وجه البطاقة" })}
                        className="group relative border border-slate-200 hover:border-indigo-400 rounded-xl p-1.5 bg-slate-50 transition-all cursor-pointer text-center"
                        title="اضغط لتكبير صورة وجه البطاقة والمراجعة"
                      >
                        <img src={frontImage} alt="وجه البطاقة" className="w-32 h-20 object-cover rounded-lg" />
                        <span className="text-[10px] font-bold text-slate-600 group-hover:text-indigo-700 block mt-1">
                          وجه البطاقة (اضغط للتكبير)
                        </span>
                      </button>
                    )}
                    {backImage && (
                      <button
                        type="button"
                        onClick={() => setZoomedPreview({ src: backImage, label: "ظهر البطاقة" })}
                        className="group relative border border-slate-200 hover:border-indigo-400 rounded-xl p-1.5 bg-slate-50 transition-all cursor-pointer text-center"
                        title="اضغط لتكبير صورة ظهر البطاقة والمراجعة"
                      >
                        <img src={backImage} alt="ظهر البطاقة" className="w-32 h-20 object-cover rounded-lg" />
                        <span className="text-[10px] font-bold text-slate-600 group-hover:text-indigo-700 block mt-1">
                          ظهر البطاقة (اضغط للتكبير)
                        </span>
                      </button>
                    )}
                  </div>

                  {zoomedPreview && (
                    <div className="border border-indigo-200 bg-slate-900 rounded-2xl p-3 space-y-2">
                      <div className="flex items-center justify-between text-xs text-white font-bold">
                        <span>معاينة مكبّرة: {zoomedPreview.label}</span>
                        <button
                          type="button"
                          onClick={() => setZoomedPreview(null)}
                          className="px-2.5 py-1 bg-white/15 hover:bg-white/25 rounded-lg text-[11px] cursor-pointer"
                        >
                          إغلاق التكبير
                        </button>
                      </div>
                      <img
                        src={zoomedPreview.src}
                        alt={zoomedPreview.label}
                        className="w-full max-h-[380px] object-contain rounded-xl bg-black"
                      />
                    </div>
                  )}
                </div>
              )}

              {/* Extracted Raw Text Panel (Stage 1 OpenAI OCR Transcript + Re-parse Action) */}
              {(rawFrontText || rawBackText) && (
                <div className="border border-slate-200 rounded-2xl bg-slate-50/80 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowRawTextPanel((prev) => !prev)}
                    className="w-full px-4 py-2.5 flex items-center justify-between gap-2 text-xs font-extrabold text-slate-800 hover:bg-slate-100/80 transition-colors cursor-pointer"
                  >
                    <span className="flex items-center gap-2">
                      <FileText className="w-4 h-4 text-indigo-600" />
                      <span>
                        النص الكامل المستخرج من البطاقة عبر {ocrProviderLabel(lastUsedProvider || ocrProvider)} (اضغط للعرض أو التعديل)
                      </span>
                    </span>
                    {showRawTextPanel ? (
                      <ChevronUp className="w-4 h-4 text-slate-500" />
                    ) : (
                      <ChevronDown className="w-4 h-4 text-slate-500" />
                    )}
                  </button>

                  {showRawTextPanel && (
                    <div className="p-3.5 pt-1 border-t border-slate-200 space-y-3 bg-white">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {rawFrontText && (
                          <div className="space-y-1">
                            <label className="text-[11px] font-extrabold text-slate-700 block">
                              نص وجه البطاقة المستخرج:
                            </label>
                            <textarea
                              rows={5}
                              value={rawFrontText}
                              onChange={(e) => setRawFrontText(e.target.value)}
                              className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-xs font-bold text-slate-900 leading-relaxed focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                            />
                          </div>
                        )}
                        {rawBackText && (
                          <div className="space-y-1">
                            <label className="text-[11px] font-extrabold text-slate-700 block">
                              نص ظهر البطاقة المستخرج:
                            </label>
                            <textarea
                              rows={5}
                              value={rawBackText}
                              onChange={(e) => setRawBackText(e.target.value)}
                              className="w-full bg-slate-50 border border-slate-300 rounded-xl p-2.5 text-xs font-bold text-slate-900 leading-relaxed focus:outline-hidden focus:ring-2 focus:ring-indigo-500"
                            />
                          </div>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={handleCopyRawText}
                          className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 rounded-lg text-[11px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Copy className="w-3.5 h-3.5" />
                          <span>{copiedRawText ? "تم نسخ النص ✓" : "نسخ النص المستخرج"}</span>
                        </button>

                        <button
                          type="button"
                          disabled={isReparsingText}
                          onClick={handleReparseFromRawText}
                          className="px-3.5 py-1.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-60 text-white rounded-lg text-[11px] font-extrabold flex items-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isReparsingText ? "animate-spin" : ""}`} />
                          <span>
                            {isReparsingText
                              ? "جاري تحديث الخانات..."
                              : `إعادة استخراج الخانات من النص عبر ${ocrProviderLabel(ocrProvider)}`}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

        </div>

        {/* Modal Footer Actions */}
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => {
              stopCamera();
              onClose();
            }}
            className="px-4 py-2 border border-slate-300 text-slate-700 hover:bg-slate-200 rounded-xl text-xs font-bold transition-all cursor-pointer"
          >
            إغلاق
          </button>

          {idStep === "verify" ? (
            <div className="flex items-center gap-2">
              {!invoiceDirectMode && (
                <button
                  type="button"
                  onClick={() => handleSave(false)}
                  className="px-4 py-2.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs cursor-pointer transition-all"
                >
                  <span>حفظ في العملاء المحتملين</span>
                </button>
              )}

              {allowDirectUse && (
                <button
                  type="button"
                  onClick={() => handleSave(true)}
                  className="px-5 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs sm:text-sm font-extrabold flex items-center gap-1.5 shadow-md cursor-pointer transition-all"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>
                    {confirmButtonLabel ||
                      (targetCustomerLabel
                        ? `إدراج في ${targetCustomerLabel}`
                        : "إدراج البيانات في الفاتورة")}
                  </span>
                </button>
              )}
            </div>
          ) : (
            <div className="text-xs text-slate-500">
              {idStep === "front"
                ? "الخطوة 1 من 2: صوّر وجه البطاقة أولاً"
                : "الخطوة 2 من 2: صوّر ظهر البطاقة لاستخراج جميع البيانات معاً"}
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
