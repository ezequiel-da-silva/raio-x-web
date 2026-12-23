import { z } from "zod";
import { REDESIGN_PART_LIMITS } from "@/lib/redesign/limits";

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

export type AnalysisResult = z.infer<typeof AnalysisResultSchema>;
export type RedesignPart = z.infer<typeof RedesignPartSchema>;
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
