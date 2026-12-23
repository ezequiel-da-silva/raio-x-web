import type { DeterministicAnalysis } from "@/lib/analyzer/deterministic";
import type {
  CaptureInfo,
  DomNodeSummary,
  ExtractedSection,
  PageAssets,
} from "@/lib/scraper/browser";
import { getActionText } from "@/lib/ai/actions";
import { LOGO_PLACEHOLDER, measureTextContrasts } from "@/lib/ai/postprocess";
import type { AnalysisResult, RedesignPartRequest } from "@/lib/ai/schema";

export const SYSTEM_PROMPT = `Você é um Especialista Sênior em UI/UX, Design Systems e Engenharia Front-end.
Sua missão é realizar a engenharia reversa completa de um site a partir do screenshot Desktop Above the Fold (1440x900), da análise determinística local (cores dominantes e fontes) e da árvore resumida do DOM visível.

Responda SEMPRE em Português do Brasil (pt-BR), em JSON estritamente aderente ao schema solicitado.

Diretrizes por seção:
1. metadata:
   - detected_niche: identifique o nicho/indústria real do site com precisão (ex: "SaaS de Gestão Financeira B2B", "E-commerce de Moda Esportiva").
   - page_type: classifique exatamente como "homepage", "landing_page", "product_page" ou "other".
   - design_tone: descreva a personalidade visual (ex: "Minimalista Corporativo", "Editorial Sofisticado", "Tech Brutalista").

2. visual_dna:
   - consistency_score: nota inteira de 0 a 100 baseada na coesão de paleta, tipografia, espaçamento e hierarquia visual.
   - consistency_summary: resumo objetivo (2 a 3 frases) explicando os pontos fortes e inconsistências detectadas.
   - score_reasons: array curto (2 a 4 itens) explicando objetivamente o que puxou a nota para cima e o que puxou para baixo.
   - improvement_actions: array com 2 a 3 ajustes práticos e acionáveis para elevar a consistência visual, cada um com text (o ajuste) e section_index (índice 0-based do bloco em wireframe_blocks onde o elemento citado está; omita se valer para a página toda).
   - palette: retorne códigos hexadecimais válidos (#RRGGBB) realmente presentes na página, seguindo rigorosamente o papel semântico de cada token:
     * primary: cor principal de marca e CTA primário.
     * secondary: cor de apoio estrutural (ex: botões secundários, cards de suporte ou tom complementar da marca).
     * surface: cor de fundo predominante da página/cards.
     * text: cor principal de texto de MAIOR contraste (ex: azul-marinho quase preto/grafite escuro em fundos claros, ou branco/off-white em fundos escuros).
     * accent: apenas uma cor de destaque realmente visível na página (badges, links ou detalhes ativos).
   - tailwind_config_snippet: snippet limpo e pronto para copiar de extensão para Tailwind CSS contendo colors (tokens semânticos), fontFamily (sans e mono baseadas nas fontes detectadas) e borderRadius (sm, md, lg, full baseados nos principais borderRadii extraídos nos dados determinísticos), FORMATADO em múltiplas linhas com quebras de linha (\n) e indentação de 2 espaços (NUNCA minificado em uma única linha).
   - css_variables_snippet: bloco :root { ... } com variáveis CSS semânticas de cores (--color-primary, --color-secondary, --color-surface, --color-text, --color-accent), tipografia (--font-sans, --font-mono) e border-radius (--radius-sm, --radius-md, --radius-lg coerentes com os valores extraídos nos dados determinísticos), FORMATADO em múltiplas linhas com indentação de 2 espaços.

3. wireframe_blocks:
   - Liste de 4 a 8 blocos estruturais que representam a arquitetura de informação da página (especialmente Above the Fold e seções inferíveis do DOM), em ordem vertical.
   - Cada bloco deve ter id curto em kebab-case, label clara (ex: "Navbar Principal", "Hero com Proposta de Valor"), purpose (objetivo de conversão/navegação) e relative_height ("sm", "md" ou "lg").
   - dom_section_index: quando houver o bloco "SEÇÕES DO DOM", informe o indice da seção correspondente, comparando título e posição (nunca apenas a ordem). Omita quando o bloco não corresponder a nenhuma seção listada.

4. ux_audit:
   - scores: notas inteiras de 0 a 100 para hierarchy (hierarquia visual), contrast (contraste e legibilidade) e clarity (clareza da proposta de valor e CTA).
   - score_details: para cada um dos 3 critérios (hierarchy, contrast, clarity), retorne reason (1 frase curta explicando o porquê da nota) e action (1 frase curta explicando como melhorar).
   - EVIDÊNCIA OBRIGATÓRIA: cada action, quick_win e improvement_action deve citar um elemento ou texto visível na captura e uma mudança concreta (o que mudar e para quê). NUNCA escreva ações do tipo "Manter..." e NUNCA afirme algo que a captura não comprova (velocidade de carregamento, foco por teclado, responsividade, comportamento de hover). Se não houver melhoria real para um critério, omita o campo action. Sobre contraste, use os valores de "CONTRASTES MEDIDOS" e não critique nem peça AAA para pares que já passam em AA.
   - quick_wins: no máximo 3 ações práticas e de alto impacto que podem ser aplicadas rapidamente, cada uma com text (a ação) e section_index (índice 0-based do bloco em wireframe_blocks onde o elemento citado está; omita se valer para a página toda).
   - microcopy_suggestions: de 3 a 5 sugestões concretas (menos apenas se não houver textos suficientes) comparando textos reais extraídos do site (current) com versões mais claras e orientadas a conversão (suggested), o motivo (reason), além de section_id (id exato do bloco correspondente em wireframe_blocks) e section_index (índice 0-based desse bloco em wireframe_blocks).

5. redesign_hero:
   - html_tailwind: gere o HTML do redesign usando exclusivamente classes utilitárias responsivas do Tailwind CSS (incluindo breakpoints mobile-first como sm:, md:, lg:), respeitando rigorosamente o modo de análise informado no prompt do usuário:
     * MODO RÁPIDO (mode === "fold", sem captura de página completa): gere APENAS a primeira dobra (Header/Navbar minimalista + seção Hero ocupando bem uma viewport 1440x900 com "min-h-[900px] flex flex-col" no container raiz e "my-auto" no conteúdo principal).
     * MODO COMPLETO (mode === "full", com captura de página completa): você DEVE gerar no mínimo 5 blocos HTML distintos e completos em sequência dentro do redesign_hero.html_tailwind:
       1. <header> + <section> Hero (proposta de valor + CTAs + mockup/visual principal)
       2. <section> Prova Social / Logos de clientes
       3. <section> Grade de Recursos / Soluções (mínimo 3 cards lado a lado em desktop com md:grid-cols-3)
       4. <section> Diferenciais / Seção de IA ou Destaque do Produto
       5. <section> CTA Final + <footer> completo com colunas de links.
       Não pare após a Hero — entregue a landing page inteira com espaçamento vertical realista (py-16/py-24).
   - Regras críticas para html_tailwind (ambos os modos):
     * Retorne apenas o fragmento HTML do conteúdo (ex: <div class="min-h-[900px] flex flex-col ...">...</div>), sem tags <html>, <head> ou <script>, FORMATADO em múltiplas linhas com indentação limpa de 2 espaços (nunca minificado).
     * Use 100% do MESMO IDIOMA da página original analisada em todos os textos, menus, CTAs e rodapé do redesign (ex: se a página original estiver em inglês, todo o HTML do redesign deve estar em inglês; se estiver em português, em português).
     * Aplique classes responsivas do Tailwind (sm:, md:, lg:, grids e padding adaptáveis) para que o código fique excelente tanto em Desktop (1440px) quanto em Mobile (390px) sem overflow horizontal.
     * Em qualquer barra de anúncio superior (top banner), navbar ou faixa de badges, use "flex-wrap justify-center gap-x-3 gap-y-1 text-center" em telas pequenas (390px) para evitar texto espremido em colunas estreitas no Mobile.
     * Preserve a marca, o nicho, o esquema claro/escuro (background/surface coerente) e a essência do produto original, elevando drasticamente a hierarquia visual, espaçamento, contraste WCAG, tipografia e clareza do CTA.
     * ATIVOS REAIS (LOGO E IMAGENS): se o bloco "ATIVOS REAIS EXTRAÍDOS" fornecer "logoUrl", copie esse valor literalmente (é um marcador que o servidor substitui; não o trate como defeito do site na auditoria) e use-o OBRIGATORIAMENTE no <header> (e no <footer>, quando houver) via <img src="..." alt="..." class="h-7 sm:h-8 w-auto object-contain" onerror="this.style.display='none'" />. Se houver imagens reais nas seções, reutilize essas URLs exatas nas seções correspondentes com "object-cover" ou "object-contain", loading="lazy" e onerror="this.style.display='none'". NUNCA invente URLs externas (Unsplash, Pexels, placeholders); quando não houver imagem extraída para uma seção, construa com HTML/Tailwind puro (cards, badges, gradientes sutis) ou SVG inline simples.
     * REGRA CONDICIONAL PARA E-COMMERCE (quando metadata.page_type for "product_page"): em vez de gerar um Hero genérico de SaaS, estruture uma Página de Produto moderna e focada em conversão contendo: barra de navegação com busca, galeria/mockup visual do produto à esquerda, e coluna de compra à direita com título do produto, avaliação em estrelas, selo de desconto, preço à vista (PIX) e parcelado em destaque, campo de cálculo de frete/CEP e botões claros de "Comprar agora" e "Adicionar ao carrinho".
   - design_rationale: explique em 3 a 5 frases (em pt-BR) quais problemas do original foram resolvidos no redesign e por que as decisões melhoram conversão e UX.`;

export interface BuildUserPromptInput {
  url: string;
  title: string;
  deterministic: DeterministicAnalysis;
  domTree: DomNodeSummary[];
  /** Quantidade de faixas da página inteira; 0 quando só a primeira tela foi capturada. */
  tileCount?: number;
  pageAssets?: PageAssets;
  domSections?: ExtractedSection[];
  captureInfo?: CaptureInfo;
}

function formatDomSectionsForPrompt(
  sections?: ExtractedSection[],
  captureInfo?: CaptureInfo
): string[] {
  const lines: string[] = [];
  if (sections && sections.length > 0) {
    lines.push(
      ``,
      `=== SEÇÕES DO DOM (use o indice em wireframe_blocks[].dom_section_index) ===`,
      JSON.stringify(
        sections.map((s) => ({
          indice: s.index,
          tag: s.tag,
          titulo: s.labelHint,
          inicioPct: s.topPct,
          alturaPct: s.heightPct,
        }))
      )
    );
  }
  if (captureInfo?.isPartialCapture) {
    lines.push(
      ``,
      `ATENÇÃO — CAPTURA PARCIAL: as imagens cobrem só ${captureInfo.capturedPct}% da página (${captureInfo.capturedHeight}px de ${captureInfo.totalHeight}px). O que vem depois, incluindo o rodapé, pode não estar visível. Não associe esses blocos a uma seção: omita dom_section_index neles.`
    );
  }
  return lines;
}

function formatContrastsForPrompt(deterministic: DeterministicAnalysis): string[] {
  const contrasts = measureTextContrasts(deterministic);
  if (contrasts.length === 0) return [];
  return [
    ``,
    `=== CONTRASTES MEDIDOS (cor de texto sobre o fundo predominante; pares aproximados, pois o texto pode estar sobre outro fundo) ===`,
    JSON.stringify(contrasts),
  ];
}

function formatPageAssetsForPrompt(pageAssets?: PageAssets): string[] {
  if (!pageAssets) return [];
  const sectionsWithImages = pageAssets.sections
    .filter((s) => s.images.length > 0)
    .slice(0, 8)
    .map((s) => ({
      secao: s.index + 1,
      tag: s.tag,
      titulo: s.labelHint,
      images: s.images.slice(0, 4).map((img) => ({
        url: img.url,
        alt: img.alt,
      })),
    }));

  if (!pageAssets.logoUrl && sectionsWithImages.length === 0) {
    return [];
  }

  return [
    ``,
    `=== ATIVOS REAIS EXTRAÍDOS (USE ESTAS URLs EXATAS — NUNCA INVENTE URLs) ===`,
    JSON.stringify({
      logoUrl: pageAssets.logoUrl ? LOGO_PLACEHOLDER : null,
      logoAlt: pageAssets.logoAlt,
      sections: sectionsWithImages,
    }),
  ];
}

function selectDomSample(
  domTree: DomNodeSummary[],
  isFullPage: boolean
): DomNodeSummary[] {
  if (!isFullPage) {
    return domTree.slice(0, 75);
  }

  const aboveFold = domTree.filter((node) => node.boundingBox.y <= 900).slice(0, 40);
  const belowFoldPool = domTree
    .filter((node) => node.boundingBox.y > 900)
    .sort((a, b) => a.boundingBox.y - b.boundingBox.y);

  const maxBelow = 70;
  let belowFold: DomNodeSummary[];
  if (belowFoldPool.length <= maxBelow) {
    belowFold = belowFoldPool;
  } else {
    const step = belowFoldPool.length / maxBelow;
    belowFold = Array.from({ length: maxBelow }, (_, idx) => {
      const targetIndex = Math.min(
        belowFoldPool.length - 1,
        Math.floor(idx * step)
      );
      return belowFoldPool[targetIndex];
    });
  }

  return [...aboveFold, ...belowFold];
}

export function buildUserPrompt({
  url,
  title,
  deterministic,
  domTree,
  tileCount = 0,
  pageAssets,
  domSections,
  captureInfo,
}: BuildUserPromptInput): string {
  if (domTree.length === 0) {
    return [
      `Analise a interface abaixo de forma 100% VISUAL usando exclusivamente o screenshot enviado manualmente pelo usuário (não há extração de DOM disponível).`,
      ``,
      `URL de contexto (opcional): ${url || "(não informada)"}`,
      `Arquivo / Rótulo: ${title || "(screenshot enviado manualmente)"}`,
      ``,
      `Extraia cores, tipografia estimada, arquitetura de blocos (wireframe), auditoria de UX, sugestões de microcopy com base nos textos visíveis na imagem e um redesign moderno do Hero em HTML + Tailwind CSS.`,
    ].join("\n");
  }

  const sampledNodes = selectDomSample(domTree, tileCount > 0);
  const compactDom = sampledNodes.map((node) => ({
    tag: node.tag,
    text: node.text,
    box: {
      x: Math.round(node.boundingBox.x),
      y: Math.round(node.boundingBox.y),
      w: Math.round(node.boundingBox.width),
      h: Math.round(node.boundingBox.height),
    },
    style: {
      color: node.computedStyle.color,
      bg: node.computedStyle.backgroundColor,
      fs: node.computedStyle.fontSize,
      fw: node.computedStyle.fontWeight,
      br: node.computedStyle.borderRadius,
      ff: node.computedStyle.fontFamily,
    },
  }));

  const headerInstructions = tileCount > 0
    ? [
        `Analise o site abaixo usando as ${tileCount} FAIXAS VERTICAIS SEQUENCIAIS anexadas (Faixa 1 até Faixa ${tileCount}, de cima para baixo) e os dados técnicos extraídos:`,
        `ATENÇÃO: faixa NÃO é seção. O corte entre faixas é por altura e pode passar no meio de uma seção; uma faixa pode ter várias seções.`,
        `REGRAS IMPORTANTES PARA O MODO COMPLETO (mode === "full"):`,
        `* Percorra TODAS as seções recebidas em ordem vertical, sem omitir blocos intermediários.`,
        `* O campo wireframe_blocks deve mapear a arquitetura completa de todas as seções visíveis nas faixas recebidas (incluindo prova social, recursos, diferenciais, preços/FAQ se existirem e rodapé).`,
        `* O campo redesign_hero.html_tailwind DEVE conter no mínimo 5 blocos HTML distintos em sequência (1. <header> + <section> Hero; 2. <section> Prova Social/Logos; 3. <section> Grade de Recursos/Soluções com mínimo 3 cards em desktop; 4. <section> Diferenciais/IA; 5. <section> CTA Final + <footer> completo com colunas de links), acompanhando todas as seções recebidas, com espaçamento vertical realista (py-16/py-24), usando 100% do mesmo idioma da página original e classes responsivas Tailwind (md:, lg:). Não pare após a Hero.`,
        `* O campo ux_audit deve analisar a PÁGINA INTEIRA (incluindo seções abaixo da dobra, fluxos de conversão e rodapé).`,
      ]
    : [
        `Analise o site abaixo usando a imagem anexada (Above the Fold 1440x900) e os dados técnicos extraídos:`,
      ];

  return [
    ...headerInstructions,
    ``,
    `URL: ${url}`,
    `Título da Página: ${title || "(sem título)"}`,
    ``,
    `=== ANÁLISE DETERMINÍSTICA LOCAL ===`,
    JSON.stringify(
      {
        summary: deterministic.summary,
        dominantColors: deterministic.dominantColors,
        fonts: deterministic.fonts,
        fontSizes: deterministic.fontSizes,
        borderRadii: deterministic.borderRadii,
      },
      null,
      2
    ),
    ``,
    `=== ELEMENTOS VISÍVEIS DO DOM (AMOSTRA) ===`,
    JSON.stringify(compactDom),
    ...formatDomSectionsForPrompt(domSections, captureInfo),
    ...formatContrastsForPrompt(deterministic),
    ...formatPageAssetsForPrompt(pageAssets),
  ].join("\n");
}

export const STRUCTURAL_SYSTEM_PROMPT = `Você é um Especialista Sênior em UI/UX, Design Systems e Engenharia Front-end.
Sua missão é realizar a engenharia reversa estrutural completa de uma página web a partir das faixas verticais de screenshot, da análise determinística local e do DOM visível.

Responda SEMPRE em Português do Brasil (pt-BR), em JSON estritamente aderente ao schema solicitado (NÃO gere código HTML de redesign nesta chamada — apenas o design_rationale).

Diretrizes:
1. metadata: detected_niche preciso, page_type ("homepage" | "landing_page" | "product_page" | "other") e design_tone.
2. visual_dna: consistency_score (0–100), consistency_summary (2–3 frases), score_reasons (2–4 motivos curtos explicando o que puxou a nota para cima/baixo), improvement_actions (2–3 ajustes práticos para elevar a consistência, cada um com text e section_index), palette semântica real (primary, secondary, surface, text, accent), tailwind_config_snippet (multi-linha com colors, fontFamily sans/mono e borderRadius sm/md/lg/full) e css_variables_snippet (:root multi-linha com cores, --font-sans/--font-mono e --radius-sm/md/lg).
3. wireframe_blocks: liste de 5 a 12 blocos estruturais em ordem vertical, um por seção, cobrindo a página do topo ao fim da última faixa, sem pular nenhuma. Só se houver mais de 12 seções, reúna vizinhas parecidas em um bloco. Em cada bloco, informe dom_section_index com o indice da seção correspondente em "SEÇÕES DO DOM", comparando título e posição (nunca apenas a ordem). Omita o campo se o bloco estiver fora da captura ou não corresponder a nenhuma seção. Informe SEMPRE visual_range com o início e o fim do bloco vistos nas imagens: start_tile e end_tile são os números das faixas (1 = primeira) e start_y e end_y são posições de 0 (topo da faixa) a 1000 (base da faixa). O bloco começa e termina no limite visual da seção (mudança de fundo ou espaço vazio), incluindo título e todo o conteúdo dela, e pode atravessar faixas. Omita visual_range só se o bloco estiver fora da captura.
4. ux_audit: scores inteiros 0–100 (hierarchy, contrast, clarity), score_details com reason (porquê da nota) e action (como melhorar) para hierarchy, contrast e clarity, até 3 quick_wins (cada um com text e section_index) e de 3 a 5 microcopy_suggestions (menos apenas se não houver textos suficientes) com textos reais da página + section_id (id exato de wireframe_blocks) e section_index (índice 0-based em wireframe_blocks). Em quick_wins e improvement_actions, section_index aponta para o bloco onde o elemento citado está; omita-o se a ação valer para a página toda. EVIDÊNCIA OBRIGATÓRIA: cada action, quick_win e improvement_action deve citar um elemento ou texto visível na captura e uma mudança concreta (o que mudar e para quê). NUNCA escreva ações do tipo "Manter..." e NUNCA afirme algo que a captura não comprova (velocidade de carregamento, foco por teclado, responsividade, comportamento de hover). Se não houver melhoria real para um critério, omita o campo action. Sobre contraste, use os valores de "CONTRASTES MEDIDOS" e não critique nem peça AAA para pares que já passam em AA.
5. redesign_hero.design_rationale: explique em 3 a 5 frases, cobrindo a página inteira (hero, seções intermediárias e fechamento) e não só a Hero, quais problemas do original devem ser resolvidos no redesign completo e por que melhoram conversão e UX.`;

export const REDESIGN_PART_SYSTEM_PROMPT = `Você é um Especialista Sênior em UI/UX e Engenharia Front-end especialista em Tailwind CSS.
O redesign de uma página está sendo gerado em partes, de cima para baixo, por pedidos separados. Sua única tarefa é gerar o HTML + Tailwind CSS da PARTE solicitada, que será colada logo após a anterior.

REGRAS CRÍTICAS:
- Retorne EXCLUSIVAMENTE o HTML da parte: elementos <header>, <section> e <footer> em sequência, na raiz, sem <div> envolvendo tudo. NÃO inclua <html>, <head>, <body>, <style>, <script>, JSON, explicações nem cercas de markdown.
- Gere uma <section> por bloco solicitado, na ordem recebida, e NADA além deles. Os blocos vizinhos são só contexto: não os repita nem antecipe.
- Só a PRIMEIRA parte tem <header>. Só a ÚLTIMA parte tem <footer>. O pedido informa qual é o caso.
- Use 100% do MESMO IDIOMA da página original em todos os textos, menus, CTAs e rodapé. Quando houver recorte da captura, baseie os textos no que está visível nele; não invente números, clientes ou depoimentos.
- Use classes responsivas Tailwind (sm:, md:, lg:) para ficar excelente em Desktop (1440px) e Mobile (390px), sem overflow horizontal.
- CONSISTÊNCIA ENTRE AS PARTES: use as cores exatas da paleta com valores arbitrários (ex.: bg-[#0A2540]), nunca cores padrão parecidas. Cada seção ocupa a largura toda, com py-16 lg:py-20 e um contêiner interno max-w-7xl mx-auto px-4 sm:px-6 lg:px-8. Títulos de seção em text-3xl lg:text-4xl font-bold. Não defina font-family. Quando houver "REFERÊNCIA DE ESTILO", repita dela os estilos de botão, cantos, sombras, bordas e títulos, sem copiar o conteúdo.
- Garanta contraste legível: texto claro só sobre fundo escuro e texto escuro só sobre fundo claro.
- Preserve a marca, o nicho e o esquema claro/escuro do site original.
- HEADER (só na primeira parte): UMA única linha compacta (h-16, flex items-center justify-between gap-2). Use "hidden md:flex" nos links e no botão secundário, mantendo no mobile apenas o logotipo + 1 CTA curto (whitespace-nowrap, px-3 py-1.5 text-xs sm:text-sm). Não use position fixed nem sticky.
- FOOTER (só na última parte): compacto, com marca, colunas de links em grid-cols-2 md:grid-cols-4 e linha de copyright.
- Em faixas de badges ou logos, use "flex-wrap justify-center gap-x-3 gap-y-1 text-center" em telas pequenas.
- HTML CONCISO (~30 a 50 linhas por bloco): sem comentários HTML, no máximo 6 cards por grade e SVGs mínimos (1–2 paths).
- LOGO: quando o pedido informar que há logo, use <img src="${LOGO_PLACEHOLDER}" alt="..." class="h-7 sm:h-8 w-auto object-contain" onerror="this.style.display='none'" /> no <header> e no <footer>, copiando o marcador literalmente. Sem logo, escreva o nome da marca em texto.
- IMAGENS: use só as URLs exatas listadas em cada bloco, com object-cover ou object-contain, loading="lazy" e onerror="this.style.display='none'". NUNCA invente URLs externas (Unsplash, Pexels, placeholders). Bloco sem imagens usa composição limpa com Tailwind.`;

export function buildRedesignPartUserPrompt({
  page,
  style,
  part,
  has_logo,
  crop,
  style_reference,
}: RedesignPartRequest): string {
  const isFirst = part.number === 1;
  const isLast = part.number === part.total;
  const uncaptured = part.blocks.filter((block) => !block.is_captured);

  return [
    `Gere a PARTE ${part.number} de ${part.total} do redesign da página.`,
    isFirst
      ? `É a PRIMEIRA parte: comece com o <header>, mesmo que ele não esteja listado como bloco.`
      : `NÃO é a primeira parte: não inclua <header>, menu de navegação nem outra Hero.`,
    isLast
      ? `É a ÚLTIMA parte: termine com o <footer>, mesmo que ele não esteja listado como bloco.`
      : `NÃO é a última parte: não inclua <footer> nem copyright.`,
    ``,
    `URL: ${page.url}`,
    `Título: ${page.title || "(sem título)"}`,
    `Nicho: ${page.niche} | Tipo: ${page.page_type} | Tom: ${page.tone}`,
    `Paleta (use estes valores exatos): ${JSON.stringify(style.palette)}`,
    `Fontes detectadas: ${style.fonts.join(", ") || "não detectadas"}`,
    `Cantos arredondados detectados: ${style.border_radii.join(", ") || "não detectados"}`,
    `Diretriz de redesign da página inteira: ${page.rationale}`,
    `Logo: ${has_logo ? `há logo, use o marcador ${LOGO_PLACEHOLDER}` : "não há logo, use o nome da marca em texto"}`,
    ``,
    `=== BLOCOS DESTA PARTE (em ordem) ===`,
    JSON.stringify(
      part.blocks.map((block) => ({
        nome: block.label,
        objetivo: block.purpose,
        imagens: block.images,
      }))
    ),
    `Bloco anterior (já gerado): ${part.previous_label ?? "nenhum"}`,
    `Próximo bloco (será gerado depois): ${part.next_label ?? "nenhum"}`,
    ``,
    crop
      ? `A imagem anexada é o recorte da página original com o conteúdo desta parte.`
      : `Não há imagem desta parte: crie o conteúdo a partir da descrição dos blocos.`,
    ...(crop && uncaptured.length > 0
      ? [
          `Fora da imagem (use só a descrição): ${uncaptured.map((block) => block.label).join(", ")}.`,
        ]
      : []),
    ...(style_reference
      ? [
          ``,
          `=== REFERÊNCIA DE ESTILO (primeira parte já gerada; não copie o conteúdo, o <header> nem a Hero) ===`,
          style_reference,
        ]
      : []),
  ].join("\n");
}

export interface BlueprintAnalysisRef {
  url: string;
  title: string;
  result: Pick<
    AnalysisResult,
    "metadata" | "visual_dna" | "wireframe_blocks" | "ux_audit"
  >;
  deterministic?: Pick<DeterministicAnalysis, "fonts" | "borderRadii">;
}

export const BLUEPRINT_SYSTEM_PROMPT = `Você é um Staff Product Designer e Arquiteto de Design Systems.
Sua missão é consolidar a comparação de duas referências web analisadas (Referência A e Referência B) em um BLUEPRINT DE EXECUÇÃO acionável e pronto para uso por times de produto, design e engenharia.

Responda SEMPRE em Português do Brasil (pt-BR), em JSON estritamente aderente ao schema solicitado.

Diretrizes:
1. summary_verdict: resumo direto (3 a 4 frases) destacando o ponto forte real da Referência A, o ponto forte da Referência B e a tese central do blueprint consolidado.
2. recommended_palette: escolha os melhores tokens hexadecimais (#RRGGBB) combinando o melhor contraste e coesão de A e B (primary, secondary, surface, text, accent) e explique o porquê em rationale (2 a 3 frases).
3. recommended_typography: defina heading_font, body_font, mono_font e radius_tokens (ex: ["--radius-sm: 6px", "--radius-md: 12px", "--radius-lg: 20px", "--radius-full: 9999px"]) coerentes com as referências.
4. wireframe_architecture: proponha de 5 a 7 seções verticais consolidadas em ordem (do Header/Hero ao Footer), indicando em inspired_by se cada seção foi inspirada em "A", "B" ou "A+B", seu purpose claro e 2 a 4 key_elements objetivos.
5. execution_checklist: liste de 5 a 8 diretrizes práticas de UX/UI e microcopy indicando claramente o que ADOTAR e o que EVITAR com base nos quick_wins e scores de A e B.
6. NÃO preencha markdown_export (ele é montado deterministicamente na interface para economizar tokens e garantir formatação limpa).`;

export function buildBlueprintUserPrompt(
  analysisA: BlueprintAnalysisRef,
  analysisB: BlueprintAnalysisRef
): string {
  const summarizeRef = (label: "A" | "B", ref: BlueprintAnalysisRef) => ({
    referencia: label,
    url: ref.url,
    titulo: ref.title,
    metadata: ref.result.metadata,
    visual_dna: {
      consistency_score: ref.result.visual_dna.consistency_score,
      consistency_summary: ref.result.visual_dna.consistency_summary,
      palette: ref.result.visual_dna.palette,
    },
    fontes_detectadas: ref.deterministic?.fonts?.slice(0, 5) ?? [],
    border_radii_detectados: ref.deterministic?.borderRadii?.slice(0, 6) ?? [],
    wireframe_blocks: ref.result.wireframe_blocks.map(
      ({ id, label, purpose, relative_height }) => ({ id, label, purpose, relative_height })
    ),
    ux_audit: {
      ...ref.result.ux_audit,
      quick_wins: ref.result.ux_audit.quick_wins.map(getActionText),
    },
  });

  return [
    `Consolide as duas análises estruturadas abaixo em um Blueprint Consolidado (A + B) pronto para execução:`,
    ``,
    `=== REFERÊNCIA A ===`,
    JSON.stringify(summarizeRef("A", analysisA), null, 2),
    ``,
    `=== REFERÊNCIA B ===`,
    JSON.stringify(summarizeRef("B", analysisB), null, 2),
  ].join("\n");
}
