import type { ScrapeResult } from "@/lib/scraper/browser";
import {
  colorDistance,
  getColorSaturation,
  getContrastRatio,
  getWcagLevel,
  rgbToHex,
  type WcagLevel,
} from "@/utils/color";

export interface DominantColor {
  hex: string;
  count: number;
  percentage: number;
  role: "background" | "text" | "mixed";
  contrastOnWhite: number;
  contrastOnDark: number;
  wcagOnWhite: WcagLevel;
  wcagOnDark: WcagLevel;
}

export interface TextColorUsage {
  hex: string;
  count: number;
}

export interface DeterministicAnalysis {
  dominantColors: DominantColor[];
  /** Cores de texto exatas (sem agrupamento), da mais para a menos usada. */
  textColors?: TextColorUsage[];
  /** Fundo predominante estimado pela área ocupada no DOM. */
  surfaceColor?: string;
  fonts: string[];
  fontSizes: string[];
  borderRadii: string[];
  elementsAnalyzed: number;
  summary: string;
}

interface ColorBucket {
  hex: string;
  bgCount: number;
  textCount: number;
  totalWeight: number;
}

const COLOR_MERGE_THRESHOLD = 36;

// Contêineres herdam uma cor que normalmente não aparece em nenhum texto visível
const CONTAINER_TAGS = new Set(["header", "nav", "main", "section", "footer", "form"]);

const IGNORED_FONT_SUBSTRINGS = [
  "fallback",
  "symbols",
  "icons",
  "icon",
  "fontawesome",
  "material",
  "insider-",
  "emoji",
];

function isNoiseFont(name: string): boolean {
  const lower = name.trim().toLowerCase();
  if (!lower) return true;
  return IGNORED_FONT_SUBSTRINGS.some((term) => lower.includes(term));
}

function parsePrimaryFontFamily(fontFamily: string): string[] {
  if (!fontFamily) return [];
  const genericFamilies = new Set([
    "sans-serif",
    "serif",
    "monospace",
    "cursive",
    "fantasy",
    "system-ui",
    "-apple-system",
    "blinkmacsystemfont",
    "ui-sans-serif",
    "ui-serif",
    "ui-monospace",
  ]);

  return fontFamily
    .split(",")
    .map((part) => part.replace(/^["'\s]+|["'\s]+$/g, ""))
    .filter(
      (name) =>
        name.length > 0 &&
        !genericFamilies.has(name.toLowerCase()) &&
        !isNoiseFont(name)
    );
}

/**
 * Extrai tokens individuais limpos de border-radius (ex: "4px 24px 24px 4px" -> ["4px", "24px"]),
 * ignorando valores zerados e priorizando tokens reutilizáveis.
 */
function extractBorderRadiusTokens(rawRadius: string): string[] {
  if (!rawRadius) return [];
  const parts = rawRadius
    .trim()
    .replace(/\//g, " ")
    .split(/\s+/)
    .map((p) => p.trim())
    .filter((p) => p.length > 0 && p !== "0" && p !== "0px" && p !== "0%");

  return Array.from(new Set(parts));
}

/** Fundo que cobre a maior parte da página ou, na falta dele, o fundo de <body>. */
function estimateSurfaceColor(scrape: ScrapeResult): string {
  const areaByColor = new Map<string, number>();
  let pageArea = 1;

  for (const node of scrape.domTree) {
    const { y, width, height } = node.boundingBox;
    pageArea = Math.max(pageArea, 1440 * (y + height));
    const hex = rgbToHex(node.computedStyle.backgroundColor);
    if (hex) areaByColor.set(hex, (areaByColor.get(hex) ?? 0) + width * height);
  }

  const [largest] = Array.from(areaByColor.entries()).sort((a, b) => b[1] - a[1]);
  if (largest && largest[1] >= pageArea * 0.5) return largest[0];
  return rgbToHex(scrape.pageBackground ?? "") ?? "#FFFFFF";
}

export function runDeterministicAnalysis(
  scrape: ScrapeResult
): DeterministicAnalysis {
  const buckets: ColorBucket[] = [];
  const fontCounts = new Map<string, number>();
  const fontSizeCounts = new Map<string, number>();
  const headingFontSizes = new Set<string>();
  const radiusCounts = new Map<string, number>();
  const textColorCounts = new Map<string, number>();

  for (const loaded of scrape.loadedFonts) {
    if (loaded && !isNoiseFont(loaded)) {
      fontCounts.set(loaded, (fontCounts.get(loaded) ?? 0) + 5);
    }
  }

  const addColorSample = (
    rawColor: string,
    kind: "background" | "text",
    baseWeight: number,
    isInteractive: boolean
  ) => {
    const hex = rgbToHex(rawColor);
    if (!hex) return;

    let weight = baseWeight;
    const saturation = getColorSaturation(hex);

    // Dá peso extra a cores saturadas em elementos interativos (CTAs/botões/links)
    if (isInteractive && saturation >= 0.35) {
      weight += kind === "background" ? 14 : 4.5;
    } else if (saturation >= 0.55 && kind === "background") {
      weight += 3;
    }

    const existing = buckets.find(
      (b) => colorDistance(b.hex, hex) <= COLOR_MERGE_THRESHOLD
    );

    if (existing) {
      if (kind === "background") existing.bgCount += 1;
      else existing.textCount += 1;
      existing.totalWeight += weight;
    } else {
      buckets.push({
        hex,
        bgCount: kind === "background" ? 1 : 0,
        textCount: kind === "text" ? 1 : 0,
        totalWeight: weight,
      });
    }
  };

  for (const node of scrape.domTree) {
    const area = Math.max(1, node.boundingBox.width * node.boundingBox.height);
    const areaWeight = Math.min(8, Math.max(1, Math.log10(area)));
    const isInteractive =
      Boolean(node.isInteractive) || node.tag === "button" || node.tag === "a";

    addColorSample(
      node.computedStyle.backgroundColor,
      "background",
      areaWeight,
      isInteractive
    );
    if (node.text.length > 0) {
      addColorSample(node.computedStyle.color, "text", 1.5, isInteractive);
      const textHex = rgbToHex(node.computedStyle.color);
      if (textHex && !CONTAINER_TAGS.has(node.tag)) {
        textColorCounts.set(textHex, (textColorCounts.get(textHex) ?? 0) + 1);
      }
    }

    const families = parsePrimaryFontFamily(node.computedStyle.fontFamily);
    if (families[0]) {
      fontCounts.set(families[0], (fontCounts.get(families[0]) ?? 0) + 1);
    }

    const fs = node.computedStyle.fontSize?.trim();
    if (fs && fs !== "0px") {
      const px = Number.parseFloat(fs);
      if (Number.isFinite(px) && px >= 10) {
        const normalizedFs = `${Math.round(px)}px`;
        if (node.tag === "h1" || node.tag === "h2" || node.tag === "h3") {
          headingFontSizes.add(normalizedFs);
        } else if (px >= 11) {
          fontSizeCounts.set(normalizedFs, (fontSizeCounts.get(normalizedFs) ?? 0) + 1);
        }
      }
    }

    const rawBr = node.computedStyle.borderRadius?.trim();
    if (rawBr && rawBr !== "0px") {
      const isSimple = !rawBr.includes(" ");
      const tokens = extractBorderRadiusTokens(rawBr);
      for (const token of tokens) {
        // Prioriza tokens simples (reutilizáveis) sobre fragmentos de valores compostos
        radiusCounts.set(token, (radiusCounts.get(token) ?? 0) + (isSimple ? 2 : 1));
      }
    }
  }

  const sortedBuckets = buckets.sort((a, b) => b.totalWeight - a.totalWeight);
  const totalWeight =
    sortedBuckets.reduce((acc, b) => acc + b.totalWeight, 0) || 1;

  const dominantColors: DominantColor[] = sortedBuckets.slice(0, 8).map((b) => {
    const role: DominantColor["role"] =
      b.bgCount > 0 && b.textCount > 0
        ? "mixed"
        : b.bgCount >= b.textCount
          ? "background"
          : "text";

    const contrastOnWhite = getContrastRatio(b.hex, "#FFFFFF");
    const contrastOnDark = getContrastRatio(b.hex, "#09090B");

    return {
      hex: b.hex,
      count: b.bgCount + b.textCount,
      percentage: Math.round((b.totalWeight / totalWeight) * 100),
      role,
      contrastOnWhite,
      contrastOnDark,
      wcagOnWhite: getWcagLevel(contrastOnWhite),
      wcagOnDark: getWcagLevel(contrastOnDark),
    };
  });

  const fonts = Array.from(fontCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name)
    .slice(0, 6);

  const topBodySizes = Array.from(fontSizeCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([size]) => size)
    .slice(0, 4);

  const topHeadingSizes = Array.from(headingFontSizes)
    .sort((a, b) => Number.parseFloat(b) - Number.parseFloat(a))
    .slice(0, 3);

  const fontSizes = Array.from(new Set([...topHeadingSizes, ...topBodySizes]))
    .slice(0, 6)
    .sort((a, b) => Number.parseFloat(a) - Number.parseFloat(b));

  const borderRadii = Array.from(radiusCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([radius]) => radius)
    .slice(0, 5);

  const topColorsText = dominantColors
    .slice(0, 3)
    .map((c) => `${c.hex} (${c.percentage}%)`)
    .join(", ");

  const topFontsText =
    fonts.length > 0 ? fonts.slice(0, 3).join(", ") : "Fontes de sistema";

  const summary = `Analisados ${scrape.domTree.length} elementos visíveis. Cores dominantes: ${topColorsText || "não identificadas"}. Tipografia principal: ${topFontsText}.`;

  const textColors = Array.from(textColorCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([hex, count]) => ({ hex, count }))
    .slice(0, 10);

  return {
    dominantColors,
    textColors,
    surfaceColor: estimateSurfaceColor(scrape),
    fonts,
    fontSizes,
    borderRadii,
    elementsAnalyzed: scrape.domTree.length,
    summary,
  };
}
