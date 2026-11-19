import type { Metadata } from 'next';
import { ConfiguracoesPage } from '@/ui/pages/Configuracoes/ConfiguracoesPage';

export const metadata: Metadata = { title: 'Configurações' };

export default function Page() {
  return <ConfiguracoesPage />;
}
