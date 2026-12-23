/** Faixa vertical da captura. Serve só para fotografar a página; não corresponde a uma seção. */
export interface CaptureTile {
  /** JPEG em base64. */
  data: string;
  /** Altura em pixels. 0 = desconhecida (captura única das análises antigas). */
  height: number;
}

export function getTilesHeight(tiles: CaptureTile[]): number {
  return tiles.reduce((total, tile) => total + tile.height, 0);
}

/** Faixas de uma captura; a imagem única das análises antigas conta como uma só faixa. */
export function toTiles(tiles?: CaptureTile[], legacyImage?: string): CaptureTile[] {
  if (tiles && tiles.length > 0) return tiles;
  return legacyImage ? [{ data: legacyImage, height: 0 }] : [];
}
