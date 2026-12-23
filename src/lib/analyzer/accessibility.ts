import type {
  AccessibilityIssue,
  AccessibilityReport,
  AccessibilityRule,
  ExtractedSection,
} from "@/lib/scraper/browser";
import type { RawAccessibilityData, Rgb } from "@/lib/scraper/accessibility";
import { getRelativeLuminance } from "@/utils/color";

const MAX_LISTED_ISSUES = 40;
const MIN_TARGET_PX = 36;
const LARGE_IMAGE = { width: 200, height: 150 };

// Penalidade por grupo de problemas, com teto por regra
const PENALTY = {
  critical: { each: 6, cap: 30 },
  warning: { each: 2, cap: 10 },
} as const;

function toHex(rgb: Rgb): string {
  return `#${rgb
    .map((v) =>
      Math.max(0, Math.min(255, Math.round(v)))
        .toString(16)
        .padStart(2, "0")
    )
    .join("")
    .toUpperCase()}`;
}

/** Razão WCAG sem arredondar: 4,499 não passa em 4,5. */
function contrastOf(hexA: string, hexB: string): number {
  const a = getRelativeLuminance(hexA);
  const b = getRelativeLuminance(hexB);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** Trunca para nunca exibir um valor acima do real. */
function formatRatio(ratio: number): string {
  return (Math.floor(ratio * 100) / 100).toFixed(2);
}

/** Menor ajuste da cor em direção ao preto ou ao branco que atinge a razão pedida. */
export function suggestAccessibleColor(
  color: Rgb,
  backgroundHex: string,
  minRatio: number
): { hex: string; ratio: number } | null {
  for (let step = 1; step <= 100; step += 1) {
    const amount = step / 100;
    const candidates = [0, 255]
      .map((target) =>
        toHex(color.map((v) => v + (target - v) * amount) as Rgb)
      )
      .map((hex) => ({ hex, ratio: contrastOf(hex, backgroundHex) }))
      .filter((c) => c.ratio >= minRatio)
      .sort((a, b) => b.ratio - a.ratio);
    if (candidates.length > 0) return candidates[0];
  }
  return null;
}

function findSectionIndex(
  top: number,
  sections: ExtractedSection[],
  captureHeight: number
): number | undefined {
  if (sections.length === 0 || top < 0 || top >= captureHeight) return undefined;
  const topPct = (top / captureHeight) * 100;
  const distance = (s: ExtractedSection) =>
    topPct < s.topPct
      ? s.topPct - topPct
      : Math.max(0, topPct - (s.topPct + s.heightPct));

  return sections.reduce((best, s) => {
    const diff = distance(s) - distance(best);
    // Seções sobrepostas (ex.: header sobre o hero): prefere a mais específica
    return diff < 0 || (diff === 0 && s.heightPct < best.heightPct) ? s : best;
  }).index;
}

type IssueDraft = Omit<AccessibilityIssue, "id" | "section_index" | "occurrences"> & {
  groupKey: string;
  top?: number;
};

function collectDrafts(raw: RawAccessibilityData): IssueDraft[] {
  const drafts: IssueDraft[] = [];

  for (const text of raw.texts) {
    const isLarge = text.fontSize >= 24 || (text.fontSize >= 18.6 && text.isBold);
    const minRatio = isLarge ? 3 : 4.5;
    const color = toHex(text.color);
    const background = toHex(text.background);
    const ratio = contrastOf(color, background);
    if (ratio >= minRatio) continue;

    const fix = suggestAccessibleColor(text.color, background, minRatio);
    drafts.push({
      groupKey: `${text.tag}|${color}|${background}|${minRatio}`,
      rule: "contrast",
      severity: "critical",
      element: `${text.selector} "${text.snippet}"`,
      message: `Contraste de ${formatRatio(ratio).replace(".", ",")}:1 (${color} sobre ${background}). O mínimo AA para texto ${isLarge ? "grande" : "normal"} é ${isLarge ? "3" : "4,5"}:1.`,
      suggested_css: fix
        ? `color: ${fix.hex}; /* contraste ${formatRatio(fix.ratio)}:1 */`
        : undefined,
      top: text.top,
    });
  }

  for (const image of raw.images) {
    const element = `${image.selector} (${image.fileName || "sem arquivo"})`;
    if (!image.hasAlt) {
      drafts.push({
        groupKey: `missing|${image.selector}|${image.fileName}`,
        rule: "image_alt",
        severity: "critical",
        element,
        message:
          "Imagem sem atributo alt. Descreva o conteúdo ou use alt=\"\" se ela for decorativa.",
        top: image.top,
      });
    } else if (image.width >= LARGE_IMAGE.width && image.height >= LARGE_IMAGE.height) {
      drafts.push({
        groupKey: `empty|${image.selector}`,
        rule: "image_alt",
        severity: "warning",
        element,
        message: `Imagem grande (${image.width}×${image.height}px) marcada como decorativa com alt="". Confirme se ela não transmite informação.`,
        top: image.top,
      });
    }
  }

  for (const control of raw.controls) {
    const kind = control.tag === "a" ? "Link" : "Botão";
    if (!control.name) {
      drafts.push({
        groupKey: `name|${control.selector}`,
        rule: "accessible_name",
        severity: "critical",
        element: control.selector,
        message: `${kind} sem nome acessível. Adicione um texto visível ou aria-label que descreva a ação.`,
        top: control.top,
      });
    }
    if (
      !control.isInsideText &&
      (control.width < MIN_TARGET_PX || control.height < MIN_TARGET_PX)
    ) {
      drafts.push({
        groupKey: `target|${control.selector}`,
        rule: "target_size",
        severity: "warning",
        element: control.name ? `${control.selector} "${control.name}"` : control.selector,
        message: `Área clicável de ${control.width}×${control.height}px no layout Desktop, abaixo de ${MIN_TARGET_PX}px. Confira também no celular.`,
        // min-width/min-height não têm efeito em elementos inline
        suggested_css: `${control.isInline ? "display: inline-flex; align-items: center; " : ""}min-width: 44px; min-height: 44px;`,
        top: control.top,
      });
    }
  }

  const h1s = raw.headings.filter((h) => h.level === 1);
  if (h1s.length === 0) {
    drafts.push({
      groupKey: "h1-missing",
      rule: "headings",
      severity: "warning",
      element: "h1",
      message: "A página não tem <h1>. Use um único <h1> para o título principal.",
    });
  } else if (h1s.length > 1) {
    drafts.push({
      groupKey: "h1-multiple",
      rule: "headings",
      severity: "warning",
      element: `${h1s[1].selector} "${h1s[1].text}"`,
      message: `A página tem ${h1s.length} elementos <h1>. Mantenha um e rebaixe os demais para <h2>.`,
      top: h1s[1].top,
    });
  }
  raw.headings.forEach((heading, i) => {
    const previous = raw.headings[i - 1];
    if (!previous || heading.level <= previous.level + 1) return;
    drafts.push({
      groupKey: `skip|${previous.level}|${heading.level}`,
      rule: "headings",
      severity: "warning",
      element: `${heading.selector} "${heading.text}"`,
      message: `Salto de <h${previous.level}> para <h${heading.level}>. Use <h${previous.level + 1}> ou ajuste a hierarquia.`,
      top: heading.top,
    });
  });

  return drafts;
}

export function buildAccessibilityReport(
  raw: RawAccessibilityData,
  sections: ExtractedSection[],
  captureHeight: number
): AccessibilityReport {
  const groups = new Map<string, { draft: IssueDraft; occurrences: number }>();
  for (const draft of collectDrafts(raw)) {
    const key = `${draft.rule}|${draft.groupKey}`;
    const group = groups.get(key);
    if (group) group.occurrences += 1;
    else groups.set(key, { draft, occurrences: 1 });
  }

  const issues = Array.from(groups.values())
    .sort(
      (a, b) =>
        Number(b.draft.severity === "critical") - Number(a.draft.severity === "critical") ||
        b.occurrences - a.occurrences
    )
    .map(({ draft, occurrences }, i): AccessibilityIssue => ({
      id: `a11y-${i + 1}`,
      rule: draft.rule,
      severity: draft.severity,
      element: draft.element,
      message: draft.message,
      occurrences,
      section_index:
        draft.top === undefined
          ? undefined
          : findSectionIndex(draft.top, sections, captureHeight),
      suggested_css: draft.suggested_css,
    }));

  const penalties = new Map<string, number>();
  for (const { rule, severity } of issues) {
    const key = `${rule}|${severity}`;
    const { each, cap } = PENALTY[severity];
    penalties.set(key, Math.min(cap, (penalties.get(key) ?? 0) + each));
  }
  const totalPenalty = Array.from(penalties.values()).reduce((acc, p) => acc + p, 0);
  const criticalCount = issues.filter((i) => i.severity === "critical").length;

  return {
    score: Math.max(0, 100 - totalPenalty),
    total_issues: issues.length,
    critical_count: criticalCount,
    warning_count: issues.length - criticalCount,
    issues: issues.slice(0, MAX_LISTED_ISSUES),
    contrast_skipped: raw.contrastSkipped,
  };
}

export const ACCESSIBILITY_RULE_LABELS: Record<AccessibilityRule, string> = {
  contrast: "Contraste de texto",
  image_alt: "Texto alternativo",
  accessible_name: "Nome acessível",
  headings: "Hierarquia de títulos",
  target_size: "Alvo clicável",
};
