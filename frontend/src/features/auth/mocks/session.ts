import type { Session } from '@/lib/api/provisional';

export const mockSession: Session = {
  user: {
    id: '00000000-0000-4000-8000-000000000001',
    name: 'Usuária Demonstração',
    email: 'demo@exemplo.invalid',
  },
  organization: { id: '00000000-0000-4000-8000-0000000000a1', name: 'Organização fictícia' },
  role: 'owner',
};
