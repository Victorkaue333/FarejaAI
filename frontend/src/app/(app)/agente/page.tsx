import type { Metadata } from 'next';
import { AgenteIAPage } from '@/ui/pages/AgenteIA/AgenteIAPage';

export const metadata: Metadata = { title: 'Agente IA' };

export default function Page() {
  return <AgenteIAPage />;
}
