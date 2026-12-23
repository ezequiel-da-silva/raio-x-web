"use client";

import { useMemo, useState } from "react";
import { Check, Copy, Palette, Type, Gauge, Code2, ListChecks, Wrench } from "lucide-react";
import { getActionSectionIndex, getActionText } from "@/lib/ai/actions";
import type { AnalysisResult, WireframeBlock } from "@/lib/ai/schema";
import type { DeterministicAnalysis } from "@/lib/analyzer/deterministic";
import {
  getBestTextColor,
  getContrastRatio,
  getWcagLevel,
  normalizeHex,
} from "@/utils/color";
import { FocusSectionButton } from "@/components/FocusSectionButton";
import { VisionFilterDefs, VisionModeSelect } from "@/components/VisionSimulator";
import { getVisionFilter, type VisionMode } from "@/utils/colorBlindness";
import { formatCodeSnippet } from "@/utils/formatCode";

interface VisualDnaTabProps {
  visualDna?: AnalysisResult["visual_dna"];
  deterministic?: DeterministicAnalysis | null;
  wireframeBlocks?: WireframeBlock[];
  onFocusWireframeSection?: (index: number) => void;
  isAiLoading?: boolean;
}

const TOKEN_LABELS: { key: keyof AnalysisResult["visual_dna"]["palette"]; label: string }[] = [
  { key: "primary", label: "Primary" },
  { key: "secondary", label: "Secondary" },
  { key: "surface", label: "Surface" },
  { key: "text", label: "Text" },
  { key: "accent", label: "Accent" },
];

function getScoreTone(score: number) {
  if (score >= 80) return { bar: "bg-emerald-500", text: "text-emerald-400", label: "Alta Consistência" };
  if (score >= 55) return { bar: "bg-amber-500", text: "text-amber-400", label: "Consistência Moderada" };
  return { bar: "bg-rose-500", text: "text-rose-400", label: "Baixa Consistência" };
}

export function VisualDnaTab({
  visualDna,
  deterministic,
  wireframeBlocks,
  onFocusWireframeSection,
  isAiLoading,
}: VisualDnaTabProps) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [visionMode, setVisionMode] = useState<VisionMode>("normal");
  const visionFilter = getVisionFilter(visionMode);

  const formattedTailwind = useMemo(
    () =>
      visualDna
        ? formatCodeSnippet(visualDna.tailwind_config_snippet, "js")
        : "",
    [visualDna]
  );

  const formattedCss = useMemo(
    () =>
      visualDna
        ? formatCodeSnippet(visualDna.css_variables_snippet, "css")
        : "",
    [visualDna]
  );

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      // Fallback silencioso caso clipboard esteja bloqueado
    }
  };

  const scoreTone = visualDna ? getScoreTone(visualDna.consistency_score) : null;

  return (
    <div className="space-y-6 animate-tab-enter">
      {/* Simulador de daltonismo: afeta só as amostras de cor, não os códigos hex */}
      <div className="flex justify-end">
        <VisionFilterDefs mode={visionMode} />
        <VisionModeSelect mode={visionMode} onChange={setVisionMode} />
      </div>

      {/* Termômetro de Consistência */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
              <Gauge className="h-5 w-5" />
            </div>
            <div>
              <h3 className="text-base font-semibold text-zinc-100">
                Termômetro de Consistência Visual
              </h3>
              <p className="text-xs text-zinc-400">
                Avaliação da coesão de cores, tipografia e ritmo visual
              </p>
            </div>
          </div>

          {visualDna && scoreTone ? (
            <div className="flex items-baseline gap-2">
              <span className={`text-3xl font-bold tabular-nums ${scoreTone.text}`}>
                {Math.round(visualDna.consistency_score)}
              </span>
              <span className="text-xs text-zinc-400">/ 100</span>
            </div>
          ) : (
            <span className="text-xs text-zinc-400">
              {isAiLoading ? "Calculando com IA..." : "Aguardando análise"}
            </span>
          )}
        </div>

        {visualDna && scoreTone ? (
          <div className="mt-4 space-y-3">
            <div className="h-2.5 w-full overflow-hidden rounded-full bg-zinc-800">
              <div
                className={`h-full rounded-full transition-all duration-700 ${scoreTone.bar}`}
                style={{ width: `${Math.min(100, Math.max(0, visualDna.consistency_score))}%` }}
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className={`font-medium ${scoreTone.text}`}>{scoreTone.label}</span>
              <span className="text-zinc-400">0 · Fragmentado — 100 · Design System sólido</span>
            </div>
            <p className="text-sm leading-relaxed text-zinc-300">
              {visualDna.consistency_summary}
            </p>

            {((visualDna.score_reasons && visualDna.score_reasons.length > 0) ||
              (visualDna.improvement_actions &&
                visualDna.improvement_actions.length > 0)) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                {visualDna.score_reasons && visualDna.score_reasons.length > 0 && (
                  <div className="rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5 space-y-2">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-zinc-200">
                      <ListChecks className="h-3.5 w-3.5 text-indigo-400" />
                      Por que essa nota?
                    </div>
                    <ul className="space-y-1.5">
                      {visualDna.score_reasons.map((reason, idx) => (
                        <li
                          key={idx}
                          className="flex items-start gap-2 text-xs leading-relaxed text-zinc-300"
                        >
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-400" />
                          <span>{reason}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {visualDna.improvement_actions &&
                  visualDna.improvement_actions.length > 0 && (
                    <div className="rounded-xl border border-emerald-500/20 bg-emerald-950/15 p-3.5 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-200">
                        <Wrench className="h-3.5 w-3.5 text-emerald-400" />
                        Como elevar a consistência
                      </div>
                      <ul className="space-y-2.5">
                        {visualDna.improvement_actions.map((action, idx) => {
                          const sectionIndex = getActionSectionIndex(
                            action,
                            wireframeBlocks?.length ?? 0
                          );
                          return (
                            <li
                              key={idx}
                              className="flex items-start gap-2 text-xs leading-relaxed text-zinc-200"
                            >
                              <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400" />
                              <div className="flex min-w-0 flex-1 flex-col items-start gap-1.5">
                                <span>{getActionText(action)}</span>
                                {sectionIndex !== null && onFocusWireframeSection && (
                                  <FocusSectionButton
                                    onClick={() => onFocusWireframeSection(sectionIndex)}
                                  />
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
              </div>
            )}
          </div>
        ) : (
          <div className="mt-4 h-16 animate-pulse rounded-xl bg-zinc-800/60" />
        )}
      </div>

      {/* Tokens Semânticos de Cor (IA) */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
            <Palette className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-zinc-100">
              Tokens Semânticos de Cor
            </h3>
            <p className="text-xs text-zinc-400">
              Clique em qualquer token para copiar o código hexadecimal
            </p>
          </div>
        </div>

        {visualDna ? (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {TOKEN_LABELS.map(({ key, label }) => {
              const rawHex = visualDna.palette[key];
              const hex = normalizeHex(rawHex) ?? rawHex;
              const textColor = normalizeHex(rawHex) ? getBestTextColor(hex) : "#FFFFFF";
              const contrast = normalizeHex(rawHex)
                ? getContrastRatio(hex, textColor)
                : null;
              const wcag = contrast ? getWcagLevel(contrast) : null;

              return (
                <button
                  key={key}
                  type="button"
                  onClick={() => handleCopy(`token-${key}`, hex)}
                  className="group flex flex-col overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950/70 text-left transition hover:border-zinc-600 cursor-pointer"
                >
                  <div
                    className="flex h-20 w-full items-end justify-between p-2.5"
                    style={{ backgroundColor: hex, color: textColor, filter: visionFilter }}
                  >
                    <span className="rounded bg-black/25 px-1.5 py-0.5 min-w-0 text-xs font-semibold backdrop-blur-xs">
                      {wcag ? `WCAG ${wcag} vs ${textColor}` : label}
                    </span>
                    {copiedKey === `token-${key}` ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5 opacity-0 transition group-hover:opacity-100" />
                    )}
                  </div>
                  <div className="p-2.5">
                    <div className="text-xs font-medium text-zinc-200">{label}</div>
                    <div className="font-mono text-xs text-zinc-400">{hex}</div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {TOKEN_LABELS.map(({ key }) => (
              <div
                key={key}
                className="h-32 animate-pulse rounded-xl border border-zinc-800 bg-zinc-800/40"
              />
            ))}
          </div>
        )}
      </div>

      {/* Extração Determinística Local: Fontes e Cores Dominantes */}
      {deterministic && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-zinc-800 text-zinc-300">
                <Type className="h-4 w-4" />
              </div>
              <div>
                <h4 className="text-sm font-semibold text-zinc-100">
                  Fontes Detectadas no DOM
                </h4>
                <p className="text-xs text-zinc-400">
                  Extraídas localmente via document.fonts e computedStyle
                </p>
              </div>
            </div>

            {deterministic.fonts.length > 0 ? (
              <div className="flex flex-wrap gap-2">
                {deterministic.fonts.map((font) => (
                  <span
                    key={font}
                    className="rounded-lg border border-zinc-700/80 bg-zinc-950 px-3 py-1.5 text-xs font-medium text-zinc-200"
                  >
                    {font}
                  </span>
                ))}
              </div>
            ) : (
              <p className="text-xs text-zinc-400">
                Apenas fontes padrão do sistema foram detectadas.
              </p>
            )}

            {deterministic.fontSizes.length > 0 && (
              <div className="pt-2 border-t border-zinc-800/80">
                <p className="mb-2 text-xs uppercase tracking-wider text-zinc-400">
                  Escala Tipográfica Frequente
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {deterministic.fontSizes.map((size) => (
                    <span
                      key={size}
                      className="rounded bg-zinc-800/80 px-2 py-0.5 font-mono text-xs text-zinc-300"
                    >
                      {size}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {deterministic.borderRadii.length > 0 && (
              <div className="pt-2 border-t border-zinc-800/80">
                <p className="mb-2 text-xs uppercase tracking-wider text-zinc-400">
                  Raios de Borda Detectados
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {deterministic.borderRadii.map((radius) => (
                    <span
                      key={radius}
                      className="rounded bg-zinc-800/80 px-2 py-0.5 font-mono text-xs text-zinc-300"
                    >
                      {radius}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {visualDna?.css_variables_snippet.includes("/* estimado */") && (
              <p className="text-xs text-zinc-400">
                Raios marcados como &quot;estimado&quot; no código não foram detectados na página.
              </p>
            )}
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-sm font-semibold text-zinc-100">
                  Cores Dominantes (Extração Local)
                </h4>
                <p className="text-xs text-zinc-400">
                  {deterministic.elementsAnalyzed} elementos visíveis agrupados por proximidade
                </p>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              {deterministic.dominantColors.map((color) => {
                const shortRole =
                  color.role === "background"
                    ? "bg"
                    : color.role === "text"
                      ? "text"
                      : "mixed";
                return (
                  <button
                    key={color.hex}
                    type="button"
                    onClick={() => handleCopy(`det-${color.hex}`, color.hex)}
                    className="flex h-14 items-center gap-2.5 rounded-xl border border-zinc-800 bg-zinc-950/70 px-2.5 py-2 text-left transition hover:border-zinc-700 cursor-pointer"
                  >
                    <span
                      className="h-7 w-7 shrink-0 rounded-lg border border-white/10"
                      style={{ backgroundColor: color.hex, filter: visionFilter }}
                    />
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="truncate font-mono text-xs font-medium text-zinc-200 whitespace-nowrap">
                        {copiedKey === `det-${color.hex}` ? "Copiado!" : color.hex}
                      </div>
                      <div className="flex items-center gap-1.5 whitespace-nowrap">
                        <span className="font-mono text-xs text-zinc-400">
                          {color.percentage}%
                        </span>
                        <span className="rounded bg-zinc-800 px-1.5 py-0.25 text-xs font-medium uppercase tracking-wide text-zinc-400">
                          {shortRole}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Snippets Copiáveis: Tailwind Config e CSS Variables */}
      {visualDna && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden">
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                <Code2 className="h-4 w-4 text-indigo-400" />
                Tailwind Config
              </div>
              <button
                type="button"
                onClick={() => handleCopy("tailwind", formattedTailwind)}
                className="min-h-10 md:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700 cursor-pointer"
              >
                {copiedKey === "tailwind" ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    Copiado
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copiar Tailwind Config
                  </>
                )}
              </button>
            </div>
            <pre className="max-h-72 overflow-auto whitespace-pre p-4 font-mono text-xs leading-relaxed text-zinc-300 bg-zinc-950/70">
              <code>{formattedTailwind}</code>
            </pre>
          </div>

          <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden">
            <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-zinc-200">
                <Code2 className="h-4 w-4 text-indigo-400" />
                Variáveis CSS (:root)
              </div>
              <button
                type="button"
                onClick={() => handleCopy("css", formattedCss)}
                className="min-h-10 md:min-h-0 inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700 cursor-pointer"
              >
                {copiedKey === "css" ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-400" />
                    Copiado
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copiar Variáveis CSS
                  </>
                )}
              </button>
            </div>
            <pre className="max-h-72 overflow-auto whitespace-pre p-4 font-mono text-xs leading-relaxed text-zinc-300 bg-zinc-950/70">
              <code>{formattedCss}</code>
            </pre>
          </div>
        </div>
      )}
    </div>
  );
}
