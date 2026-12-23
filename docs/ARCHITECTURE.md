# Arquitetura — Raio-X Web

Stack: Next.js 16.5.3 (App Router, Turbopack, `cacheComponents: true`), React 19, Tailwind CSS v4, Playwright / `@sparticuz/chromium`, `@google/genai` e Zod v4.

## Visão geral do fluxo (modo Completa)

```mermaid
sequenceDiagram
  participant Navegador
  participant Analyze as POST /api/analyze
  participant Part as POST /api/redesign-part
  participant IDB as IndexedDB

  Navegador->>Analyze: { url, mode: "full" }
  Analyze-->>Navegador: SSE status, screenshot, deterministic, ai_analysis_complete
  Navegador->>IDB: Salva análise com redesign_parts pendentes
  loop 1 parte por vez (até 2 blocos)
    Navegador->>Part: Contexto + recorte das 2 seções
    Part-->>Navegador: HTML da parte ou código de erro
    Navegador->>IDB: Atualiza resultado e remonta html_tailwind
  end
```

## 1. Rotas da API

Todas as rotas de IA definem `export const maxDuration = 60` e **não** exportam `runtime` ou `dynamic` (requisito de `cacheComponents: true`).

- **`POST /api/analyze` (`src/app/api/analyze/route.ts`)**: recebe `{ url, mode: "fold" | "full" }` e transmite eventos SSE em ordem:
  1. `status`: progresso da captura e da auditoria com IA (incluindo fallback de modelo).
  2. `screenshot`: `screenshot`, `captureTiles?` e `mobileTiles?` (`CaptureTile[]`), `assets` (`PageAssets`), `captureInfo` (`CaptureInfo`), `accessibility?` (`AccessibilityReport`), `title`, `finalUrl`, `warning?`.
  3. `deterministic`: resultado local (`src/lib/analyzer/deterministic.ts`) — cores dominantes, fontes, `fontSizes` e `borderRadii`.
  4. `ai_analysis_complete` (evento final do modo `full`): entrega DNA Visual, Wireframe, Auditoria UX e `design_rationale` com `html_tailwind: ""`. A tela é liberada imediatamente e o navegador assume a geração do Redesign em partes.
  5. `ai_complete` (evento final do modo `fold`): entrega o resultado completo incluindo `redesign_hero.html_tailwind` e `modelUsed`.
  6. `error`: erro classificado (`INVALID_URL`, `TIMEOUT`, `AI_OVERLOADED`, `AI_RATE_LIMIT`, etc.) sem expor mensagens técnicas internas ao usuário.
- **`POST /api/capture-chunk` (`src/app/api/capture-chunk/route.ts`, `capturePageChunk` em `browser.ts`)**: captura a página (Desktop ou Mobile) de `fromY` até o fim em uma única visita, com rolagem para lazy-load e captura por faixas no viewport fixo (`1440×900` Desktop / `390×844` Mobile). Para antes do fim só se acabar o tempo (45s) ou o tamanho da resposta (`CAPTURE_RESPONSE_MAX_BASE64`, 3,5 MB; a Vercel recusa acima de 4,5 MB). Devolve as faixas, `capturedEnd`, `totalHeight`, `isComplete`, a assinatura da versão da página (altura + título + títulos das seções) e os cookies da visita. A resposta que fecha o Desktop inclui `assets`, `domTree`, `accessibility`, `pageBackground` e `loadedFonts`. Se a assinatura esperada não bater (outra versão/teste A/B), responde `409 PAGE_CHANGED`. Outras falhas voltam como `502` com `phase` (`navegador`, `pagina`, `rolagem`, `faixas` ou `dom`), também registrada no log. Rotas que abrem o Chromium precisam estar em `outputFileTracingIncludes` (`next.config.ts`).
- **`POST /api/analyze-capture` (`src/app/api/analyze-capture/route.ts`)**: análise estrutural de uma captura pronta (o fluxo Completa atual). O navegador envia as faixas (reduzidas por `shrinkTilesForRequest` se passarem de 3,6 MB) e os dados da captura. Devolve o mesmo conteúdo de `ai_analysis_complete`, em JSON, ou `{ code, message }`. (O caminho antigo via SSE `capture_ready` de `/api/analyze` segue como reserva.)
- **`POST /api/redesign-part` (`src/app/api/redesign-part/route.ts`)**: rota stateless que recebe o contexto de 1 parte (1 ou 2 blocos do wireframe, paleta, fontes, diretriz, recorte JPEG opcional e HTML da parte 1 como referência de estilo a partir da parte 2), valida limites de tamanho via `RedesignPartRequestSchema` e devolve `{ html, modelUsed }` ou `{ code, retryAfterMs? }`.
- **`POST /api/analyze-image` (`src/app/api/analyze-image/route.ts`)**: analisa um print enviado manualmente (PNG/JPEG/WebP até 5 MB) via chamada única do Gemini.
- **`POST /api/blueprint` (`src/app/api/blueprint/route.ts`)**: gera o Blueprint Consolidado (A + B) a partir de duas análises salvas.

## 2. Pipeline de Captura, Auditoria e IA

- **Captura (`src/lib/scraper/browser.ts` e `chromium.ts`)**:
  - Valida URL contra SSRF (`normalizeTargetUrl`), faz 1 retry automático (~1s) em falhas transitórias de DNS/rede e serializa a inicialização do executável Chromium para evitar `ETXTBSY` em ambiente serverless.
  - Modo `fold`: só a primeira tela (`1440×900`). Modo `full`: página inteira no Desktop (`1440px`) e no Mobile (`390px`), sem limite fixo de altura.
  - **Faixas por altura (`src/lib/capture/tiles.ts`)**: a página é fotografada em faixas de 1.200 a 2.000px, porque o Chromium falha em imagens muito altas e a IA perde nitidez. As mesmas faixas servem à tela (`CaptureImage`), à IA e ao recorte do Redesign. **Faixa não é seção**: um corte pode cair no meio de uma seção.
  - **Janela na altura da página** (`expandViewport`): evita que o Chromium refaça o layout a cada faixa (mais de 1s por foto na CPU da Vercel). Fixa antes a altura das seções em `100vh` e volta ao método lento se o layout mudar.
  - **Captura em lotes retomável (modo Completa)**: `/api/capture-chunk` traz a página inteira na primeira visita sempre que possível, o que evita misturar versões de um teste A/B. O navegador salva cada resposta num rascunho no IndexedDB (`capture_drafts`) e, se faltar um trecho, pede o restante reenviando assinatura e cookies da visita anterior para cair na mesma versão da página. Fechar a aba no meio não perde nada: o banner **"Continuar captura"** retoma da altura salva; **Analisar** descarta o rascunho e começa do zero. Só depois da captura completa roda a análise estrutural e o Redesign em partes.
  - **Teto de tempo**: `CAPTURE_BUDGET_MS` (45s) para Desktop e Mobile no caminho antigo. O log `[Scraper] Tempos acumulados` mostra o que demorou em produção. Se acabar, fica o que já foi capturado, com `isPartialCapture` e `capturedPct` (e `mobileCapturedPct`).
  - As fotos usam `animations: "disabled"` e `reducedMotion: "reduce"`; sem isso, conteúdo com animação de entrada sai invisível ou pela metade.
  - Extrai `assets: PageAssets` (`logoUrl`, seções reais do DOM com `topPct`/`heightPct` e até 4 imagens relevantes por seção) e `captureInfo: CaptureInfo` (`isPartialCapture`, `capturedPct`, `capturedHeight`, `totalHeight`).
- **Auditoria WCAG determinística (sem IA)**:
  - `src/lib/scraper/accessibility.ts` coleta dados brutos no layout Desktop via `page.evaluate`, antes da troca para o viewport Mobile.
  - `src/lib/analyzer/accessibility.ts` aplica regras de contraste, `alt`, nome acessível, headings e alvos < 36px, sugere CSS, agrupa repetições e calcula o score. Textos sobre imagem, gradiente ou com opacidade entram em `contrast_skipped`.
  - `section_index` aponta para `PageAssets.sections`; `src/components/AccessibilityAudit.tsx` traduz para o bloco do wireframe via `dom_section_index` no botão "Ver na página".
- **Gemini (`src/lib/ai/client.ts`, `prompt.ts`, `schema.ts`)**:
  - Modo `fold` / upload: chamada única (`analyzeWithGemini`) usando `GeminiAnalysisSchema` (`redesign_parts` omitido do schema enviado à IA).
  - Modo `full`: `analyzeStructuralWithGemini` (`maxOutputTokens: 6144`, recebe todas as faixas) em `/api/analyze` + `generateRedesignPartWithGemini` (`maxOutputTokens: 6144`) por parte em `/api/redesign-part`.
  - **Limites de seção**, nesta ordem: 1) `assets.sections` do DOM; 2) `visual_range` (faixa e altura de início e fim, de 0 a 1000) devolvido pelo Gemini, convertido por `locateBlocksVisually` em `visual_top_pct`/`visual_height_pct`, descartando posições inválidas ou fora de ordem; 3) estimativa por `relative_height`, para prints, análises antigas ou resposta inválida.
  - Ações (`quick_wins` e `improvement_actions`) vêm como `{ text, section_index? }`; análises antigas guardam só o texto. Leia sempre com `getActionText`/`getActionSectionIndex` (`src/lib/ai/actions.ts`).
  - Orçamento de tempo: `REQUEST_BUDGET_MS` (50s por requisição). Timeouts no modelo principal (`flash-lite`): `structural` 28s, `redesign_part` 25s, demais 20s. Cadeia de fallback com circuit breaker de 2 min em 503/429 (`gemini-3.5-flash-lite` → `gemini-3.8-flash`).
  - Pós-processamento (`src/lib/ai/postprocess.ts`): marcador `__LOGO_URL__` (trocado pela logo real no navegador ao montar o HTML), `repairRedesignPart` (remove fechamentos sobrando, fecha tags abertas e exige `<footer>` só na última parte), validação de `dom_section_index`, tokens ancorados no DOM, filtro de ações vazias e remoção de pedidos de contraste já aprovados em AA.

## 3. Redesign em Partes no Navegador

- **`src/lib/wireframe/bands.ts`**: contém `resolveBlockBands` e auxiliares, compartilhados entre o `WireframeTab` e o recorte do Redesign para garantir posições idênticas. Devolve `precision` (`dom`, `visual` ou `estimated`), exibida no selo do Wireframe.
- **`src/lib/redesign/parts.ts`**: divide `wireframe_blocks` de 2 em 2 (`redesign_parts`), monta o pedido de cada parte (`buildPartRequest`) e remonta `redesign_hero.html_tailwind` com as partes prontas (`applyRedesignPart`).
- **`src/lib/redesign/crop.ts`**: recorta no `<canvas>` do navegador as seções da parte, do topo da primeira à base da segunda, costurando as faixas que esse trecho atravessa e respeitando limites de resolução e peso (`src/lib/redesign/limits.ts`). Blocos fora da captura vão sem recorte.
- **`src/hooks/useRedesignQueue.ts`**: executa a fila sequencial, uma parte por vez:
  - `429` por minuto (`RATE_LIMIT`): espera `retryAfterMs` (ou 60s) com contagem regressiva e repete só aquela parte; após 3 pausas seguidas, para.
  - Limite diário (`DAILY_LIMIT`): para imediatamente sem insistir.
  - Outras falhas: 1 nova tentativa automática; se falhar de novo, para naquela parte sem pular.
  - Continuar retoma da primeira parte pendente e nunca reenvia partes já concluídas.

## 4. Caches em Memória (`src/app/api/analyze/route.ts`)

Todos com **TTL de 5 minutos** e limite de **50 entradas** (chave `${mode}:${normalizedUrl}`; captura e análise estrutural também na URL final em caso de redirecionamento):
- `analysisCache`: resultado completo do modo `fold`.
- `scrapeCache`: `ScrapeResult` + `DeterministicAnalysis`.
- `structuralCache`: análise estrutural do modo `full`, reaproveitada automaticamente ao repetir a mesma URL em até 5 min junto da mesma captura em cache.

## 5. Persistência Local (IndexedDB v3)

Gerenciada em `src/lib/storage/history.ts` no banco `raiox_web_db` (`DB_VERSION = 3`):
- **`analyses`** (`keyPath: "id"`, índice `createdAt`, máx. 30 itens): salva URL, modo (`fold | full | upload`), `screenshot`, `captureTiles?`, `mobileTiles?` (análises antigas têm `fullPageScreenshot?`/`mobileScreenshot?`, convertidos por `toTiles` ao abrir), `assets`, `captureInfo`, `accessibility?`, `deterministic?` e `result` (com `redesign_parts?: RedesignPart[]` opcional para manter retrocompatibilidade).
  - `isPartialAnalysis` identifica análises sem `html_tailwind` ou com alguma parte pendente; o Histórico exibe o selo `Redesign X de Y` e abrir o item não dispara requisições até o usuário clicar em **"Continuar a partir daqui"**.
  - `updateAnalysisResult` atualiza o item apenas se ele ainda existir na mesma transação, evitando recriar análises excluídas durante a geração.
- **`blueprints`** (`keyPath: "pairKey"`): persiste Blueprints Consolidados (A + B) gerados via `POST /api/blueprint` no `CompareView`.
- **`capture_drafts`** (`keyPath: "id"`): captura em lotes do modo Completa salva a cada lote (faixas Desktop/Mobile, alturas, assinatura, cookies e, ao fechar o Desktop, assets/DOM/WCAG), usada pelo banner **"Continuar captura"**. É apagada quando a análise estrutural conclui e a análise é salva em `analyses`.
