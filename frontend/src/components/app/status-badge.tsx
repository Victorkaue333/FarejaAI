import {
  Ban,
  Bot,
  Circle,
  CircleX,
  FileText,
  Flame,
  Hand,
  Lock,
  MessageCircle,
  Pause,
  Search,
  Send,
  ShieldCheck,
  Star,
  Trophy,
  User,
  type LucideIcon,
} from 'lucide-react';
import type { ConversationState, ExclusionReason, LeadStatus } from '@/lib/api/contracts';
import { conversationStateLabel, exclusionReasonLabel, leadStatusLabel } from '@/lib/labels';
import { cn } from '@/lib/utils';

export type Tone = 'neutral' | 'muted' | 'info' | 'progress' | 'attention' | 'success' | 'danger';

const toneClass: Record<Tone, string> = {
  neutral: 'bg-subtle text-foreground border-border',
  muted: 'bg-subtle text-muted-foreground border-border',
  // petróleo some no tema escuro (1,5:1): contorno forte garante a borda (DESIGN §3)
  info: 'bg-info text-info-foreground border-transparent dark:border-border-strong',
  progress: 'bg-highlight text-highlight-foreground border-transparent',
  attention: 'bg-attention text-attention-foreground border-transparent',
  success: 'bg-success text-success-foreground border-transparent',
  danger: 'bg-danger text-danger-foreground border-transparent',
};

/** Selo com preenchimento, ícone e rótulo: estado nunca só por cor (DESIGN §1). */
export function Pill({
  tone = 'neutral',
  icon: Icon,
  children,
  className,
}: {
  tone?: Tone;
  icon?: LucideIcon;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span
      className={cn(
        'inline-flex w-fit shrink-0 items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap',
        toneClass[tone],
        className,
      )}
    >
      {Icon && <Icon className="size-3.5" aria-hidden="true" />}
      {children}
    </span>
  );
}

const leadStatusStyle: Record<LeadStatus, [Tone, LucideIcon]> = {
  NEW: ['neutral', Circle],
  RESEARCHED: ['neutral', Search],
  QUALIFIED: ['info', Star],
  CONTACT_ALLOWED: ['info', ShieldCheck],
  CONTACTED: ['progress', Send],
  REPLIED: ['progress', MessageCircle],
  INTERESTED: ['attention', Flame],
  PROPOSAL: ['attention', FileText],
  WON: ['success', Trophy],
  LOST: ['muted', CircleX],
  OPTED_OUT: ['danger', Ban],
};

const conversationStyle: Record<ConversationState, [Tone, LucideIcon]> = {
  AI_ACTIVE: ['success', Bot],
  HUMAN_PENDING: ['attention', Hand],
  HUMAN_ACTIVE: ['info', User],
  AUTOMATION_PAUSED: ['progress', Pause],
  CLOSED: ['neutral', Lock],
};

const exclusionStyle: Record<ExclusionReason, [Tone, LucideIcon]> = {
  ALREADY_LEAD: ['neutral', Circle],
  ALREADY_CONTACTED: ['progress', Send],
  IN_NEGOTIATION: ['attention', Flame],
  PROPOSAL_REJECTED: ['muted', CircleX],
  CLIENT: ['success', Trophy],
  DO_NOT_CONTACT: ['danger', Ban],
};

export function LeadStatusBadge({ status, className }: { status: LeadStatus; className?: string }) {
  const [tone, icon] = leadStatusStyle[status];
  return (
    <Pill tone={tone} icon={icon} className={className}>
      {leadStatusLabel[status]}
    </Pill>
  );
}

export function ConversationStateBadge({
  state,
  className,
}: {
  state: ConversationState;
  className?: string;
}) {
  const [tone, icon] = conversationStyle[state];
  return (
    <Pill tone={tone} icon={icon} className={className}>
      {conversationStateLabel[state]}
    </Pill>
  );
}

export function ExclusionReasonBadge({
  reason,
  className,
}: {
  reason: ExclusionReason;
  className?: string;
}) {
  const [tone, icon] = exclusionStyle[reason];
  return (
    <Pill tone={tone} icon={icon} className={className}>
      {exclusionReasonLabel[reason]}
    </Pill>
  );
}
