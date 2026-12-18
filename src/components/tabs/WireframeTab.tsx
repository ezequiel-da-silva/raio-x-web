"use client";

import { useState } from "react";
import { LayoutTemplate, Layers, Columns2, Rows3 } from "lucide-react";
import type { AnalysisResult, WireframeBlock } from "@/lib/ai/schema";

interface WireframeTabProps {
  blocks?: AnalysisResult["wireframe_blocks"];
  metadata?: AnalysisResult["metadata"];
  screenshotBase64?: string | null;
  fullPageScreenshotBase64?: string | null;
  screenshotMimeType?: string;
  isAiLoading?: boolean;
}

const HEIGHT_CLASSES: Record<"sm" | "md" | "lg", string> = {
  sm: "min-h-[84px]",
  md: "min-h-[138px]",
  lg: "min-h-[208px]",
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

function BlockSkeleton({ block }: { block: WireframeBlock }) {
  const text = `${block.id} ${block.label}`.toLowerCase();

  // Navbar / Header / Menu
  if (
    text.includes("nav") ||
    text.includes("header") ||
    text.includes("cabeçalho") ||
    text.includes("cabecalho") ||
    text.includes("menu") ||
    text.includes("barra")
  ) {
    return (
      <div className="my-3 flex items-center justify-between gap-4 rounded-lg border border-zinc-700/60 bg-zinc-900/50 px-3 py-2.5 opacity-75">
        <div className="flex items-center gap-2">
          <div className="h-4 w-4 rounded bg-zinc-500/70" />
          <div className="h-2.5 w-16 rounded bg-zinc-500/70" />
        </div>
        <div className="hidden sm:flex items-center gap-3">
          <div className="h-2 w-10 rounded bg-zinc-600/80" />
          <div className="h-2 w-12 rounded bg-zinc-600/80" />
          <div className="h-2 w-10 rounded bg-zinc-600/80" />
          <div className="h-2 w-12 rounded bg-zinc-600/80" />
        </div>
        <div className="h-5 w-16 rounded-md bg-indigo-500/40 border border-indigo-400/30" />
      </div>
    );
  }

  // Hero / Produto principal (2 colunas)
  if (
    text.includes("hero") ||
    text.includes("proposta") ||
    text.includes("destaque") ||
    text.includes("produto") ||
    text.includes("galeria")
  ) {
    return (
      <div className="my-3 grid grid-cols-1 sm:grid-cols-12 gap-4 rounded-lg border border-zinc-700/60 bg-zinc-900/50 p-3.5 opacity-80">
        <div className="sm:col-span-7 flex flex-col justify-center space-y-2.5">
          <div className="h-2 w-24 rounded-full bg-indigo-500/35" />
          <div className="h-3.5 w-5/6 rounded bg-zinc-500/80" />
          <div className="h-3.5 w-3/5 rounded bg-zinc-500/70" />
          <div className="h-2 w-4/5 rounded bg-zinc-600/70" />
          <div className="flex items-center gap-2 pt-1">
            <div className="h-6 w-24 rounded-md bg-indigo-500/45 border border-indigo-400/30" />
            <div className="h-6 w-20 rounded-md border border-zinc-600 bg-zinc-800/80" />
          </div>
        </div>
        <div className="sm:col-span-5 flex flex-col justify-between rounded-lg border border-zinc-700/70 bg-zinc-800/60 p-3 min-h-[88px]">
          <div className="flex items-center justify-between">
            <div className="h-2 w-12 rounded bg-zinc-500/70" />
            <div className="h-2 w-8 rounded bg-emerald-500/40" />
          </div>
          <div className="grid grid-cols-3 gap-1.5 my-2">
            <div className="h-8 rounded bg-zinc-700/70" />
            <div className="h-8 rounded bg-zinc-700/70" />
            <div className="h-8 rounded bg-zinc-700/70" />
          </div>
          <div className="h-2 w-full rounded bg-zinc-700/80" />
        </div>
      </div>
    );
  }

  // Grade / Soluções / Recursos / Cards / Preços / Benefícios
  if (
    text.includes("grade") ||
    text.includes("grid") ||
    text.includes("soluç") ||
    text.includes("soluc") ||
    text.includes("recurso") ||
    text.includes("feature") ||
    text.includes("benef") ||
    text.includes("preço") ||
    text.includes("preco") ||
    text.includes("plano") ||
    text.includes("card")
  ) {
    return (
      <div className="my-3 grid grid-cols-3 gap-2.5 opacity-80">
        {[0, 1, 2].map((i) => (
          <div
            key={i}
            className="rounded-lg border border-zinc-700/60 bg-zinc-900/50 p-2.5 space-y-2"
          >
            <div className="h-5 w-5 rounded-md bg-zinc-600/70" />
            <div className="h-2.5 w-3/4 rounded bg-zinc-500/75" />
            <div className="h-2 w-full rounded bg-zinc-700/80" />
            <div className="h-2 w-2/3 rounded bg-zinc-700/80" />
          </div>
        ))}
      </div>
    );
  }

  // Prova social / Logos
  if (
    text.includes("logo") ||
    text.includes("social") ||
    text.includes("cliente") ||
    text.includes("parceiro") ||
    text.includes("marca")
  ) {
    return (
      <div className="my-3 flex items-center justify-around gap-3 rounded-lg border border-zinc-700/60 bg-zinc-900/40 px-4 py-3 opacity-70">
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-3 w-14 rounded bg-zinc-600/80" />
        ))}
      </div>
    );
  }

  // Rodapé / Footer / CTA Final
  if (
    text.includes("footer") ||
    text.includes("rodap") ||
    text.includes("cta") ||
    text.includes("chamada") ||
    text.includes("final")
  ) {
    return (
      <div className="my-3 flex flex-col items-center justify-center gap-2.5 rounded-lg border border-zinc-700/60 bg-zinc-900/50 px-4 py-4 opacity-80">
        <div className="h-2.5 w-44 rounded bg-zinc-500/80" />
        <div className="h-2 w-60 max-w-full rounded bg-zinc-600/70" />
        <div className="h-6 w-28 rounded-md bg-indigo-500/40 border border-indigo-400/30 mt-0.5" />
      </div>
    );
  }

  // Fallback estrutural limpo
  return (
    <div className="my-3 space-y-2 rounded-lg border border-zinc-700/50 bg-zinc-900/40 p-3 opacity-65">
      <div className="h-2.5 w-1/3 rounded bg-zinc-500/80" />
      <div className="h-2 w-3/4 rounded bg-zinc-600/70" />
      {block.relative_height !== "sm" && (
        <div className="h-2 w-1/2 rounded bg-zinc-700/80" />
      )}
    </div>
  );
}

export function WireframeTab({
  blocks,
  metadata,
  screenshotBase64,
  fullPageScreenshotBase64,
  screenshotMimeType = "image/jpeg",
  isAiLoading,
}: WireframeTabProps) {
  const [viewMode, setViewMode] = useState<"split" | "wireframe">("split");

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

      {/* Moldura de browser simulando o esqueleto da página (com visão Lado a Lado opcional) */}
      <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/50">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 bg-zinc-900 px-4 py-3">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
            <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
            <span className="h-2.5 w-2.5 rounded-full bg-zinc-700" />
            <span className="ml-2 flex items-center gap-1.5 text-xs font-medium text-zinc-400">
              <Layers className="h-3.5 w-3.5" />
              Esqueleto Estrutural ({blocks.length} blocos)
            </span>
          </div>

          <div className="flex items-center gap-2">
            {screenshotBase64 && (
              <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setViewMode("split")}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition cursor-pointer ${
                    viewMode === "split"
                      ? "bg-indigo-500 text-white"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Columns2 className="h-3 w-3" />
                  Lado a Lado
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode("wireframe")}
                  className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition cursor-pointer ${
                    viewMode === "wireframe"
                      ? "bg-indigo-500 text-white"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  <Rows3 className="h-3 w-3" />
                  Apenas Wireframe
                </button>
              </div>
            )}
            <span className="font-mono text-[11px] text-zinc-500 hidden sm:inline">
              1440px Desktop
            </span>
          </div>
        </div>

        <div
          className={
            viewMode === "split" && screenshotBase64
              ? "grid grid-cols-1 lg:grid-cols-12 gap-5 p-5 sm:p-6 items-start"
              : "mx-auto max-w-4xl space-y-3 p-5 sm:p-6"
          }
        >
          {/* Coluna Esquerda: Site Atual */}
          {viewMode === "split" && screenshotBase64 && (
            <div className="lg:col-span-5 space-y-2 lg:sticky lg:top-20">
              <div className="flex items-center justify-between text-[11px] text-zinc-400 px-1">
                <span className="font-semibold text-zinc-200">Versão Atual</span>
                <span className="font-mono text-zinc-500">
                  {fullPageScreenshotBase64 ? "Página Completa (role)" : "Above the Fold"}
                </span>
              </div>
              <div className="max-h-[680px] overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-950 shadow-lg shadow-black/40">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={
                    fullPageScreenshotBase64
                      ? `data:image/jpeg;base64,${fullPageScreenshotBase64}`
                      : `data:${screenshotMimeType};base64,${screenshotBase64}`
                  }
                  alt="Versão atual da página para comparação com o wireframe"
                  className="w-full h-auto block object-cover object-top"
                />
              </div>
            </div>
          )}

          {/* Coluna Direita (ou Full): Blocos do Wireframe */}
          <div
            className={
              viewMode === "split" && screenshotBase64
                ? "lg:col-span-7 space-y-3"
                : "space-y-3"
            }
          >
            {viewMode === "split" && screenshotBase64 && (
              <div className="flex items-center justify-between text-[11px] text-zinc-400 px-1">
                <span className="font-semibold text-zinc-200">Arquitetura em Wireframe</span>
                <span className="font-mono text-zinc-500">{blocks.length} seções</span>
              </div>
            )}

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

                <BlockSkeleton block={block} />

                <p className="text-xs sm:text-sm leading-relaxed text-zinc-300">
                  {block.purpose}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
