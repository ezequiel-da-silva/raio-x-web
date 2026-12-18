"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MoveHorizontal } from "lucide-react";

interface BeforeAfterSliderProps {
  originalScreenshotBase64: string;
  fullPageScreenshotBase64?: string | null;
  originalScreenshotMimeType?: string;
  redesignHtmlTailwind: string;
}

const VIRTUAL_WIDTH = 1440;
const HERO_VIRTUAL_HEIGHT = 900;
const FULL_VIRTUAL_HEIGHT = 3000;

export function BeforeAfterSlider({
  originalScreenshotBase64,
  fullPageScreenshotBase64,
  originalScreenshotMimeType = "image/jpeg",
  redesignHtmlTailwind,
}: BeforeAfterSliderProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollFrameRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(50);
  const [isDragging, setIsDragging] = useState(false);
  const [scale, setScale] = useState(1);
  const [compareMode, setCompareMode] = useState<"hero" | "scroll">(
    fullPageScreenshotBase64 ? "scroll" : "hero"
  );

  const isScrollMode = compareMode === "scroll" && Boolean(fullPageScreenshotBase64);
  const virtualHeight = isScrollMode ? FULL_VIRTUAL_HEIGHT : HERO_VIRTUAL_HEIGHT;

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const updateScale = () => {
      const width = el.getBoundingClientRect().width;
      if (width > 0) {
        setScale(width / VIRTUAL_WIDTH);
      }
    };

    updateScale();

    const observer = new ResizeObserver(updateScale);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const iframeSrcDoc = useMemo(() => {
    return `<!DOCTYPE html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${VIRTUAL_WIDTH}, initial-scale=1.0" />
    <script src="https://cdn.tailwindcss.com"></script>
    <style>
      html, body {
        margin: 0;
        padding: 0;
        width: ${VIRTUAL_WIDTH}px;
        min-height: ${virtualHeight}px;
        overflow-x: hidden;
      }
    </style>
  </head>
  <body>
    ${redesignHtmlTailwind}
  </body>
</html>`;
  }, [redesignHtmlTailwind, virtualHeight]);

  const updatePositionFromClientX = useCallback((clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const rawPercent = ((clientX - rect.left) / rect.width) * 100;
    const clamped = Math.max(0, Math.min(100, rawPercent));
    setPosition(clamped);
  }, []);

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      setIsDragging(true);
      e.currentTarget.setPointerCapture(e.pointerId);
      updatePositionFromClientX(e.clientX);
    },
    [updatePositionFromClientX]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (!isDragging) return;
      updatePositionFromClientX(e.clientX);
    },
    [isDragging, updatePositionFromClientX]
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (isDragging) {
        setIsDragging(false);
        e.currentTarget.releasePointerCapture(e.pointerId);
      }
    },
    [isDragging]
  );

  const handleModeSwitch = (nextMode: "hero" | "scroll") => {
    setCompareMode(nextMode);
    if (scrollFrameRef.current) {
      scrollFrameRef.current.scrollTop = 0;
    }
  };

  const scaledHeightPx = Math.round(virtualHeight * scale);
  const activeOriginalSrc =
    isScrollMode && fullPageScreenshotBase64
      ? `data:image/jpeg;base64,${fullPageScreenshotBase64}`
      : `data:${originalScreenshotMimeType};base64,${originalScreenshotBase64}`;

  return (
    <div className="space-y-2.5">
      {/* Barra superior externa com rótulos + seletor Hero vs Página com Scroll */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/70 px-3.5 py-2">
        <span className="inline-flex items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-950 px-2.5 py-0.5 text-xs font-medium text-zinc-100">
          <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
          Antes · Original
        </span>

        <div className="flex flex-wrap items-center gap-2.5">
          {fullPageScreenshotBase64 && (
            <div className="inline-flex rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => handleModeSwitch("hero")}
                className={`rounded-md px-2.5 py-1 font-medium transition cursor-pointer ${
                  !isScrollMode
                    ? "bg-indigo-500 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Hero (1440×900)
              </button>
              <button
                type="button"
                onClick={() => handleModeSwitch("scroll")}
                className={`rounded-md px-2.5 py-1 font-medium transition cursor-pointer ${
                  isScrollMode
                    ? "bg-indigo-500 text-white"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                Página com Scroll
              </button>
            </div>
          )}

          <span className="font-mono text-[11px] text-zinc-400">
            Original {Math.round(position)}% · Redesign {Math.round(100 - position)}%
          </span>
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/35 bg-indigo-950/70 px-2.5 py-0.5 text-xs font-medium text-indigo-200">
          <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" />
          Depois · Redesign IA
        </span>
      </div>

      {isScrollMode && (
        <p className="text-center font-mono text-[11px] text-zinc-500">
          Role dentro da moldura para comparar Original e Redesign sincronizados · arraste o divisor central
        </p>
      )}

      {/* Wrapper externo com overflow-hidden: mantém o divisor fixo na área visível e recorta metade da bolinha em 0%/100% */}
      <div className="relative w-full overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl shadow-black/50">
        {/* Moldura rolável interna: fixa em 16:10 no modo Hero, ou rolável em 680px no modo Scroll */}
        <div
          ref={scrollFrameRef}
          className={`w-full ${isScrollMode ? "max-h-[680px] overflow-y-auto" : ""}`}
        >
          <div
            ref={containerRef}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => setIsDragging(false)}
            style={isScrollMode ? { height: `${scaledHeightPx}px` } : undefined}
            className={`relative w-full select-none ${
              isScrollMode ? "" : "aspect-[16/10] touch-none"
            }`}
          >
            {/* Camada base (Direita / Depois): Redesign IA em viewport virtual escalada */}
            <div className="absolute inset-0 overflow-hidden bg-white">
              <iframe
                title="Prévia do Redesign"
                sandbox="allow-scripts"
                srcDoc={iframeSrcDoc}
                style={{
                  width: `${VIRTUAL_WIDTH}px`,
                  height: `${virtualHeight}px`,
                  transform: `scale(${scale})`,
                  transformOrigin: "top left",
                }}
                className={`border-0 bg-white ${isDragging ? "pointer-events-none" : ""}`}
              />
            </div>

            {/* Camada superior recortada (Esquerda / Antes): Screenshot Original */}
            <div
              className="absolute inset-0 pointer-events-none"
              style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={activeOriginalSrc}
                alt="Captura original do site analisado"
                draggable={false}
                className="h-full w-full object-cover object-top"
              />
            </div>
          </div>
        </div>

        {/* Linha divisória e handle sempre centralizados verticalmente na área visível */}
        <div
          role="slider"
          tabIndex={0}
          aria-label="Comparador Antes e Depois"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(position)}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={() => setIsDragging(false)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") setPosition((p) => Math.max(0, p - 4));
            if (e.key === "ArrowRight") setPosition((p) => Math.min(100, p + 4));
          }}
          style={{ left: `${position}%` }}
          className="absolute top-0 bottom-0 z-30 -translate-x-1/2 cursor-ew-resize touch-none select-none focus:outline-none group"
        >
          <div className="h-full w-0.5 bg-white shadow-[0_0_10px_rgba(0,0,0,0.85)]" />
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-full border-2 border-white bg-indigo-600 text-white shadow-[0_0_0_1px_rgba(0,0,0,0.45),0_4px_16px_rgba(0,0,0,0.55)] transition group-hover:scale-110 group-hover:bg-indigo-500 group-focus-visible:ring-2 group-focus-visible:ring-indigo-300">
            <MoveHorizontal className="h-4 w-4" />
          </div>
        </div>
      </div>
    </div>
  );
}
