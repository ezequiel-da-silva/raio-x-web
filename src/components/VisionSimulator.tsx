"use client";

import { Eye } from "lucide-react";
import {
  VISION_MATRICES,
  VISION_MODES,
  getVisionFilterId,
  type VisionMode,
} from "@/utils/colorBlindness";

/** Definição do filtro ativo. Não usa `display: none`, que invalida filtros SVG em alguns navegadores. */
export function VisionFilterDefs({ mode }: { mode: VisionMode }) {
  if (mode === "normal") return null;

  return (
    <svg aria-hidden="true" focusable="false" width="0" height="0" className="absolute">
      <filter
        id={getVisionFilterId(mode)}
        x="0"
        y="0"
        width="100%"
        height="100%"
        colorInterpolationFilters="linearRGB"
      >
        <feColorMatrix type="matrix" values={VISION_MATRICES[mode]} />
      </filter>
    </svg>
  );
}

interface VisionModeSelectProps {
  mode: VisionMode;
  onChange: (mode: VisionMode) => void;
}

export function VisionModeSelect({ mode, onChange }: VisionModeSelectProps) {
  const isActive = mode !== "normal";

  return (
    <label
      title="Simular daltonismo"
      className={`inline-flex min-h-10 md:min-h-0 shrink-0 items-center gap-1.5 rounded-lg border bg-zinc-950 px-2 py-1 text-xs font-medium transition focus-within:ring-2 focus-within:ring-indigo-500/60 ${
        isActive
          ? "border-indigo-500 text-indigo-200"
          : "border-zinc-800 text-zinc-400 hover:text-zinc-200"
      }`}
    >
      <Eye aria-hidden="true" className="h-3 w-3 shrink-0" />
      <select
        aria-label="Simulador de visão e daltonismo"
        value={mode}
        onChange={(e) => onChange(e.target.value as VisionMode)}
        className="min-h-10 md:min-h-0 cursor-pointer bg-zinc-950 focus:outline-none"
      >
        {VISION_MODES.map(({ value, label }) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
    </label>
  );
}
