import {
  Bot,
  FileText,
  House,
  Layers,
  Megaphone,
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
  { href: '/campanhas', label: 'Campanhas', icon: Megaphone },
  { href: '/conversas', label: 'Conversas', icon: MessagesSquare },
  { href: '/crm', label: 'CRM', icon: Users },
  { href: '/documentos', label: 'Documentos', icon: FileText },
  { href: '/agente', label: 'Agente IA', icon: Bot },
  { href: '/studio', label: 'Studio', icon: Layers },
  { href: '/configuracoes', label: 'Configurações', icon: Settings },
];
