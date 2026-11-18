import type { Role } from '@/lib/api/provisional';

/** Mesma ordem do backend (auth.decorators.ts, ROLE_RANK). A permissão real é sempre decidida lá. */
const rank: Record<Role, number> = { viewer: 0, sales: 1, admin: 2, owner: 3 };

export const roleLabel: Record<Role, string> = {
  owner: 'Proprietário',
  admin: 'Administrador',
  sales: 'Vendas',
  viewer: 'Leitura',
};

const minRoleText: Record<Role, string> = {
  owner: 'o proprietário',
  admin: 'administradores',
  sales: 'vendas e administradores',
  viewer: 'qualquer papel',
};

export const atLeast = (role: Role, min: Role) => rank[role] >= rank[min];

/**
 * Ações do Agente IA (papel mínimo do backend): POST /v1/ai/providers/test e
 * POST /v1/knowledge/documents exigem admin; POST /v1/ai/simulations, sem decorator, exige sales.
 */
export function permissionHint(role: Role | undefined, min: Role, failed = false): string | null {
  if (role) {
    return atLeast(role, min)
      ? null
      : `Disponível só para ${minRoleText[min]}. Seu papel: ${roleLabel[role]}.`;
  }
  return failed
    ? 'Não foi possível confirmar seu papel; a ação fica indisponível.'
    : 'Verificando seu papel…';
}
