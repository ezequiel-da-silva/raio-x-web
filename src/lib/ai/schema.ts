import { z } from "zod";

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
});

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
    improvement_actions: z.array(z.string().min(1)).max(3).optional(),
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
    quick_wins: z.array(z.string().min(1)).max(3),
    microcopy_suggestions: z.array(MicrocopySuggestionSchema).max(5),
  }),
  redesign_hero: z.object({
    html_tailwind: z.string().min(1),
    design_rationale: z.string().min(1),
  }),
});

export const StructuralAnalysisSchema = AnalysisResultSchema.omit({
  redesign_hero: true,
}).extend({
  redesign_hero: z.object({
    design_rationale: z.string().min(1),
  }),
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
export type StructuralAnalysisResult = z.infer<typeof StructuralAnalysisSchema>;
export type ConsolidatedBlueprint = z.infer<typeof ConsolidatedBlueprintSchema>;
export type WireframeBlock = z.infer<typeof WireframeBlockSchema>;
export type MicrocopySuggestion = z.infer<typeof MicrocopySuggestionSchema>;
