import { z } from "zod";
import { CAPTURE_REQUEST_LIMITS } from "@/lib/capture/limits";
import { REDESIGN_PART_LIMITS } from "@/lib/redesign/limits";

const WCAG_LEVELS = ["AAA", "AA", "AA Large", "Fail"] as const;

export const PageTypeSchema = z.enum([
  "homepage",
  "landing_page",
  "product_page",
  "other",
]);

export const RelativeHeightSchema = z.enum(["sm", "md", "lg"]);

export const WireframeBlockSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  purpose: z.string().min(1),
  relative_height: RelativeHeightSchema,
  dom_section_index: z.number().int().nullable().optional(),
  /** Posição vista pela IA, já validada, na mesma escala de `ExtractedSection`. */
  visual_top_pct: z.number().min(0).max(100).optional(),
  visual_height_pct: z.number().min(0).max(100).optional(),
});

/** Início e fim do bloco nas faixas da captura; `*_y` vai de 0 (topo da faixa) a 1000 (base). */
export const VisualRangeSchema = z.object({
  start_tile: z.number(),
  start_y: z.number(),
  end_tile: z.number(),
  end_y: z.number(),
});

/** Ação que pode apontar para um bloco do wireframe (índice 0-based). */
export const ActionItemSchema = z.object({
  text: z.string().min(1),
  section_index: z.number().int().min(0).optional(),
});

// Análises antigas do Histórico guardam só o texto
const StoredActionSchema = z.union([z.string().min(1), ActionItemSchema]);

export const MicrocopySuggestionSchema = z.object({
  element: z.string().min(1),
  current: z.string().min(1),
  suggested: z.string().min(1),
  reason: z.string().min(1),
  section_id: z.string().optional(),
  section_index: z.number().int().min(0).optional(),
});

export const ScoreDetailSchema = z.object({
  reason: z.string().min(1),
  action: z.string().optional(),
});

/** Trecho do Redesign com até 2 blocos do wireframe. `html` vazio = ainda não gerado. */
export const RedesignPartSchema = z.object({
  block_indexes: z.array(z.number().int().min(0)).min(1).max(2),
  html: z.string(),
});

export const AnalysisResultSchema = z.object({
  metadata: z.object({
    detected_niche: z.string().min(1),
    page_type: PageTypeSchema,
    design_tone: z.string().min(1),
  }),
  visual_dna: z.object({
    consistency_score: z.number().min(0).max(100),
    consistency_summary: z.string().min(1),
    score_reasons: z.array(z.string().min(1)).max(4).optional(),
    improvement_actions: z.array(StoredActionSchema).max(3).optional(),
    palette: z.object({
      primary: z.string().min(4),
      secondary: z.string().min(4),
      surface: z.string().min(4),
      text: z.string().min(4),
      accent: z.string().min(4),
    }),
    tailwind_config_snippet: z.string().min(1),
    css_variables_snippet: z.string().min(1),
  }),
  wireframe_blocks: z.array(WireframeBlockSchema).min(1),
  ux_audit: z.object({
    scores: z.object({
      hierarchy: z.number().min(0).max(100),
      contrast: z.number().min(0).max(100),
      clarity: z.number().min(0).max(100),
    }),
    score_details: z
      .object({
        hierarchy: ScoreDetailSchema,
        contrast: ScoreDetailSchema,
        clarity: ScoreDetailSchema,
      })
      .optional(),
    quick_wins: z.array(StoredActionSchema).max(3),
    microcopy_suggestions: z.array(MicrocopySuggestionSchema).max(5),
  }),
  redesign_hero: z.object({
    html_tailwind: z.string().min(1),
    design_rationale: z.string().min(1),
  }),
  redesign_parts: z.array(RedesignPartSchema).optional(),
});

const GeminiWireframeBlockSchema = WireframeBlockSchema.omit({
  visual_top_pct: true,
  visual_height_pct: true,
});

/**
 * Schema enviado ao Gemini: sem as partes, controladas pelo navegador, e só com o formato
 * atual das ações.
 */
export const GeminiAnalysisSchema = AnalysisResultSchema.omit({ redesign_parts: true }).extend({
  visual_dna: AnalysisResultSchema.shape.visual_dna.extend({
    improvement_actions: z.array(ActionItemSchema).max(3).optional(),
  }),
  wireframe_blocks: z.array(GeminiWireframeBlockSchema).min(1),
  ux_audit: AnalysisResultSchema.shape.ux_audit.extend({
    quick_wins: z.array(ActionItemSchema).max(3),
  }),
});

/** Schema da análise estrutural (Completa), em que a IA também informa a posição dos blocos. */
export const StructuralAnalysisSchema = GeminiAnalysisSchema.omit({
  redesign_hero: true,
}).extend({
  wireframe_blocks: z
    .array(GeminiWireframeBlockSchema.extend({ visual_range: VisualRangeSchema.optional() }))
    .min(1),
  redesign_hero: z.object({
    design_rationale: z.string().min(1),
  }),
});

const shortText = z.string().max(REDESIGN_PART_LIMITS.shortText);

export const RedesignPartRequestSchema = z.object({
  page: z.object({
    url: z.string().max(REDESIGN_PART_LIMITS.url),
    title: shortText,
    niche: shortText,
    page_type: PageTypeSchema,
    tone: shortText,
    rationale: z.string().max(REDESIGN_PART_LIMITS.longText),
  }),
  style: z.object({
    palette: z.object({
      primary: z.string().max(40),
      secondary: z.string().max(40),
      surface: z.string().max(40),
      text: z.string().max(40),
      accent: z.string().max(40),
    }),
    fonts: z.array(shortText).max(4),
    border_radii: z.array(z.string().max(40)).max(6),
  }),
  part: z
    .object({
      number: z.number().int().min(1).max(50),
      total: z.number().int().min(1).max(50),
      previous_label: shortText.optional(),
      next_label: shortText.optional(),
      blocks: z
        .array(
          z.object({
            label: shortText,
            purpose: z.string().max(REDESIGN_PART_LIMITS.longText),
            is_captured: z.boolean(),
            images: z
              .array(
                z.object({
                  url: z.string().max(REDESIGN_PART_LIMITS.url).regex(/^https?:\/\//i),
                  alt: shortText,
                })
              )
              .max(REDESIGN_PART_LIMITS.imagesPerBlock),
          })
        )
        .min(1)
        .max(2),
    })
    .refine((part) => part.number <= part.total, "Parte fora do intervalo."),
  has_logo: z.boolean(),
  /** Recorte JPEG em base64; ausente quando os blocos estão fora da captura. */
  crop: z
    .string()
    .max(REDESIGN_PART_LIMITS.cropBase64)
    .regex(/^[A-Za-z0-9+/]+={0,2}$/)
    .optional(),
  /** HTML da primeira parte, usado só como referência de estilo. */
  style_reference: z.string().max(REDESIGN_PART_LIMITS.styleReference).optional(),
});

export const BlueprintWireframeBlockSchema = z.object({
  section_name: z.string().min(1),
  inspired_by: z.enum(["A", "B", "A+B"]),
  purpose: z.string().min(1),
  key_elements: z.array(z.string().min(1)).min(1),
});

export const ConsolidatedBlueprintSchema = z.object({
  summary_verdict: z.string().min(1),
  recommended_palette: z.object({
    primary: z.string().min(4),
    secondary: z.string().min(4),
    surface: z.string().min(4),
    text: z.string().min(4),
    accent: z.string().min(4),
    rationale: z.string().min(1),
  }),
  recommended_typography: z.object({
    heading_font: z.string().min(1),
    body_font: z.string().min(1),
    mono_font: z.string().min(1),
    radius_tokens: z.array(z.string().min(1)).min(1),
  }),
  wireframe_architecture: z.array(BlueprintWireframeBlockSchema).min(3),
  execution_checklist: z.array(z.string().min(1)).min(3),
  markdown_export: z.string().optional(),
});

const pixels = z.number().min(-10_000_000).max(10_000_000);
const cssValue = z.string().max(400);

/** Captura pronta que o navegador devolve ao servidor para a análise estrutural (modo Completa). */
export const AnalyzeCaptureRequestSchema = z.object({
  url: z.string().max(4_096),
  title: z.string().max(1_000),
  tiles: z
    .array(z.object({ data: z.string().min(1), height: z.number().int().positive() }))
    .min(1)
    .max(CAPTURE_REQUEST_LIMITS.tiles)
    .refine(
      (tiles) =>
        tiles.reduce((total, tile) => total + tile.data.length, 0) <=
        CAPTURE_REQUEST_LIMITS.tilesBase64,
      "Captura acima do limite."
    ),
  sections: z
    .array(
      z.object({
        index: z.number().int().min(0),
        tag: z.string().max(40),
        labelHint: z.string().max(300),
        topPct: z.number().min(0).max(100),
        heightPct: z.number().min(0).max(100),
      })
    )
    .max(50),
  captureInfo: z
    .object({
      isPartialCapture: z.boolean(),
      capturedPct: z.number(),
      capturedHeight: z.number(),
      totalHeight: z.number(),
    })
    .optional(),
  domTree: z
    .array(
      z.object({
        tag: z.string().max(40),
        text: z.string().max(300),
        isInteractive: z.boolean().optional(),
        boundingBox: z.object({ x: pixels, y: pixels, width: pixels, height: pixels }),
        computedStyle: z.object({
          color: cssValue,
          backgroundColor: cssValue,
          fontSize: cssValue,
          fontWeight: cssValue,
          borderRadius: cssValue,
          fontFamily: z.string().max(1_000),
        }),
      })
    )
    .max(400),
  deterministic: z.object({
    dominantColors: z
      .array(
        z.object({
          hex: z.string().max(20),
          count: z.number(),
          percentage: z.number(),
          role: z.enum(["background", "text", "mixed"]),
          contrastOnWhite: z.number(),
          contrastOnDark: z.number(),
          wcagOnWhite: z.enum(WCAG_LEVELS),
          wcagOnDark: z.enum(WCAG_LEVELS),
        })
      )
      .max(50),
    textColors: z.array(z.object({ hex: z.string().max(20), count: z.number() })).max(50).optional(),
    surfaceColor: z.string().max(20).optional(),
    fonts: z.array(z.string().max(300)).max(50),
    fontSizes: z.array(z.string().max(300)).max(50),
    borderRadii: z.array(z.string().max(300)).max(50),
    elementsAnalyzed: z.number(),
    summary: z.string().max(3_000),
  }),
  accessibility: z
    .object({
      score: z.number(),
      total_issues: z.number(),
      critical_count: z.number(),
      warning_count: z.number(),
      issues: z
        .array(
          z.object({
            id: z.string().max(200),
            rule: z.enum(["contrast", "image_alt", "accessible_name", "headings", "target_size"]),
            severity: z.enum(["critical", "warning"]),
            element: z.string().max(1_000),
            message: z.string().max(1_000),
            occurrences: z.number().optional(),
            section_index: z.number().optional(),
            suggested_css: z.string().max(1_000).optional(),
          })
        )
        .max(200),
      contrast_skipped: z.number().optional(),
    })
    .optional(),
});

export type AnalysisResult = z.infer<typeof AnalysisResultSchema>;
export type RedesignPart = z.infer<typeof RedesignPartSchema>;
/** Um lote da captura em etapas (modo Completa retomável). */
export const CaptureChunkRequestSchema = z.object({
  url: z.string().min(1).max(4_096),
  device: z.enum(["desktop", "mobile"]),
  fromY: z.number().int().min(0).max(1_000_000),
  /** Sem ele, a captura vai até o fim da página, no limite de tempo e de tamanho. */
  chunkHeight: z.number().int().min(1_000).optional(),
  expectedSignature: z.string().max(2_000).optional(),
  collectDetails: z.boolean().optional(),
  cookies: z
    .array(
      z.object({
        name: z.string().max(200),
        value: z.string().max(4_000),
        domain: z.string().max(300),
        path: z.string().max(300).optional(),
        expires: z.number().optional(),
        httpOnly: z.boolean().optional(),
        secure: z.boolean().optional(),
        sameSite: z.enum(["Strict", "Lax", "None"]).optional(),
      })
    )
    .max(100)
    .optional(),
});

export type CaptureChunkRequest = z.infer<typeof CaptureChunkRequestSchema>;
export type AnalyzeCaptureRequest = z.infer<typeof AnalyzeCaptureRequestSchema>;
export type RedesignPartRequest = z.infer<typeof RedesignPartRequestSchema>;
export type StructuralAnalysisResult = Omit<
  AnalysisResult,
  "redesign_hero" | "redesign_parts"
> & {
  redesign_hero: { design_rationale: string };
};
export type ActionItem = z.infer<typeof ActionItemSchema>;
export type VisualRange = z.infer<typeof VisualRangeSchema>;
export type ConsolidatedBlueprint = z.infer<typeof ConsolidatedBlueprintSchema>;
export type WireframeBlock = z.infer<typeof WireframeBlockSchema>;
export type MicrocopySuggestion = z.infer<typeof MicrocopySuggestionSchema>;
