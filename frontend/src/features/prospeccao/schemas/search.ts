import { z } from 'zod';

/** Espelha ProspectingSearch.$defs.request (contrato); o raio é escolhido em km na tela. */
export const searchFormSchema = z.object({
  segment: z.string().trim().min(2, 'Informe o segmento (mínimo 2 letras).').max(120),
  city: z.string().trim().min(2, 'Informe a cidade (mínimo 2 letras).').max(120),
  radius_km: z.number().int().min(1, 'Raio mínimo de 1 km.').max(50, 'Raio máximo de 50 km.'),
  max_calls: z
    .number('Informe um número.')
    .int()
    .min(1, 'Mínimo de 1 chamada.')
    .max(21, 'No máximo 21 chamadas por busca.'),
});

export type SearchFormValues = z.infer<typeof searchFormSchema>;
