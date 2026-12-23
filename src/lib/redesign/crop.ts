import { REDESIGN_PART_LIMITS } from "@/lib/redesign/limits";
import type { BlockBand } from "@/lib/wireframe/bands";

const MAX_WIDTH = 1200;
const MAX_HEIGHT = 2400;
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
 * Recorta da captura completa a faixa que cobre as bandas informadas. Retorna null quando
 * não há o que recortar; nesse caso a parte é gerada só com a descrição dos blocos.
 */
export async function cropCapture(
  fullPageScreenshot: string | undefined,
  bands: BlockBand[]
): Promise<string | null> {
  if (!fullPageScreenshot || bands.length === 0) return null;

  try {
    const image = await loadImage(`data:image/jpeg;base64,${fullPageScreenshot}`);
    const { naturalWidth, naturalHeight } = image;
    const topPct = Math.max(0, Math.min(...bands.map((band) => band.topPct)));
    const bottomPct = Math.min(
      100,
      Math.max(...bands.map((band) => band.topPct + band.heightPct))
    );
    const sourceY = Math.floor((topPct / 100) * naturalHeight);
    const sourceHeight = Math.min(
      naturalHeight - sourceY,
      Math.ceil(((bottomPct - topPct) / 100) * naturalHeight)
    );
    if (naturalWidth === 0 || sourceHeight < 8) return null;

    const scale = Math.min(1, MAX_WIDTH / naturalWidth, MAX_HEIGHT / sourceHeight);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(naturalWidth * scale));
    canvas.height = Math.max(1, Math.round(sourceHeight * scale));
    const context = canvas.getContext("2d");
    if (!context) return null;
    context.drawImage(
      image,
      0,
      sourceY,
      naturalWidth,
      sourceHeight,
      0,
      0,
      canvas.width,
      canvas.height
    );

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
