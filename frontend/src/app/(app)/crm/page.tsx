import type { Metadata } from 'next';
import { CRMPage } from '@/ui/pages/CRM/CRMPage';

export const metadata: Metadata = { title: 'CRM' };

export default function Page() {
  return <CRMPage />;
}
