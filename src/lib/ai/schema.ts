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
});

export const MicrocopySuggestionSchema = z.object({
  element: z.string().min(1),
  current: z.string().min(1),
  suggested: z.string().min(1),
  reason: z.string().min(1),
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
    quick_wins: z.array(z.string().min(1)).max(3),
    microcopy_suggestions: z.array(MicrocopySuggestionSchema).max(3),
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

export type AnalysisResult = z.infer<typeof AnalysisResultSchema>;
export type StructuralAnalysisResult = z.infer<typeof StructuralAnalysisSchema>;
export type WireframeBlock = z.infer<typeof WireframeBlockSchema>;
export type MicrocopySuggestion = z.infer<typeof MicrocopySuggestionSchema>;
