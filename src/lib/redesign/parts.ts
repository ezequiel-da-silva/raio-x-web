import type {
  AnalysisResult,
  RedesignPart,
  RedesignPartRequest,
  WireframeBlock,
} from "@/lib/ai/schema";
import { injectLogoUrl } from "@/lib/ai/postprocess";
import type { CaptureTile } from "@/lib/capture/tiles";
import type { DeterministicAnalysis } from "@/lib/analyzer/deterministic";
import type { CaptureInfo, ExtractedSection, PageAssets } from "@/lib/scraper/browser";
import { REDESIGN_PART_LIMITS } from "@/lib/redesign/limits";
import { resolveBlockBands, type BlockBand } from "@/lib/wireframe/bands";
import { normalizeHex } from "@/utils/color";

const BLOCKS_PER_PART = 2;

/** Dados da análise em tela usados para pedir e montar as partes. */
export interface RedesignSource {
  url: string;
  title: string;
  /** Vazio quando só a primeira tela foi capturada. */
  tiles: CaptureTile[];
  assets?: PageAssets;
  captureInfo?: CaptureInfo;
  deterministic?: DeterministicAnalysis | null;
}

function createRedesignParts(blockCount: number): RedesignPart[] {
  const parts: RedesignPart[] = [];
  for (let start = 0; start < blockCount; start += BLOCKS_PER_PART) {
    const block_indexes = [start];
    if (start + 1 < blockCount) block_indexes.push(start + 1);
    parts.push({ block_indexes, html: "" });
  }
  return parts;
}

/** Partes da análise; as salvas antes desta divisão começam com todas pendentes. */
export function getRedesignParts(
  result: Pick<AnalysisResult, "redesign_parts" | "wireframe_blocks">
): RedesignPart[] {
  return result.redesign_parts ?? createRedesignParts(result.wireframe_blocks.length);
}

export function isPartReady(part: RedesignPart): boolean {
  return part.html.trim().length > 0;
}

export function getRedesignProgress(
  result: Pick<AnalysisResult, "redesign_parts" | "wireframe_blocks">
): { done: number; total: number } {
  const parts = getRedesignParts(result);
  return { done: parts.filter(isPartReady).length, total: parts.length };
}

export function getPartLabel(blocks: WireframeBlock[], part: RedesignPart): string {
  return part.block_indexes
    .map((index) => blocks[index]?.label.trim())
    .filter(Boolean)
    .join(" e ");
}

function assembleRedesignHtml(
  parts: RedesignPart[],
  palette: AnalysisResult["visual_dna"]["palette"],
  source: RedesignSource
): string {
  const ready = parts.filter(isPartReady);
  if (ready.length === 0) return "";

  const surface = normalizeHex(palette.surface) ?? "#FFFFFF";
  const text = normalizeHex(palette.text) ?? "#18181B";
  const font = source.deterministic?.fonts[0]?.replace(/[^\p{L}\p{N} _-]/gu, "").trim();
  const fontFamily = `${font ? `'${font}', ` : ""}ui-sans-serif, system-ui, sans-serif`;
  const body = ready.map((part) => part.html.trim()).join("\n");

  return injectLogoUrl(
    `<div class="bg-[${surface}] text-[${text}]" style="font-family: ${fontFamily}">\n${body}\n</div>`,
    source.assets?.logoUrl
  );
}

/** Devolve a análise com a parte pronta e a página montada de novo. */
export function applyRedesignPart(
  result: AnalysisResult,
  partIndex: number,
  html: string,
  source: RedesignSource
): AnalysisResult {
  const redesign_parts = getRedesignParts(result).map((part, index) =>
    index === partIndex ? { ...part, html } : part
  );
  return {
    ...result,
    redesign_parts,
    redesign_hero: {
      ...result.redesign_hero,
      html_tailwind: assembleRedesignHtml(
        redesign_parts,
        result.visual_dna.palette,
        source
      ),
    },
  };
}

function findBlockSections(
  block: WireframeBlock,
  band: BlockBand | null,
  sections: ExtractedSection[]
): ExtractedSection[] {
  const own = sections.find((section) => section.index === block.dom_section_index);
  return sections.filter((section) => {
    if (section === own) return true;
    if (!band) return false;
    const center = section.topPct + section.heightPct / 2;
    return center >= band.topPct && center <= band.topPct + band.heightPct;
  });
}

/** Monta o pedido de uma parte, sem o recorte, e a faixa da captura a recortar. */
export function buildPartRequest(
  result: AnalysisResult,
  partIndex: number,
  source: RedesignSource
): { request: RedesignPartRequest; bands: BlockBand[] } {
  const { shortText, longText, url: maxUrl, imagesPerBlock, styleReference } =
    REDESIGN_PART_LIMITS;
  const parts = getRedesignParts(result);
  const part = parts[partIndex];
  const blocks = result.wireframe_blocks;
  const sections = source.assets?.sections ?? [];
  const { bands: allBands } = resolveBlockBands(
    blocks,
    sections,
    source.captureInfo?.isPartialCapture ?? source.tiles.length === 0
  );
  const firstBlock = part.block_indexes[0];
  const lastBlock = part.block_indexes[part.block_indexes.length - 1];
  const usedImages = new Set<string>();

  const request: RedesignPartRequest = {
    page: {
      url: source.url.slice(0, maxUrl),
      title: source.title.slice(0, shortText),
      niche: result.metadata.detected_niche.slice(0, shortText),
      page_type: result.metadata.page_type,
      tone: result.metadata.design_tone.slice(0, shortText),
      rationale: result.redesign_hero.design_rationale.slice(0, longText),
    },
    style: {
      palette: {
        primary: result.visual_dna.palette.primary.slice(0, 40),
        secondary: result.visual_dna.palette.secondary.slice(0, 40),
        surface: result.visual_dna.palette.surface.slice(0, 40),
        text: result.visual_dna.palette.text.slice(0, 40),
        accent: result.visual_dna.palette.accent.slice(0, 40),
      },
      fonts: (source.deterministic?.fonts ?? [])
        .slice(0, 4)
        .map((font) => font.slice(0, shortText)),
      border_radii: (source.deterministic?.borderRadii ?? [])
        .slice(0, 6)
        .map((radius) => radius.slice(0, 40)),
    },
    part: {
      number: partIndex + 1,
      total: parts.length,
      previous_label: blocks[firstBlock - 1]?.label.slice(0, shortText),
      next_label: blocks[lastBlock + 1]?.label.slice(0, shortText),
      blocks: part.block_indexes.map((index) => {
        const block = blocks[index];
        const images = findBlockSections(block, allBands[index], sections)
          .flatMap((section) => section.images)
          .filter(({ url }) => {
            if (!/^https?:\/\//i.test(url) || url.length > maxUrl) return false;
            if (usedImages.has(url)) return false;
            usedImages.add(url);
            return true;
          })
          .slice(0, imagesPerBlock)
          .map(({ url, alt }) => ({ url, alt: alt.slice(0, shortText) }));
        return {
          label: block.label.slice(0, shortText),
          purpose: block.purpose.slice(0, longText),
          is_captured: Boolean(source.tiles.length > 0 && allBands[index]),
          images,
        };
      }),
    },
    has_logo: Boolean(source.assets?.logoUrl),
    style_reference:
      partIndex > 0 && isPartReady(parts[0])
        ? parts[0].html.slice(0, styleReference)
        : undefined,
  };

  return {
    request,
    bands: part.block_indexes
      .map((index) => allBands[index])
      .filter((band): band is BlockBand => band !== null),
  };
}
