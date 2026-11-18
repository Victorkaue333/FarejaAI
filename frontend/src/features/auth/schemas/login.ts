import { z } from 'zod';

/** Espelha o corpo de POST /v1/auth/login (openapi.backend.v1.yaml). */
export const loginSchema = z.object({
  email: z.email('Informe um e-mail válido.'),
  password: z
    .string()
    .min(8, 'A senha tem pelo menos 8 caracteres.')
    .max(200, 'A senha pode ter no máximo 200 caracteres.'),
});

export type LoginInput = z.infer<typeof loginSchema>;
