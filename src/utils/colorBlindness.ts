export type VisionMode =
  | "normal"
  | "protanopia"
  | "deuteranopia"
  | "tritanopia"
  | "achromatopsia";

export const VISION_MODES: { value: VisionMode; label: string }[] = [
  { value: "normal", label: "Visão Normal" },
  { value: "protanopia", label: "Protanopia · vermelho" },
  { value: "deuteranopia", label: "Deuteranopia · verde" },
  { value: "tritanopia", label: "Tritanopia · azul" },
  { value: "achromatopsia", label: "Acromatopsia · P&B" },
];

/**
 * Matrizes 4x5 para <feColorMatrix> em linearRGB. Dicromacias: Machado et al. (2009),
 * severidade 1.0. Acromatopsia: luminância relativa (Rec. 709).
 */
export const VISION_MATRICES: Record<Exclude<VisionMode, "normal">, string> = {
  protanopia: `0.152286 1.052583 -0.204868 0 0
    0.114503 0.786281 0.099216 0 0
    -0.003882 -0.048116 1.051998 0 0
    0 0 0 1 0`,
  deuteranopia: `0.367322 0.860646 -0.227968 0 0
    0.280085 0.672501 0.047413 0 0
    -0.011820 0.042940 0.968881 0 0
    0 0 0 1 0`,
  tritanopia: `1.255528 -0.076749 -0.178779 0 0
    -0.078411 0.930809 0.147602 0 0
    0.004733 0.691367 0.303900 0 0
    0 0 0 1 0`,
  achromatopsia: `0.2126 0.7152 0.0722 0 0
    0.2126 0.7152 0.0722 0 0
    0.2126 0.7152 0.0722 0 0
    0 0 0 1 0`,
};

export function getVisionFilterId(mode: VisionMode): string {
  return `raiox-vision-${mode}`;
}

/** Valor para `style.filter`; `undefined` em Visão Normal, sem nenhum filtro aplicado. */
export function getVisionFilter(mode: VisionMode): string | undefined {
  return mode === "normal" ? undefined : `url(#${getVisionFilterId(mode)})`;
}
