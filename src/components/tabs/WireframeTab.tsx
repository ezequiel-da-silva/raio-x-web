"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LayoutTemplate, Layers, Columns2, Rows3, X } from "lucide-react";
import type { AnalysisResult, WireframeBlock } from "@/lib/ai/schema";
import type { CaptureInfo, ExtractedSection } from "@/lib/scraper/browser";

interface WireframeTabProps {
  blocks?: AnalysisResult["wireframe_blocks"];
  metadata?: AnalysisResult["metadata"];
  screenshotBase64?: string | null;
  fullPageScreenshotBase64?: string | null;
  screenshotMimeType?: string;
  domSections?: ExtractedSection[];
  captureInfo?: CaptureInfo;
  initialFocusedIndex?: number | null;
  onConsumeFocus?: () => void;
  isAiLoading?: boolean;
}

const HEIGHT_BADGE: Record<
  "sm" | "md" | "lg",
  { label: string; className: string }
> = {
  sm: {
    label: "Compacto SM",
    className: "border-zinc-700/80 bg-zinc-900 text-zinc-300",
  },
  md: {
    label: "Médio MD",
    className: "border-sky-500/25 bg-sky-500/10 text-sky-300",
  },
  lg: {
    label: "Destaque LG",
    className: "border-indigo-500/30 bg-indigo-500/15 text-indigo-300",
  },
};

const HEIGHT_WEIGHT: Record<"sm" | "md" | "lg", number> = {
  sm: 1,
  md: 2.2,
  lg: 3.4,
};

interface BlockBand {
  topPct: number;
  heightPct: number;
}

function computeWeightedBandsInRange(
  blocks: WireframeBlock[],
  startPct: number,
  endPct: number
): BlockBand[] {
  if (blocks.length === 0) return [];
  const span = Math.max(0, endPct - startPct);
  const weights = blocks.map((b) => HEIGHT_WEIGHT[b.relative_height] ?? 2);
  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;

  let cursorPct = startPct;
  return weights.map((w, idx) => {
    const heightPct =
      idx === weights.length - 1
        ? Math.max(0, endPct - cursorPct)
        : (w / totalWeight) * span;
    const band = { topPct: cursorPct, heightPct };
    cursorPct += heightPct;
    return band;
  });
}

function computeBlockBands(blocks: WireframeBlock[]): BlockBand[] {
  return computeWeightedBandsInRange(blocks, 0, 100);
}

function isHeaderOnlyBlock(block: WireframeBlock): boolean {
  const lower = `${block.id} ${block.label}`.toLowerCase();
  return (
    (lower.includes("header") ||
      lower.includes("nav") ||
      lower.includes("cabeçalho") ||
      lower.includes("cabecalho")) &&
    !lower.includes("hero")
  );
}

function isFooterBlock(block: WireframeBlock): boolean {
  const lower = `${block.id} ${block.label}`.toLowerCase();
  return lower.includes("footer") || lower.includes("rodap");
}

interface ResolvedBands {
  /** null = bloco fora da área capturada (sem pin). */
  bands: Array<BlockBand | null>;
  usesRealCoords: boolean;
}

function resolveBlockBands(
  blocks: WireframeBlock[],
  domSections: ExtractedSection[] | undefined,
  isPartialCapture: boolean
): ResolvedBands {
  const sections = (domSections ?? [])
    .filter((s) => s.heightPct > 0)
    .sort((a, b) => a.topPct - b.topPct);

  // Upload de print: sem DOM, distribui por peso SM/MD/LG
  if (blocks.length === 0 || sections.length === 0) {
    return { bands: computeBlockBands(blocks), usesRealCoords: false };
  }

  const assigned = blocks.map((block) =>
    sections.find((s) => s.index === block.dom_section_index)
  );
  const lastAssigned = assigned.reduce((last, s, i) => (s ? i : last), -1);
  const hasCapturedFooter = sections.some((s) => s.tag === "footer");

  const isOutside = blocks.map((block, i) => {
    if (!isPartialCapture) return false;
    const isUncapturedFooter = isFooterBlock(block) && !hasCapturedFooter;
    const section = assigned[i];
    // Com seção própria, o bloco está na captura mesmo que cite "rodapé" no nome.
    // Se a seção já é de um bloco anterior, a IA só encaixou ali um rodapé não capturado.
    if (section) return isUncapturedFooter && assigned.indexOf(section) < i;
    return isUncapturedFooter || (lastAssigned >= 0 && i > lastAssigned);
  });
  const insideIndexes = blocks.map((_, i) => i).filter((i) => !isOutside[i]);
  const bands: Array<BlockBand | null> = blocks.map(() => null);

  // Análises antigas do histórico, sem dom_section_index
  if (lastAssigned < 0) {
    const estimated = estimateBlockBands(
      insideIndexes.map((i) => blocks[i]),
      sections
    );
    insideIndexes.forEach((blockIndex, i) => {
      bands[blockIndex] = estimated[i];
    });
    return { bands, usesRealCoords: false };
  }

  // Bloco sem associação herda a seção vizinha; blocos na mesma seção dividem a faixa dela
  const groups = new Map<ExtractedSection, number[]>();
  let current = assigned.find(Boolean)!;
  for (const i of insideIndexes) {
    current = assigned[i] ?? current;
    groups.set(current, [...(groups.get(current) ?? []), i]);
  }
  for (const [section, indexes] of groups) {
    computeWeightedBandsInRange(
      indexes.map((i) => blocks[i]),
      section.topPct,
      section.topPct + section.heightPct
    ).forEach((band, i) => {
      bands[indexes[i]] = band;
    });
  }

  return {
    bands,
    usesRealCoords:
      insideIndexes.length > 0 &&
      insideIndexes.every((i) => assigned[i]) &&
      groups.size === insideIndexes.length,
  };
}

function estimateBlockBands(
  blocks: WireframeBlock[],
  validSections: ExtractedSection[]
): BlockBand[] {
  const result: Array<BlockBand | null> = new Array(blocks.length).fill(null);
  let blockStart = 0;
  let blockEnd = blocks.length - 1;
  let secStart = 0;
  let secEnd = validSections.length - 1;

  // Ancora Header real quando o primeiro bloco é exclusivamente Header/Nav
  if (
    blockStart <= blockEnd &&
    secStart <= secEnd &&
    isHeaderOnlyBlock(blocks[blockStart]) &&
    validSections[secStart].tag === "header"
  ) {
    result[blockStart] = {
      topPct: validSections[secStart].topPct,
      heightPct: validSections[secStart].heightPct,
    };
    blockStart += 1;
    secStart += 1;
  }

  // Ancora Footer real quando o último bloco é Footer/Rodapé
  if (
    blockStart <= blockEnd &&
    secStart <= secEnd &&
    isFooterBlock(blocks[blockEnd]) &&
    validSections[secEnd].tag === "footer"
  ) {
    result[blockEnd] = {
      topPct: validSections[secEnd].topPct,
      heightPct: validSections[secEnd].heightPct,
    };
    blockEnd -= 1;
    secEnd -= 1;
  }

  const midBlocks = blocks.slice(blockStart, blockEnd + 1);
  const midSections = validSections.slice(secStart, secEnd + 1);

  if (midBlocks.length > 0) {
    if (midSections.length === 0) {
      const prevBand = blockStart > 0 ? result[blockStart - 1] : null;
      const nextBand = blockEnd + 1 < blocks.length ? result[blockEnd + 1] : null;
      const spanStart = prevBand ? prevBand.topPct + prevBand.heightPct : 0;
      const spanEnd = nextBand ? nextBand.topPct : 100;
      const fallbackMid = computeWeightedBandsInRange(midBlocks, spanStart, spanEnd);
      fallbackMid.forEach((b, i) => {
        result[blockStart + i] = b;
      });
    } else if (midBlocks.length <= midSections.length) {
      // Agrupa seções DOM reais adjacentes preservando topPct/heightPct exatos do DOM
      for (let i = 0; i < midBlocks.length; i += 1) {
        const sliceStart = Math.floor((i * midSections.length) / midBlocks.length);
        const sliceEnd = Math.max(
          sliceStart,
          Math.floor(((i + 1) * midSections.length) / midBlocks.length) - 1
        );
        const first = midSections[sliceStart];
        const last = midSections[sliceEnd];
        const topPct = first.topPct;
        const bottomPct = Math.min(100, last.topPct + last.heightPct);
        result[blockStart + i] = {
          topPct,
          heightPct: Math.max(2, bottomPct - topPct),
        };
      }
    } else {
      // Quando a IA detalhou mais sub-blocos do que <section>s no DOM, distribui dentro da faixa real do DOM
      const spanStart = midSections[0].topPct;
      const lastSec = midSections[midSections.length - 1];
      const spanEnd = Math.min(100, lastSec.topPct + lastSec.heightPct);
      const distributed = computeWeightedBandsInRange(midBlocks, spanStart, spanEnd);
      distributed.forEach((b, i) => {
        result[blockStart + i] = b;
      });
    }
  }

  return result.map((b) => b ?? { topPct: 0, heightPct: 10 });
}

function shortenFlowLabel(block: WireframeBlock): string {
  const raw = block.label.trim();
  const lower = `${block.id} ${raw}`.toLowerCase();

  if (lower.includes("header") && lower.includes("hero")) return "Header & Hero";
  if (lower.includes("nav") || lower.includes("header") || lower.includes("cabeçalho")) return "Header";
  if (lower.includes("hero")) return "Hero";
  if (lower.includes("logo") || lower.includes("prova social")) return "Logos";
  if (lower.includes("soluç") || lower.includes("soluc")) return "Soluções";
  if (lower.includes("plataforma") || lower.includes("painel") || lower.includes("dashboard")) return "Plataforma";
  if (lower.includes("métric") || lower.includes("metric") || lower.includes("escala")) return "Métricas";
  if (lower.includes("case") || lower.includes("histór") || lower.includes("depoiment")) return "Cases";
  if (lower.includes("preç") || lower.includes("plan")) return "Preços";
  if (lower.includes("footer") || lower.includes("rodap")) return "Footer";
  if (lower.includes("cta")) return "CTA";

  const words = raw.split(/\s+/).filter(Boolean);
  return words.slice(0, 2).join(" ");
}

function buildFlowSummary(blocks: WireframeBlock[]): string {
  if (blocks.length === 0) return "";
  return blocks.map(shortenFlowLabel).join(" → ");
}

function inferBlockChips(block: WireframeBlock): string[] {
  const idLabelLower = `${block.id} ${block.label}`.toLowerCase();
  const text = `${idLabelLower} ${block.purpose}`.toLowerCase();
  const chips: string[] = [];

  const add = (chip: string) => {
    if (!chips.includes(chip) && chips.length < 4) {
      chips.push(chip);
    }
  };

  // Conjunto fechado para blocos exclusivos de Header / Navegação (evita falsos positivos como Grid/Cards)
  const isHeaderOrNavOnly =
    (idLabelLower.includes("header") ||
      idLabelLower.includes("nav") ||
      idLabelLower.includes("cabeçalho") ||
      idLabelLower.includes("cabecalho") ||
      idLabelLower.includes("menu")) &&
    !idLabelLower.includes("hero");

  if (isHeaderOrNavOnly) {
    add("Menu");
    if (text.includes("busca") || text.includes("search") || text.includes("pesquis")) {
      add("Busca");
    }
    if (
      text.includes("cta") ||
      text.includes("login") ||
      text.includes("entrar") ||
      text.includes("vendas") ||
      text.includes("convers") ||
      text.includes("botã")
    ) {
      add("CTA");
    }
    add("Links");
    return chips;
  }

  if (text.includes("nav") || text.includes("menu") || text.includes("header") || text.includes("cabeçalho")) {
    add("Menu");
  }
  if (text.includes("hero") || text.includes("proposta de valor")) {
    add("Hero");
  }
  if (text.includes("cta") || text.includes("convers") || text.includes("botã") || text.includes("login") || text.includes("vendas")) {
    add("CTA");
  }
  if (text.includes("logo") || text.includes("parceiro") || text.includes("cliente") || text.includes("marca")) {
    add("Logos");
  }
  if (text.includes("grade") || text.includes("grid") || text.includes("modular") || text.includes("soluç") || text.includes("recurso")) {
    add("Grid");
  }
  if (text.includes("card") || text.includes("produto") || text.includes("módulo") || text.includes("recurso")) {
    add("Cards");
  }
  if (text.includes("painel") || text.includes("dashboard") || text.includes("api") || text.includes("interativ") || text.includes("mockup")) {
    add("UI Preview");
  }
  if (text.includes("métric") || text.includes("metric") || text.includes("escala") || text.includes("dado") || text.includes("quantitativ")) {
    add("Métricas");
  }
  if (text.includes("case") || text.includes("histór") || text.includes("depoiment") || text.includes("sucesso")) {
    add("Cases");
  }
  if (text.includes("preç") || text.includes("plan")) {
    add("Preços");
  }
  if (text.includes("footer") || text.includes("rodap") || text.includes("links")) {
    add("Links");
  }

  if (chips.length === 0) {
    add("Conteúdo");
    if (block.relative_height === "lg") add("Destaque");
    if (block.relative_height === "sm") add("Faixa Compacta");
  }

  return chips;
}

export function WireframeTab({
  blocks,
  screenshotBase64,
  fullPageScreenshotBase64,
  screenshotMimeType = "image/jpeg",
  domSections,
  captureInfo,
  initialFocusedIndex,
  onConsumeFocus,
  isAiLoading,
}: WireframeTabProps) {
  const [viewMode, setViewMode] = useState<"split" | "wireframe">("split");
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [lockedIndex, setLockedIndex] = useState<number | null>(null);

  const captureColumnRef = useRef<HTMLDivElement>(null);
  const captureImageRef = useRef<HTMLImageElement>(null);
  const screenshotScrollRef = useRef<HTMLDivElement>(null);
  const cardRefs = useRef<Array<HTMLLIElement | null>>([]);

  // Seção travada prevalece: após "Ver na página" o cursor pode parar sobre outro card
  const activeBlockIndex = lockedIndex ?? hoveredIndex;

  useEffect(() => {
    if (lockedIndex === null) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setLockedIndex(null);
        setHoveredIndex(null);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [lockedIndex]);

  const handleViewModeChange = (nextMode: "split" | "wireframe") => {
    setLockedIndex(null);
    setHoveredIndex(null);
    setViewMode(nextMode);
  };

  const handleClearSelection = () => {
    setLockedIndex(null);
    setHoveredIndex(null);
  };

  // No modo Rápida a captura é só a primeira dobra, então o que vem depois está fora dela
  const isPartialCapture = captureInfo?.isPartialCapture ?? !fullPageScreenshotBase64;
  const { bands, usesRealCoords } = useMemo(
    () => resolveBlockBands(blocks ?? [], domSections, isPartialCapture),
    [blocks, domSections, isPartialCapture]
  );

  const scrollScreenshotToBand = useCallback(
    (index: number) => {
      const container = screenshotScrollRef.current;
      const band = bands[index];
      if (!container || !band) return;

      const totalHeight = container.scrollHeight;
      const viewportHeight = container.clientHeight;
      if (totalHeight <= viewportHeight) return;

      const bandTop = (band.topPct / 100) * totalHeight;
      const bandHeight = (band.heightPct / 100) * totalHeight;
      // Faixa maior que a moldura: alinha pelo topo, onde fica o pin
      const idealTop =
        bandHeight > viewportHeight
          ? bandTop - 8
          : bandTop + bandHeight / 2 - viewportHeight / 2;
      const targetTop = Math.max(0, Math.min(totalHeight - viewportHeight, idealTop));

      container.scrollTo({
        top: targetTop,
        behavior: "smooth",
      });
    },
    [bands]
  );

  useEffect(() => {
    if (
      initialFocusedIndex === null ||
      initialFocusedIndex === undefined ||
      !blocks ||
      initialFocusedIndex < 0 ||
      initialFocusedIndex >= blocks.length
    ) {
      return;
    }

    setViewMode("split");
    setLockedIndex(initialFocusedIndex);
    setHoveredIndex(null);

    let isCancelled = false;
    const timer = window.setTimeout(async () => {
      // Sem a imagem carregada, a captura ainda não tem altura para rolar
      await captureImageRef.current?.decode().catch(() => undefined);
      if (isCancelled) return;

      scrollScreenshotToBand(initialFocusedIndex);
      // Com as colunas empilhadas, o card fica longe da captura: mostra a faixa destacada
      const isStacked = !window.matchMedia("(min-width: 1024px)").matches;
      if (isStacked && bands[initialFocusedIndex] && captureColumnRef.current) {
        captureColumnRef.current.scrollIntoView({ behavior: "smooth", block: "start" });
      } else {
        cardRefs.current[initialFocusedIndex]?.scrollIntoView({
          behavior: "smooth",
          block: "center",
        });
      }
      onConsumeFocus?.();
    }, 90);

    return () => {
      isCancelled = true;
      window.clearTimeout(timer);
    };
  }, [initialFocusedIndex, blocks, bands, scrollScreenshotToBand, onConsumeFocus]);

  const handleCardEnter = (index: number) => {
    setHoveredIndex(index);
    if (lockedIndex === null) scrollScreenshotToBand(index);
  };

  const handleCardLeave = () => {
    setHoveredIndex(null);
  };

  const handleCardClick = (index: number) => {
    setLockedIndex((prev) => (prev === index ? null : index));
    scrollScreenshotToBand(index);
  };

  const handlePinClick = (index: number) => {
    setLockedIndex((prev) => (prev === index ? null : index));
    cardRefs.current[index]?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
  };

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
          <div className="h-32 animate-pulse rounded-xl bg-zinc-800/60" />
          <div className="h-24 animate-pulse rounded-xl bg-zinc-800/60" />
        </div>
      </div>
    );
  }

  const flowSummary = buildFlowSummary(blocks);
  const isSplit = viewMode === "split" && Boolean(screenshotBase64);

  return (
    <div className="animate-tab-enter">
      {/* Sem overflow-hidden no container pai para preservar position: sticky na coluna esquerda */}
      <div className="rounded-2xl border border-zinc-800 bg-zinc-900/50">
        {/* Cabeçalho compacto com resumo do fluxo + toggle de visualização */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-t-2xl border-b border-zinc-800 bg-zinc-900/90 px-4 py-3.5 sm:px-5">
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 shrink-0 text-indigo-400" />
              <span className="text-xs font-semibold text-zinc-100">
                {blocks.length} {blocks.length === 1 ? "seção mapeada" : "seções mapeadas"}
              </span>
              <span className="hidden sm:inline font-mono text-xs text-zinc-400">
                · 1440px Desktop
              </span>
              {screenshotBase64 && (
                <span
                  className={`rounded-md border px-1.5 py-0.5 text-xs font-medium ${
                    usesRealCoords
                      ? "border-emerald-500/25 bg-emerald-500/10 text-emerald-300"
                      : "border-zinc-700 bg-zinc-900 text-zinc-400"
                  }`}
                >
                  {usesRealCoords ? "Coordenadas DOM" : "Posição estimada"}
                </span>
              )}
            </div>
            {flowSummary && (
              <p className="truncate text-xs text-zinc-400">
                <span className="font-medium text-zinc-400">Fluxo:</span>{" "}
                {flowSummary}
              </p>
            )}
          </div>

          {screenshotBase64 && (
            <div className="inline-flex shrink-0 rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-xs">
              <button
                type="button"
                onClick={() => handleViewModeChange("split")}
                className={`min-h-10 md:min-h-0 inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition cursor-pointer ${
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
                onClick={() => handleViewModeChange("wireframe")}
                className={`min-h-10 md:min-h-0 inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition cursor-pointer ${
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
        </div>

        <div
          className={
            isSplit
              ? "grid grid-cols-1 lg:grid-cols-12 gap-6 p-5 sm:p-6 items-start"
              : "mx-auto max-w-4xl p-5 sm:p-6"
          }
        >
          {/* Coluna Esquerda Sticky: Versão Atual + Pins Interativos */}
          {isSplit && screenshotBase64 && (
            <div
              ref={captureColumnRef}
              className="scroll-mt-36 lg:col-span-5 lg:sticky lg:top-36 lg:self-start space-y-2"
            >
              <div className="flex items-center justify-between gap-2 text-xs text-zinc-400 px-1">
                <span className="font-semibold text-zinc-200">Versão Atual</span>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-zinc-400">
                    {activeBlockIndex !== null
                      ? `Seção ${String(activeBlockIndex + 1).padStart(2, "0")} selecionada`
                      : fullPageScreenshotBase64
                        ? "Página Completa (passe nos cards)"
                        : "Above the Fold"}
                  </span>
                  {lockedIndex !== null && (
                    <button
                      type="button"
                      onClick={handleClearSelection}
                      title="Limpar seleção (Esc)"
                      className="min-h-10 md:min-h-0 inline-flex items-center gap-0.5 rounded-md border border-zinc-700 bg-zinc-900 px-1.5 py-0.5 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800 hover:text-white cursor-pointer"
                    >
                      <X className="h-2.5 w-2.5" />
                      Limpar
                    </button>
                  )}
                </div>
              </div>

              <div
                ref={screenshotScrollRef}
                className="max-h-[calc(100vh-12rem)] lg:max-h-[calc(100vh-16rem)] overflow-y-auto rounded-xl border border-zinc-800 bg-zinc-950 shadow-lg shadow-black/40"
              >
                <div className="relative w-full">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    ref={captureImageRef}
                    src={
                      fullPageScreenshotBase64
                        ? `data:image/jpeg;base64,${fullPageScreenshotBase64}`
                        : `data:${screenshotMimeType};base64,${screenshotBase64}`
                    }
                    alt="Versão atual da página para comparação com o wireframe"
                    className="w-full h-auto block object-cover object-top"
                  />

                  {/* Faixas proporcionais (SM/MD/LG) e pins numerados discretos */}
                  <div className="pointer-events-none absolute inset-0">
                    {bands.map((band, index) => {
                      if (!band) return null;
                      const isActive = activeBlockIndex === index;
                      const isDimmed =
                        activeBlockIndex !== null && activeBlockIndex !== index;

                      return (
                        <div
                          key={`band-${blocks[index]?.id ?? index}-${index}`}
                          style={{
                            top: `${band.topPct}%`,
                            height: `${band.heightPct}%`,
                          }}
                          className={`absolute inset-x-0 transition-all duration-200 ${
                            isActive
                              ? "border-y border-indigo-400/80 bg-indigo-500/10 ring-1 ring-inset ring-indigo-400/45"
                              : isDimmed
                                ? "bg-zinc-950/35"
                                : "bg-transparent"
                          }`}
                        >
                          <button
                            type="button"
                            onMouseEnter={() => setHoveredIndex(index)}
                            onMouseLeave={() => setHoveredIndex(null)}
                            onClick={() => handlePinClick(index)}
                            aria-label={`Ir para seção ${String(index + 1).padStart(2, "0")}: ${blocks[index]?.label ?? ""}`}
                            title={`${String(index + 1).padStart(2, "0")} · ${blocks[index]?.label ?? ""}`}
                            className={`pointer-events-auto absolute left-2 top-2 flex h-5 w-5 items-center justify-center rounded-full font-mono text-[10px] font-bold shadow-md transition-all cursor-pointer ${
                              isActive
                                ? "scale-110 bg-indigo-500 text-white ring-2 ring-white/90"
                                : "border border-indigo-300/60 bg-indigo-600/85 text-white/95 hover:scale-110 hover:bg-indigo-500"
                            }`}
                          >
                            {String(index + 1).padStart(2, "0")}
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Coluna Direita (ou Full): Timeline Sequencial de Blocos */}
          <div className={isSplit ? "lg:col-span-7 space-y-3" : "space-y-3"}>
            {isSplit && (
              <div className="flex items-center justify-between text-xs text-zinc-400 px-1">
                <span className="font-semibold text-zinc-200">Arquitetura da Página</span>
                <span className="font-mono text-zinc-400">
                  {lockedIndex !== null
                    ? "Clique no card novamente para soltar"
                    : "Passe ou clique para sincronizar"}
                </span>
              </div>
            )}

            <ol className="relative space-y-3.5">
              {blocks.map((block, index) => {
                const isLast = index === blocks.length - 1;
                const badge = HEIGHT_BADGE[block.relative_height];
                const chips = inferBlockChips(block);
                const isActive = activeBlockIndex === index;

                return (
                  <li
                    key={`${block.id}-${index}`}
                    ref={(el) => {
                      cardRefs.current[index] = el;
                    }}
                    className="relative flex gap-3.5"
                  >
                    {/* Linha vertical conectora e nó numerado */}
                    <div className="relative flex flex-col items-center pt-1">
                      <span
                        className={`relative z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border font-mono text-xs font-semibold shadow-sm transition-colors ${
                          isActive
                            ? "border-indigo-400 bg-indigo-500 text-white"
                            : "border-indigo-500/35 bg-indigo-500/15 text-indigo-300"
                        }`}
                      >
                        {String(index + 1).padStart(2, "0")}
                      </span>
                      {!isLast && (
                        <span
                          aria-hidden="true"
                          className="mt-1.5 w-px flex-1 bg-gradient-to-b from-indigo-500/35 via-zinc-700/80 to-zinc-800/40"
                        />
                      )}
                    </div>

                    {/* Card Arquitetural Interativo */}
                    <div
                      onMouseEnter={() => handleCardEnter(index)}
                      onMouseLeave={handleCardLeave}
                      onClick={() => handleCardClick(index)}
                      className={`flex-1 rounded-xl border p-4 transition-all duration-150 space-y-2.5 cursor-pointer ${
                        isActive
                          ? "border-indigo-500/75 bg-indigo-950/25 ring-1 ring-indigo-500/30 shadow-md shadow-indigo-950/30"
                          : "border-zinc-800 bg-zinc-900/75 hover:border-indigo-500/40 hover:bg-zinc-900"
                      }`}
                    >
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <h3 className="text-sm sm:text-[15px] font-semibold text-zinc-100 leading-snug">
                          {block.label}
                        </h3>
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                          {isSplit && !bands[index] && (
                            <span className="rounded-md border border-amber-500/25 bg-amber-950/20 px-2 py-0.5 text-xs font-medium text-amber-200/90">
                              Fora da captura
                            </span>
                          )}
                          <span className="rounded-md border border-zinc-800 bg-zinc-950 px-2 py-0.5 font-mono text-xs text-zinc-400">
                            #{block.id}
                          </span>
                          <span
                            className={`rounded-md border px-2 py-0.5 text-xs font-medium ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </div>
                      </div>

                      <p className="text-xs sm:text-sm leading-relaxed text-zinc-300">
                        {block.purpose}
                      </p>

                      {chips.length > 0 && (
                        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                          {chips.map((chip) => (
                            <span
                              key={chip}
                              className="rounded-md border border-zinc-800/90 bg-zinc-950/80 px-2 py-0.5 text-xs font-medium text-zinc-400"
                            >
                              {chip}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          </div>
        </div>
      </div>
    </div>
  );
}
