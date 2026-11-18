import type { Metadata } from 'next';
import { StudioPage } from '@/ui/pages/Studio/StudioPage';

export const metadata: Metadata = { title: 'Studio' };

export default function Page() {
  return <StudioPage />;
}
