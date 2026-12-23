"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  Loader2,
  Play,
  RefreshCw,
  Sparkles,
  Square,
  Timer,
  Wand2,
} from "lucide-react";
import type { AnalysisResult } from "@/lib/ai/schema";
import type { CaptureTile } from "@/lib/capture/tiles";
import type { CaptureInfo } from "@/lib/scraper/browser";
import type { RedesignQueueStatus } from "@/hooks/useRedesignQueue";
import { getRedesignProgress } from "@/lib/redesign/parts";
import { isPartialAnalysis } from "@/lib/storage/history";
import { BeforeAfterSlider } from "@/components/BeforeAfterSlider";
import { formatCodeSnippet } from "@/utils/formatCode";

interface RedesignTabProps {
  screenshotBase64?: string | null;
  captureTiles?: CaptureTile[];
  mobileTiles?: CaptureTile[];
  screenshotMimeType?: string;
  captureInfo?: CaptureInfo;
  surfaceColor?: string;
  result?: AnalysisResult | null;
  queueStatus: RedesignQueueStatus;
  onStopQueue: () => void;
  onContinueQueue: () => void;
  isAiLoading?: boolean;
  partialError?: string | null;
  onRetryRedesign?: () => void;
}

interface RedesignProgressProps {
  progress: { done: number; total: number };
  status: RedesignQueueStatus;
  onStop: () => void;
  onContinue: () => void;
}

/** Andamento das partes. O anúncio para leitores de tela fica em `page.tsx`. */
function RedesignProgress({ progress, status, onStop, onContinue }: RedesignProgressProps) {
  const { done, total } = progress;
  const isGenerating = status.kind === "generating";
  const isWaiting = status.kind === "waiting";
  const isRunning = isGenerating || isWaiting;
  const Icon = isGenerating ? Loader2 : isWaiting ? Timer : AlertTriangle;

  let title = `Redesign com ${done} de ${total} partes prontas`;
  let detail = "As partes prontas estão salvas e não serão geradas de novo.";
  if (isGenerating) {
    title = `Gerando parte ${status.partNumber} de ${status.total}: ${status.label}`;
    detail = "Mantenha esta aba aberta. As outras abas de resultado já podem ser usadas.";
  } else if (isWaiting) {
    title = `Limite por minuto do Gemini atingido. Continuando em ${status.secondsLeft}s.`;
    detail = `Falta a parte ${status.partNumber} de ${status.total}: ${status.label}`;
  } else if (status.kind === "stopped") {
    detail = status.reason;
  } else if (done === 0) {
    detail = "DNA Visual, Wireframe e Auditoria UX já estão prontos. Falta só o Redesign.";
  }

  return (
    <div
      className={`rounded-2xl border p-4 sm:p-5 space-y-3.5 ${
        isGenerating
          ? "border-indigo-500/30 bg-indigo-950/20"
          : "border-amber-500/30 bg-amber-950/20"
      }`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <Icon
            className={`mt-0.5 h-4 w-4 shrink-0 ${
              isGenerating ? "animate-spin text-indigo-400" : "text-amber-400"
            }`}
          />
          <div className="min-w-0 space-y-1">
            <p className="break-words text-sm font-semibold tabular-nums text-zinc-100">
              {title}
            </p>
            <p className="break-words text-xs text-zinc-300">{detail}</p>
          </div>
        </div>
        {/* Um só botão, para o foco do teclado não se perder ao parar ou continuar */}
        <button
          type="button"
          onClick={isRunning ? onStop : onContinue}
          className={`min-h-10 md:min-h-0 inline-flex shrink-0 items-center justify-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition cursor-pointer ${
            isRunning
              ? "border-zinc-700 bg-zinc-800 text-zinc-200 hover:bg-zinc-700"
              : "border-indigo-500 bg-indigo-600 text-white hover:bg-indigo-500"
          }`}
        >
          {isRunning ? <Square className="h-3 w-3" /> : <Play className="h-3.5 w-3.5" />}
          {isRunning ? "Parar" : "Continuar a partir daqui"}
        </button>
      </div>
      <div aria-hidden="true" className="flex gap-1.5">
        {Array.from({ length: total }, (_, index) => (
          <span
            key={index}
            className={`h-1.5 flex-1 rounded-full ${
              index < done
                ? "bg-emerald-400"
                : index === done && isGenerating
                  ? "animate-pulse bg-indigo-400"
                  : "bg-zinc-700"
            }`}
          />
        ))}
      </div>
    </div>
  );
}

export function RedesignTab({
  screenshotBase64,
  captureTiles,
  mobileTiles,
  screenshotMimeType = "image/jpeg",
  captureInfo,
  surfaceColor,
  result,
  queueStatus,
  onStopQueue,
  onContinueQueue,
  isAiLoading,
  partialError,
  onRetryRedesign,
}: RedesignTabProps) {
  const [copied, setCopied] = useState(false);
  const isFullMode = Boolean(captureTiles?.length);
  const redesignHero = result?.redesign_hero;
  const progressBar = result && isPartialAnalysis(result) && (
    <RedesignProgress
      progress={getRedesignProgress(result)}
      status={queueStatus}
      onStop={onStopQueue}
      onContinue={onContinueQueue}
    />
  );

  const formattedHtml = useMemo(
    () =>
      redesignHero
        ? formatCodeSnippet(redesignHero.html_tailwind, "html")
        : "",
    [redesignHero]
  );

  const handleCopy = async () => {
    if (!formattedHtml) return;
    try {
      await navigator.clipboard.writeText(formattedHtml);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Fallback silencioso
    }
  };

  if (!redesignHero || !redesignHero.html_tailwind || !screenshotBase64) {
    if (progressBar) {
      return (
        <div className="space-y-6 animate-tab-enter">
          {progressBar}
          {queueStatus.kind === "generating" && (
            <div className="aspect-[16/10] w-full animate-pulse rounded-2xl bg-zinc-800/60" />
          )}
        </div>
      );
    }

    if (!isAiLoading && partialError) {
      return (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-950/20 p-6 sm:p-8 space-y-4 animate-tab-enter">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400 mt-0.5" />
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-amber-100">
                Redesign HTML temporariamente indisponível
              </h3>
              <p className="text-xs sm:text-sm leading-relaxed text-amber-200/85">
                {partialError}
              </p>
            </div>
          </div>

          {onRetryRedesign && (
            <button
              type="button"
              onClick={onRetryRedesign}
              className="min-h-10 md:min-h-0 inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-xs font-semibold text-white shadow-md shadow-indigo-500/25 transition hover:bg-indigo-600 cursor-pointer"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Tentar novamente
            </button>
          )}
        </div>
      );
    }

    return (
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6 space-y-4 animate-tab-enter">
        <div className="flex items-center gap-2 text-sm text-zinc-400">
          <Wand2 className="h-4 w-4 text-indigo-400" />
          {isAiLoading
            ? isFullMode
              ? "Gerando proposta de redesign completo da página em HTML + Tailwind CSS..."
              : "Gerando proposta de redesign em HTML + Tailwind CSS..."
            : "O comparador Antes/Depois e o código do redesign aparecerão aqui."}
        </div>
        <div className="aspect-[16/10] w-full animate-pulse rounded-2xl bg-zinc-800/60" />
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-tab-enter">
      {progressBar}

      {/* Comparador Interativo Antes / Depois + Preview Mobile */}
      <BeforeAfterSlider
        originalScreenshotBase64={screenshotBase64}
        captureTiles={captureTiles}
        mobileTiles={mobileTiles}
        originalScreenshotMimeType={screenshotMimeType}
        captureInfo={captureInfo}
        surfaceColor={surfaceColor}
        redesignHtmlTailwind={redesignHero.html_tailwind}
      />

      {/* Justificativa de Design */}
      <div className="rounded-2xl border border-indigo-500/25 bg-indigo-950/20 p-5 sm:p-6 space-y-2.5">
        <div className="flex items-center gap-2 text-sm font-semibold text-indigo-200">
          <Sparkles className="h-4 w-4 text-indigo-400" />
          Justificativa de Design
        </div>
        <p className="text-sm leading-relaxed text-zinc-200">
          {redesignHero.design_rationale}
        </p>
      </div>

      {/* Código HTML + Tailwind */}
      <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60">
        <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
          <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
            <Code2 className="h-4 w-4 text-indigo-400" />
            {isFullMode
              ? "Código HTML + Tailwind CSS (Redesign Completo)"
              : "Código HTML + Tailwind CSS (Redesign)"}
          </div>
          <button
            type="button"
            onClick={handleCopy}
            className="min-h-10 md:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700 cursor-pointer"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-400" />
                Código copiado
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" />
                Copiar HTML/Tailwind
              </>
            )}
          </button>
        </div>
        <pre className="max-h-96 overflow-auto whitespace-pre bg-zinc-950/80 p-4 font-mono text-xs leading-relaxed text-zinc-300">
          <code>{formattedHtml}</code>
        </pre>
      </div>
    </div>
  );
}
