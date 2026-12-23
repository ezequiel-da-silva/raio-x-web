# Raio-X Web

Auditoria de UX, UI, acessibilidade e proposta de redesign com IA a partir de qualquer URL ou print de tela.

## O que a ferramenta faz

- **Auditoria UX e Acessibilidade (WCAG):** avalia hierarquia, contraste e clareza com IA, além de rodar verificações locais de contraste, textos alternativos, headings, nomes acessíveis e tamanho de alvos de toque, com sugestões de microcopy e melhorias rápidas.
- **DNA Visual:** extrai paleta semântica, fontes, escala tipográfica, cantos arredondados (`border-radius`) e snippets prontos para Tailwind CSS e variáveis CSS.
- **Wireframe Estrutural:** mapeia as seções da página com coordenadas reais do DOM (ou a posição vista pela IA, quando o código da página não separa as seções), visão dividida com pinos interativos e link direto da auditoria para a seção correspondente.
- **Redesign Interativo (Desktop e Mobile):** gera uma proposta em HTML + Tailwind CSS com comparador Antes/Depois (Cortina e Lado a Lado), simulador de daltonismo, zona do polegar no celular e exportação do código.
- **Histórico, Comparação e Blueprint:** salva análises localmente no navegador (IndexedDB), permite comparar dois sites lado a lado e gerar um Blueprint Consolidado (A + B) exportável em Markdown.

## Modos de análise

- **Rápida (Topo da página):** captura a primeira tela (`1440×900`) e gera auditoria, DNA Visual, Wireframe e Redesign em uma única chamada.
- **Completa (Página inteira):** captura a página do topo ao rodapé no Desktop (`1440px`) e no Mobile (`390px`), sem limite fixo de altura, em uma única visita à página sempre que couber em ~45s. Em páginas muito longas, o que já foi capturado fica salvo no navegador e o restante vem em outra visita — se fechar a aba no meio, dá para **continuar a captura** de onde parou (se o fim não for alcançado, aparece **"Captura parcial"**), libera imediatamente DNA Visual, Wireframe e Auditoria UX, e gera o Redesign em partes de até 2 seções por vez — com salvamento incremental, pausa automática no limite por minuto do Gemini e botão **"Continuar a partir daqui"**.
- **Enviar print:** analisa uma imagem enviada manualmente (PNG, JPEG ou WebP até 5 MB), útil para páginas atrás de login ou bloqueio anti-bot.

## Como rodar localmente

### Pré-requisitos

- Node.js 20+
- Uma chave da API do Google Gemini (`GEMINI_API_KEY`)

### Instalação e execução

1. Instale as dependências:

```bash
npm install
```

2. Crie o arquivo `.env.local` na raiz do projeto com a sua chave do Gemini:

```env
GEMINI_API_KEY=sua_chave_aqui
```

3. Inicie o servidor de desenvolvimento:

```bash
npm run dev
```

Abra [http://localhost:3000](http://localhost:3000) no navegador.

### Comandos úteis

- `npm run dev` — servidor de desenvolvimento
- `npm run build` — build de produção
- `npm run start` — executa o build de produção
- `npm run lint` — executa o ESLint

## Deploy na Vercel

O projeto está configurado para rodar na Vercel usando `@sparticuz/chromium` em ambiente serverless (e Playwright completo localmente), com `maxDuration = 60` nas rotas de análise e geração. Basta configurar a variável de ambiente `GEMINI_API_KEY` nas configurações do projeto na Vercel.

## Arquitetura

Para detalhes técnicos sobre rotas, pipeline SSE, Redesign em partes, caches e persistência em IndexedDB, consulte [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).
