export interface RgbColor {
  r: number;
  g: number;
  b: number;
  a?: number;
}

export type WcagLevel = "AAA" | "AA" | "AA Large" | "Fail";

function clampByte(value: number): number {
  return Math.max(0, Math.min(255, Math.round(value)));
}

function byteToHex(value: number): string {
  return clampByte(value).toString(16).padStart(2, "0").toUpperCase();
}

/**
 * Converte uma string CSS rgb(...) ou rgba(...) para hexadecimal (#RRGGBB).
 * Retorna null para cores transparentes (alpha < 0.15) ou formatos inválidos.
 */
export function rgbToHex(input: string): string | null {
  if (!input) return null;
  const trimmed = input.trim().toLowerCase();

  if (trimmed === "transparent" || trimmed === "none" || trimmed === "inherit") {
    return null;
  }

  if (trimmed.startsWith("#")) {
    return normalizeHex(trimmed);
  }

  const match = trimmed.match(
    /^rgba?\(\s*([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*,\s*|\s+)([\d.]+)(?:\s*(?:,|\/)\s*([\d.]+%?))?\s*\)$/
  );

  if (!match) return null;

  const r = Number.parseFloat(match[1]);
  const g = Number.parseFloat(match[2]);
  const b = Number.parseFloat(match[3]);
  let alpha = 1;

  if (match[4] !== undefined) {
    alpha = match[4].endsWith("%")
      ? Number.parseFloat(match[4]) / 100
      : Number.parseFloat(match[4]);
  }

  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b) || Number.isNaN(alpha)) {
    return null;
  }

  if (alpha < 0.15) {
    return null;
  }

  return `#${byteToHex(r)}${byteToHex(g)}${byteToHex(b)}`;
}

/**
 * Normaliza hex de 3 ou 6 dígitos para #RRGGBB em maiúsculas.
 */
export function normalizeHex(hex: string): string | null {
  if (!hex) return null;
  const cleaned = hex.trim().replace(/^#/, "");

  if (/^[0-9a-fA-F]{3}$/.test(cleaned)) {
    const expanded = cleaned
      .split("")
      .map((c) => c + c)
      .join("");
    return `#${expanded.toUpperCase()}`;
  }

  if (/^[0-9a-fA-F]{6}$/.test(cleaned)) {
    return `#${cleaned.toUpperCase()}`;
  }

  if (/^[0-9a-fA-F]{8}$/.test(cleaned)) {
    const alphaByte = Number.parseInt(cleaned.slice(6, 8), 16);
    if (alphaByte < 38) return null;
    return `#${cleaned.slice(0, 6).toUpperCase()}`;
  }

  return null;
}

export function hexToRgb(hex: string): RgbColor | null {
  const normalized = normalizeHex(hex);
  if (!normalized) return null;

  const value = normalized.slice(1);
  return {
    r: Number.parseInt(value.slice(0, 2), 16),
    g: Number.parseInt(value.slice(2, 4), 16),
    b: Number.parseInt(value.slice(4, 6), 16),
  };
}

/**
 * Calcula distância perceptual aproximada (redmean) entre duas cores hex (0 = idênticas, ~765 = máximo).
 */
export function colorDistance(hexA: string, hexB: string): number {
  const a = hexToRgb(hexA);
  const b = hexToRgb(hexB);
  if (!a || !b) return Number.POSITIVE_INFINITY;

  const rMean = (a.r + b.r) / 2;
  const dr = a.r - b.r;
  const dg = a.g - b.g;
  const db = a.b - b.b;

  return Math.sqrt(
    (2 + rMean / 256) * dr * dr +
      4 * dg * dg +
      (2 + (255 - rMean) / 256) * db * db
  );
}

function channelToLinear(channel: number): number {
  const srgb = channel / 255;
  return srgb <= 0.03928 ? srgb / 12.92 : Math.pow((srgb + 0.055) / 1.055, 2.4);
}

/**
 * Luminância relativa segundo WCAG 2.1 (0 = preto, 1 = branco).
 */
export function getRelativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;

  const r = channelToLinear(rgb.r);
  const g = channelToLinear(rgb.g);
  const b = channelToLinear(rgb.b);

  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/**
 * Razão de contraste WCAG entre duas cores (de 1.0 a 21.0).
 */
export function getContrastRatio(hexA: string, hexB: string): number {
  const lumA = getRelativeLuminance(hexA);
  const lumB = getRelativeLuminance(hexB);
  const lighter = Math.max(lumA, lumB);
  const darker = Math.min(lumA, lumB);

  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

export function getWcagLevel(ratio: number): WcagLevel {
  if (ratio >= 7) return "AAA";
  if (ratio >= 4.5) return "AA";
  if (ratio >= 3) return "AA Large";
  return "Fail";
}

export function getBestTextColor(bgHex: string): "#FFFFFF" | "#09090B" {
  const whiteContrast = getContrastRatio(bgHex, "#FFFFFF");
  const darkContrast = getContrastRatio(bgHex, "#09090B");
  return whiteContrast >= darkContrast ? "#FFFFFF" : "#09090B";
}

/**
 * Calcula a saturação HSL (0 a 1) de uma cor hexadecimal para identificar cores de destaque (accent/CTA).
 */
export function getColorSaturation(hex: string): number {
  const rgb = hexToRgb(hex);
  if (!rgb) return 0;

  const r = rgb.r / 255;
  const g = rgb.g / 255;
  const b = rgb.b / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;

  if (delta === 0) return 0;
  const lightness = (max + min) / 2;
  return delta / (1 - Math.abs(2 * lightness - 1));
}
