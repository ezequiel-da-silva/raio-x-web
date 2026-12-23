"use client";

import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Trophy,
  Palette,
  Activity,
  LayoutTemplate,
  Type,
  ExternalLink,
  Sparkles,
  Loader2,
  Copy,
  Check,
  CheckCircle2,
  AlertTriangle,
  Download,
} from "lucide-react";
import {
  getSavedBlueprint,
  saveBlueprint,
  type SavedAnalysis,
} from "@/lib/storage/history";
import type { AnalysisResult, ConsolidatedBlueprint } from "@/lib/ai/schema";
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

const MODE_LABELS: Record<SavedAnalysis["mode"], string> = {
  full: "Completa",
  fold: "Rápida",
  upload: "Print",
};

const HEIGHT_BADGE: Record<"sm" | "md" | "lg", string> = {
  sm: "SM",
  md: "MD",
  lg: "LG",
};

function getAvgUx(a: SavedAnalysis): number {
  const s = a.result.ux_audit.scores;
  return Math.round((s.hierarchy + s.contrast + s.clarity) / 3);
}

function buildBlueprintMarkdown(
  bp: ConsolidatedBlueprint,
  refA: SavedAnalysis,
  refB: SavedAnalysis
): string {
  const lines: string[] = [
    `# Blueprint Consolidado (A + B)`,
    ``,
    `- **Referência A:** ${refA.title || refA.url} (${refA.url})`,
    `- **Referência B:** ${refB.title || refB.url} (${refB.url})`,
    ``,
    `## 1. Veredito Comparativo (A vs. B)`,
    ``,
    bp.summary_verdict.trim(),
    ``,
    `## 2. Paleta de Cores Recomendada`,
    ``,
    `| Token | Hex |`,
    `| --- | --- |`,
    `| Primary | \`${normalizeHex(bp.recommended_palette.primary)}\` |`,
    `| Secondary | \`${normalizeHex(bp.recommended_palette.secondary)}\` |`,
    `| Surface | \`${normalizeHex(bp.recommended_palette.surface)}\` |`,
    `| Text | \`${normalizeHex(bp.recommended_palette.text)}\` |`,
    `| Accent | \`${normalizeHex(bp.recommended_palette.accent)}\` |`,
    ``,
    `**Justificativa:** ${bp.recommended_palette.rationale.trim()}`,
    ``,
    `## 3. Tipografia & Border Radius`,
    ``,
    `- **Headings:** \`${bp.recommended_typography.heading_font}\``,
    `- **Body:** \`${bp.recommended_typography.body_font}\``,
    `- **Mono:** \`${bp.recommended_typography.mono_font}\``,
    `- **Radius Tokens:** ${bp.recommended_typography.radius_tokens.map((t) => `\`${t}\``).join(", ")}`,
    ``,
    `## 4. Arquitetura de Wireframe Consolidada`,
    ``,
  ];

  bp.wireframe_architecture.forEach((block, idx) => {
    lines.push(
      `### ${idx + 1}. ${block.section_name} *(Inspirado em ${block.inspired_by})*`
    );
    lines.push(block.purpose.trim());
    lines.push(
      ...block.key_elements.map((el) => `- ${el.trim()}`)
    );
    lines.push(``);
  });

  lines.push(`## 5. Checklist de Execução & Microcopy`, ``);
  bp.execution_checklist.forEach((item) => {
    lines.push(`- [ ] ${item.trim()}`);
  });

  return lines.join("\n").trim() + "\n";
}

export function CompareView({ analysisA, analysisB, onBack }: CompareViewProps) {
  const [swapped, setSwapped] = useState(false);
  const [blueprint, setBlueprint] = useState<ConsolidatedBlueprint | null>(null);
  const [blueprintModel, setBlueprintModel] = useState<string | null>(null);
  const [isGeneratingBlueprint, setIsGeneratingBlueprint] = useState(false);
  const [blueprintError, setBlueprintError] = useState<string | null>(null);
  const [copiedMarkdown, setCopiedMarkdown] = useState(false);
  const blueprintSectionRef = useRef<HTMLDivElement>(null);

  const left = swapped ? analysisB : analysisA;
  const right = swapped ? analysisA : analysisB;

  useEffect(() => {
    let active = true;
    getSavedBlueprint(left.id, right.id).then((saved) => {
      if (!active) return;
      if (saved) {
        setBlueprint(saved.blueprint);
        setBlueprintModel(saved.modelUsed);
      } else {
        setBlueprint(null);
        setBlueprintModel(null);
      }
      setBlueprintError(null);
    });
    return () => {
      active = false;
    };
  }, [left.id, right.id]);

  const handleGenerateBlueprint = async () => {
    setIsGeneratingBlueprint(true);
    setBlueprintError(null);

    try {
      const toPayload = (item: SavedAnalysis) => ({
        url: item.url,
        title: item.title,
        result: {
          metadata: item.result.metadata,
          visual_dna: item.result.visual_dna,
          wireframe_blocks: item.result.wireframe_blocks,
          ux_audit: item.result.ux_audit,
        },
        deterministic: item.deterministic
          ? {
              fonts: item.deterministic.fonts,
              borderRadii: item.deterministic.borderRadii,
            }
          : undefined,
      });

      const response = await fetch("/api/blueprint", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          analysisA: toPayload(left),
          analysisB: toPayload(right),
        }),
      });

      const data = (await response.json()) as ConsolidatedBlueprint & {
        modelUsed?: string;
        error?: string;
      };

      if (!response.ok || data.error) {
        throw new Error(
          data.error || "Não foi possível gerar o Blueprint Consolidado."
        );
      }

      const { modelUsed, ...bp } = data;
      setBlueprint(bp);
      setBlueprintModel(modelUsed ?? null);
      void saveBlueprint(left.id, right.id, bp, modelUsed ?? null);

      setTimeout(() => {
        blueprintSectionRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "start",
        });
      }, 100);
    } catch (err) {
      setBlueprintError(
        err instanceof Error
          ? err.message
          : "Erro inesperado ao gerar o Blueprint Consolidado."
      );
    } finally {
      setIsGeneratingBlueprint(false);
    }
  };

  const handleCopyMarkdown = async () => {
    if (!blueprint) return;
    try {
      const markdown = buildBlueprintMarkdown(blueprint, left, right);
      await navigator.clipboard.writeText(markdown);
      setCopiedMarkdown(true);
      setTimeout(() => setCopiedMarkdown(false), 2000);
    } catch {
      // Fallback silencioso
    }
  };

  const handleDownloadMarkdown = () => {
    if (!blueprint) return;
    const markdown = buildBlueprintMarkdown(blueprint, left, right);
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "blueprint-consolidado.md";
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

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
            className="min-h-10 md:min-h-0 inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-800 px-3.5 py-2 text-xs font-semibold text-zinc-100 transition hover:bg-zinc-700 cursor-pointer"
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

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setSwapped((prev) => !prev)}
            disabled={isGeneratingBlueprint}
            className="min-h-10 md:min-h-0 inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3 py-2 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800 hover:text-white disabled:opacity-50 cursor-pointer"
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
            Inverter A ↔ B
          </button>

          <button
            type="button"
            onClick={handleGenerateBlueprint}
            disabled={isGeneratingBlueprint}
            className="min-h-10 md:min-h-0 inline-flex items-center gap-2 rounded-xl bg-indigo-500 px-4 py-2 text-xs font-semibold text-white shadow-md shadow-indigo-500/25 transition hover:bg-indigo-400 disabled:opacity-70 cursor-pointer"
          >
            {isGeneratingBlueprint ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Gerando Blueprint...
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                {blueprint
                  ? "Regerar Blueprint (A + B)"
                  : "Gerar Blueprint Consolidado (A + B)"}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Erro amigável na geração do Blueprint */}
      {blueprintError && (
        <div className="flex items-start gap-3 rounded-2xl border border-rose-500/35 bg-rose-950/35 p-4 text-sm text-rose-200">
          <AlertTriangle className="h-5 w-5 shrink-0 text-rose-400 mt-0.5" />
          <div className="flex-1 space-y-1">
            <p className="font-semibold text-rose-100">
              Não foi possível gerar o Blueprint Consolidado
            </p>
            <p className="text-xs sm:text-sm text-rose-200/90">{blueprintError}</p>
          </div>
          <button
            type="button"
            onClick={handleGenerateBlueprint}
            disabled={isGeneratingBlueprint}
            className="min-h-10 md:min-h-0 rounded-lg border border-rose-400/40 bg-rose-500/20 px-3 py-1.5 text-xs font-medium text-rose-100 transition hover:bg-rose-500/30 cursor-pointer"
          >
            Tentar novamente
          </button>
        </div>
      )}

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
                  <div className="flex items-center gap-2 min-w-0">
                    <p className="truncate text-sm font-semibold text-white">
                      {item.title || item.url}
                    </p>
                    <span className="shrink-0 rounded-md border border-zinc-700 bg-zinc-800/80 px-1.5 py-0.5 text-xs font-medium text-zinc-300">
                      {MODE_LABELS[item.mode]}
                    </span>
                  </div>
                  {item.url.startsWith("http") ? (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-indigo-400 hover:text-indigo-300 truncate max-w-full"
                    >
                      <span className="truncate">{item.url}</span>
                      <ExternalLink className="h-3 w-3 shrink-0" />
                    </a>
                  ) : (
                    <p className="truncate text-xs text-zinc-400">{item.url}</p>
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
                  <div className="text-xs uppercase text-zinc-400">Nicho</div>
                  <div className="mt-0.5 font-medium text-zinc-200 line-clamp-2">
                    {item.result.metadata.detected_niche}
                  </div>
                </div>
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-2.5">
                  <div className="text-xs uppercase text-zinc-400">Tipo</div>
                  <div className="mt-0.5 font-medium text-zinc-200">
                    {PAGE_TYPE_LABELS[item.result.metadata.page_type]}
                  </div>
                </div>
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 p-2.5">
                  <div className="text-xs uppercase text-zinc-400">Tom</div>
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
                      <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2 py-0.5 text-xs font-semibold text-emerald-300">
                        <Trophy className="h-3 w-3" />+{score - other} pts
                      </span>
                    )}
                    <span className="font-mono text-lg font-bold text-white">
                      {score}
                      <span className="text-xs font-normal text-zinc-400">/100</span>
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
                        <div className="text-xs text-zinc-400">{label}</div>
                        <div className="font-mono text-xs text-zinc-400 truncate">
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
                        className="rounded-md border border-zinc-800 bg-zinc-900 px-2 py-0.5 text-xs text-zinc-300"
                      >
                        {f}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-zinc-400">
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
                    <span className="rounded-full border border-zinc-700 bg-zinc-800 px-2.5 py-0.5 text-xs font-medium text-zinc-300">
                      Empate
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 rounded-full border border-emerald-500/30 bg-emerald-500/15 px-2.5 py-0.5 text-xs font-semibold text-emerald-300">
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
                <span className="font-mono text-xs text-zinc-400">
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
                      <span className="rounded bg-zinc-800 px-1.5 py-0.5 font-mono text-xs text-zinc-400">
                        {HEIGHT_BADGE[block.relative_height]}
                      </span>
                    </div>
                    <p className="text-xs leading-relaxed text-zinc-400">
                      {block.purpose}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 5. Painel do Blueprint Consolidado (A + B) */}
      {(isGeneratingBlueprint || blueprint) && (
        <div
          ref={blueprintSectionRef}
          className="rounded-2xl border border-indigo-500/35 bg-gradient-to-b from-indigo-950/30 via-zinc-900/80 to-zinc-900/80 p-5 sm:p-6 space-y-6 shadow-xl shadow-black/40"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <Sparkles className="h-4 w-4 text-indigo-400" />
                <h3 className="text-base font-bold text-white">
                  Blueprint Consolidado (A + B)
                </h3>
                {blueprintModel && (
                  <span className="rounded-full border border-emerald-500/25 bg-emerald-500/10 px-2.5 py-0.5 font-mono text-xs font-medium text-emerald-300">
                    {blueprintModel}
                  </span>
                )}
              </div>
              <p className="text-xs text-zinc-400">
                Especificação acionável combinando o melhor de {left.title || left.url} (A) e{" "}
                {right.title || right.url} (B)
              </p>
            </div>

            {blueprint && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopyMarkdown}
                  className="min-h-10 md:min-h-0 inline-flex items-center gap-1.5 rounded-xl border border-indigo-400/40 bg-indigo-500/20 px-3.5 py-2 text-xs font-semibold text-indigo-100 transition hover:bg-indigo-500/30 cursor-pointer"
                >
                  {copiedMarkdown ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-400" />
                      Copiado!
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      Copiar Markdown
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={handleDownloadMarkdown}
                  className="min-h-10 md:min-h-0 inline-flex items-center gap-1.5 rounded-xl border border-zinc-700 bg-zinc-900 px-3.5 py-2 text-xs font-semibold text-zinc-200 transition hover:bg-zinc-800 hover:text-white cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  Baixar .md
                </button>
              </div>
            )}
          </div>

          {isGeneratingBlueprint && !blueprint ? (
            <div className="space-y-4 py-4">
              <div className="flex items-center gap-2.5 text-sm text-indigo-200">
                <Loader2 className="h-4 w-4 animate-spin text-indigo-400" />
                Consolidando paleta, tipografia, wireframe e diretrizes de UX com Gemini...
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="h-28 animate-pulse rounded-xl bg-zinc-800/60" />
                <div className="h-28 animate-pulse rounded-xl bg-zinc-800/60" />
              </div>
              <div className="h-40 animate-pulse rounded-xl bg-zinc-800/60" />
            </div>
          ) : (
            blueprint && (
              <div className="space-y-6">
                {/* Veredito Comparativo */}
                <div className="rounded-xl border border-indigo-500/25 bg-indigo-950/25 p-4 space-y-1.5">
                  <div className="text-xs font-semibold uppercase tracking-wider text-indigo-300">
                    Veredito Comparativo (A vs. B)
                  </div>
                  <p className="text-sm leading-relaxed text-zinc-100">
                    {blueprint.summary_verdict}
                  </p>
                </div>

                {/* Paleta & Tipografia Recomendadas */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                  <div className="lg:col-span-7 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                      <Palette className="h-3.5 w-3.5 text-indigo-400" />
                      Paleta Recomendada
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5">
                      {PALETTE_KEYS.map(({ key, label }) => {
                        const rawHex = blueprint.recommended_palette[key];
                        const hex = normalizeHex(rawHex) || rawHex;
                        return (
                          <div
                            key={key}
                            className="rounded-lg border border-zinc-800 bg-zinc-900/70 p-2 space-y-1.5"
                          >
                            <div
                              className="h-10 w-full rounded-md border border-white/10"
                              style={{ backgroundColor: hex }}
                            />
                            <div className="text-xs font-medium text-zinc-200">
                              {label}
                            </div>
                            <div className="font-mono text-xs text-zinc-400 uppercase">
                              {hex}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    <p className="text-xs leading-relaxed text-zinc-400">
                      {blueprint.recommended_palette.rationale}
                    </p>
                  </div>

                  <div className="lg:col-span-5 rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                      <Type className="h-3.5 w-3.5 text-indigo-400" />
                      Tipografia &amp; Border Radius
                    </div>
                    <div className="space-y-2 text-xs">
                      <div className="flex items-center justify-between gap-2 rounded-lg bg-zinc-900/80 px-3 py-2">
                        <span className="text-zinc-400">Headings</span>
                        <span className="font-semibold text-zinc-100">
                          {blueprint.recommended_typography.heading_font}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 rounded-lg bg-zinc-900/80 px-3 py-2">
                        <span className="text-zinc-400">Body</span>
                        <span className="font-semibold text-zinc-100">
                          {blueprint.recommended_typography.body_font}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2 rounded-lg bg-zinc-900/80 px-3 py-2">
                        <span className="text-zinc-400">Mono</span>
                        <span className="font-mono text-zinc-200">
                          {blueprint.recommended_typography.mono_font}
                        </span>
                      </div>
                    </div>
                    <div className="flex flex-wrap gap-1.5 pt-1">
                      {blueprint.recommended_typography.radius_tokens.map((tok, i) => (
                        <span
                          key={`${tok}-${i}`}
                          className="rounded-md border border-zinc-700 bg-zinc-900 px-2 py-0.5 font-mono text-xs text-zinc-300"
                        >
                          {tok}
                        </span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Wireframe Consolidado */}
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                    <LayoutTemplate className="h-3.5 w-3.5 text-indigo-400" />
                    Arquitetura de Wireframe Consolidada ({blueprint.wireframe_architecture.length} seções)
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {blueprint.wireframe_architecture.map((block, idx) => {
                      const badgeStyle =
                        block.inspired_by === "A"
                          ? "border-indigo-500/40 bg-indigo-500/15 text-indigo-300"
                          : block.inspired_by === "B"
                            ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-300"
                            : "border-amber-500/40 bg-amber-500/15 text-amber-300";
                      return (
                        <div
                          key={`${block.section_name}-${idx}`}
                          className="rounded-xl border border-dashed border-zinc-700 bg-zinc-950/60 p-4 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs sm:text-sm font-semibold text-zinc-100">
                              {String(idx + 1).padStart(2, "0")}. {block.section_name}
                            </span>
                            <span
                              className={`shrink-0 rounded-full border px-2 py-0.5 font-mono text-xs font-semibold ${badgeStyle}`}
                            >
                              Inspirado em {block.inspired_by}
                            </span>
                          </div>
                          <p className="text-xs leading-relaxed text-zinc-400">
                            {block.purpose}
                          </p>
                          <div className="flex flex-wrap gap-1.5 pt-1">
                            {block.key_elements.map((el, elIdx) => (
                              <span
                                key={`${el}-${elIdx}`}
                                className="rounded-md bg-zinc-900 px-2 py-0.5 text-xs text-zinc-300 border border-zinc-800"
                              >
                                {el}
                              </span>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Checklist de Execução & Microcopy */}
                <div className="rounded-xl border border-zinc-800 bg-zinc-950/60 p-4 space-y-3">
                  <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-zinc-300">
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    Checklist de Execução &amp; Microcopy
                  </div>
                  <ul className="space-y-2">
                    {blueprint.execution_checklist.map((item, idx) => (
                      <li
                        key={idx}
                        className="flex items-start gap-2.5 text-xs sm:text-sm text-zinc-200 leading-relaxed"
                      >
                        <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-400" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            )
          )}
        </div>
      )}
    </div>
  );
}
