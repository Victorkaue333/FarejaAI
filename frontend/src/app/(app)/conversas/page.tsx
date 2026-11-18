import type { Metadata } from 'next';
import { ConversasPage } from '@/ui/pages/Conversas/ConversasPage';

export const metadata: Metadata = { title: 'Conversas' };

export default function Page() {
  return <ConversasPage />;
}
