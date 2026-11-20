import type { Metadata } from 'next';
import { DocumentosPage } from '@/ui/pages/Documentos/DocumentosPage';

export const metadata: Metadata = { title: 'Documentos' };

export default function Page() {
  return <DocumentosPage />;
}
