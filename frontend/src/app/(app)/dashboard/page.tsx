import type { Metadata } from 'next';
import { DashboardPage } from '@/ui/pages/Dashboard/DashboardPage';

export const metadata: Metadata = { title: 'Dashboard' };

export default function Page() {
  return <DashboardPage />;
}
