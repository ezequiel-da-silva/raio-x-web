"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Columns2,
  Info,
  Monitor,
  MoveHorizontal,
  SlidersHorizontal,
  Smartphone,
} from "lucide-react";
import { getTilesHeight, type CaptureTile } from "@/lib/capture/tiles";
import type { CaptureInfo } from "@/lib/scraper/browser";
import { CaptureImage } from "@/components/CaptureImage";
import { SimulationMenu } from "@/components/SimulationMenu";
import { VisionFilterDefs } from "@/components/VisionSimulator";
import {
  VISION_MATRICES,
  getVisionFilter,
  type VisionMode,
} from "@/utils/colorBlindness";

interface BeforeAfterSliderProps {
  originalScreenshotBase64: string;
  captureTiles?: CaptureTile[];
  mobileTiles?: CaptureTile[];
  originalScreenshotMimeType?: string;
  captureInfo?: CaptureInfo;
  surfaceColor?: string;
  redesignHtmlTailwind: string;
}

const VIRTUAL_WIDTH = 1440;
const HERO_VIRTUAL_HEIGHT = 900;
const MAX_VIRTUAL_HEIGHT = 20_000;
const MOBILE_WIDTH = 390;
const MOBILE_HERO_HEIGHT = 680;

function sanitizeCssColor(color?: string): string {
  if (!color) return "#08090A";
  const trimmed = color.trim();
  if (/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/.test(trimmed)) {
    return trimmed;
  }
  return "#08090A";
}

/**
 * Fixa unidades de viewport em relação a 900px. Sem isso, `min-h-screen` acompanharia a
 * altura do iframe e a altura medida nunca corresponderia ao conteúdo.
 */
function freezeViewportUnits(html: string): string {
  return html
    .replace(/\b(min-h|max-h|h)-(?:screen|dvh|svh|lvh)\b/g, `$1-[${HERO_VIRTUAL_HEIGHT}px]`)
    .replace(
      /-\[(\d+(?:\.\d+)?)(?:vh|dvh|svh|lvh)\]/g,
      (_, value: string) =>
        `-[${Math.round((Number(value) / 100) * HERO_VIRTUAL_HEIGHT)}px]`
    );
}

/**
 * O navegador não aplica filtros SVG da página sobre um iframe com sandbox, então o
 * redesign recebe a matriz por postMessage e aplica o filtro no próprio documento.
 */
const VISION_IFRAME_SCRIPT = `<script>
      window.addEventListener("message", function (event) {
        if (!event.data || event.data.type !== "raiox-vision" || !document.body) return;
        var previous = document.getElementById("raiox-vision-defs");
        if (previous) previous.remove();
        document.documentElement.style.filter = "";
        if (!event.data.matrix) return;
        var defs = document.createElement("div");
        defs.id = "raiox-vision-defs";
        defs.setAttribute("aria-hidden", "true");
        defs.style.cssText = "position:absolute;width:0;height:0;overflow:hidden";
        defs.innerHTML =
          '<svg width="0" height="0"><filter id="raiox-vision" x="0" y="0" width="100%" height="100%" color-interpolation-filters="linearRGB"><feColorMatrix type="matrix"/></filter></svg>';
        defs.querySelector("feColorMatrix").setAttribute("values", event.data.matrix);
        document.body.appendChild(defs);
        document.documentElement.style.filter = "url(#raiox-vision)";
      });
    </script>`;

const THUMB_ZONES = [
  { label: "Difícil", height: "25%", grow: 25, band: "bg-rose-500/15", text: "text-rose-200" },
  { label: "Médio", height: "30%", grow: 30, band: "bg-amber-400/15", text: "text-amber-200" },
  { label: "Fácil", height: "45%", grow: 45, band: "bg-emerald-500/15", text: "text-emerald-200" },
];

/** Zonas de alcance do polegar (uma mão), fixas sobre a área visível do celular. */
function ThumbZoneOverlay() {
  return (
    <div aria-hidden="true" className="pointer-events-none absolute inset-0 z-20">
      {THUMB_ZONES.map((zone) => (
        <div key={zone.label} style={{ height: zone.height }} className={`w-full ${zone.band}`} />
      ))}
    </div>
  );
}

/** Legenda ao lado do celular, para não cobrir a tela. `mb` desconta a borda da moldura. */
function ThumbZoneLegend() {
  return (
    <ul
      aria-label="Alcance do polegar, de cima para baixo"
      className="mb-[6px] flex h-[680px] w-6 shrink-0 flex-col gap-1 self-end"
    >
      {THUMB_ZONES.map((zone) => (
        <li
          key={zone.label}
          style={{ flexGrow: zone.grow }}
          className={`flex basis-0 items-center justify-center rounded-md text-xs font-medium [writing-mode:vertical-rl] ${zone.band} ${zone.text}`}
        >
          {zone.label}
        </li>
      ))}
    </ul>
  );
}

export function BeforeAfterSlider({
  originalScreenshotBase64,
  captureTiles = [],
  mobileTiles = [],
  originalScreenshotMimeType = "image/jpeg",
  captureInfo,
  surfaceColor,
  redesignHtmlTailwind,
}: BeforeAfterSliderProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const scrollFrameRef = useRef<HTMLDivElement>(null);
  const sideBySideRef = useRef<HTMLDivElement>(null);
  const mobileIframeRef = useRef<HTMLIFrameElement>(null);
  const desktopIframeRef = useRef<HTMLIFrameElement>(null);
  // Começa com uma tela e mantém a última altura até o iframe medir a nova, para a prévia
  // crescer a cada parte do redesign sem encolher antes
  const [measuredHeight, setMeasuredHeight] = useState(HERO_VIRTUAL_HEIGHT);
  const [position, setPosition] = useState(50);
  const [isDragging, setIsDragging] = useState(false);
  const [scale, setScale] = useState(1);
  const [sideBySideScale, setSideBySideScale] = useState(0.45);
  const [deviceView, setDeviceView] = useState<"desktop" | "mobile">("desktop");
  const [compareLayout, setCompareLayout] = useState<"curtain" | "side-by-side">("curtain");

  const [visionMode, setVisionMode] = useState<VisionMode>("normal");
  const [showThumbZone, setShowThumbZone] = useState(false);
  const visionFilter = getVisionFilter(visionMode);

  const sendVisionMode = useCallback(
    (iframe: HTMLIFrameElement | null) => {
      iframe?.contentWindow?.postMessage(
        {
          type: "raiox-vision",
          matrix: visionMode === "normal" ? null : VISION_MATRICES[visionMode],
        },
        "*"
      );
    },
    [visionMode]
  );

  // Troca de modo com o iframe já aberto; na montagem, o envio acontece no onLoad
  useEffect(() => {
    sendVisionMode(desktopIframeRef.current);
    sendVisionMode(mobileIframeRef.current);
  }, [sendVisionMode]);

  const isScrollMode = captureTiles.length > 0;
  const hasRealMobileScreenshot = mobileTiles.length > 0;
  const canToggleLayout =
    (deviceView === "desktop" && isScrollMode) ||
    (deviceView === "mobile" && (isScrollMode || hasRealMobileScreenshot));
  const isSideBySide = canToggleLayout && compareLayout === "side-by-side";
  const isDesktopSideBySide = deviceView === "desktop" && isSideBySide;
  const virtualHeight = isScrollMode ? measuredHeight : HERO_VIRTUAL_HEIGHT;
  const safeSurface = sanitizeCssColor(surfaceColor);

  const syncMobileScroll = useCallback(
    (el: HTMLDivElement | null) => {
      if (!el) return;
      const maxScroll = el.scrollHeight - el.clientHeight;
      const ratio = maxScroll > 0 ? Math.min(1, Math.max(0, el.scrollTop / maxScroll)) : 0;
      mobileIframeRef.current?.contentWindow?.postMessage(
        { type: "raiox-sync-scroll", ratio },
        "*"
      );
    },
    []
  );

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (
        !desktopIframeRef.current ||
        event.source !== desktopIframeRef.current.contentWindow ||
        event.data?.type !== "raiox-redesign-height"
      ) {
        return;
      }
      const height = Math.ceil(Number(event.data.height));
      if (!Number.isFinite(height) || height < 200) return;
      setMeasuredHeight(Math.min(MAX_VIRTUAL_HEIGHT, height));
    };
    window.addEventListener("message", handleMessage);
    return () => window.removeEventListener("message", handleMessage);
  }, []);

  useEffect(() => {
    if (deviceView !== "desktop" || isSideBySide) return;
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
  }, [deviceView, isSideBySide]);

  useEffect(() => {
    if (!isDesktopSideBySide) return;
    const el = sideBySideRef.current;
    if (!el) return;

    const updateSideScale = () => {
      const width = el.getBoundingClientRect().width;
      if (width > 0) {
        setSideBySideScale(width / VIRTUAL_WIDTH);
      }
    };

    updateSideScale();

    const observer = new ResizeObserver(updateSideScale);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isDesktopSideBySide]);

  const desktopIframeSrcDoc = useMemo(() => {
    return `<!DOCTYPE html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${VIRTUAL_WIDTH}, initial-scale=1.0" />
    <script src="https://cdn.tailwindcss.com"></script>
    ${VISION_IFRAME_SCRIPT}
    <style>
      html, body {
        margin: 0;
        padding: 0;
        background-color: ${safeSurface};
        width: ${VIRTUAL_WIDTH}px;
        ${isScrollMode ? "" : `min-height: ${HERO_VIRTUAL_HEIGHT}px;`}
        overflow-x: hidden;
      }
    </style>
    <script>
      document.addEventListener("DOMContentLoaded", function () {
        var timer;
        // Espera a altura assentar: antes de o Tailwind aplicar os estilos ela oscila
        var report = function () {
          clearTimeout(timer);
          timer = setTimeout(function () {
            parent.postMessage(
              { type: "raiox-redesign-height", height: document.body.offsetHeight },
              "*"
            );
          }, 150);
        };
        new ResizeObserver(report).observe(document.body);
        window.addEventListener("load", report);
      });
    </script>
  </head>
  <body>
    ${freezeViewportUnits(redesignHtmlTailwind)}
  </body>
</html>`;
  }, [redesignHtmlTailwind, safeSurface, isScrollMode]);

  const mobileIframeSrcDoc = useMemo(() => {
    return `<!DOCTYPE html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=${MOBILE_WIDTH}, initial-scale=1.0" />
    <script src="https://cdn.tailwindcss.com"></script>
    ${VISION_IFRAME_SCRIPT}
    <style>
      html, body {
        margin: 0;
        padding: 0;
        background-color: ${safeSurface};
        width: 100%;
        min-height: ${MOBILE_HERO_HEIGHT}px;
        overflow-x: hidden;
      }
    </style>
    <script>
      window.addEventListener("message", function (event) {
        if (!event.data || event.data.type !== "raiox-sync-scroll") return;
        var ratio = Number(event.data.ratio);
        if (!Number.isFinite(ratio)) return;
        var maxScroll = Math.max(
          0,
          document.documentElement.scrollHeight - window.innerHeight
        );
        window.scrollTo({ top: ratio * maxScroll, behavior: "instant" });
      });
    </script>
  </head>
  <body>
    ${redesignHtmlTailwind}
  </body>
</html>`;
  }, [redesignHtmlTailwind, safeSurface]);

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

  // A Cortina vai até o fim da mais longa: o original costuma ser mais alto que o redesign
  const scaledHeightPx = Math.round(
    Math.max(virtualHeight, getTilesHeight(captureTiles)) * scale
  );
  const originalSrc = `data:${originalScreenshotMimeType};base64,${originalScreenshotBase64}`;

  const isMobileFallback = deviceView === "mobile" && !hasRealMobileScreenshot;
  const leftBadgeLabel = isMobileFallback ? "Original (Desktop)" : "Antes · Original";
  const rightBadgeLabel = isMobileFallback ? "Redesign (Mobile)" : "Depois · Redesign IA";

  const mobileOriginal =
    hasRealMobileScreenshot || isScrollMode ? (
      <CaptureImage
        tiles={hasRealMobileScreenshot ? mobileTiles : captureTiles}
        tileWidth={hasRealMobileScreenshot ? MOBILE_WIDTH : VIRTUAL_WIDTH}
        alt={
          hasRealMobileScreenshot
            ? "Captura mobile original (390px) do site analisado"
            : "Captura original desktop (fallback para comparação mobile)"
        }
      />
    ) : (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={originalSrc}
        alt="Captura original desktop (fallback para comparação mobile)"
        draggable={false}
        className="block w-full h-auto"
      />
    );

  const renderSliderOverlay = (compact: boolean) => (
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
      <div
        className={`absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 flex items-center justify-center rounded-full border-2 border-white bg-indigo-600 text-white shadow-[0_0_0_1px_rgba(0,0,0,0.45),0_4px_16px_rgba(0,0,0,0.55)] transition group-hover:scale-110 group-hover:bg-indigo-500 group-focus-visible:ring-2 group-focus-visible:ring-indigo-300 ${
          compact ? "h-8 w-8" : "h-10 w-10"
        }`}
      >
        <MoveHorizontal className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
      </div>
    </div>
  );

  return (
    <div className="space-y-2.5">
      <VisionFilterDefs mode={visionMode} />
      {/* Barra superior externa com rótulos + seletor Desktop / Mobile + porcentagem */}
      <div
        className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border border-zinc-800 bg-zinc-900/70 ${
          deviceView === "mobile" ? "px-3 py-1.5" : "px-3.5 py-2"
        }`}
      >
        <div className="flex w-full items-center justify-between gap-2 md:contents">
          <span
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border border-zinc-700 bg-zinc-950 font-medium text-zinc-100 md:order-1 ${
              deviceView === "mobile" ? "px-2 py-0.5 text-xs" : "px-2.5 py-0.5 text-xs"
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-zinc-400" />
            <span className="min-[23.75rem]:hidden md:inline lg:hidden">{isMobileFallback ? "Original" : "Antes"}</span>
            <span className="hidden min-[23.75rem]:inline md:hidden lg:inline">{leftBadgeLabel}</span>
          </span>

          <span
            className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border border-indigo-500/35 bg-indigo-950/70 font-medium text-indigo-200 md:order-3 ${
              deviceView === "mobile" ? "px-2 py-0.5 text-xs" : "px-2.5 py-0.5 text-xs"
            }`}
          >
            <span className="h-1.5 w-1.5 rounded-full bg-indigo-400" />
            <span className="min-[23.75rem]:hidden md:inline lg:hidden">{isMobileFallback ? "Redesign" : "Depois"}</span>
            <span className="hidden min-[23.75rem]:inline md:hidden lg:inline">{rightBadgeLabel}</span>
          </span>
        </div>

        <div className="flex w-full flex-wrap items-center justify-between gap-2 md:order-2 md:w-auto md:justify-center">
          <div
            role="group"
            aria-label="Alternar visualização Desktop ou Mobile"
            className="inline-flex shrink-0 rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => setDeviceView("desktop")}
              className={`min-h-10 md:min-h-0 inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition cursor-pointer ${
                deviceView === "desktop"
                  ? "bg-indigo-500 text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Monitor className="h-3 w-3" />
              Desktop
            </button>
            <button
              type="button"
              onClick={() => setDeviceView("mobile")}
              className={`min-h-10 md:min-h-0 inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium transition cursor-pointer ${
                deviceView === "mobile"
                  ? "bg-indigo-500 text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              <Smartphone className="h-3 w-3" />
              Mobile
            </button>
          </div>

          {canToggleLayout && (
            <div
              role="group"
              aria-label="Alternar modo Cortina ou Lado a Lado"
              className="inline-flex shrink-0 rounded-lg border border-zinc-800 bg-zinc-950 p-0.5 text-xs"
            >
              <button
                type="button"
                onClick={() => setCompareLayout("curtain")}
                className={`min-h-10 md:min-h-0 inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition cursor-pointer ${
                  compareLayout === "curtain"
                    ? "bg-zinc-800 text-zinc-100"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <SlidersHorizontal className="h-3 w-3" />
                Cortina
              </button>
              <button
                type="button"
                onClick={() => setCompareLayout("side-by-side")}
                className={`min-h-10 md:min-h-0 inline-flex items-center gap-1 rounded-md px-2 py-1 font-medium transition cursor-pointer ${
                  compareLayout === "side-by-side"
                    ? "bg-zinc-800 text-zinc-100"
                    : "text-zinc-400 hover:text-zinc-200"
                }`}
              >
                <Columns2 className="h-3 w-3" />
                Lado a Lado
              </button>
            </div>
          )}

          <SimulationMenu
            visionMode={visionMode}
            onVisionModeChange={setVisionMode}
            thumbZone={
              deviceView === "mobile"
                ? { isOn: showThumbZone, onChange: setShowThumbZone }
                : undefined
            }
          />

          {!isSideBySide && (
            <span className="hidden shrink-0 font-mono text-xs text-zinc-400 lg:inline">
              Original {Math.round(position)}% · Redesign {Math.round(100 - position)}%
            </span>
          )}
        </div>
      </div>

      {captureInfo?.isPartialCapture && (
        <div className="flex items-center justify-center gap-1.5 rounded-lg border border-amber-500/25 bg-amber-950/20 px-3 py-1.5 text-xs text-amber-200/90">
          <Info className="h-3.5 w-3.5 shrink-0 text-amber-400" />
          <span>
            Captura parcial (~{captureInfo.capturedPct}% da página ·{" "}
            {captureInfo.capturedHeight.toLocaleString("pt-BR")}px de{" "}
            {captureInfo.totalHeight.toLocaleString("pt-BR")}px)
          </span>
        </div>
      )}

      {deviceView === "mobile" && captureInfo?.mobileCapturedPct !== undefined && (
        <p className="text-center text-xs text-amber-200/90">
          Captura Mobile parcial (~{captureInfo.mobileCapturedPct}% da página)
        </p>
      )}

      {deviceView === "desktop" && isScrollMode && (
        <p className="text-center font-mono text-xs text-zinc-400">
          {isSideBySide
            ? "Modo Lado a Lado · role Original e Redesign independentemente para inspecionar cada seção"
            : "Role dentro da moldura para comparar Página Completa (Original vs. Redesign) · arraste o divisor central"}
        </p>
      )}

      {deviceView === "mobile" ? (
        isSideBySide ? (
          /* Modo Lado a Lado Mobile (390px): dois smartphones com scroll independente */
          <div className="rounded-2xl border border-zinc-800 bg-zinc-950/70 py-6 px-2 sm:px-4">
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 justify-items-center">
              <div className="flex w-full justify-center gap-2">
                <div className="w-full min-w-0 max-w-[390px] overflow-hidden rounded-[2.25rem] border-[6px] border-zinc-800 bg-zinc-950 shadow-2xl shadow-black/60 ring-1 ring-zinc-700/60">
                  <div className="flex items-center justify-between bg-zinc-900 px-5 py-2 text-xs font-mono text-zinc-400 border-b border-zinc-800">
                    <span>{leftBadgeLabel}</span>
                    <span>390px</span>
                  </div>
                  <div className="relative">
                    <div
                      style={{ filter: visionFilter }}
                      className="h-[680px] w-full overflow-y-auto overflow-x-hidden"
                    >
                      {mobileOriginal}
                    </div>
                    {showThumbZone && <ThumbZoneOverlay />}
                  </div>
                </div>
                {showThumbZone && <ThumbZoneLegend />}
              </div>

              <div className="flex w-full justify-center gap-2">
                <div className="w-full min-w-0 max-w-[390px] overflow-hidden rounded-[2.25rem] border-[6px] border-indigo-500/40 bg-zinc-950 shadow-2xl shadow-black/60 ring-1 ring-indigo-500/30">
                  <div className="flex items-center justify-between bg-indigo-950/50 px-5 py-2 text-xs font-mono text-indigo-200 border-b border-indigo-500/20">
                    <span>{rightBadgeLabel}</span>
                    <span>390px</span>
                  </div>
                  <div className="relative">
                    <div
                      style={{ backgroundColor: safeSurface }}
                      className="h-[680px] w-full overflow-hidden"
                    >
                      <iframe
                        ref={mobileIframeRef}
                        title="Prévia Mobile Lado a Lado do Redesign (390px)"
                        sandbox="allow-scripts"
                      onLoad={(e) => sendVisionMode(e.currentTarget)}
                        srcDoc={mobileIframeSrcDoc}
                        style={{ backgroundColor: safeSurface }}
                        className="block h-full w-full border-0"
                      />
                    </div>
                    {showThumbZone && <ThumbZoneOverlay />}
                  </div>
                </div>
                {showThumbZone && <ThumbZoneLegend />}
              </div>
            </div>
            <p className="mt-4 text-center font-mono text-xs text-zinc-400">
              Modo Lado a Lado Mobile (390px) · role Original e Redesign independentemente
            </p>
          </div>
        ) : (
          /* Moldura Smartphone 390px centralizada com Cortina + scroll proporcional sincronizado */
          <div className="flex flex-col items-center justify-center rounded-2xl border border-zinc-800 bg-zinc-950/70 py-6 px-2 sm:px-4">
            <div className="flex w-full justify-center gap-2">
              <div className="w-full min-w-0 max-w-[390px] overflow-hidden rounded-[2.25rem] border-[6px] border-zinc-800 bg-zinc-950 shadow-2xl shadow-black/60 ring-1 ring-zinc-700/60">
                {/* Barra superior estilo smartphone */}
                <div className="flex items-center justify-between bg-zinc-900 px-5 py-2 text-xs font-mono text-zinc-400 border-b border-zinc-800">
                  <span>9:41</span>
                  <span className="h-3.5 w-16 rounded-full bg-zinc-950 border border-zinc-800" />
                  <span>390px</span>
                </div>

                {/* Área visível do smartphone com scroll proporcional sincronizado */}
                <div
                  ref={containerRef}
                  onPointerDown={handlePointerDown}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  onPointerCancel={() => setIsDragging(false)}
                  className="relative h-[680px] w-full overflow-hidden select-none"
                >
                  {/* Camada base (Direita / Depois): Redesign IA 390px sincronizado proporcionalmente */}
                  <div
                    style={{ backgroundColor: safeSurface }}
                    className="absolute inset-0 overflow-hidden pointer-events-none"
                  >
                    <iframe
                      ref={mobileIframeRef}
                      title="Prévia Mobile do Redesign (390px)"
                      sandbox="allow-scripts"
                      onLoad={(e) => {
                        sendVisionMode(e.currentTarget);
                        syncMobileScroll(scrollFrameRef.current);
                      }}
                      srcDoc={mobileIframeSrcDoc}
                      style={{ backgroundColor: safeSurface }}
                      className="block h-full w-full border-0"
                    />
                  </div>

                  {/* Camada superior rolável (Esquerda / Antes): captura real em altura natural + driver de scroll */}
                  <div
                    ref={scrollFrameRef}
                    onScroll={(e) => syncMobileScroll(e.currentTarget)}
                    style={{ filter: visionFilter }}
                    className="absolute inset-0 z-10 overflow-y-auto overflow-x-hidden"
                  >
                    <div
                      className="w-full pointer-events-none"
                      style={{ clipPath: `inset(0 ${100 - position}% 0 0)` }}
                    >
                      {mobileOriginal}
                    </div>
                  </div>

                  {showThumbZone && <ThumbZoneOverlay />}
                  {renderSliderOverlay(true)}
                </div>
              </div>
              {showThumbZone && <ThumbZoneLegend />}
            </div>
            <p className="mt-3 text-center font-mono text-xs text-zinc-400">
              {hasRealMobileScreenshot
                ? "Comparando captura Mobile real (390px) vs. Redesign Mobile · scroll proporcional sincronizado"
                : "Sem captura mobile nativa nesta análise · exibindo Original (Desktop) vs. Redesign (Mobile)"}
            </p>
          </div>
        )
      ) : isDesktopSideBySide ? (
        /* Modo Lado a Lado Desktop (scroll independente para Original e Redesign) */
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-xl shadow-black/40">
            <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900/80 px-3.5 py-2 text-xs font-medium text-zinc-300">
              <span>Original (Captura Real)</span>
              <span className="font-mono text-xs text-zinc-400">1440px</span>
            </div>
            <div
              style={{ filter: visionFilter }}
              className="max-h-[680px] w-full overflow-y-auto overflow-x-hidden"
            >
              <CaptureImage
                tiles={captureTiles}
                tileWidth={VIRTUAL_WIDTH}
                alt="Captura original completa do site analisado"
              />
            </div>
          </div>

          <div className="overflow-hidden rounded-2xl border border-indigo-500/30 bg-zinc-950 shadow-xl shadow-black/40">
            <div className="flex items-center justify-between border-b border-zinc-800 bg-indigo-950/40 px-3.5 py-2 text-xs font-medium text-indigo-200">
              <span>Redesign IA (HTML/Tailwind)</span>
              <span className="font-mono text-xs text-indigo-300/70">1440px</span>
            </div>
            <div
              ref={sideBySideRef}
              className="max-h-[680px] w-full overflow-y-auto overflow-x-hidden"
            >
              <div
                style={{
                  height: `${Math.max(480, Math.round(virtualHeight * sideBySideScale))}px`,
                  backgroundColor: safeSurface,
                }}
                className="relative w-full overflow-hidden"
              >
                <iframe
                  ref={desktopIframeRef}
                  title="Prévia Lado a Lado do Redesign"
                  sandbox="allow-scripts"
                  onLoad={(e) => sendVisionMode(e.currentTarget)}
                  srcDoc={desktopIframeSrcDoc}
                  style={{
                    width: `${VIRTUAL_WIDTH}px`,
                    height: `${virtualHeight}px`,
                    transform: `scale(${sideBySideScale})`,
                    transformOrigin: "top left",
                    backgroundColor: safeSurface,
                  }}
                  className="border-0"
                />
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Wrapper externo Desktop com overflow-hidden: mantém o divisor fixo na área visível */
        <div className="relative w-full overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-950 shadow-2xl shadow-black/50">
          {/* Moldura rolável interna: fixa em 16:10 no modo Hero, ou rolável em 680px no modo Completo */}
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
              <div
                style={{ backgroundColor: safeSurface }}
                className="absolute inset-0 overflow-hidden"
              >
                <iframe
                  ref={desktopIframeRef}
                  title="Prévia do Redesign"
                  sandbox="allow-scripts"
                  onLoad={(e) => sendVisionMode(e.currentTarget)}
                  srcDoc={desktopIframeSrcDoc}
                  style={{
                    width: `${VIRTUAL_WIDTH}px`,
                    height: `${virtualHeight}px`,
                    transform: `scale(${scale})`,
                    transformOrigin: "top left",
                    backgroundColor: safeSurface,
                  }}
                  className={`border-0 ${isDragging ? "pointer-events-none" : ""}`}
                />
              </div>

              {/* Camada superior recortada (Esquerda / Antes): Screenshot Original */}
              <div
                className="absolute inset-0 pointer-events-none"
                style={{
                  clipPath: `inset(0 ${100 - position}% 0 0)`,
                  filter: visionFilter,
                }}
              >
                {isScrollMode ? (
                  <CaptureImage
                    tiles={captureTiles}
                    tileWidth={VIRTUAL_WIDTH}
                    alt="Captura original do site analisado"
                  />
                ) : (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={originalSrc}
                    alt="Captura original do site analisado"
                    draggable={false}
                    className="h-full w-full object-cover object-top"
                  />
                )}
              </div>
            </div>
          </div>

          {renderSliderOverlay(false)}
        </div>
      )}
    </div>
  );
}
