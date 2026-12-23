import { CAPTURE_REQUEST_LIMITS } from "@/lib/capture/limits";
import type { CaptureTile } from "@/lib/capture/tiles";

const STEPS = [
  { width: 1_200, quality: 0.5 },
  { width: 960, quality: 0.5 },
  { width: 720, quality: 0.45 },
  { width: 540, quality: 0.4 },
];

function getSize(tiles: CaptureTile[]): number {
  return tiles.reduce((total, tile) => total + tile.data.length, 0);
}

async function resizeTile(tile: CaptureTile, width: number, quality: number): Promise<CaptureTile> {
  const image = new Image();
  image.src = `data:image/jpeg;base64,${tile.data}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = Math.round((image.naturalHeight * width) / image.naturalWidth);
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  return { ...tile, data: canvas.toDataURL("image/jpeg", quality).split(",")[1] };
}

/**
 * Reduz as faixas de páginas muito longas até caberem no pedido. `height` continua sendo a altura
 * na página, e a cópia reduzida vai só para a IA: a tela mantém a original.
 */
export async function shrinkTilesForRequest(tiles: CaptureTile[]): Promise<CaptureTile[]> {
  let result = tiles;
  for (const { width, quality } of STEPS) {
    if (getSize(result) <= CAPTURE_REQUEST_LIMITS.tilesBase64) break;
    result = await Promise.all(tiles.map((tile) => resizeTile(tile, width, quality)));
  }
  return result;
}
