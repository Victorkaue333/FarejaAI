import { z } from 'zod';

/** Mesmo enum do CreateBody do backend (core.knowledge_documents.kind). */
export const KNOWLEDGE_KINDS = ['PLAYBOOK', 'FAQ', 'SERVICE', 'POLICY'] as const;

/** Corpo proposto para POST /v1/knowledge/documents (o OpenAPI ainda não define o requestBody). */
export const knowledgeDocumentSchema = z.object({
  title: z
    .string()
    .trim()
    .min(3, 'Informe um título com pelo menos 3 caracteres.')
    .max(120, 'Use no máximo 120 caracteres.'),
  kind: z.enum(KNOWLEDGE_KINDS, 'Escolha o tipo do documento.'),
  content: z
    .string()
    .trim()
    .min(20, 'Cole pelo menos 20 caracteres de conteúdo.')
    .max(20000, 'Use no máximo 20.000 caracteres.'),
});

export type KnowledgeDocumentInput = z.infer<typeof knowledgeDocumentSchema>;

export const simulationMessageSchema = z.object({
  message: z
    .string()
    .trim()
    .min(2, 'Escreva uma mensagem de teste.')
    .max(2000, 'Use no máximo 2.000 caracteres.'),
});

export type SimulationMessageInput = z.infer<typeof simulationMessageSchema>;
