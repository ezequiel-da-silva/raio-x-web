/** Limites da captura enviada a /api/analyze-capture; a Vercel recusa pedidos acima de 4,5 MB. */
export const CAPTURE_REQUEST_LIMITS = {
  tiles: 60,
  tilesBase64: 3_600_000,
} as const;

/**
 * Imagens em base64 por resposta de /api/capture-chunk. O limite de 4,5 MB da Vercel vale também
 * para respostas; a folga fica para os dados do DOM.
 */
export const CAPTURE_RESPONSE_MAX_BASE64 = 3_500_000;
