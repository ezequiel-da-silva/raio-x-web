import type { WireframeBlock } from "@/lib/ai/schema";
import type { ExtractedSection } from "@/lib/scraper/browser";

const HEIGHT_WEIGHT: Record<"sm" | "md" | "lg", number> = {
  sm: 1,
  md: 2.2,
  lg: 3.4,
};

export interface BlockBand {
  topPct: number;
  heightPct: number;
  /** Limite visto pela IA, portanto aproximado. */
  isVisual?: boolean;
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

/** De onde vieram os limites: medidos no DOM, vistos pela IA ou estimados pelo tamanho. */
export type BandPrecision = "dom" | "visual" | "estimated";

export interface ResolvedBands {
  /** null = bloco fora da área capturada (sem pin). */
  bands: Array<BlockBand | null>;
  precision: BandPrecision;
}

function getVisualBand(block: WireframeBlock): BlockBand | null {
  const { visual_top_pct: topPct, visual_height_pct: heightPct } = block;
  if (topPct === undefined || heightPct === undefined || heightPct <= 0) return null;
  return { topPct, heightPct: Math.min(heightPct, 100 - topPct), isVisual: true };
}

function getOverlapPct(a: BlockBand, b: BlockBand): number {
  return Math.max(
    0,
    Math.min(a.topPct + a.heightPct, b.topPct + b.heightPct) - Math.max(a.topPct, b.topPct)
  );
}

/** Junta à seção do bloco as vizinhas sem bloco próprio que a IA também viu como parte dele. */
function mergeUnassignedNeighbors(
  section: ExtractedSection,
  visual: BlockBand | null,
  sections: ExtractedSection[],
  assigned: Set<ExtractedSection>
): BlockBand {
  let first = sections.indexOf(section);
  let last = first;
  const belongs = (candidate?: ExtractedSection) =>
    visual !== null &&
    candidate !== undefined &&
    !assigned.has(candidate) &&
    getOverlapPct(candidate, visual) >= candidate.heightPct / 2;
  while (belongs(sections[first - 1])) first -= 1;
  while (belongs(sections[last + 1])) last += 1;

  const merged = sections.slice(first, last + 1);
  const topPct = Math.min(...merged.map((s) => s.topPct));
  const bottomPct = Math.max(...merged.map((s) => s.topPct + s.heightPct));
  return { topPct, heightPct: bottomPct - topPct };
}

/**
 * Início e fim de cada bloco. A seção medida no DOM vem primeiro; a posição vista pela IA cobre
 * blocos sem seção própria; a estimativa por tamanho fica para o que não tem nenhuma das duas.
 */
export function resolveBlockBands(
  blocks: WireframeBlock[],
  domSections: ExtractedSection[] | undefined,
  isPartialCapture: boolean
): ResolvedBands {
  const sections = (domSections ?? [])
    .filter((s) => s.heightPct > 0)
    .sort((a, b) => a.topPct - b.topPct);
  const visuals = blocks.map(getVisualBand);
  const hasVisuals = visuals.some(Boolean);

  // Upload de print: sem DOM, distribui por peso SM/MD/LG
  if (blocks.length === 0 || (sections.length === 0 && !hasVisuals)) {
    return { bands: computeBlockBands(blocks), precision: "estimated" };
  }

  const assigned = blocks.map((block) =>
    sections.find((s) => s.index === block.dom_section_index)
  );
  const lastAssigned = assigned.reduce((last, s, i) => (s ? i : last), -1);
  const hasCapturedFooter = sections.some((s) => s.tag === "footer");

  const isOutside = blocks.map((block, i) => {
    if (!isPartialCapture || visuals[i]) return false;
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
  if (lastAssigned < 0 && !hasVisuals) {
    const estimated = estimateBlockBands(
      insideIndexes.map((i) => blocks[i]),
      sections
    );
    insideIndexes.forEach((blockIndex, i) => {
      bands[blockIndex] = estimated[i];
    });
    return { bands, precision: "estimated" };
  }

  const groups = new Map<ExtractedSection, number[]>();
  const visualOnly: BlockBand[] = [];
  let hasEstimate = false;
  let current = assigned.find(Boolean);
  for (const i of insideIndexes) {
    const visual = visuals[i];
    if (!assigned[i] && visual) {
      bands[i] = visual;
      visualOnly.push(visual);
      continue;
    }
    // Sem seção nem posição, o bloco herda a seção vizinha
    current = assigned[i] ?? current;
    if (current) groups.set(current, [...(groups.get(current) ?? []), i]);
  }

  const assignedSections = new Set(groups.keys());
  for (const [section, indexes] of groups) {
    // Ex.: um único <section> com a página toda, dividido por vários blocos
    const isShared =
      indexes.length > 1 ||
      visualOnly.some((band) => getOverlapPct(band, section) > band.heightPct / 2);
    if (!isShared) {
      const [i] = indexes;
      bands[i] = mergeUnassignedNeighbors(section, visuals[i], sections, assignedSections);
      if (!assigned[i]) hasEstimate = true;
      continue;
    }

    const areAllVisible = indexes.every((i) => {
      const visual = visuals[i];
      return visual !== null && getOverlapPct(visual, section) >= visual.heightPct / 2;
    });
    if (areAllVisible) {
      for (const i of indexes) bands[i] = visuals[i];
      continue;
    }

    hasEstimate = true;
    computeWeightedBandsInRange(
      indexes.map((i) => blocks[i]),
      section.topPct,
      section.topPct + section.heightPct
    ).forEach((band, i) => {
      bands[indexes[i]] = band;
    });
  }

  // Sem nenhuma seção para herdar: ocupa o espaço entre os vizinhos já posicionados
  for (let start = 0; start < insideIndexes.length; start += 1) {
    if (bands[insideIndexes[start]]) continue;
    let end = start;
    while (end + 1 < insideIndexes.length && !bands[insideIndexes[end + 1]]) end += 1;
    const previous = start > 0 ? bands[insideIndexes[start - 1]] : null;
    const next = end + 1 < insideIndexes.length ? bands[insideIndexes[end + 1]] : null;
    const run = insideIndexes.slice(start, end + 1);
    computeWeightedBandsInRange(
      run.map((i) => blocks[i]),
      previous ? previous.topPct + previous.heightPct : 0,
      next ? next.topPct : 100
    ).forEach((band, i) => {
      bands[run[i]] = band.heightPct > 0 ? band : (previous ?? next);
    });
    hasEstimate = true;
    start = end;
  }

  if (hasEstimate || insideIndexes.length === 0) return { bands, precision: "estimated" };
  return { bands, precision: bands.some((band) => band?.isVisual) ? "visual" : "dom" };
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
