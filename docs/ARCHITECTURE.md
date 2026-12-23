# Arquitetura — Raio-X Web

Stack: Next.js 16.5.3 (App Router, Turbopack, `cacheComponents: true`), React 19, Tailwind CSS v4, Playwright (Chromium headless), `@google/genai` e Zod v4.

## 1. Fluxo SSE (`/api/analyze`)

O endpoint `POST /api/analyze` (`src/app/api/analyze/route.ts`) recebe `{ url, mode: "fold" | "full", reuseScrape? }` e transmite eventos SSE em ordem:

1. `status`: progresso granular do scraping (overlays, faixas Desktop, visão Mobile, DOM) e da IA (incluindo fallback de modelo).
2. `screenshot`: `screenshot`, `fullPageScreenshot`, `mobileScreenshot`, `assets` (`PageAssets`), `captureInfo` (`CaptureInfo`), `accessibility?` (`AccessibilityReport`), `title`, `finalUrl`, `warning?`.
3. `deterministic`: resultado local (`src/lib/analyzer/deterministic.ts`) — cores dominantes, fontes, `fontSizes` e `borderRadii`.
4. `ai_analysis_complete` (apenas modo `full`): libera imediatamente **DNA Visual**, **Wireframe** e **Auditoria UX** após a Chamada 1 (`analyzeStructuralWithGemini`).
5. `ai_complete`: resultado consolidado final com `redesign_hero.html_tailwind` e `modelUsed`.
6. `error`: erro classificado (`INVALID_URL`, `TIMEOUT`, `AI_OVERLOADED`, `AI_RATE_LIMIT`, etc.). No modo `full`, falha na Chamada 2 emite `partialAnalysis: true` preservando as 3 abas já concluídas; `message` traz só o motivo, e a UI orienta a gerar apenas o Redesign.

## 2. Pipeline de Scraping e IA

- **Scraping (`src/lib/scraper/browser.ts`)**:
  - Valida URL contra SSRF (`normalizeTargetUrl`), faz 1 retry automático (~1s) em falhas transitórias de DNS/rede (`ERR_NAME_NOT_RESOLVED`, `ERR_CONNECTION_*`, `ERR_TIMED_OUT`).
  - Captura Desktop (`1440×900` no modo `fold`; até `6000px` + até 5 faixas `1440×1200` + Mobile `390×844` até `3000px` no modo `full`).
  - Extrai `assets: PageAssets` (`logoUrl`, seções reais do DOM com `topPct`/`heightPct` e até 4 imagens relevantes por seção) e `captureInfo: CaptureInfo` (`isPartialCapture`, `capturedPct`).
- **Auditoria WCAG (determinística, sem IA)**:
  - `src/lib/scraper/accessibility.ts` coleta dados brutos no layout Desktop via `page.evaluate`, antes da troca para o viewport Mobile. Se falhar, a análise segue sem `accessibility`.
  - `src/lib/analyzer/accessibility.ts` aplica as regras (contraste, `alt`, nome acessível, headings, alvos < 36px), sugere CSS, agrupa repetições, calcula o score e lista até 40 itens.
  - Textos sobre imagem, gradiente ou com opacidade não são avaliados e entram em `contrast_skipped`.
  - `section_index` aponta para `PageAssets.sections`; `src/components/AccessibilityAudit.tsx` o traduz para o bloco do wireframe via `dom_section_index` no botão "Ver na página".
- **Gemini (`src/lib/ai/client.ts`, `prompt.ts`, `schema.ts`)**:
  - Modo `fold`: chamada única (`analyzeWithGemini`).
  - Modo `full`: pipeline sequencial — Chamada 1 estrutural JSON (`maxOutputTokens: 4096`) + Chamada 2 HTML puro com 1 imagem + `PageAssets` (`maxOutputTokens: 8192`).
  - Orçamento de tempo: `REQUEST_BUDGET_MS` (50s desde o início da requisição, incluindo o scraping) vale para `/api/analyze`, `/api/analyze-image` e `/api/blueprint`. O timeout de cada tentativa é limitado ao tempo restante; após um 503, só repete o mesmo modelo se sobrar tempo para o reserva, e nenhuma chamada começa com menos de 15s (Redesign) ou 10s (demais). O scraping em si não é interrompido.
  - Pós-processamento em `src/lib/ai/postprocess.ts`: logo por placeholder, reparo de HTML cortado (resultado reparado não vai para o cache), validação de `dom_section_index`, tokens ancorados no DOM filtro de ações vazias e remoção de pedidos de contraste para textos que já passam em AA nas medições.
  - Cadeia de fallback com circuit breaker de 2 min em 503/429 (`gemini-3.5-flash-lite` → `gemini-3.8-flash`).

## 3. Caches em Memória (`src/app/api/analyze/route.ts`)

Todos com **TTL de 5 minutos** e limite de **50 entradas** (chave `${mode}:${normalizedUrl}`; scrape e estrutural também na URL final, quando há redirecionamento):
- `analysisCache`: resultado completo (scrape + determinístico + IA).
- `scrapeCache`: `ScrapeResult` + `DeterministicAnalysis` (evita reexecutar Playwright em retries).
- `structuralCache`: Chamada 1 do modo `full` (reaproveitada quando `reuseScrape: true`, ex.: CTA *"Tentar gerar apenas o Redesign"*).

## 4. Persistência Local (IndexedDB v2)

Gerenciada em `src/lib/storage/history.ts` no banco `raiox_web_db` (`DB_VERSION = 2`):
- **`analyses`** (`keyPath: "id"`, índice `createdAt`, máx. 30 itens): salva URL, modo (`fold | full | upload`), screenshots, `assets`, `captureInfo`, `accessibility` (opcional; ausente em análises antigas), `deterministic` e `result`.
  - Se só o Redesign falhar, a análise é salva com `html_tailwind` vazio (`isPartialAnalysis`) e aparece como "Redesign pendente". A nova tentativa atualiza o mesmo `id`.
- **`blueprints`** (`keyPath: "pairKey"`): persiste Blueprints Consolidados (A + B) gerados via `POST /api/blueprint` no `CompareView`.
