"use client";

import { useState } from "react";
import { Accessibility, Check, Copy, LocateFixed } from "lucide-react";
import { ACCESSIBILITY_RULE_LABELS } from "@/lib/analyzer/accessibility";
import type { WireframeBlock } from "@/lib/ai/schema";
import type { AccessibilityReport } from "@/lib/scraper/browser";

type SeverityFilter = "all" | "critical" | "warning";

interface AccessibilityAuditProps {
  report?: AccessibilityReport;
  wireframeBlocks?: WireframeBlock[];
  onFocusWireframeSection?: (index: number) => void;
}

function getScoreColor(score: number): string {
  if (score >= 80) return "text-emerald-400";
  if (score >= 55) return "text-amber-400";
  return "text-rose-400";
}

function plural(count: number, singular: string, pluralForm: string): string {
  return `${count} ${count === 1 ? singular : pluralForm}`;
}

export function AccessibilityAudit({
  report,
  wireframeBlocks,
  onFocusWireframeSection,
}: AccessibilityAuditProps) {
  const [filter, setFilter] = useState<SeverityFilter>("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const handleCopy = async (id: string, css: string) => {
    try {
      await navigator.clipboard.writeText(css);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Fallback silencioso caso clipboard esteja bloqueado
    }
  };

  const filters: { value: SeverityFilter; label: string; count: number }[] = report
    ? [
        { value: "all", label: "Todos", count: report.total_issues },
        { value: "critical", label: "Críticos", count: report.critical_count },
        { value: "warning", label: "Avisos", count: report.warning_count },
      ]
    : [];
  const visibleIssues =
    report?.issues.filter((i) => filter === "all" || i.severity === filter) ?? [];
  const hiddenCount = report ? report.total_issues - report.issues.length : 0;

  return (
    <section
      aria-label="Auditoria WCAG automática"
      className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 sm:p-6 space-y-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
            <Accessibility className="h-5 w-5" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-zinc-100">
              Auditoria WCAG (Automática)
            </h3>
            <p className="text-xs text-zinc-400">
              Verificações diretas no código da página, sem IA
            </p>
          </div>
        </div>

        {report && (
          <div className="flex flex-wrap items-center gap-2">
            {report.critical_count > 0 ? (
              <span className="rounded-full border border-rose-500/30 bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-300">
                {plural(report.critical_count, "crítico", "críticos")}
              </span>
            ) : (
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-300">
                Nenhum problema crítico encontrado
              </span>
            )}
            {report.warning_count > 0 && (
              <span className="rounded-full border border-amber-500/30 bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-300">
                {plural(report.warning_count, "aviso", "avisos")}
              </span>
            )}
            <span className="flex items-baseline gap-1">
              <span className={`text-2xl font-bold tabular-nums ${getScoreColor(report.score)}`}>
                {report.score}
              </span>
              <span className="text-xs text-zinc-400">/ 100</span>
            </span>
          </div>
        )}
      </div>

      {!report ? (
        <p className="text-sm text-zinc-400">
          Auditoria indisponível para esta análise. Ela requer uma URL analisada nesta versão do
          Raio-X; uploads de print e análises antigas não têm os dados da página.
        </p>
      ) : (
        <>
          {report.total_issues > 0 && (
            <div
              role="group"
              aria-label="Filtrar problemas por severidade"
              className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-xs"
            >
              {filters.map(({ value, label, count }) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={filter === value}
                  onClick={() => setFilter(value)}
                  className={`min-h-10 md:min-h-0 rounded-md px-2.5 py-1 font-medium transition cursor-pointer ${
                    filter === value
                      ? "bg-indigo-500 text-white"
                      : "text-zinc-400 hover:text-zinc-200"
                  }`}
                >
                  {label} ({count})
                </button>
              ))}
            </div>
          )}

          {visibleIssues.length > 0 ? (
            <ul className="space-y-2.5">
              {visibleIssues.map((issue) => {
                const blockIndex =
                  issue.section_index === undefined
                    ? -1
                    : (wireframeBlocks ?? []).findIndex(
                        (b) => b.dom_section_index === issue.section_index
                      );
                const isCritical = issue.severity === "critical";

                return (
                  <li
                    key={issue.id}
                    className="space-y-2 rounded-xl border border-zinc-800/80 bg-zinc-950/60 p-3.5"
                  >
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`rounded-md border px-1.5 py-0.5 font-medium ${
                          isCritical
                            ? "border-rose-500/30 bg-rose-500/15 text-rose-300"
                            : "border-amber-500/30 bg-amber-500/15 text-amber-300"
                        }`}
                      >
                        {isCritical ? "Crítico" : "Aviso"}
                      </span>
                      <span className="text-xs font-semibold text-zinc-100">
                        {ACCESSIBILITY_RULE_LABELS[issue.rule]}
                      </span>
                      {(issue.occurrences ?? 1) > 1 && (
                        <span className="text-zinc-400">{issue.occurrences} ocorrências</span>
                      )}
                      {blockIndex !== -1 && onFocusWireframeSection && (
                        <button
                          type="button"
                          onClick={() => onFocusWireframeSection(blockIndex)}
                          className="min-h-10 md:min-h-0 ml-auto inline-flex items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 font-medium text-indigo-300 transition hover:bg-indigo-500/20 hover:text-indigo-200 cursor-pointer"
                        >
                          <LocateFixed className="h-3 w-3" />
                          Ver na página
                        </button>
                      )}
                    </div>

                    <p className="break-words font-mono text-xs text-zinc-400">
                      {issue.element}
                    </p>
                    <p className="text-sm leading-relaxed text-zinc-200">{issue.message}</p>

                    {issue.suggested_css && (
                      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2">
                        <code className="min-w-0 break-words font-mono text-xs text-emerald-300">
                          {issue.suggested_css}
                        </code>
                        <button
                          type="button"
                          onClick={() => handleCopy(issue.id, issue.suggested_css!)}
                          className="min-h-10 md:min-h-0 inline-flex shrink-0 items-center gap-1 rounded-md border border-zinc-700 bg-zinc-800 px-2 py-1 text-xs font-medium text-zinc-200 transition hover:bg-zinc-700 cursor-pointer"
                        >
                          {copiedId === issue.id ? (
                            <>
                              <Check className="h-3 w-3 text-emerald-400" />
                              Copiado!
                            </>
                          ) : (
                            <>
                              <Copy className="h-3 w-3" />
                              Copiar CSS
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-zinc-400">
              {report.total_issues === 0
                ? "Nenhum problema encontrado nas verificações automáticas."
                : "Nenhum problema nesta severidade."}
            </p>
          )}

          <p className="text-xs leading-relaxed text-zinc-400">
            {hiddenCount > 0 &&
              `Mais ${plural(hiddenCount, "problema não listado", "problemas não listados")}. `}
            {(report.contrast_skipped ?? 0) > 0 &&
              `${plural(report.contrast_skipped!, "texto", "textos")} sobre imagem, gradiente ou transparência sem contraste verificado. `}
            A checagem automática cobre só a área capturada e não substitui uma avaliação WCAG
            completa.
          </p>
        </>
      )}
    </section>
  );
}
