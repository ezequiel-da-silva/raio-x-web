/** Limites da captura enviada a /api/analyze-capture; a Vercel recusa pedidos acima de 4,5 MB. */
export const CAPTURE_REQUEST_LIMITS = {
  tiles: 60,
  tilesBase64: 3_600_000,
} as const;
