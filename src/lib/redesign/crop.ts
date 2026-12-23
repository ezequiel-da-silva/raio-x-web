import { REDESIGN_PART_LIMITS } from "@/lib/redesign/limits";
import type { CaptureTile } from "@/lib/capture/tiles";
import type { BlockBand } from "@/lib/wireframe/bands";

const MAX_WIDTH = 1200;
const MAX_HEIGHT = 3200;
// Folga para os limites aproximados, vistos pela IA, não cortarem conteúdo
const VISUAL_MARGIN_PX = 48;
const JPEG_QUALITIES = [0.82, 0.65, 0.45];

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error("Não foi possível ler a captura salva."));
    image.src = src;
  });
}

/**
 * Recorta do início da primeira banda ao fim da última, costurando quantas faixas forem
 * atravessadas. Um trecho alto é reduzido, nunca cortado. Retorna null quando não há o que
 * recortar; nesse caso a parte é gerada só com a descrição dos blocos.
 */
export async function cropCapture(
  tiles: CaptureTile[],
  bands: BlockBand[]
): Promise<string | null> {
  if (tiles.length === 0 || bands.length === 0) return null;

  try {
    const loadTile = (tile: CaptureTile) => loadImage(`data:image/jpeg;base64,${tile.data}`);
    // Análises antigas têm uma imagem única, sem a altura salva
    const heights = await Promise.all(
      tiles.map(async (tile) => tile.height || (await loadTile(tile)).naturalHeight)
    );
    let totalHeight = 0;
    const positioned = tiles.map((tile, index) => {
      const top = totalHeight;
      totalHeight += heights[index];
      return { tile, top, bottom: totalHeight };
    });

    const toPx = (pct: number) => (pct / 100) * totalHeight;
    const margin = (band: BlockBand) => (band.isVisual ? VISUAL_MARGIN_PX : 0);
    const cropTop = Math.max(
      0,
      Math.floor(Math.min(...bands.map((band) => toPx(band.topPct) - margin(band))))
    );
    const cropBottom = Math.min(
      totalHeight,
      Math.ceil(
        Math.max(...bands.map((band) => toPx(band.topPct + band.heightPct) + margin(band)))
      )
    );
    const cropHeight = cropBottom - cropTop;
    if (cropHeight < 8) return null;

    const pieces = await Promise.all(
      positioned
        .filter(({ top, bottom }) => bottom > cropTop && top < cropBottom)
        .map(async ({ tile, top, bottom }) => ({
          image: await loadTile(tile),
          tileTop: top,
          top: Math.max(top, cropTop),
          bottom: Math.min(bottom, cropBottom),
        }))
    );

    const width = pieces[0].image.naturalWidth;
    if (width === 0) return null;
    const scale = Math.min(1, MAX_WIDTH / width, MAX_HEIGHT / cropHeight);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(cropHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;

    for (const { image, tileTop, top, bottom } of pieces) {
      // Arredonda os dois limites, para a emenda não deixar linha entre as faixas
      const targetTop = Math.round((top - cropTop) * scale);
      const targetBottom = Math.round((bottom - cropTop) * scale);
      context.drawImage(
        image,
        0,
        top - tileTop,
        width,
        bottom - top,
        0,
        targetTop,
        canvas.width,
        targetBottom - targetTop
      );
    }

    for (const quality of JPEG_QUALITIES) {
      const base64 = canvas.toDataURL("image/jpeg", quality).split(",")[1] ?? "";
      if (base64 && base64.length <= REDESIGN_PART_LIMITS.cropBase64) return base64;
    }
    return null;
  } catch (err) {
    console.error("[Redesign] Falha ao recortar a captura", err);
    return null;
  }
}
