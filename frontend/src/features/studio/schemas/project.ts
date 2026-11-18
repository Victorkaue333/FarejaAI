import { z } from 'zod';

/** Espelha o corpo de POST /v1/studio/projects (openapi.backend.v1.yaml). */
export const createProjectSchema = z.object({
  opportunity_id: z.uuid('Escolha uma oportunidade ganha.'),
  template_id: z.string().min(1, 'Escolha um template na biblioteca.'),
  company_name: z
    .string()
    .trim()
    .min(2, 'Informe o nome da empresa.')
    .max(120, 'Use no máximo 120 caracteres.'),
});

export type CreateProjectInput = z.infer<typeof createProjectSchema>;

/** Campos do formulário; o template vem da biblioteca, fora do formulário. */
export const projectFormSchema = createProjectSchema.omit({ template_id: true });
export type ProjectFormInput = z.infer<typeof projectFormSchema>;
