"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Hand, SlidersVertical } from "lucide-react";
import { VisionModeSelect } from "@/components/VisionSimulator";
import type { VisionMode } from "@/utils/colorBlindness";

interface SimulationMenuProps {
  visionMode: VisionMode;
  onVisionModeChange: (mode: VisionMode) => void;
  /** Ausente quando a visão atual não é a de celular. */
  thumbZone?: { isOn: boolean; onChange: (isOn: boolean) => void };
}

/** Botão "Simular", com a Thumb Zone e o daltonismo. */
export function SimulationMenu({
  visionMode,
  onVisionModeChange,
  thumbZone,
}: SimulationMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const activeCount = (visionMode === "normal" ? 0 : 1) + (thumbZone?.isOn ? 1 : 0);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setIsOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setIsOpen(false);
      buttonRef.current?.focus();
    };
    // O clique dentro da prévia (iframe) não chega a este documento, mas tira o foco dele
    const handleBlur = () => {
      if (document.activeElement?.tagName === "IFRAME") setIsOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("blur", handleBlur);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("blur", handleBlur);
    };
  }, [isOpen]);

  return (
    <div ref={rootRef} className="relative ml-auto shrink-0 md:ml-0">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={isOpen}
        aria-controls={panelId}
        onClick={() => setIsOpen((open) => !open)}
        className={`min-h-10 md:min-h-0 inline-flex items-center gap-1 rounded-lg border bg-zinc-950 px-2.5 py-1 text-xs font-medium transition cursor-pointer ${
          activeCount > 0
            ? "border-indigo-500 text-indigo-200"
            : "border-zinc-800 text-zinc-400 hover:text-zinc-200"
        }`}
      >
        <SlidersVertical aria-hidden="true" className="h-3 w-3" />
        Simular
        {activeCount > 0 && (
          <span className="rounded-full bg-indigo-500 px-1.5 text-white">
            {activeCount}
            <span className="sr-only"> {activeCount === 1 ? "ativa" : "ativas"}</span>
          </span>
        )}
        <ChevronDown
          aria-hidden="true"
          className={`h-3 w-3 transition-transform ${isOpen ? "rotate-180" : ""}`}
        />
      </button>

      <div
        id={panelId}
        hidden={!isOpen}
        role="group"
        aria-label="Simulações"
        className="absolute right-0 top-full z-40 mt-1.5 w-60 space-y-3 rounded-xl border border-zinc-700 bg-zinc-900 p-3 shadow-xl shadow-black/50"
      >
        {thumbZone && (
          <div className="space-y-1.5">
            <button
              type="button"
              aria-pressed={thumbZone.isOn}
              onClick={() => thumbZone.onChange(!thumbZone.isOn)}
              className={`min-h-10 md:min-h-0 flex w-full items-center gap-1.5 rounded-lg border bg-zinc-950 px-2 py-1.5 text-xs font-medium transition cursor-pointer ${
                thumbZone.isOn
                  ? "border-indigo-500 text-indigo-200"
                  : "border-zinc-800 text-zinc-300 hover:text-zinc-100"
              }`}
            >
              <Hand aria-hidden="true" className="h-3 w-3" />
              Thumb Zone
              <span className="ml-auto">{thumbZone.isOn ? "Ligada" : "Desligada"}</span>
            </button>
            <p className="text-xs text-zinc-400">Alcance do polegar com uma mão.</p>
          </div>
        )}
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-zinc-300">Daltonismo</p>
          <VisionModeSelect mode={visionMode} onChange={onVisionModeChange} />
        </div>
      </div>
    </div>
  );
}
