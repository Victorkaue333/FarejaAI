import type { Metadata } from 'next';
import { CampanhasPage } from '@/ui/pages/Campanhas/CampanhasPage';

export const metadata: Metadata = { title: 'Campanhas' };

export default function Page() {
  return <CampanhasPage />;
}
