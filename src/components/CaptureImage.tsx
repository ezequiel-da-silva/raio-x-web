import type { CaptureTile } from "@/lib/capture/tiles";

interface CaptureImageProps {
  tiles: CaptureTile[];
  /** Largura em que as faixas foram capturadas. */
  tileWidth: number;
  alt: string;
}

/** Empilha as faixas da captura como se fossem uma imagem só. */
export function CaptureImage({ tiles, tileWidth, alt }: CaptureImageProps) {
  return (
    <div role="img" aria-label={alt} className="w-full">
      {tiles.map((tile, index) => (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          key={index}
          src={`data:image/jpeg;base64,${tile.data}`}
          alt=""
          // Reserva a altura antes de a imagem carregar
          width={tile.height > 0 ? tileWidth : undefined}
          height={tile.height > 0 ? tile.height : undefined}
          draggable={false}
          className="block h-auto w-full"
        />
      ))}
    </div>
  );
}
