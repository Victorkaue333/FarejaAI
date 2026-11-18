import type { Metadata } from 'next';
import { LoginPage } from '@/ui/pages/Login/LoginPage';

export const metadata: Metadata = { title: 'Entrar' };

export default function Page() {
  return <LoginPage />;
}
