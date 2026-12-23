"use client";

import {
  Activity,
  Sparkles,
  MessageSquareText,
  ArrowRight,
  Zap,
} from "lucide-react";
import type {
  AnalysisResult,
  MicrocopySuggestion,
  WireframeBlock,
} from "@/lib/ai/schema";
import type { AccessibilityReport } from "@/lib/scraper/browser";
import { getActionSectionIndex, getActionText } from "@/lib/ai/actions";
import { FocusSectionButton } from "@/components/FocusSectionButton";
import { AccessibilityAudit } from "@/components/AccessibilityAudit";

interface UxAuditTabProps {
  uxAudit?: AnalysisResult["ux_audit"];
  accessibility?: AccessibilityReport;
  wireframeBlocks?: WireframeBlock[];
  onFocusWireframeSection?: (index: number) => void;
  isAiLoading?: boolean;
}

function resolveMicrocopySectionIndex(
  item: MicrocopySuggestion,
  blocks?: WireframeBlock[]
): number | null {
  if (!blocks || blocks.length === 0) return null;

  if (
    typeof item.section_index === "number" &&
    Number.isInteger(item.section_index) &&
    item.section_index >= 0 &&
    item.section_index < blocks.length
  ) {
    return item.section_index;
  }

  if (item.section_id) {
    const targetId = item.section_id.trim().toLowerCase();
    const exactIdx = blocks.findIndex((b) => b.id.trim().toLowerCase() === targetId);
    if (exactIdx !== -1) return exactIdx;
  }

  const hint = item.element.toLowerCase();
  const heuristicIdx = blocks.findIndex((b) => {
    const text = `${b.id} ${b.label}`.toLowerCase();
    if (hint.includes("hero") && text.includes("hero")) return true;
    if ((hint.includes("header") || hint.includes("nav") || hint.includes("menu")) && (text.includes("header") || text.includes("nav"))) return true;
    if ((hint.includes("footer") || hint.includes("rodap")) && (text.includes("footer") || text.includes("rodap"))) return true;
    if ((hint.includes("preç") || hint.includes("plan")) && (text.includes("preç") || text.includes("plan"))) return true;
    if (hint.includes("cta") && (text.includes("cta") || text.includes("hero"))) return true;
    return false;
  });

  return heuristicIdx !== -1 ? heuristicIdx : null;
}

function getScoreStyle(score: number) {
  if (score >= 80) {
    return {
      ring: "text-emerald-400",
      bar: "bg-emerald-500",
      badge: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
      label: "Excelente",
    };
  }
  if (score >= 55) {
    return {
      ring: "text-amber-400",
      bar: "bg-amber-500",
      badge: "bg-amber-500/15 text-amber-300 border-amber-500/30",
      label: "Ajustável",
    };
  }
  return {
    ring: "text-rose-400",
    bar: "bg-rose-500",
    badge: "bg-rose-500/15 text-rose-300 border-rose-500/30",
    label: "Crítico",
  };
}

export function UxAuditTab({
  uxAudit,
  accessibility,
  wireframeBlocks,
  onFocusWireframeSection,
  isAiLoading,
}: UxAuditTabProps) {
  const accessibilityAudit = (
    <AccessibilityAudit
      report={accessibility}
      wireframeBlocks={wireframeBlocks}
      onFocusWireframeSection={onFocusWireframeSection}
    />
  );

  if (!uxAudit) {
    return (
      <div className="space-y-6 animate-tab-enter">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6 space-y-4">
          <div className="flex items-center gap-2 text-sm text-zinc-400">
            <Activity className="h-4 w-4 text-indigo-400" />
            {isAiLoading
              ? "Auditando hierarquia visual, contraste e clareza da interface..."
              : "A auditoria de UX aparecerá aqui após a análise."}
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="h-28 animate-pulse rounded-xl bg-zinc-800/60" />
            <div className="h-28 animate-pulse rounded-xl bg-zinc-800/60" />
            <div className="h-28 animate-pulse rounded-xl bg-zinc-800/60" />
          </div>
        </div>
        {/* Não depende da IA: aparece durante o carregamento e também se ela falhar */}
        {accessibility && accessibilityAudit}
      </div>
    );
  }

  const scoreCards = [
    {
      key: "hierarchy" as const,
      title: "Hierarquia Visual",
      subtitle: "Escaneabilidade, foco e peso tipográfico",
      value: uxAudit.scores.hierarchy,
      detail: uxAudit.score_details?.hierarchy,
    },
    {
      key: "contrast" as const,
      title: "Contraste",
      subtitle: "Legibilidade e separação figura/fundo",
      value: uxAudit.scores.contrast,
      detail: uxAudit.score_details?.contrast,
    },
    {
      key: "clarity" as const,
      title: "Clareza",
      subtitle: "Proposta de valor e direcionamento do CTA",
      value: uxAudit.scores.clarity,
      detail: uxAudit.score_details?.clarity,
    },
  ];

  return (
    <div className="space-y-6 animate-tab-enter">
      {/* Scores 0-100 */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {scoreCards.map((card) => {
          const style = getScoreStyle(card.value);
          return (
            <div
              key={card.key}
              className="flex flex-col justify-between rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3"
            >
              <div className="space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-zinc-100">
                      {card.title}
                    </h3>
                    <p className="text-xs text-zinc-400">{card.subtitle}</p>
                  </div>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-xs font-medium ${style.badge}`}
                  >
                    {style.label}
                  </span>
                </div>

                <div className="flex items-baseline gap-1.5">
                  <span className={`text-3xl font-bold tabular-nums ${style.ring}`}>
                    {Math.round(card.value)}
                  </span>
                  <span className="text-xs text-zinc-400">/ 100</span>
                </div>

                <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                  <div
                    className={`h-full rounded-full transition-all duration-700 ${style.bar}`}
                    style={{ width: `${Math.min(100, Math.max(0, card.value))}%` }}
                  />
                </div>
              </div>

              {card.detail && (
                <div className="space-y-1.5 border-t border-zinc-800/80 pt-3 text-xs leading-relaxed">
                  <p className="text-zinc-300">
                    <span className="font-semibold text-zinc-400">Por quê:</span>{" "}
                    {card.detail.reason}
                  </p>
                  {card.detail.action && (
                    <p className="text-emerald-300/90">
                      <span className="font-semibold text-emerald-400">Como melhorar:</span>{" "}
                      {card.detail.action}
                    </p>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Quick Wins (até 3) */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-500/15 text-amber-400">
            <Zap className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-zinc-100">
              Melhorias Rápidas (Quick Wins)
            </h3>
            <p className="text-xs text-zinc-400">
              Ajustes de alto impacto que podem ser aplicados imediatamente
            </p>
          </div>
        </div>

        {uxAudit.quick_wins.length === 0 && (
          <p className="text-sm text-zinc-400">
            Nenhuma melhoria rápida com evidência na captura.
          </p>
        )}
        <ol className="space-y-3">
          {uxAudit.quick_wins.map((win, idx) => {
            const sectionIndex = getActionSectionIndex(win, wireframeBlocks?.length ?? 0);
            return (
              <li
                key={idx}
                className="flex items-start gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-4"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-500/20 font-mono text-xs font-bold text-indigo-300">
                  {idx + 1}
                </span>
                <div className="flex min-w-0 flex-1 flex-col items-start gap-2 md:flex-row md:justify-between md:gap-4">
                  <p className="text-sm leading-relaxed text-zinc-200">{getActionText(win)}</p>
                  {sectionIndex !== null && onFocusWireframeSection && (
                    <FocusSectionButton onClick={() => onFocusWireframeSection(sectionIndex)} />
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      {/* Tabela de Microcopy */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 overflow-hidden">
        <div className="flex items-center gap-2.5 border-b border-zinc-800 p-5 sm:px-6">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
            <MessageSquareText className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-zinc-100">
              Sugestões de Microcopy
            </h3>
            <p className="text-xs text-zinc-400">
              Otimizações de texto para aumentar clareza e taxa de conversão
            </p>
          </div>
        </div>

        {uxAudit.microcopy_suggestions.length > 0 ? (
          <>
            {/* Celular: cartões, para que "Sugerido" e "Motivo" não fiquem escondidos na rolagem lateral */}
            <ul className="divide-y divide-zinc-800/80 md:hidden">
              {uxAudit.microcopy_suggestions.map((item, idx) => {
                const targetSectionIdx = resolveMicrocopySectionIndex(item, wireframeBlocks);
                return (
                  <li key={`${item.element}-${idx}`} className="space-y-3 p-5 text-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="inline-flex min-w-0 items-center gap-1.5 rounded-md bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-200">
                        <Sparkles className="h-3 w-3 shrink-0 text-indigo-400" />
                        {item.element}
                      </span>
                      {targetSectionIdx !== null && onFocusWireframeSection && (
                        <FocusSectionButton
                          onClick={() => onFocusWireframeSection(targetSectionIdx)}
                        />
                      )}
                    </div>
                    <div className="space-y-1.5 break-words">
                      <p className="text-zinc-400 line-through decoration-rose-500/60">
                        “{item.current}”
                      </p>
                      <p className="flex items-start gap-1.5 font-medium text-emerald-300">
                        <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                        <span className="min-w-0">“{item.suggested}”</span>
                      </p>
                    </div>
                    <p className="text-xs leading-relaxed text-zinc-300">{item.reason}</p>
                  </li>
                );
              })}
            </ul>

            <div className="hidden overflow-x-auto md:block">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-zinc-800 bg-zinc-950/50 text-xs uppercase tracking-wider text-zinc-400">
                    <th className="px-5 py-3 font-medium">Elemento</th>
                    <th className="px-5 py-3 font-medium">Atual</th>
                    <th className="px-5 py-3 font-medium">Sugerido</th>
                    <th className="px-5 py-3 font-medium">Motivo</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/80 text-sm">
                  {uxAudit.microcopy_suggestions.map((item, idx) => {
                    const targetSectionIdx = resolveMicrocopySectionIndex(
                      item,
                      wireframeBlocks
                    );
                    return (
                      <tr
                        key={`${item.element}-${idx}`}
                        className="hover:bg-zinc-900/80 transition-colors align-top"
                      >
                        <td className="px-5 py-4 font-medium text-zinc-200 whitespace-nowrap">
                          <div className="flex flex-col items-start gap-2">
                            <span className="inline-flex items-center gap-1.5 rounded-md bg-zinc-800 px-2.5 py-1 text-xs">
                              <Sparkles className="h-3 w-3 text-indigo-400" />
                              {item.element}
                            </span>
                            {targetSectionIdx !== null && onFocusWireframeSection && (
                              <FocusSectionButton
                                onClick={() => onFocusWireframeSection(targetSectionIdx)}
                              />
                            )}
                          </div>
                        </td>
                        <td className="px-5 py-4 text-zinc-400 max-w-[240px]">
                          <span className="line-through decoration-rose-500/60">
                            “{item.current}”
                          </span>
                        </td>
                        <td className="px-5 py-4 text-emerald-300 font-medium max-w-[260px]">
                          <span className="inline-flex items-start gap-1.5">
                            <ArrowRight className="mt-1 h-3.5 w-3.5 shrink-0 text-emerald-400" />
                            <span>“{item.suggested}”</span>
                          </span>
                        </td>
                        <td className="px-5 py-4 text-xs leading-relaxed text-zinc-300 max-w-[300px]">
                          {item.reason}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="p-6 text-sm text-zinc-400">
            Nenhuma sugestão de microcopy foi retornada para esta página.
          </p>
        )}
      </div>

      {accessibilityAudit}
    </div>
  );
}
