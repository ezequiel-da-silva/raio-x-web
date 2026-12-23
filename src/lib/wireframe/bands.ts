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

export interface ResolvedBands {
  /** null = bloco fora da área capturada (sem pin). */
  bands: Array<BlockBand | null>;
  usesRealCoords: boolean;
}

export function resolveBlockBands(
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
