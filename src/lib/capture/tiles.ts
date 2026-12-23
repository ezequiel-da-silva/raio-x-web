/** Faixa vertical da captura. Serve só para fotografar a página; não corresponde a uma seção. */
export interface CaptureTile {
  /** JPEG em base64. */
  data: string;
  /** Altura em pixels. 0 = desconhecida (captura única das análises antigas). */
  height: number;
}

const MIN_TILE_HEIGHT = 1_200;
const MAX_TILE_HEIGHT = 2_000;
const TARGET_TILES = 10;
// Uma sobra menor que isso fica na faixa anterior, em vez de virar uma faixa minúscula
const MIN_LAST_TILE_HEIGHT = 200;

/** Divide a altura da página em faixas contíguas, de cima para baixo. */
export function planTiles(pageHeight: number): Array<{ y: number; height: number }> {
  const tileHeight = Math.round(
    Math.min(MAX_TILE_HEIGHT, Math.max(MIN_TILE_HEIGHT, Math.ceil(pageHeight / TARGET_TILES)))
  );
  const tiles: Array<{ y: number; height: number }> = [];
  let y = 0;
  while (y < pageHeight) {
    const rest = pageHeight - y;
    const height = rest - tileHeight < MIN_LAST_TILE_HEIGHT ? rest : tileHeight;
    tiles.push({ y, height });
    y += height;
  }
  return tiles;
}

/** Faixas de um trecho [fromY, toY) da página, para capturar em lotes retomáveis. */
export function planTilesRange(fromY: number, toY: number): Array<{ y: number; height: number }> {
  const tileHeight = 1_400;
  const tiles: Array<{ y: number; height: number }> = [];
  let y = fromY;
  while (y < toY) {
    const rest = toY - y;
    const height = rest - tileHeight < MIN_LAST_TILE_HEIGHT ? rest : tileHeight;
    tiles.push({ y, height });
    y += height;
  }
  return tiles;
}

export function getTilesHeight(tiles: CaptureTile[]): number {
  return tiles.reduce((total, tile) => total + tile.height, 0);
}

/** Faixas de uma captura; a imagem única das análises antigas conta como uma só faixa. */
export function toTiles(tiles?: CaptureTile[], legacyImage?: string): CaptureTile[] {
  if (tiles && tiles.length > 0) return tiles;
  return legacyImage ? [{ data: legacyImage, height: 0 }] : [];
}
