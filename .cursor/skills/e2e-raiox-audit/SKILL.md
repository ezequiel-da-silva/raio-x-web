---
name: e2e-raiox-audit
description: Executa auditoria ponta a ponta (E2E) do Raio-X Web em http://localhost:3000 no browser do IDE, validando scraping, as 4 abas, Mobile, Lado a Lado, Histórico e Blueprint Consolidado. Use quando o usuário pedir um teste E2E completo de uma URL no Raio-X Web.
---

# Auditoria E2E — Raio-X Web

Não edite código da aplicação durante a auditoria. Apenas teste, colete evidências e entregue um relatório priorizado ao final.

## Passo a Passo

1. **Preparação no Browser (`cursor-ide-browser`)**
   - Navegue para `http://localhost:3000`, faça `browser_lock({ action: "lock" })` e capture `browser_snapshot`.
   - Selecione o modo **Completa (Página inteira)**, preencha a URL solicitada pelo usuário (padrão: `https://stripe.com/br`) e clique em **Analisar**.

2. **Medição do Pipeline SSE e Redesign em Partes**
   - Acompanhe os tempos de cada fase: `/api/analyze` (captura + análise estrutural encerrando em `ai_analysis_complete`) e cada chamada sequencial a `/api/redesign-part` (partes de até 2 blocos). Verifique nos logs do servidor se houve fallback de modelo, `hasCrop`, `repaired` e `finishReason`.

3. **Validação das 4 Abas**
   - **Redesign**:
     - Teste Desktop `Cortina` e `Lado a Lado`.
     - Teste **Mobile (`390px`)** em `Cortina` (scroll proporcional sincronizado) e `Lado a Lado`.
     - Verifique se há aviso de captura parcial (`isPartialCapture`), se a logo/imagens reais renderizaram sem ícones quebrados e se o `<footer>` está presente.
   - **DNA Visual**:
     - Verifique Termômetro de Consistência, blocos **Por que essa nota?** (`score_reasons`) e **Como elevar a consistência** (`improvement_actions`), paleta semântica e snippets Tailwind/CSS.
   - **Wireframe**:
     - Verifique badge `Coordenadas DOM` (ou `Posição vista pela IA`), coluna esquerda sticky, pins numerados sobre a captura, clique em pin/card, atalho `Esc` e botão `Limpar`.
   - **Auditoria UX**:
     - Verifique os 3 cards de score com **Por quê** e **Como melhorar** (`score_details`), Quick Wins e tabela de Microcopy.
     - Clique em **Ver na página** em uma sugestão de microcopy e confirme a troca automática para a aba `Wireframe` com foco/destaque na seção.

4. **Histórico, Comparação e Blueprint**
   - Abra o **Histórico**, selecione 2 análises (se disponíveis) para abrir o `CompareView` e valide a geração/restauração do **Blueprint Consolidado (A + B)** + exportação `.md`.

5. **Encerramento e Relatório**
   - Verifique erros de console/hydration no browser e faça `browser_lock({ action: "unlock" })`.
   - Entregue um relatório objetivo com: **tempos medidos**, **checklist de aprovação por aba**, **problemas encontrados** e **melhorias priorizadas (Alta / Média / Baixa)**.
