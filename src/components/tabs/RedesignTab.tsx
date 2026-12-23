"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Code2,
  Copy,
  RefreshCw,
  Sparkles,
  Wand2,
} from "lucide-react";
import type { AnalysisResult } from "@/lib/ai/schema";
import type { CaptureInfo } from "@/lib/scraper/browser";
import { BeforeAfterSlider } from "@/components/BeforeAfterSlider";
import { formatCodeSnippet } from "@/utils/formatCode";

interface RedesignTabProps {
  screenshotBase64?: string | null;
  fullPageScreenshotBase64?: string | null;
  mobileScreenshotBase64?: string | null;
  screenshotMimeType?: string;
  captureInfo?: CaptureInfo;
  surfaceColor?: string;
  redesignHero?: AnalysisResult["redesign_hero"];
  isAiLoading?: boolean;
  partialError?: string | null;
  onRetryRedesign?: () => void;
}

export function RedesignTab({
  screenshotBase64,
  fullPageScreenshotBase64,
  mobileScreenshotBase64,
  screenshotMimeType = "image/jpeg",
  captureInfo,
  surfaceColor,
  redesignHero,
  isAiLoading,
  partialError,
  onRetryRedesign,
}: RedesignTabProps) {
  const [copied, setCopied] = useState(false);
  const isFullMode = Boolean(fullPageScreenshotBase64);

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
    // Sem `redesignHero`, a IA não entregou nada; com ele vazio, só o HTML ficou pendente
    const isOnlyRedesignPending = Boolean(redesignHero);
    if (!isAiLoading && onRetryRedesign && (partialError || isOnlyRedesignPending)) {
      return (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-950/20 p-6 sm:p-8 space-y-4 animate-tab-enter">
          <div className="flex items-start gap-3">
            <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400 mt-0.5" />
            <div className="space-y-1.5">
              <h3 className="text-sm font-semibold text-amber-100">
                {isOnlyRedesignPending
                  ? "Redesign ainda não gerado"
                  : "Redesign HTML temporariamente indisponível"}
              </h3>
              <p className="text-xs sm:text-sm leading-relaxed text-amber-200/85">
                {isOnlyRedesignPending
                  ? "DNA Visual, Wireframe e Auditoria UX já estão prontos. Falta só o HTML do Redesign."
                  : partialError}
              </p>
              {isOnlyRedesignPending && (
                <p className="text-xs text-zinc-400">
                  Se a análise tiver mais de 5 minutos, a captura e as outras abas podem ser refeitas.
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={onRetryRedesign}
            className="min-h-10 md:min-h-0 inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-xs font-semibold text-white shadow-md shadow-indigo-500/25 transition hover:bg-indigo-400 cursor-pointer"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            {isOnlyRedesignPending ? "Tentar gerar apenas o Redesign" : "Tentar novamente"}
          </button>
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
      {/* Comparador Interativo Antes / Depois + Preview Mobile */}
      <BeforeAfterSlider
        originalScreenshotBase64={screenshotBase64}
        fullPageScreenshotBase64={fullPageScreenshotBase64}
        mobileScreenshotBase64={mobileScreenshotBase64}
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
