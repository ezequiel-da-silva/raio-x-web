"use client";

import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
} from "react";
import {
  Globe,
  Loader2,
  Search,
  CheckCircle2,
  AlertCircle,
  X,
  ImagePlus,
  Zap,
  ScrollText,
} from "lucide-react";

export type AnalysisMode = "fold" | "full";

export type AnalysisStage =
  | "idle"
  | "scraping"
  | "screenshot"
  | "deterministic"
  | "analyzing_ai"
  | "complete"
  | "error";

interface UrlInputBarProps {
  onAnalyze: (url: string) => void;
  onUploadImage?: (file: File, contextUrl?: string) => void;
  onCancel?: () => void;
  mode: AnalysisMode;
  onModeChange: (mode: AnalysisMode) => void;
  stage: AnalysisStage;
  statusMessage: string;
  isLoading: boolean;
}

const STEPS: { key: AnalysisStage; label: string }[] = [
  { key: "scraping", label: "Scraping" },
  { key: "screenshot", label: "Captura 1440×900" },
  { key: "deterministic", label: "DNA Local" },
  { key: "analyzing_ai", label: "IA Multimodal" },
  { key: "complete", label: "Concluído" },
];

const STAGE_PROGRESS: Record<AnalysisStage, number> = {
  idle: 0,
  scraping: 20,
  screenshot: 42,
  deterministic: 62,
  analyzing_ai: 84,
  complete: 100,
  error: 0,
};

function getStepIndex(stage: AnalysisStage): number {
  return STEPS.findIndex((s) => s.key === stage);
}

function validateUrlInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return "Digite a URL de um site para analisar.";
  }

  const normalized = /^https?:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;

  try {
    const parsed = new URL(normalized);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return "Use apenas URLs http:// ou https://.";
    }
    if (!parsed.hostname.includes(".")) {
      return "Informe um domínio válido (ex: stripe.com ou https://linear.app).";
    }
    return null;
  } catch {
    return "Formato de URL inválido. Exemplo: https://vercel.com";
  }
}

export function UrlInputBar({
  onAnalyze,
  onUploadImage,
  onCancel,
  mode,
  onModeChange,
  stage,
  statusMessage,
  isLoading,
}: UrlInputBarProps) {
  const [url, setUrl] = useState("");
  const [validationError, setValidationError] = useState<string | null>(null);
  const [progressDismissed, setProgressDismissed] = useState(false);
  const [progressFading, setProgressFading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (stage === "idle") {
      setProgressDismissed(false);
      setProgressFading(false);
      return;
    }

    if (stage !== "complete") {
      setProgressDismissed(false);
      setProgressFading(false);
      return;
    }

    // Mantém a barra de progresso visível por alguns segundos após concluir e depois sai suavemente
    const fadeTimer = setTimeout(() => {
      setProgressFading(true);
    }, 5000);

    const hideTimer = setTimeout(() => {
      setProgressDismissed(true);
    }, 5600);

    return () => {
      clearTimeout(fadeTimer);
      clearTimeout(hideTimer);
    };
  }, [stage]);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !onUploadImage) return;
    setValidationError(null);
    onUploadImage(file, url.trim() || undefined);
  };

  const handleSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const err = validateUrlInput(url);
    if (err) {
      setValidationError(err);
      return;
    }
    setValidationError(null);
    onAnalyze(url.trim());
  };

  const progress = STAGE_PROGRESS[stage];
  const currentStepIdx = getStepIndex(stage);
  const showProgress = stage !== "idle" && stage !== "error" && !progressDismissed;

  return (
    <div className="w-full space-y-4">
      <form onSubmit={handleSubmit} className="w-full" noValidate>
        <div
          className={`flex flex-col sm:flex-row items-stretch sm:items-center gap-2 rounded-2xl border bg-zinc-900/90 p-2 shadow-lg shadow-black/30 transition-colors ${
            validationError
              ? "border-rose-500/60"
              : "border-zinc-800 focus-within:border-indigo-500/70"
          }`}
        >
          <div className="flex flex-1 items-center gap-3 px-3 py-1.5">
            <Globe className="h-5 w-5 shrink-0 text-zinc-400" />
            <input
              type="url"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (validationError) setValidationError(null);
              }}
              placeholder="Cole a URL do site (ex: https://linear.app ou stripe.com)"
              disabled={isLoading}
              aria-label="URL do site para análise"
              className="w-full bg-transparent text-sm sm:text-base text-zinc-100 placeholder:text-zinc-500 focus:outline-none disabled:opacity-60"
            />
          </div>

          <div className="flex items-center gap-2">
            {onUploadImage && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={handleFileChange}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isLoading}
                  onClick={() => fileInputRef.current?.click()}
                  title="Enviar print manualmente (PNG, JPEG ou WebP até 5 MB)"
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-700/90 bg-zinc-800/80 px-3.5 py-2.5 text-sm font-medium text-zinc-200 transition hover:bg-zinc-700 hover:text-white disabled:cursor-not-allowed disabled:opacity-50 cursor-pointer shrink-0"
                >
                  <ImagePlus className="h-4 w-4 text-indigo-400" />
                  <span className="hidden sm:inline">Enviar print</span>
                </button>
              </>
            )}
            {isLoading && onCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-3.5 py-2.5 text-sm font-medium text-zinc-300 transition hover:bg-zinc-700 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" />
                Cancelar
              </button>
            )}
            <button
              type="submit"
              disabled={isLoading}
              className="inline-flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white shadow-sm shadow-indigo-500/30 transition hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-60 cursor-pointer"
            >
              {isLoading ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  Analisando...
                </>
              ) : (
                <>
                  <Search className="h-4 w-4" />
                  Analisar
                </>
              )}
            </button>
          </div>
        </div>

        {validationError && (
          <p className="mt-2 flex items-center gap-1.5 px-2 text-xs text-rose-400">
            <AlertCircle className="h-3.5 w-3.5 shrink-0" />
            {validationError}
          </p>
        )}

        {/* Seletor discreto de modo de captura */}
        <div className="mt-3 flex flex-wrap items-center justify-center gap-2 text-xs">
          <span className="text-zinc-500">Modo de captura:</span>
          <div
            role="radiogroup"
            aria-label="Modo de captura da página"
            className="inline-flex items-center rounded-xl border border-zinc-800 bg-zinc-900/80 p-1"
          >
            <button
              type="button"
              role="radio"
              aria-checked={mode === "fold"}
              disabled={isLoading}
              onClick={() => onModeChange("fold")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition cursor-pointer disabled:opacity-60 ${
                mode === "fold"
                  ? "bg-indigo-500/20 text-indigo-200 border border-indigo-500/40"
                  : "text-zinc-400 hover:text-zinc-200 border border-transparent"
              }`}
            >
              <Zap className="h-3.5 w-3.5" />
              Rápida (Above the Fold)
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={mode === "full"}
              disabled={isLoading}
              onClick={() => onModeChange("full")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition cursor-pointer disabled:opacity-60 ${
                mode === "full"
                  ? "bg-indigo-500/20 text-indigo-200 border border-indigo-500/40"
                  : "text-zinc-400 hover:text-zinc-200 border border-transparent"
              }`}
            >
              <ScrollText className="h-3.5 w-3.5" />
              Completa (Com Scroll)
            </button>
          </div>
        </div>
      </form>

      {showProgress && (
        <div
          className={`overflow-hidden transition-all duration-500 ease-out ${
            progressFading
              ? "opacity-0 -translate-y-2 max-h-0 pointer-events-none"
              : "opacity-100 translate-y-0 max-h-60"
          }`}
        >
          <div className="rounded-2xl border border-zinc-800/80 bg-zinc-900/60 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="flex items-center gap-2 font-medium text-zinc-200">
                {stage === "complete" ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-400" />
                ) : (
                  <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                )}
                {statusMessage}
              </span>
              <span className="font-mono text-zinc-400">{progress}%</span>
            </div>

            <div className="h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className={`h-full rounded-full transition-all duration-500 ease-out ${
                  stage === "complete" ? "bg-emerald-500" : "bg-indigo-500"
                }`}
                style={{ width: `${progress}%` }}
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 pt-1">
              {STEPS.map((step, idx) => {
                const isDone =
                  stage === "complete" ||
                  (currentStepIdx !== -1 && idx < currentStepIdx);
                const isActive = stage === step.key && stage !== "complete";

                return (
                  <div
                    key={step.key}
                    className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[11px] font-medium transition-colors ${
                      isDone
                        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
                        : isActive
                          ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-200"
                          : "border-zinc-800 bg-zinc-950/50 text-zinc-500"
                    }`}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                        isDone
                          ? "bg-emerald-400"
                          : isActive
                            ? "bg-indigo-400 animate-pulse"
                            : "bg-zinc-700"
                      }`}
                    />
                    <span className="truncate">{step.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
