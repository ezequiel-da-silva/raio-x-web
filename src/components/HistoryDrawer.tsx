"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  X,
  Search,
  Trash2,
  ExternalLink,
  Columns2,
  History,
  Check,
  Undo2,
} from "lucide-react";
import {
  isPartialAnalysis,
  type SavedAnalysis,
  type SavedAnalysisMode,
} from "@/lib/storage/history";
import type { AnalysisResult } from "@/lib/ai/schema";
import { getRedesignProgress } from "@/lib/redesign/parts";

function formatRedesignProgress(result: AnalysisResult): string {
  const { done, total } = getRedesignProgress(result);
  return `Redesign ${done} de ${total}`;
}

export interface UndoNotice {
  item: SavedAnalysis;
  /** true quando a tentativa de desfazer não conseguiu regravar o item. */
  hasFailed: boolean;
}

interface HistoryDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  /** Recebe o foco quando o Histórico fecha. */
  returnFocusRef: RefObject<HTMLElement | null>;
  analyses: SavedAnalysis[];
  selectedCompareIds: string[];
  onToggleCompareId: (id: string) => void;
  onOpenAnalysis: (analysis: SavedAnalysis) => void;
  onDeleteAnalysis: (id: string) => void;
  undoNotice: UndoNotice | null;
  onUndoDelete: (item: SavedAnalysis) => void;
  onClearHistory: () => void;
  onStartCompare: () => void;
}

type PageTypeFilter = "all" | AnalysisResult["metadata"]["page_type"];

const PAGE_TYPE_FILTERS: { id: PageTypeFilter; label: string }[] = [
  { id: "all", label: "Todos" },
  { id: "homepage", label: "Homepage" },
  { id: "landing_page", label: "Landing" },
  { id: "product_page", label: "Produto" },
  { id: "other", label: "Outro" },
];

const MODE_BADGE: Record<SavedAnalysisMode, { label: string; className: string }> = {
  fold: {
    label: "Hero",
    className: "border-zinc-700 bg-zinc-800 text-zinc-300",
  },
  full: {
    label: "Full",
    className: "border-indigo-500/40 bg-indigo-500/15 text-indigo-300",
  },
  upload: {
    label: "Print",
    className: "border-amber-500/40 bg-amber-500/15 text-amber-300",
  },
};

function getAverageUxScore(analysis: SavedAnalysis): number {
  const { hierarchy, contrast, clarity } = analysis.result.ux_audit.scores;
  return Math.round((hierarchy + contrast + clarity) / 3);
}

function formatDatePtBr(iso: string): string {
  try {
    return new Intl.DateTimeFormat("pt-BR", {
      day: "2-digit",
      month: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

/** O estado vive aqui para que fechar o Histórico cancele a confirmação. */
function ClearHistoryControl({ count, onConfirm }: { count: number; onConfirm: () => void }) {
  const [step, setStep] = useState<"idle" | "confirming" | "cancelled">("idle");

  if (step !== "confirming") {
    return (
      <button
        type="button"
        // Ao cancelar, o foco volta para cá em vez de sair do painel
        autoFocus={step === "cancelled"}
        onClick={() => setStep("confirming")}
        className="min-h-10 md:min-h-0 flex w-full items-center justify-center gap-1.5 rounded-xl border border-zinc-800 py-2 text-xs font-medium text-zinc-400 transition hover:border-rose-500/40 hover:bg-rose-950/30 hover:text-rose-300 cursor-pointer"
      >
        <Trash2 className="h-3.5 w-3.5" />
        Limpar todo o histórico
      </button>
    );
  }

  return (
    <div
      role="group"
      aria-label="Confirmar limpeza do histórico"
      className="space-y-2.5 rounded-xl border border-rose-500/30 bg-rose-950/25 p-3"
    >
      <p className="text-xs leading-relaxed text-rose-100">
        Apagar {count} {count === 1 ? "análise" : "análises"} e os Blueprints salvos? Não dá para
        desfazer.
      </p>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          autoFocus
          onClick={() => setStep("cancelled")}
          className="min-h-10 md:min-h-0 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800 cursor-pointer"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={onConfirm}
          className="min-h-10 md:min-h-0 rounded-lg border border-rose-500/50 bg-rose-500/20 px-3 py-2 text-xs font-semibold text-rose-100 transition hover:bg-rose-500/30 cursor-pointer"
        >
          Apagar tudo
        </button>
      </div>
    </div>
  );
}

export function HistoryDrawer({
  isOpen,
  onClose,
  returnFocusRef,
  analyses,
  selectedCompareIds,
  onToggleCompareId,
  onOpenAnalysis,
  onDeleteAnalysis,
  undoNotice,
  onUndoDelete,
  onClearHistory,
  onStartCompare,
}: HistoryDrawerProps) {
  const [query, setQuery] = useState("");
  const [pageTypeFilter, setPageTypeFilter] = useState<PageTypeFilter>("all");

  const panelRef = useRef<HTMLElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const undoButtonRef = useRef<HTMLButtonElement>(null);

  // O botão clicado (lixeira ou "Desfazer") deixa de existir: mantém o foco dentro do painel
  useEffect(() => {
    if (!isOpen) return;
    if (undoNotice) {
      undoButtonRef.current?.focus();
    } else if (!panelRef.current?.contains(document.activeElement)) {
      closeButtonRef.current?.focus();
    }
  }, [isOpen, undoNotice]);

  // Depois do efeito acima, para que abrir o Histórico sempre comece pelo botão fechar.
  // O campo de busca abriria o teclado do celular sobre a lista.
  useEffect(() => {
    if (!isOpen) return;
    const returnTarget = returnFocusRef.current;
    closeButtonRef.current?.focus();
    return () => returnTarget?.focus({ preventScroll: true });
  }, [isOpen, returnFocusRef]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key !== "Tab" || !panelRef.current) return;

      const focusable = panelRef.current.querySelectorAll<HTMLElement>(
        "button:not(:disabled), input:not(:disabled)"
      );
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      const isOutside = !panelRef.current.contains(active);
      if (e.shiftKey && (active === first || isOutside)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && (active === last || isOutside)) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, onClose]);

  const filteredAnalyses = useMemo(() => {
    const q = query.trim().toLowerCase();
    return analyses.filter((item) => {
      if (
        pageTypeFilter !== "all" &&
        item.result.metadata.page_type !== pageTypeFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        item.url.toLowerCase().includes(q) ||
        item.title.toLowerCase().includes(q) ||
        item.result.metadata.detected_niche.toLowerCase().includes(q)
      );
    });
  }, [analyses, pageTypeFilter, query]);

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex justify-end">
      {/* Backdrop */}
      <div
        onClick={onClose}
        aria-hidden="true"
        className="fixed inset-0 bg-black/65 backdrop-blur-xs transition-opacity"
      />

      {/* Drawer */}
      <aside
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label="Histórico de análises"
        className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-zinc-800 bg-zinc-950 shadow-2xl"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-500/15 text-indigo-400">
              <History className="h-4 w-4" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-white">
                Histórico Local ({analyses.length})
              </h2>
              <p className="text-xs text-zinc-400">
                Salvo no navegador via IndexedDB (até 30 análises)
              </p>
            </div>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Fechar histórico"
            className="min-h-10 md:min-h-0 min-w-10 md:min-w-0 inline-flex items-center justify-center rounded-lg p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-white cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Busca e Filtros */}
        <div className="space-y-3 border-b border-zinc-800/80 px-5 py-3.5">
          <div className="flex items-center gap-2 rounded-xl border border-zinc-800 bg-zinc-900 px-3 py-0.5 md:py-2 focus-within:border-indigo-500/60">
            <Search className="h-4 w-4 shrink-0 text-zinc-500" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Buscar no histórico"
              placeholder="Buscar URL, título ou nicho"
              className="min-h-10 md:min-h-0 w-full bg-transparent text-base md:text-xs text-zinc-100 placeholder:text-zinc-400 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {PAGE_TYPE_FILTERS.map((filter) => (
              <button
                key={filter.id}
                type="button"
                onClick={() => setPageTypeFilter(filter.id)}
                className={`min-h-10 md:min-h-0 rounded-lg border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                  pageTypeFilter === filter.id
                    ? "border-indigo-500/50 bg-indigo-500/20 text-indigo-200"
                    : "border-zinc-800 bg-zinc-900 text-zinc-400 hover:text-zinc-200"
                }`}
              >
                {filter.label}
              </button>
            ))}
          </div>
        </div>

        {/* Lista de análises */}
        <div className="flex-1 overflow-y-auto p-4 pb-8 space-y-3">
          {filteredAnalyses.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-zinc-800 py-12 px-4 text-center">
              <History className="h-8 w-8 text-zinc-600 mb-2" />
              <p className="text-sm font-medium text-zinc-300">
                {analyses.length === 0
                  ? "Nenhuma análise salva ainda"
                  : "Nenhum resultado para o filtro atual"}
              </p>
              <p className="mt-1 text-xs text-zinc-400">
                {analyses.length === 0
                  ? "Execute uma análise de URL ou envie um print para salvar automaticamente aqui."
                  : "Tente limpar a busca ou escolher outro tipo de página."}
              </p>
            </div>
          ) : (
            filteredAnalyses.map((item) => {
              const avgUx = getAverageUxScore(item);
              const modeBadge = MODE_BADGE[item.mode];
              const compareIdx = selectedCompareIds.indexOf(item.id);
              const isSelectedForCompare = compareIdx !== -1;
              const compareSlot = compareIdx === 0 ? "A" : compareIdx === 1 ? "B" : null;

              return (
                <div
                  key={item.id}
                  className={`rounded-2xl border p-3 transition ${
                    isSelectedForCompare
                      ? "border-indigo-500/60 bg-indigo-950/20"
                      : "border-zinc-800 bg-zinc-900/60 hover:border-zinc-700"
                  }`}
                >
                  <div className="flex gap-3">
                    {/* Miniatura */}
                    <div className="h-16 w-24 shrink-0 overflow-hidden rounded-lg border border-zinc-800 bg-zinc-950">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={`data:${item.mimeType || "image/jpeg"};base64,${item.screenshot}`}
                        alt={item.title || item.url}
                        className="h-full w-full object-cover object-top"
                      />
                    </div>

                    {/* Metadados */}
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <p className="truncate text-xs font-semibold text-zinc-100">
                          {item.title || item.url}
                        </p>
                        <span className="shrink-0 font-mono text-xs font-semibold text-emerald-400">
                          UX {avgUx}
                        </span>
                      </div>

                      <p className="truncate text-xs text-zinc-400">{item.url}</p>

                      <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                        <span
                          className={`rounded border px-1.5 py-0.5 text-xs font-medium ${modeBadge.className}`}
                        >
                          {modeBadge.label}
                        </span>
                        {isPartialAnalysis(item.result) && (
                          <span className="rounded border border-amber-500/40 bg-amber-500/15 px-1.5 py-0.5 text-xs font-medium text-amber-300">
                            {formatRedesignProgress(item.result)}
                          </span>
                        )}
                        <span className="truncate max-w-[140px] rounded border border-zinc-800 bg-zinc-950 px-1.5 py-0.5 text-xs text-zinc-400">
                          {item.result.metadata.detected_niche}
                        </span>
                        <span className="text-xs text-zinc-400">
                          {formatDatePtBr(item.createdAt)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {/* Ações */}
                  <div className="mt-3 flex items-center justify-between gap-2 border-t border-zinc-800/80 pt-2.5">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onOpenAnalysis(item)}
                        className="min-h-10 md:min-h-0 inline-flex items-center gap-1 rounded-lg bg-zinc-800 px-2.5 py-1 text-xs font-medium text-zinc-100 transition hover:bg-zinc-700 cursor-pointer"
                      >
                        <ExternalLink className="h-3 w-3" />
                        Abrir
                      </button>

                      <button
                        type="button"
                        onClick={() => onToggleCompareId(item.id)}
                        className={`min-h-10 md:min-h-0 inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
                          isSelectedForCompare
                            ? "border-indigo-400/50 bg-indigo-500/20 text-indigo-200"
                            : "border-zinc-700 bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
                        }`}
                      >
                        {isSelectedForCompare ? (
                          <>
                            <Check className="h-3 w-3" />
                            Selecionado ({compareSlot})
                          </>
                        ) : (
                          <>
                            <Columns2 className="h-3 w-3" />
                            Comparar
                          </>
                        )}
                      </button>
                    </div>

                    <button
                      type="button"
                      onClick={() => onDeleteAnalysis(item.id)}
                      title="Excluir análise"
                      aria-label={`Excluir análise: ${item.title || item.url}`}
                      className="min-h-10 md:min-h-0 min-w-10 md:min-w-0 inline-flex items-center justify-center rounded-lg p-1.5 text-zinc-400 transition hover:bg-rose-950/50 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Aviso de exclusão. A região aria-live fica sempre montada e só com o texto */}
        <div
          className={
            undoNotice
              ? "mx-4 mb-3 flex items-center justify-between gap-3 rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2.5"
              : undefined
          }
        >
          <p aria-live="polite" className="min-w-0 text-xs text-zinc-200">
            {undoNotice && (
              // A key recria o texto, para anunciar também exclusões seguidas
              <span key={undoNotice.item.id}>
                {undoNotice.hasFailed
                  ? "Não foi possível restaurar a análise."
                  : "Análise excluída."}
              </span>
            )}
          </p>
          {undoNotice && (
            <button
              ref={undoButtonRef}
              type="button"
              onClick={() => onUndoDelete(undoNotice.item)}
              className="min-h-10 md:min-h-0 inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-indigo-500/40 bg-indigo-500/15 px-3 py-1.5 text-xs font-semibold text-indigo-200 transition hover:bg-indigo-500/25 cursor-pointer"
            >
              <Undo2 className="h-3.5 w-3.5" />
              {undoNotice.hasFailed ? "Tentar de novo" : "Desfazer"}
            </button>
          )}
        </div>

        {/* Footer */}
        <div className="border-t border-zinc-800 bg-zinc-950/95 p-4 space-y-2.5">
          <button
            type="button"
            disabled={selectedCompareIds.length !== 2}
            onClick={onStartCompare}
            className="min-h-10 md:min-h-0 flex w-full items-center justify-center gap-2 rounded-xl bg-indigo-500 px-4 py-2.5 text-xs font-semibold text-white shadow-sm shadow-indigo-500/30 transition hover:bg-indigo-600 disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer"
          >
            <Columns2 className="h-4 w-4" />
            {selectedCompareIds.length === 2
              ? "Comparar selecionadas (A vs B)"
              : `Selecione 2 análises para comparar (${selectedCompareIds.length}/2)`}
          </button>

          {analyses.length > 0 && (
            <ClearHistoryControl
              count={analyses.length}
              onConfirm={() => {
                closeButtonRef.current?.focus();
                onClearHistory();
              }}
            />
          )}
        </div>
      </aside>
    </div>
  );
}
