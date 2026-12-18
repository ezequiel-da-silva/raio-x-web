"use client";

import {
  Activity,
  Sparkles,
  MessageSquareText,
  ArrowRight,
  Zap,
} from "lucide-react";
import type { AnalysisResult } from "@/lib/ai/schema";

interface UxAuditTabProps {
  uxAudit?: AnalysisResult["ux_audit"];
  isAiLoading?: boolean;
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

export function UxAuditTab({ uxAudit, isAiLoading }: UxAuditTabProps) {
  if (!uxAudit) {
    return (
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-6 space-y-4 animate-tab-enter">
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
    );
  }

  const scoreCards = [
    {
      key: "hierarchy",
      title: "Hierarquia Visual",
      subtitle: "Escaneabilidade, foco e peso tipográfico",
      value: uxAudit.scores.hierarchy,
    },
    {
      key: "contrast",
      title: "Contraste",
      subtitle: "Legibilidade e separação figura/fundo",
      value: uxAudit.scores.contrast,
    },
    {
      key: "clarity",
      title: "Clareza",
      subtitle: "Proposta de valor e direcionamento do CTA",
      value: uxAudit.scores.clarity,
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
              className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-sm font-semibold text-zinc-100">
                    {card.title}
                  </h3>
                  <p className="text-xs text-zinc-400">{card.subtitle}</p>
                </div>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${style.badge}`}
                >
                  {style.label}
                </span>
              </div>

              <div className="flex items-baseline gap-1.5">
                <span className={`text-3xl font-bold tabular-nums ${style.ring}`}>
                  {Math.round(card.value)}
                </span>
                <span className="text-xs text-zinc-500">/ 100</span>
              </div>

              <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className={`h-full rounded-full transition-all duration-700 ${style.bar}`}
                  style={{ width: `${Math.min(100, Math.max(0, card.value))}%` }}
                />
              </div>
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

        <ol className="space-y-3">
          {uxAudit.quick_wins.map((win, idx) => (
            <li
              key={idx}
              className="flex items-start gap-3 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-4"
            >
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-indigo-500/20 font-mono text-xs font-bold text-indigo-300">
                {idx + 1}
              </span>
              <p className="text-sm leading-relaxed text-zinc-200">{win}</p>
            </li>
          ))}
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
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-zinc-800 bg-zinc-950/50 text-[11px] uppercase tracking-wider text-zinc-400">
                  <th className="px-5 py-3 font-medium">Elemento</th>
                  <th className="px-5 py-3 font-medium">Atual</th>
                  <th className="px-5 py-3 font-medium">Sugerido</th>
                  <th className="px-5 py-3 font-medium">Motivo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/80 text-sm">
                {uxAudit.microcopy_suggestions.map((item, idx) => (
                  <tr
                    key={`${item.element}-${idx}`}
                    className="hover:bg-zinc-900/80 transition-colors align-top"
                  >
                    <td className="px-5 py-4 font-medium text-zinc-200 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5 rounded-md bg-zinc-800 px-2.5 py-1 text-xs">
                        <Sparkles className="h-3 w-3 text-indigo-400" />
                        {item.element}
                      </span>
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
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="p-6 text-sm text-zinc-400">
            Nenhuma sugestão de microcopy foi retornada para esta página.
          </p>
        )}
      </div>
    </div>
  );
}
