"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { MoveHorizontal } from "lucide-react";

interface BeforeAfterSliderProps {
  originalScreenshotBase64: string;
  originalScreenshotMimeType?: string;
  redesignHtmlTailwind: string;
}

const VIRTUAL_WIDTH = 1440;
const VIRTUAL_HEIGHT = 900;

export function BeforeAfterSlider({
  originalScreenshotBase64,
  originalScreenshotMimeType = "image/jpeg",
  redesignHtmlTailwind,
}: BeforeAfterSliderProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState(50);
  const [isDragging, setIsDragging] = useState(false);
  const [scale, setScale] = useState(1);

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
        min-height: ${VIRTUAL_HEIGHT}px;
        overflow-x: hidden;
      }
    </style>
  </head>
  <body>
    ${redesignHtmlTailwind}
  </body>
</html>`;
  }, [redesignHtmlTailwind]);

  const updatePositionFromClientX = useCallback((clientX: number) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0) return;
    const rawPercent = ((clientX - rect.left) / rect.width) * 100;
    const clamped = Math.max(2, Math.min(98, rawPercent));
    setPosition(clamped);
  }, []);

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between text-xs text-zinc-400">
        <span>
          Arraste o divisor central para comparar Original vs. Redesign IA (escala 1:1 de 1440×900)
        </span>
        <span className="font-mono text-zinc-300">
          Original {Math.round(position)}% / Redesign {Math.round(100 - position)}%
        </span>
      </div>

      <div
        ref={containerRef}
        onPointerDown={(e) => {
          setIsDragging(true);
          e.currentTarget.setPointerCapture(e.pointerId);
          updatePositionFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (!isDragging) return;
          updatePositionFromClientX(e.clientX);
        }}
        onPointerUp={(e) => {
          if (isDragging) {
            setIsDragging(false);
            e.currentTarget.releasePointerCapture(e.pointerId);
          }
        }}
        onPointerCancel={() => setIsDragging(false)}
        className="relative w-full aspect-[16/10] overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 select-none touch-none shadow-2xl shadow-black/50"
      >
        {/* Camada base (Direita / Depois): Redesign IA em viewport virtual 1440x900 escalada */}
        <div className="absolute inset-0 overflow-hidden bg-white">
          <iframe
            title="Prévia do Redesign do Hero"
            sandbox="allow-scripts"
            srcDoc={iframeSrcDoc}
            style={{
              width: `${VIRTUAL_WIDTH}px`,
              height: `${VIRTUAL_HEIGHT}px`,
              transform: `scale(${scale})`,
              transformOrigin: "top left",
            }}
            className={`border-0 bg-white ${isDragging ? "pointer-events-none" : ""}`}
          />
        </div>

        {/* Camada superior recortada (Esquerda / Antes): Screenshot Original 1440x900 */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            src={`data:${originalScreenshotMimeType};base64,${originalScreenshotBase64}`}
            alt="Captura original Above the Fold do site analisado"
            draggable={false}
            className="h-full w-full object-cover object-top"
          />
        </div>

        {/* Badges de identificação */}
        <div className="pointer-events-none absolute left-3 top-3 z-20 rounded-full border border-white/15 bg-zinc-950/80 px-3 py-1 text-xs font-medium text-zinc-100 backdrop-blur-md">
          Antes · Original
        </div>
        <div className="pointer-events-none absolute right-3 top-3 z-20 rounded-full border border-indigo-400/30 bg-indigo-950/85 px-3 py-1 text-xs font-medium text-indigo-200 backdrop-blur-md">
          Depois · Redesign IA
        </div>

        {/* Linha divisória e handle arrastável */}
        <div
          role="slider"
          tabIndex={0}
          aria-label="Comparador Antes e Depois"
          aria-valuemin={2}
          aria-valuemax={98}
          aria-valuenow={Math.round(position)}
          onKeyDown={(e) => {
            if (e.key === "ArrowLeft") setPosition((p) => Math.max(2, p - 4));
            if (e.key === "ArrowRight") setPosition((p) => Math.min(98, p + 4));
          }}
          style={{ left: `${position}%` }}
          className="absolute top-0 bottom-0 z-30 -translate-x-1/2 cursor-ew-resize focus:outline-none group"
        >
          <div className="h-full w-0.5 bg-white shadow-[0_0_12px_rgba(0,0,0,0.85)]" />
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex h-10 w-10 items-center justify-center rounded-full border border-white/30 bg-zinc-950/90 text-white shadow-xl backdrop-blur-md transition group-hover:scale-110 group-focus-visible:ring-2 group-focus-visible:ring-indigo-400">
            <MoveHorizontal className="h-4 w-4" />
          </div>
        </div>
      </div>
    </div>
  );
}
