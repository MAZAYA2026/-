import React, { useState } from "react";
import { Delete, ArrowLeft, Eraser, Keyboard, X } from "lucide-react";

interface OnScreenEnglishKeyboardProps {
  targetLabel?: string;
  onInsertChar: (char: string) => void;
  onBackspace: () => void;
  onClear?: () => void;
  onNextSlot?: () => void;
  onClose?: () => void;
  compact?: boolean;
}

const QWERTY_ROWS: string[][] = [
  ["Q", "W", "E", "R", "T", "Y", "U", "I", "O", "P"],
  ["A", "S", "D", "F", "G", "H", "J", "K", "L"],
  ["Z", "X", "C", "V", "B", "N", "M"],
];

const ALPHA_ROWS: string[][] = [
  ["A", "B", "C", "D", "E", "F", "G", "H", "I"],
  ["J", "K", "L", "M", "N", "O", "P", "Q", "R"],
  ["S", "T", "U", "V", "W", "X", "Y", "Z"],
];

const LAYOUT_STORAGE_KEY = "mazaya_onscreen_en_kbd_layout_v1";

export default function OnScreenEnglishKeyboard({
  targetLabel,
  onInsertChar,
  onBackspace,
  onClear,
  onNextSlot,
  onClose,
  compact = false,
}: OnScreenEnglishKeyboardProps) {
  const [layout, setLayout] = useState<"qwerty" | "alpha">(() => {
    try {
      const saved = localStorage.getItem(LAYOUT_STORAGE_KEY);
      return saved === "alpha" ? "alpha" : "qwerty";
    } catch {
      return "qwerty";
    }
  });

  const toggleLayout = () => {
    const next = layout === "qwerty" ? "alpha" : "qwerty";
    setLayout(next);
    try {
      localStorage.setItem(LAYOUT_STORAGE_KEY, next);
    } catch {
      // ignore storage errors
    }
  };

  const rows = layout === "qwerty" ? QWERTY_ROWS : ALPHA_ROWS;

  return (
    <div
      dir="rtl"
      className={`rounded-xl border-2 border-indigo-200 bg-white shadow-xs select-none ${
        compact ? "p-2 space-y-1.5" : "p-2.5 space-y-2"
      }`}
    >
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 border-b border-slate-100 pb-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-black text-indigo-950">
          <Keyboard className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
          <span>لوحة الحروف الإنجليزية (بدون تغيير لغة الكيبورد)</span>
          {targetLabel && (
            <span className="px-2 py-0.5 rounded-md bg-indigo-50 border border-indigo-200 text-indigo-900 text-[10.5px]">
              الكتابة في: {targetLabel}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleLayout}
            className="px-2 py-0.5 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-200 text-[10px] font-black cursor-pointer transition-colors"
            title="التبديل بين ترتيب لوحة المفاتيح QWERTY والترتيب الأبجدي A-Z"
          >
            {layout === "qwerty" ? "ترتيب: QWERTY ⇄ A-Z" : "ترتيب: A-Z ⇄ QWERTY"}
          </button>
          {onClose && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onClose}
              className="p-1 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
              title="إخفاء لوحة الحروف"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Letter Rows (LTR so Q..P / A..Z read naturally left-to-right) */}
      <div dir="ltr" className="space-y-1.5">
        {rows.map((row, rIdx) => (
          <div key={rIdx} className="flex items-center justify-center gap-1">
            {row.map((letter) => (
              <button
                key={letter}
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => onInsertChar(letter)}
                className={`flex-1 max-w-[44px] ${
                  compact ? "h-8 text-xs" : "h-9 text-sm"
                } rounded-lg bg-slate-50 hover:bg-indigo-600 hover:text-white active:scale-95 border border-slate-300 hover:border-indigo-600 font-mono font-black text-slate-900 shadow-[0_1px_0_rgba(15,23,42,0.12)] transition-all cursor-pointer flex items-center justify-center`}
              >
                {letter}
              </button>
            ))}
          </div>
        ))}

        {/* Bottom Utility Row: Space, Hyphen, Backspace, Clear, Next Word */}
        <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onInsertChar("-")}
            className="px-2.5 h-8 rounded-lg bg-slate-100 hover:bg-indigo-600 hover:text-white active:scale-95 border border-slate-300 font-mono font-black text-xs text-slate-800 cursor-pointer transition-all"
            title="شرطة (-)"
          >
            -
          </button>

          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onInsertChar(" ")}
            className="flex-1 min-w-[110px] max-w-[220px] h-8 rounded-lg bg-slate-100 hover:bg-slate-200 active:scale-95 border border-slate-300 font-cairo font-black text-[11px] text-slate-800 cursor-pointer transition-all"
          >
            مسافة (Space)
          </button>

          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={onBackspace}
            className="px-3 h-8 rounded-lg bg-amber-50 hover:bg-amber-100 active:scale-95 border border-amber-300 text-amber-950 font-cairo font-black text-[11px] flex items-center gap-1 cursor-pointer transition-all"
            title="حذف آخر حرف"
          >
            <Delete className="w-3.5 h-3.5" />
            <span>حذف حرف</span>
          </button>

          {onClear && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onClear}
              className="px-2.5 h-8 rounded-lg bg-rose-50 hover:bg-rose-100 active:scale-95 border border-rose-200 text-rose-800 font-cairo font-black text-[11px] flex items-center gap-1 cursor-pointer transition-all"
              title="مسح الخانة الحالية"
            >
              <Eraser className="w-3.5 h-3.5" />
              <span>مسح الخانة</span>
            </button>
          )}

          {onNextSlot && (
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={onNextSlot}
              className="px-3 h-8 rounded-lg bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-cairo font-black text-[11px] flex items-center gap-1 cursor-pointer transition-all"
              title="الانتقال للكلمة التالية"
            >
              <span>الكلمة التالية</span>
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
