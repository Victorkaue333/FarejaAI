import type { AppNotification } from '@/lib/api/provisional';

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();

export const mockNotifications: AppNotification[] = [
  {
    id: 'n-1',
    kind: 'HANDOFF',
    title: 'Conversa aguardando humano',
    body: 'Construtora TerraNova (fictícia) pediu para falar com uma pessoa.',
    created_at: minutesAgo(12),
    read: false,
    href: '/conversas?c=30000000-0000-4000-8000-000000000004',
  },
  {
    id: 'n-2',
    kind: 'INFO',
    title: 'Busca concluída',
    body: 'Busca fictícia em Cidade Exemplo terminou com 12 empresas novas.',
    created_at: minutesAgo(95),
    read: true,
    href: '/prospeccao',
  },
];
