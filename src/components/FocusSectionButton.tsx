import { LocateFixed } from "lucide-react";

interface FocusSectionButtonProps {
  onClick: () => void;
  className?: string;
}

/** Abre o Wireframe na seção correspondente. */
export function FocusSectionButton({ onClick, className = "" }: FocusSectionButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-h-10 md:min-h-0 inline-flex shrink-0 items-center gap-1 rounded-md border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-xs font-medium text-indigo-300 transition hover:bg-indigo-500/20 hover:text-indigo-200 cursor-pointer ${className}`}
    >
      <LocateFixed className="h-3 w-3" />
      Ver na página
    </button>
  );
}
