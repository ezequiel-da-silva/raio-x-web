/** Limites da captura enviada a /api/analyze-capture; a Vercel recusa pedidos acima de 4,5 MB. */
/** Altura capturada por pedido em /api/capture-chunk. */
export const CAPTURE_CHUNK_HEIGHT = 6_000;

export const CAPTURE_REQUEST_LIMITS = {
  tiles: 60,
  tilesBase64: 3_600_000,
} as const;
