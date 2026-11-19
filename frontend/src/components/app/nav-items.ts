import {
  Bot,
  House,
  Layers,
  MessagesSquare,
  Search,
  Settings,
  Users,
  type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

/** As páginas principais. Configuração secundária vive em abas, gavetas e diálogos. */
export const NAV_ITEMS: NavItem[] = [
  { href: '/dashboard', label: 'Dashboard', icon: House },
  { href: '/prospeccao', label: 'Prospecção', icon: Search },
  { href: '/conversas', label: 'Conversas', icon: MessagesSquare },
  { href: '/crm', label: 'CRM', icon: Users },
  { href: '/agente', label: 'Agente IA', icon: Bot },
  { href: '/studio', label: 'Studio', icon: Layers },
  { href: '/configuracoes', label: 'Configurações', icon: Settings },
];
