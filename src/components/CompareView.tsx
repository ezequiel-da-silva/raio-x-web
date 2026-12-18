"use client";

import { useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Trophy,
  Palette,
  Activity,
  LayoutTemplate,
  Type,
  ExternalLink,
} from "lucide-react";
import type { SavedAnalysis } from "@/lib/storage/history";
import type { AnalysisResult } from "@/lib/ai/schema";
import { normalizeHex } from "@/utils/color";

interface CompareViewProps {
  analysisA: SavedAnalysis;
  analysisB: SavedAnalysis;
  onBack: () => void;
}

const PAGE_TYPE_LABELS: Record<AnalysisResult["metadata"]["page_type"], string> = {
  homepage: "Homepage",
  landing_page: "Landing Page",
  product_page: "Página de Produto",
  other: "Outro",
};

const PALETTE_KEYS: { key: keyof AnalysisResult["visual_dna"]["palette"]; label: string }[] = [
  { key: "primary", label: "Primary" },
  { key: "secondary", label: "Secondary" },
  { key: "surface", label: "Surface" },
  { key: "text", label: "Text" },
  { key: "accent", label: "Accent" },
];

const HEIGHT_BADGE: Record<"sm" | "md" | "lg", string> = {
  sm: "SM",
  md: "MD",
  lg: "LG",
};

function getAvgUx(a: SavedAnalysis): number {
  const s = a.result.ux_audit.scores;
  return Math.round((s.hierarchy + s.contrast + s.clarity) / 3);
}

export function CompareView({ analysisA, analysisB, onBack }: CompareViewProps) {
  const [swapped, setSwapped] = useState(false);

  const left = swapped ? analysisB : analysisA;
  const right = swapped ? analysisA : analysisB;

  const uxMetrics = [
    {
      label: "Hierarquia Visual",
      leftVal: Math.round(left.result.ux_audit.scores.hierarchy),
      rightVal: Math.round(right.result.ux_audit.scores.hierarchy),
    },
    {
      label: "Contraste",
      leftVal: Math.round(left.result.ux_audit.scores.contrast),
      rightVal: Math.round(right.result.ux_audit.scores.contrast),
    },
    {
      label: "Clareza",
      leftVal: Math.round(left.result.ux_audit.scores.clarity),
      rightVal: Math.round(right.result.ux_audit.scores.clarity),
    },
    {
      label: "Média Geral UX",
      leftVal: getAvgUx(left),
      rightVal: getAvgUx(right),
    },
  ];

  const leftConsistency = Math.round(left.result.visual_dna.consistency_score);
  const rightConsistency = Math.round(right.result.visual_dna.consistency_score);

  const columns: { slot: "A" | "B"; item: SavedAnalysis }[] = [
    { slot: "A", item: left },
    { slot: "B", item: right },
  ];

  return (
    <div className="space-y-6 animate-tab-enter">
      {/* Barra superior */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/70 px-5 py-4">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-3.5 py-2 text-xs font-semibold text-zinc-100 transition hover:bg-zinc-700 cursor-pointer"
          >
            <ArrowLeft className="h-4 w-4" />
            Voltar para análise
          </button>
          <div>
            <h2 className="text-sm sm:text-base font-semibold text-white">
              Modo Comparação Lado a Lado
            </h2>
            <p className="text-xs text-zinc-400">
              Análise A vs. Análise B em DNA Visual, UX e Arquitetura
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => setSwapped((prev) => !prev)}
          className="inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800 hover:text-white cursor-pointer"
        >
          <ArrowLeftRight className="h-3.5 w-3.5" />
          Inverter A ↔ B
        </button>
      </div>

      {/* 1. Resumo & Metadados */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {columns.map(({ slot, item }) => (
          <div
            key={`${slot}-${item.id}`}
            className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/60"
          >
            <div className="flex items-center justify-between gap-2 border-b border-zinc-800 px-5 py-3.5">
              <div className="flex items-center gap-2.5 min-w-0">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-indigo-500/20 font-mono text-xs font-bold text-indigo-300">
                  {slot}
                </span>
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-white">
                    {item.title || item.url}
                  </p>
                  {item.url.startsWith("http") ? (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-[11px] text-indigo-400 hover:text-indigo-300 truncate max-w-full"
                    >
                      <span className="truncate">{item.url}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  ) : (
                    <p className="truncate text-[11px] text-zinc-400">{item.url}</p>
                  )}
                </div>
              </div>
            </div>

            <div className="p-4 space-y-3">
              <div className="aspect-[16/10] w-full overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={`data:${item.mimeType || "image/jpeg"};base64,${item.screenshot}`}
                  alt={`Screenshot ${slot}: ${item.title}`}
                  className="h-full w-full object-cover object-top"
                />
              </div>

              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-2.5">
                  <div className="text-[10px] uppercase text-zinc-500">Nicho</div>
                  <div className="mt-0.5 font-medium text-zinc-200 line-clamp-2">
                    {item.result.metadata.detected_niche}
                  </div>
                </div>
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-2.5">
                  <div className="text-[10px] uppercase text-zinc-500">Tipo</div>
                  <div className="mt-0.5 font-medium text-zinc-200">
                    {PAGE_TYPE_LABELS[item.result.metadata.page_type]}
                  </div>
                </div>
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-2.5">
                  <div className="text-[10px] uppercase text-zinc-500">Tom</div>
                  <div className="mt-0.5 font-medium text-zinc-200 line-clamp-2">
                    {item.result.metadata.design_tone}
                  </div>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* 2. DNA Visual Comparado */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
            <Palette className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-zinc-100">
              DNA Visual Comparado
            </h3>
            <p className="text-xs text-zinc-400">
              Consistência, paleta semântica e fontes detectadas lado a lado
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {columns.map(({ slot, item }) => {
            const score = slot === "A" ? leftConsistency : rightConsistency;
            const other = slot === "A" ? rightConsistency : leftConsistency;
            const isWinner = score > other;
            const fonts = item.deterministic?.fonts ?? [];

            return (
              <div
                key={`dna-${slot}`}
                className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-4"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-zinc-300">
                    Consistência Visual ({slot})
                  </span>
                  <div className="flex items-center gap-2">
                    {isWinner && (
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                        <Trophy className="h-3 w-3" />+{score - other} pts
                      </span>
                    )}
                    <span className="font-mono text-lg font-bold text-white">
                      {score}
                      <span className="text-xs font-normal text-zinc-500">/100</span>
                    </span>
                  </div>
                </div>

                {/* Paleta semântica */}
                <div className="grid grid-cols-5 gap-2">
                  {PALETTE_KEYS.map(({ key, label }) => {
                    const raw = item.result.visual_dna.palette[key];
                    const hex = normalizeHex(raw) ?? raw;
                    return (
                      <div key={key} className="space-y-1 text-center">
                        <div
                          className="h-10 w-full rounded-lg border border-white/10"
                          style={{ backgroundColor: hex }}
                          title={`${label}: ${hex}`}
                        />
                        <div className="text-[10px] text-zinc-400">{label}</div>
                        <div className="font-mono text-[10px] text-zinc-500 truncate">
                          {hex}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Fontes */}
                <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-zinc-800/80">
                  <Type className="h-3.5 w-3.5 text-zinc-500 mr-1" />
                  {fonts.length > 0 ? (
                    fonts.slice(0, 4).map((f) => (
                      <span
                        key={f}
                        className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-[11px] text-zinc-300"
                      >
                        {f}
                      </span>
                    ))
                  ) : (
                    <span className="text-[11px] text-zinc-500">
                      Análise 100% visual (sem extração de DOM)
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 3. Scores de UX Comparados */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
            <Activity className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-zinc-100">
              Scores de UX Comparados
            </h3>
            <p className="text-xs text-zinc-400">
              Comparação direta em Hierarquia, Contraste, Clareza e Média Geral
            </p>
          </div>
        </div>

        <div className="space-y-4">
          {uxMetrics.map((metric) => {
            const diff = metric.leftVal - metric.rightVal;
            const winner =
              diff > 0 ? "A" : diff < 0 ? "B" : "tie";

            return (
              <div
                key={metric.label}
                className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-zinc-100">
                    {metric.label}
                  </span>

                  {winner === "tie" ? (
                    <span className="rounded-full border border-zinc-700 bg-zinc-800 px-2.5 py-0.5 text-[11px] font-medium text-zinc-300">
                      Empate
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-300">
                      <Trophy className="h-3 w-3" />
                      Vencedor: {winner} (+{Math.abs(diff)} pts)
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-zinc-400">Análise A</span>
                      <span
                        className={`font-mono font-bold ${
                          winner === "A" ? "text-emerald-400" : "text-zinc-200"
                        }`}
                      >
                        {metric.leftVal}/100
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                      <div
                        className={`h-full rounded-full ${
                          winner === "A" ? "bg-emerald-500" : "bg-indigo-500/80"
                        }`}
                        style={{ width: `${Math.min(100, Math.max(0, metric.leftVal))}%` }}
                      />
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-zinc-400">Análise B</span>
                      <span
                        className={`font-mono font-bold ${
                          winner === "B" ? "text-emerald-400" : "text-zinc-200"
                        }`}
                      >
                        {metric.rightVal}/100
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                      <div
                        className={`h-full rounded-full ${
                          winner === "B" ? "bg-emerald-500" : "bg-indigo-500/80"
                        }`}
                        style={{ width: `${Math.min(100, Math.max(0, metric.rightVal))}%` }}
                      />
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* 4. Arquitetura (Wireframe) Comparada */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6 space-y-5">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
            <LayoutTemplate className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-zinc-100">
              Arquitetura Comparada (Wireframe)
            </h3>
            <p className="text-xs text-zinc-400">
              Blocos estruturais detectados em cada página para identificar diferenças de seção
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {columns.map(({ slot, item }) => (
            <div
              key={`wf-${slot}`}
              className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between pb-1 border-b border-zinc-800/80">
                <span className="text-xs font-semibold text-zinc-200">
                  Blocos da Análise {slot}
                </span>
                <span className="font-mono text-[11px] text-zinc-400">
                  {item.result.wireframe_blocks.length} blocos
                </span>
              </div>

              <div className="space-y-2">
                {item.result.wireframe_blocks.map((block, idx) => (
                  <div
                    key={`${block.id}-${idx}`}
                    className="rounded-lg border border-dashed border-zinc-700 bg-zinc-900/70 p-3 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-100">
                        {String(idx + 1).padStart(2, "0")}. {block.label}
                      </span>
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-[10px] text-zinc-400">
                        {HEIGHT_BADGE[block.relative_height]}
                      </span>
                    </div>
                    <p className="text-[11px] leading-relaxed text-zinc-400">
                      {block.purpose}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
