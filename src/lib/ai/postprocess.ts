import { getActionText } from "@/lib/ai/actions";
import type { AnalysisResult, VisualRange, WireframeBlock } from "@/lib/ai/schema";
import { getTilesHeight, type CaptureTile } from "@/lib/capture/tiles";
import type { DeterministicAnalysis } from "@/lib/analyzer/deterministic";
import type { AccessibilityReport, ExtractedSection } from "@/lib/scraper/browser";
import {
  colorDistance,
  getColorSaturation,
  getContrastRatio,
  getWcagLevel,
  normalizeHex,
} from "@/utils/color";

/* -------------------------------------------------------------------------- */
/* Redesign: logo por placeholder e reparo de HTML cortado                     */
/* -------------------------------------------------------------------------- */

/** Token curto enviado ao modelo no lugar da URL/data URI da logo. */
export const LOGO_PLACEHOLDER = "__LOGO_URL__";

export function injectLogoUrl(rawHtml: string, logoUrl?: string | null): string {
  // O modelo às vezes escreve o nome do campo entre chaves em vez de copiar o marcador
  const html = rawHtml.replace(/\{+\s*logoUrl\s*\}+/g, LOGO_PLACEHOLDER);
  if (!html.includes(LOGO_PLACEHOLDER)) return html;
  if (!logoUrl) {
    return html.replace(/<img\b[^>]*__LOGO_URL__[^>]*>/gi, "");
  }
  const attributeSafeUrl = logoUrl.replace(/"/g, "%22").replace(/'/g, "%27");
  return html.split(LOGO_PLACEHOLDER).join(attributeSafeUrl);
}

const VOID_TAGS = new Set([
  "area", "base", "br", "col", "embed", "hr", "img", "input",
  "link", "meta", "param", "source", "track", "wbr",
]);

interface OpenTag {
  name: string;
  start: number;
}

interface HtmlScan {
  openTags: OpenTag[];
  /** Fechamentos sem abertura correspondente, como intervalos [início, fim). */
  strayClosings: Array<[number, number]>;
  /** Posição da tag ou comentário que ficou sem fechamento, quando houver. */
  incompleteAt: number | null;
}

/** Percorre o HTML respeitando aspas (classes Tailwind podem conter ">"). */
function scanHtml(html: string): HtmlScan {
  const openTags: OpenTag[] = [];
  const strayClosings: Array<[number, number]> = [];
  let i = 0;

  while (i < html.length) {
    const start = html.indexOf("<", i);
    if (start === -1) break;

    if (html.startsWith("<!--", start)) {
      const end = html.indexOf("-->", start + 4);
      if (end === -1) return { openTags, strayClosings, incompleteAt: start };
      i = end + 3;
      continue;
    }

    const next = html[start + 1];
    if (next === undefined) return { openTags, strayClosings, incompleteAt: start };
    if (!/[a-zA-Z/!]/.test(next)) {
      i = start + 1;
      continue;
    }

    let quote: string | null = null;
    let end = -1;
    for (let j = start + 1; j < html.length; j += 1) {
      const ch = html[j];
      if (quote) {
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === ">") {
        end = j;
        break;
      }
    }
    if (end === -1) return { openTags, strayClosings, incompleteAt: start };

    const tag = html.slice(start, end + 1);
    const match = tag.match(/^<(\/?)([a-zA-Z][\w-]*)/);
    i = end + 1;
    if (!match) continue;

    const name = match[2].toLowerCase();
    if (match[1]) {
      const openIdx = openTags.map((t) => t.name).lastIndexOf(name);
      if (openIdx !== -1) openTags.length = openIdx;
      else strayClosings.push([start, end + 1]);
      continue;
    }

    const isInsideSvg = openTags.some((t) => t.name === "svg");
    const isSelfClosed = tag.endsWith("/>") && (isInsideSvg || name === "svg");
    if (!VOID_TAGS.has(name) && !isSelfClosed) openTags.push({ name, start });
  }

  return { openTags, strayClosings, incompleteAt: null };
}

export function hasVisibleContent(fragment: string): boolean {
  if (/<(img|svg|input|video|iframe)\b/i.test(fragment)) return true;
  return (
    fragment
      .replace(/<!--[\s\S]*?-->/g, "")
      .replace(/<[^>]*>/g, "")
      .trim().length > 0
  );
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getSiteName(title: string, url: string): string {
  const firstSegment = title.split(/\s+[|–—-]\s+|\s*\|\s*/)[0]?.trim() ?? "";
  if (firstSegment && firstSegment.length <= 40) return firstSegment;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return firstSegment.slice(0, 40);
  }
}

export interface RepairRedesignOptions {
  /** Só a última parte precisa terminar com footer. */
  isLastPart: boolean;
  title: string;
  url: string;
  hasLogo: boolean;
  surfaceColor?: string;
  textColor?: string;
}

function buildFallbackFooter(options: RepairRedesignOptions): string {
  const siteName = escapeHtml(getSiteName(options.title, options.url));
  const surface = normalizeHex(options.surfaceColor ?? "") ?? "#FFFFFF";
  const text = normalizeHex(options.textColor ?? "") ?? "#18181B";
  const logo = options.hasLogo
    ? `\n      <img src="${LOGO_PLACEHOLDER}" alt="${siteName}" class="h-7 w-auto object-contain" onerror="this.style.display='none'" />`
    : "";

  return `
  <footer class="border-t border-black/10 bg-[${surface}] text-[${text}]">
    <div class="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 px-4 sm:px-6 lg:px-8 py-10">${logo}
      <p class="text-sm">© ${new Date().getFullYear()} ${siteName}</p>
    </div>
  </footer>`;
}

/**
 * Deixa uma parte do redesign autocontida, para que ela não quebre as seguintes: remove
 * fechamentos sobrando, a tag incompleta e os contêineres vazios do final, fecha as tags
 * abertas e, na última parte, garante um footer. Deve rodar antes de `injectLogoUrl`.
 */
export function repairRedesignPart(
  rawHtml: string,
  options: RepairRedesignOptions
): { html: string; repaired: boolean } {
  const { strayClosings } = scanHtml(rawHtml);
  let html = rawHtml;
  for (const [start, end] of [...strayClosings].reverse()) {
    html = html.slice(0, start) + html.slice(end);
  }

  const { openTags, incompleteAt } = scanHtml(html);
  const needsFooter = options.isLastPart && !/<\/footer\s*>/i.test(html);
  if (openTags.length === 0 && incompleteAt === null && !needsFooter) {
    return { html, repaired: strayClosings.length > 0 };
  }

  if (incompleteAt !== null) html = html.slice(0, incompleteAt);

  while (openTags.length > 1) {
    const innermost = openTags[openTags.length - 1];
    if (hasVisibleContent(html.slice(innermost.start))) break;
    html = html.slice(0, innermost.start);
    openTags.pop();
  }
  html = html.trimEnd().replace(/(?:\s*<!--(?:(?!-->)[\s\S])*-->)+$/, "");

  // Mantém o contêiner raiz aberto para que o footer herde fonte e largura dele
  const keepsRootOpen =
    openTags.length > 0 && !["header", "section", "footer"].includes(openTags[0].name);
  const rootTag = keepsRootOpen ? openTags.shift() : undefined;
  for (const tag of openTags.reverse()) html += `</${tag.name}>`;

  if (options.isLastPart && !/<\/footer\s*>/i.test(html)) {
    html += buildFallbackFooter(options);
  }
  if (rootTag) html += `\n</${rootTag.name}>`;

  return { html, repaired: true };
}

/* -------------------------------------------------------------------------- */
/* Wireframe: validação da associação bloco -> seção DOM                       */
/* -------------------------------------------------------------------------- */

/** Posições da maior sequência em ordem crescente de valor. */
function findOrderedPositions(
  candidates: Array<{ position: number; value: number }>
): Set<number> {
  const chains: number[][] = [];
  candidates.forEach((candidate, i) => {
    let best: number[] = [];
    for (let j = 0; j < i; j += 1) {
      if (candidates[j].value <= candidate.value && chains[j].length > best.length) {
        best = chains[j];
      }
    }
    chains.push([...best, candidate.position]);
  });
  return new Set(
    chains.reduce<number[]>((acc, chain) => (chain.length > acc.length ? chain : acc), [])
  );
}

const MIN_VISUAL_BLOCK_PX = 24;
// Diferença até a qual um limite visto pela IA é o mesmo que a borda medida no DOM
const SNAP_DISTANCE_PX = 80;
// Vãos e sobreposições até este tamanho são imprecisão da IA, não conteúdo sem bloco
const MAX_BOUNDARY_ERROR_PX = 400;

/**
 * Converte a posição que a IA viu nas faixas para a escala da captura inteira. Posições fora
 * da captura, invertidas ou fora de ordem são descartadas.
 */
export function locateBlocksVisually(
  blocks: Array<WireframeBlock & { visual_range?: VisualRange }>,
  tiles: CaptureTile[],
  sections: ExtractedSection[] = []
): WireframeBlock[] {
  const total = getTilesHeight(tiles);
  const toPx = (tileNumber: number, y: number): number | null => {
    const tile = tiles[tileNumber - 1];
    if (!tile || !(y >= 0 && y <= 1000)) return null;
    return getTilesHeight(tiles.slice(0, tileNumber - 1)) + (y / 1000) * tile.height;
  };

  const ranges = blocks.flatMap(({ visual_range: range }, position) => {
    if (!range) return [];
    const top = toPx(range.start_tile, range.start_y);
    const bottom = toPx(range.end_tile, range.end_y);
    if (top === null || bottom === null || bottom - top < MIN_VISUAL_BLOCK_PX) return [];
    // Pelo centro, um bloco contido em outro também conta como fora de ordem
    return [{ position, value: (top + bottom) / 2, top, bottom }];
  });
  const validPositions = findOrderedPositions(ranges);
  const valid = ranges.filter(({ position }) => validPositions.has(position));

  // Blocos seguidos compartilham o limite, sem vão nem sobreposição
  valid.slice(1).forEach((current, i) => {
    const previous = valid[i];
    const boundary = (current.top + previous.bottom) / 2;
    if (
      current.position === previous.position + 1 &&
      Math.abs(current.top - previous.bottom) <= MAX_BOUNDARY_ERROR_PX &&
      boundary > previous.top &&
      boundary < current.bottom
    ) {
      previous.bottom = boundary;
      current.top = boundary;
    }
  });

  const edges = sections.flatMap((s) => [
    (s.topPct / 100) * total,
    ((s.topPct + s.heightPct) / 100) * total,
  ]);
  const snap = (value: number) => {
    const nearest = edges.reduce(
      (best, edge) => (Math.abs(edge - value) < Math.abs(best - value) ? edge : best),
      Number.POSITIVE_INFINITY
    );
    return Math.abs(nearest - value) <= SNAP_DISTANCE_PX ? nearest : value;
  };
  const toPct = (px: number) => Number(((px / total) * 100).toFixed(2));

  return blocks.map((source, position) => {
    const block = { ...source };
    delete block.visual_range;
    const range = valid.find((item) => item.position === position);
    if (!range) return block;

    const top = snap(range.top);
    const bottom = snap(range.bottom);
    const isSnapped = bottom - top >= MIN_VISUAL_BLOCK_PX;
    const finalTop = isSnapped ? top : range.top;
    const finalBottom = isSnapped ? bottom : range.bottom;
    return {
      ...block,
      visual_top_pct: toPct(finalTop),
      visual_height_pct: toPct(finalBottom - finalTop),
    };
  });
}

/**
 * Mantém só índices existentes e em ordem vertical. Em caso de conflito, preserva a
 * maior sequência coerente para que um único índice errado não descarte os demais.
 */
export function validateDomSectionIndexes(
  blocks: WireframeBlock[],
  sections: ExtractedSection[] = []
): WireframeBlock[] {
  const known = new Set(sections.map((s) => s.index));
  const candidates = blocks.flatMap((block, position) =>
    typeof block.dom_section_index === "number" && known.has(block.dom_section_index)
      ? [{ position, value: block.dom_section_index }]
      : []
  );

  const validPositions = findOrderedPositions(candidates);

  return blocks.map((block, position) => ({
    ...block,
    dom_section_index: validPositions.has(position)
      ? block.dom_section_index
      : undefined,
  }));
}

/* -------------------------------------------------------------------------- */
/* DNA Visual: tokens ancorados no DOM                                         */
/* -------------------------------------------------------------------------- */

const SAME_COLOR_DISTANCE = 36;
// Uso mínimo em relação à cor de texto mais frequente da página
const MIN_TEXT_COLOR_SHARE = 0.5;

function isSameColor(a: string, b: string): boolean {
  return colorDistance(a, b) <= SAME_COLOR_DISTANCE;
}

function pickTextColor(
  current: string,
  surface: string,
  deterministic: DeterministicAnalysis
): string {
  const textColors = deterministic.textColors ?? [];
  const highestCount = Math.max(1, ...textColors.map((c) => c.count));
  const frequent = textColors.filter(
    (c) =>
      c.count / highestCount >= MIN_TEXT_COLOR_SHARE &&
      getContrastRatio(c.hex, surface) >= 4.5
  );
  if (frequent.length === 0) return current;

  return frequent.reduce((best, c) =>
    getContrastRatio(c.hex, surface) > getContrastRatio(best.hex, surface) ? c : best
  ).hex;
}

function pickAccentColor(
  current: string,
  palette: { primary: string; text: string; surface: string },
  deterministic: DeterministicAnalysis
): string {
  const isDistinct = (hex: string) =>
    !isSameColor(hex, palette.primary) && !isSameColor(hex, palette.text);

  const detected = deterministic.dominantColors.find((c) => isSameColor(c.hex, current));
  if (detected && isDistinct(detected.hex)) return detected.hex;

  const replacement = deterministic.dominantColors.find(
    (c) =>
      isDistinct(c.hex) &&
      !isSameColor(c.hex, palette.surface) &&
      getColorSaturation(c.hex) >= 0.35
  );
  return replacement?.hex ?? current;
}

interface RadiusToken {
  value: string;
  estimated: boolean;
}

function deriveRadiusTokens(
  borderRadii: string[]
): Record<"sm" | "md" | "lg", RadiusToken> {
  const values = borderRadii
    .filter((r) => /^[\d.]+px$/.test(r))
    .map((r) => Number.parseFloat(r))
    .filter((n) => n > 0 && n < 100);
  // Valores fracionários costumam vir de elementos escalados, não do design system
  const wholeValues = values.filter(Number.isInteger);
  const px = Array.from(new Set(wholeValues.length > 0 ? wholeValues : values)).sort(
    (a, b) => a - b
  );

  const detected = (n: number): RadiusToken => ({ value: `${n}px`, estimated: false });
  const estimated = (n: number): RadiusToken => ({
    value: `${Math.max(1, Math.round(n))}px`,
    estimated: true,
  });

  if (px.length === 0) {
    return { sm: estimated(4), md: estimated(8), lg: estimated(16) };
  }
  if (px.length === 1) {
    return { sm: estimated(px[0] / 2), md: detected(px[0]), lg: estimated(px[0] * 2) };
  }
  if (px.length === 2) {
    return {
      sm: detected(px[0]),
      md: estimated((px[0] + px[1]) / 2),
      lg: detected(px[1]),
    };
  }
  return {
    sm: detected(px[0]),
    md: detected(px[Math.floor((px.length - 1) / 2)]),
    lg: detected(px[px.length - 1]),
  };
}

function buildTokenSnippets(
  palette: AnalysisResult["visual_dna"]["palette"],
  deterministic: DeterministicAnalysis
): { tailwind: string; css: string } {
  const isMonoFont = (font: string) => /mono|code|courier|consol|menlo/i.test(font);
  const quote = (font: string) => `'${font.replace(/['\\]/g, "")}'`;
  const sansFont = deterministic.fonts.find((f) => !isMonoFont(f));
  const monoFont = deterministic.fonts.find(isMonoFont);
  const sans = [...(sansFont ? [quote(sansFont)] : []), "sans-serif"];
  const mono = [...(monoFont ? [quote(monoFont)] : []), "monospace"];
  const radius = deriveRadiusTokens(deterministic.borderRadii);
  const note = (token: RadiusToken) => (token.estimated ? " /* estimado */" : "");
  const jsList = (fonts: string[]) =>
    fonts.map((f) => (f.startsWith("'") ? f : `'${f}'`)).join(", ");

  return {
    tailwind: `module.exports = {
  theme: {
    extend: {
      colors: {
        primary: '${palette.primary}',
        secondary: '${palette.secondary}',
        surface: '${palette.surface}',
        text: '${palette.text}',
        accent: '${palette.accent}'
      },
      fontFamily: {
        sans: [${jsList(sans)}],
        mono: [${jsList(mono)}]
      },
      borderRadius: {
        sm: '${radius.sm.value}',${note(radius.sm)}
        md: '${radius.md.value}',${note(radius.md)}
        lg: '${radius.lg.value}',${note(radius.lg)}
        full: '9999px'
      }
    }
  }
}`,
    css: `:root {
  --color-primary: ${palette.primary};
  --color-secondary: ${palette.secondary};
  --color-surface: ${palette.surface};
  --color-text: ${palette.text};
  --color-accent: ${palette.accent};
  --font-sans: ${sans.join(", ")};
  --font-mono: ${mono.join(", ")};
  --radius-sm: ${radius.sm.value};${note(radius.sm)}
  --radius-md: ${radius.md.value};${note(radius.md)}
  --radius-lg: ${radius.lg.value};${note(radius.lg)}
}`,
  };
}

export function stabilizeVisualDna(
  visualDna: AnalysisResult["visual_dna"],
  deterministic: DeterministicAnalysis
): AnalysisResult["visual_dna"] {
  // Upload manual de print: não há DOM para ancorar os tokens
  if (deterministic.dominantColors.length === 0) return visualDna;

  const normalize = (hex: string) => normalizeHex(hex) ?? hex;
  const primary = normalize(visualDna.palette.primary);
  const surface =
    normalizeHex(visualDna.palette.surface) ??
    deterministic.surfaceColor ??
    visualDna.palette.surface;
  const text = pickTextColor(normalize(visualDna.palette.text), surface, deterministic);
  const palette = {
    primary,
    secondary: normalize(visualDna.palette.secondary),
    surface,
    text,
    accent: pickAccentColor(
      normalize(visualDna.palette.accent),
      { primary, text, surface },
      deterministic
    ),
  };
  const snippets = buildTokenSnippets(palette, deterministic);

  return {
    ...visualDna,
    palette,
    tailwind_config_snippet: snippets.tailwind,
    css_variables_snippet: snippets.css,
  };
}

/* -------------------------------------------------------------------------- */
/* Auditoria UX: contrastes medidos e ações sem conteúdo                       */
/* -------------------------------------------------------------------------- */

export interface MeasuredContrast {
  text: string;
  surface: string;
  ratio: number;
  wcag: string;
}

export function measureTextContrasts(
  deterministic: DeterministicAnalysis
): MeasuredContrast[] {
  const surface = deterministic.surfaceColor;
  if (!surface) return [];

  return (deterministic.textColors ?? [])
    .map(({ hex }) => {
      const ratio = getContrastRatio(hex, surface);
      return { text: hex, surface, ratio, wcag: getWcagLevel(ratio) };
    })
    // Abaixo disso o texto quase certamente está sobre outro fundo (ex.: branco em botão)
    .filter((pair) => pair.ratio >= 1.6)
    .slice(0, 6);
}

// Temas que um screenshot não comprova, mesmo quando o modelo ignora a instrução do prompt
const UNVERIFIABLE_ACTION_PATTERNS = [
  /(estados?|indicador(es)?|an(el|éis)|contorno|outline)\b.{0,24}\bfoco\b/i,
  /\bfoco (visível|visual|por teclado|do teclado)/i,
  /(tempo|velocidade) de carregamento/i,
  /\baria-/i,
  /\bhover\b/i,
  // O modelo recebe um marcador no lugar da URL da logo e pode tratá-lo como defeito do site
  /\blogo(tipo)?\b.*\b(caminho|url|src)\b/i,
];

function isActionable(action?: string): boolean {
  const trimmed = action?.trim() ?? "";
  return (
    trimmed.length > 0 &&
    !/^(manter|mantenha)\b/i.test(trimmed) &&
    !UNVERIFIABLE_ACTION_PATTERNS.some((pattern) => pattern.test(trimmed))
  );
}

export function removeEmptyActions<
  T extends Pick<AnalysisResult, "visual_dna" | "ux_audit">,
>(result: T): T {
  const details = result.ux_audit.score_details;
  const clean = (detail: { reason: string; action?: string }) => ({
    reason: detail.reason,
    action: isActionable(detail.action) ? detail.action : undefined,
  });

  return {
    ...result,
    visual_dna: {
      ...result.visual_dna,
      improvement_actions: result.visual_dna.improvement_actions?.filter((action) =>
        isActionable(getActionText(action))
      ),
    },
    ux_audit: {
      ...result.ux_audit,
      quick_wins: result.ux_audit.quick_wins.filter((win) => isActionable(getActionText(win))),
      score_details: details && {
        hierarchy: clean(details.hierarchy),
        contrast: clean(details.contrast),
        clarity: clean(details.clarity),
      },
    },
  };
}

const AA_RATIO = 4.5;
const AA_LARGE_RATIO = 3;
const HEX = "#(?:[0-9a-f]{6}|[0-9a-f]{3})(?![0-9a-f])";

// Os padrões abaixo rodam sobre o texto em minúsculas e sem acentos
const MORE_CONTRAST_PATTERNS = [
  /(aument|elev|melhor|reforc|ajust|adicion|ampli|intensific|garant|corrig)\w*\b.{0,30}\bcontraste\b/,
  /\bcontraste\b.{0,20}\b(mais|maior|forte|insuficiente|baixo)\b/,
  /\bmaior contraste\b/,
  /\bescure(c|ca)\w*/,
  /\bmais escur[oa]s?\b/,
];
const LEGIBILITY_PATTERN = /\b(contraste|legib\w*|leitura|wcag|aaa?)\b/;
const NON_COLOR_CONTRAST_PATTERN =
  /\bcontraste (tipografico|hierarquico|de (tamanho|peso|escala))|(reduz|diminu|suaviz)\w* (o )?contraste/;
const TEXT_TARGET_PATTERN =
  /text|titulo|rotulo|legenda|label|paragrafo|\blinks?\b|descric|cop(y|ies)\b|cinza|tipograf|\bfontes?\b/;
// Fundos que as medições não cobrem
const UNMEASURED_BACKGROUND_PATTERN =
  /imagem|imagens|\bfotos?\b|video|gradiente|transparen|translucid|opacidade|overlay|(fundo|secao|card|bloco|faixa|area)s? (mais )?(escur|colorid)/;
// Ajustes que continuam úteis mesmo que a parte sobre contraste esteja errada
const OTHER_CHANGE_PATTERN = /padding|espacament|margem|\btamanho\b/;

function isContradictedContrastAction(
  action: string,
  deterministic: DeterministicAnalysis,
  accessibility?: AccessibilityReport
): boolean {
  const text = action.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (NON_COLOR_CONTRAST_PATTERN.test(text)) return false;

  const hexes = text.match(new RegExp(HEX, "g")) ?? [];
  const asksForContrast =
    MORE_CONTRAST_PATTERNS.some((pattern) => pattern.test(text)) ||
    (hexes.length > 0 && LEGIBILITY_PATTERN.test(text));
  if (!asksForContrast) return false;

  const contrastFailures = (accessibility?.issues ?? []).filter((i) => i.rule === "contrast");

  if (hexes.length === 0) {
    const measured = measureTextContrasts(deterministic);
    return (
      TEXT_TARGET_PATTERN.test(text) &&
      !UNMEASURED_BACKGROUND_PATTERN.test(text) &&
      !OTHER_CHANGE_PATTERN.test(text) &&
      accessibility !== undefined &&
      contrastFailures.length === 0 &&
      measured.length > 0 &&
      // Cor viva de destaque costuma ser texto grande (AA em 3:1), e a auditoria não achou falha
      measured.every(
        (pair) =>
          pair.ratio >= AA_RATIO ||
          (pair.ratio >= AA_LARGE_RATIO && getColorSaturation(pair.text) >= 0.6)
      )
    );
  }

  const citedBackground =
    text.match(new RegExp(`\\b(?:sobre|fundo|contra)\\b[^#]{0,25}(${HEX})`))?.[1] ??
    text.match(new RegExp(`${HEX}\\W{0,3}(?:/|vs\\.?|em|no)\\W{0,3}(${HEX})`))?.[1] ??
    (/\b(sobre|fundo) (o )?(fundo )?branco\b/.test(text) ? "#ffffff" : undefined) ??
    (/\b(sobre|fundo) (o )?(fundo )?preto\b/.test(text) ? "#000000" : undefined);
  // Em "trocar #AAA por #111", o que importa é a cor atual, não a sugerida
  const replacements = Array.from(
    text.matchAll(new RegExp(`(?:\\b(?:por|para)\\b|->|→)[^#]{0,25}(${HEX})`, "g")),
    (match) => match[1]
  );
  const foregrounds = hexes.filter(
    (hex) => hex !== citedBackground && !replacements.includes(hex)
  );
  if (foregrounds.length === 0) return false;

  if (!citedBackground) {
    const hasMeasuredFailure = foregrounds.some((hex) =>
      contrastFailures.some((i) => i.message.toUpperCase().includes(hex.toUpperCase()))
    );
    if (hasMeasuredFailure || UNMEASURED_BACKGROUND_PATTERN.test(text)) return false;
  }

  const background = normalizeHex(citedBackground ?? deterministic.surfaceColor ?? "");
  if (!background) return false;
  return foregrounds.every((hex) => {
    const foreground = normalizeHex(hex);
    return foreground !== null && getContrastRatio(foreground, background) >= AA_RATIO;
  });
}

/** Remove pedidos de mais contraste para textos que a medição mostra passar em AA. */
export function removeContradictedContrast<
  T extends Pick<AnalysisResult, "visual_dna" | "ux_audit">,
>(
  result: T,
  deterministic: DeterministicAnalysis,
  accessibility?: AccessibilityReport
): T {
  const isValid = (action: string) =>
    !isContradictedContrastAction(action, deterministic, accessibility);
  const details = result.ux_audit.score_details;
  const clean = (detail: { reason: string; action?: string }) => ({
    reason: detail.reason,
    action: detail.action && isValid(detail.action) ? detail.action : undefined,
  });

  return {
    ...result,
    visual_dna: {
      ...result.visual_dna,
      improvement_actions: result.visual_dna.improvement_actions?.filter((action) =>
        isValid(getActionText(action))
      ),
    },
    ux_audit: {
      ...result.ux_audit,
      quick_wins: result.ux_audit.quick_wins.filter((win) => isValid(getActionText(win))),
      score_details: details && {
        hierarchy: clean(details.hierarchy),
        contrast: clean(details.contrast),
        clarity: clean(details.clarity),
      },
    },
  };
}
