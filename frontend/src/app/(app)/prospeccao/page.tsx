import type { Metadata } from 'next';
import { ProspeccaoPage } from '@/ui/pages/Prospeccao/ProspeccaoPage';

export const metadata: Metadata = { title: 'Prospecção' };

export default function Page() {
  return <ProspeccaoPage />;
}
