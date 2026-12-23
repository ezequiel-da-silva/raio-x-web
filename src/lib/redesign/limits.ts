/** Limites do pedido de uma parte, longe do máximo de 4,5 MB por requisição da Vercel. */
export const REDESIGN_PART_LIMITS = {
  cropBase64: 2_000_000,
  styleReference: 12_000,
  shortText: 300,
  longText: 3_000,
  url: 2_048,
  imagesPerBlock: 4,
} as const;
