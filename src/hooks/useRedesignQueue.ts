import { useCallback, useEffect, useRef, useState } from "react";
import type { AnalysisResult } from "@/lib/ai/schema";
import { cropCapture } from "@/lib/redesign/crop";
import {
  applyRedesignPart,
  buildPartRequest,
  getPartLabel,
  getRedesignParts,
  isPartReady,
  type RedesignSource,
} from "@/lib/redesign/parts";

const DEFAULT_WAIT_MS = 60_000;
const MIN_WAIT_MS = 5_000;
const MAX_WAIT_MS = 120_000;
const MAX_CONSECUTIVE_WAITS = 3;
const MAX_ATTEMPTS = 2;
const RETRY_DELAY_MS = 2_000;
// Um pouco acima do limite de 60s da rota, para uma conexão perdida não travar a fila
const REQUEST_TIMEOUT_MS = 70_000;

export type RedesignQueueStatus =
  | { kind: "idle" }
  | { kind: "generating"; partNumber: number; total: number; label: string }
  | {
      kind: "waiting";
      partNumber: number;
      total: number;
      label: string;
      waitSeconds: number;
      secondsLeft: number;
    }
  | { kind: "stopped"; reason: string }
  | { kind: "done"; total: number };

export interface RedesignJob {
  result: AnalysisResult;
  source: RedesignSource;
  /** Chamado a cada parte pronta; a próxima só é pedida depois que ele termina. */
  onPartReady: (result: AnalysisResult) => Promise<void>;
}

type PartOutcome =
  | { ok: true; html: string }
  | { ok: false; code: string; retryAfterMs?: number };

const FAILURE_REASONS: Record<string, string> = {
  RATE_LIMIT:
    "O limite por minuto do Gemini continua atingido. Aguarde alguns minutos antes de continuar.",
  DAILY_LIMIT:
    "O limite diário gratuito do Gemini foi atingido. Você pode continuar pelo Histórico quando ele for renovado.",
  TIMEOUT: "O Gemini não respondeu a tempo.",
  OVERLOADED: "O Gemini está com alta demanda no momento.",
  UNAVAILABLE: "A geração com IA está indisponível no momento. Tente novamente mais tarde.",
  NETWORK: "Não foi possível falar com o servidor. Verifique sua conexão.",
};
const DEFAULT_FAILURE_REASON = "O Gemini não conseguiu gerar esta parte.";
// Repetir na hora não muda o resultado
const FATAL_CODES = new Set(["DAILY_LIMIT", "UNAVAILABLE", "INVALID_REQUEST"]);

/** Espera sem lançar erro: quem chama confere `signal.aborted` em seguida. */
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) return resolve();
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish);
  });
}

async function requestPart(
  result: AnalysisResult,
  partIndex: number,
  source: RedesignSource,
  signal: AbortSignal
): Promise<PartOutcome> {
  const { request, bands } = buildPartRequest(result, partIndex, source);
  const crop = await cropCapture(source.fullPageScreenshot, bands);
  if (signal.aborted) return { ok: false, code: "ABORTED" };

  const controller = new AbortController();
  const abort = () => controller.abort();
  signal.addEventListener("abort", abort);
  const timer = setTimeout(abort, REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch("/api/redesign-part", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...request, crop: crop ?? undefined }),
      signal: controller.signal,
    });
    // Erros da plataforma (ex.: 504 da Vercel) não vêm em JSON
    const data = (await response.json().catch(() => null)) as {
      html?: string;
      code?: string;
      retryAfterMs?: number;
    } | null;

    if (response.ok && data?.html?.trim()) return { ok: true, html: data.html };
    return {
      ok: false,
      code: data?.code ?? (response.status === 504 ? "TIMEOUT" : "FAILED"),
      retryAfterMs: data?.retryAfterMs,
    };
  } catch (err) {
    if (!signal.aborted) console.error("[Redesign] Falha ao pedir a parte", err);
    return { ok: false, code: controller.signal.aborted ? "TIMEOUT" : "NETWORK" };
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", abort);
  }
}

/** Gera as partes pendentes do Redesign, uma por vez e em ordem. */
export function useRedesignQueue() {
  const [status, setStatus] = useState<RedesignQueueStatus>({ kind: "idle" });
  const controllerRef = useRef<AbortController | null>(null);

  const cancel = useCallback((): boolean => {
    const wasRunning = controllerRef.current !== null;
    controllerRef.current?.abort();
    controllerRef.current = null;
    return wasRunning;
  }, []);

  /** Interrompe a fila e explica o motivo; sem fila em andamento, não faz nada. */
  const stop = useCallback(
    (reason: string) => {
      if (cancel()) setStatus({ kind: "stopped", reason });
    },
    [cancel]
  );

  /** Interrompe a fila e limpa o andamento, ao trocar de análise. */
  const reset = useCallback(() => {
    cancel();
    setStatus({ kind: "idle" });
  }, [cancel]);

  const start = useCallback(
    async ({ result: initialResult, source, onPartReady }: RedesignJob) => {
      cancel();
      const controller = new AbortController();
      controllerRef.current = controller;
      const { signal } = controller;

      const finish = (finalStatus: RedesignQueueStatus) => {
        controllerRef.current = null;
        setStatus(finalStatus);
      };

      let result = initialResult;
      let waits = 0;
      let attempts = 0;

      while (true) {
        const parts = getRedesignParts(result);
        const partIndex = parts.findIndex((part) => !isPartReady(part));
        const total = parts.length;
        if (partIndex === -1) return finish({ kind: "done", total });

        const current = {
          partNumber: partIndex + 1,
          total,
          label: getPartLabel(result.wireframe_blocks, parts[partIndex]),
        };
        setStatus({ kind: "generating", ...current });

        const outcome = await requestPart(result, partIndex, source, signal);
        if (signal.aborted) return;

        if (outcome.ok) {
          waits = 0;
          attempts = 0;
          result = applyRedesignPart(result, partIndex, outcome.html, source);
          await onPartReady(result);
          if (signal.aborted) return;
          continue;
        }

        const reason = FAILURE_REASONS[outcome.code] ?? DEFAULT_FAILURE_REASON;

        if (outcome.code === "RATE_LIMIT") {
          if (waits >= MAX_CONSECUTIVE_WAITS) return finish({ kind: "stopped", reason });
          waits += 1;
          const waitMs = Math.min(
            MAX_WAIT_MS,
            Math.max(MIN_WAIT_MS, outcome.retryAfterMs ?? DEFAULT_WAIT_MS)
          );
          const waitSeconds = Math.ceil(waitMs / 1000);
          // Conta pelo relógio: abas em segundo plano atrasam os temporizadores
          const resumeAt = Date.now() + waitSeconds * 1000;
          for (let left = waitSeconds; left > 0; ) {
            setStatus({ kind: "waiting", ...current, waitSeconds, secondsLeft: left });
            await sleep(Math.min(1000, resumeAt - Date.now()), signal);
            if (signal.aborted) return;
            left = Math.ceil((resumeAt - Date.now()) / 1000);
          }
          continue;
        }

        attempts += 1;
        if (attempts >= MAX_ATTEMPTS || FATAL_CODES.has(outcome.code)) {
          return finish({ kind: "stopped", reason });
        }
        await sleep(RETRY_DELAY_MS, signal);
        if (signal.aborted) return;
      }
    },
    [cancel]
  );

  useEffect(() => () => controllerRef.current?.abort(), []);

  return { status, start, stop, reset };
}
