import type { ActionItem } from "@/lib/ai/schema";

/** Análises antigas guardam a ação como texto simples. */
export type StoredAction = string | ActionItem;

export function getActionText(action: StoredAction): string {
  return typeof action === "string" ? action : action.text;
}

/** Índice do bloco citado pela ação, ou null quando ela não aponta para um bloco existente. */
export function getActionSectionIndex(
  action: StoredAction,
  blockCount: number
): number | null {
  if (typeof action === "string" || action.section_index === undefined) return null;
  return action.section_index < blockCount ? action.section_index : null;
}
