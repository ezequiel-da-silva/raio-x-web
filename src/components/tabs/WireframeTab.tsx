"use client";

import { LayoutTemplate, Layers } from "lucide-react";
import type { AnalysisResult } from "@/lib/ai/schema";

interface WireframeTabProps {
  blocks?: AnalysisResult["wireframe_blocks"];
  metadata?: AnalysisResult["metadata"];
  isAiLoading?: boolean;
}

const HEIGHT_CLASSES: Record<"sm" | "md" | "lg", string> = {
  sm: "min-h-[76px]",
  md: "min-h-[128px]",
  lg: "min-h-[196px]",
};

const HEIGHT_LABELS: Record<"sm" | "md" | "lg", string> = {
  sm: "Compacto (SM)",
  md: "Médio (MD)",
  lg: "Destaque (LG)",
};

const PAGE_TYPE_LABELS: Record<AnalysisResult["metadata"]["page_type"], string> = {
  homepage: "Homepage",
  landing_page: "Landing Page",
  product_page: "Página de Produto",
  other: "Outro",
};

export function WireframeTab({ blocks, metadata, isAiLoading }: WireframeTabProps) {
  if (!blocks) {
    return (
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6 space-y-4 animate-tab-enter">
        <div className="flex items-center gap-2 text-sm text-zinc-400">
          <LayoutTemplate className="h-4 w-4 text-indigo-400" />
          {isAiLoading
            ? "Mapeando arquitetura de informação e blocos estruturais..."
            : "Os blocos do wireframe aparecerão aqui após a análise."}
        </div>
        <div className="space-y-3">
          <div className="h-16 animate-pulse rounded-xl bg-zinc-800/60" />
          <div className="h-40 animate-pulse rounded-xl bg-zinc-800/60" />
          <div className="h-28 animate-pulse rounded-xl bg-zinc-800/60" />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-tab-enter">
      {metadata && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">
              Nicho Detectado
            </div>
            <div className="mt-1 text-sm font-semibold text-zinc-100">
              {metadata.detected_niche}
            </div>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">
              Tipo de Página
            </div>
            <div className="mt-1 text-sm font-semibold text-zinc-100">
              {PAGE_TYPE_LABELS[metadata.page_type]}
            </div>
          </div>
          <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
            <div className="text-[11px] uppercase tracking-wider text-zinc-500">
              Tom de Design
            </div>
            <div className="mt-1 text-sm font-semibold text-zinc-100">
              {metadata.design_tone}
            </div>
          </div>
        </div>
      )}

      {/* Moldura de browser simulando o esqueleto da página */}
      <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/50">
        <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
            <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
            <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
            <span className="ml-2 flex items-center gap-1.5 text-xs font-medium text-zinc-400">
              <Layers className="h-3.5 w-3.5" />
              Esqueleto Estrutural ({blocks.length} blocos)
            </span>
          </div>
          <span className="font-mono text-[11px] text-zinc-500">1440px Desktop</span>
        </div>

        <div className="mx-auto max-w-4xl space-y-3 p-5 sm:p-6">
          {blocks.map((block, index) => (
            <div
              key={`${block.id}-${index}`}
              className={`relative flex flex-col justify-between rounded-xl border border-dashed border-zinc-600/80 bg-zinc-800/45 p-4 sm:p-5 transition hover:border-zinc-500 hover:bg-zinc-800/65 ${HEIGHT_CLASSES[block.relative_height]}`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-6 w-6 items-center justify-center rounded-md bg-zinc-700/80 font-mono text-xs font-semibold text-zinc-200">
                    {String(index + 1).padStart(2, "0")}
                  </span>
                  <h4 className="text-sm sm:text-base font-semibold text-zinc-100">
                    {block.label}
                  </h4>
                </div>
                <div className="flex items-center gap-2">
                  <span className="rounded-md bg-zinc-900/80 px-2 py-0.5 font-mono text-[11px] text-zinc-400">
                    #{block.id}
                  </span>
                  <span className="rounded-md border border-zinc-700 bg-zinc-900/60 px-2 py-0.5 text-[11px] font-medium text-zinc-300">
                    {HEIGHT_LABELS[block.relative_height]}
                  </span>
                </div>
              </div>

              {/* Linhas sutis de wireframe decorativo */}
              <div className="my-3 space-y-1.5 opacity-35">
                <div className="h-2 w-1/3 rounded bg-zinc-500" />
                {block.relative_height !== "sm" && (
                  <div className="h-2 w-2/3 rounded bg-zinc-600" />
                )}
              </div>

              <p className="text-xs sm:text-sm leading-relaxed text-zinc-300">
                {block.purpose}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
