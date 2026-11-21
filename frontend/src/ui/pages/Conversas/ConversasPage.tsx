'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { AlertTriangle, MessagesSquare } from 'lucide-react';
import { ListSkeleton } from '@/components/app/loading';
import { EmptyState, QueryState } from '@/components/app/states';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  useConversations,
  useMarkRead,
  useOpenConversation,
} from '@/features/conversas/hooks/use-conversas';
import { parseStateFilter, type StateFilter } from '@/features/conversas/lib/state-filter';
import type { SuggestedReply } from '@/lib/api/contracts';
import { describeError } from '@/lib/api/errors';
import { useDraft } from '@/lib/hooks/use-draft';
import type { Conversation } from '@/lib/api/provisional';
import { cn } from '@/lib/utils';
import { ChannelStatus } from './sections/ChannelStatus';
import { ChatPanel, type Draft } from './sections/ChatPanel';
import { ConversationList } from './sections/ConversationList';
import { InsightsPanel } from './sections/InsightsPanel';

const LIST_SKELETON = 'flex-1 md:max-w-96 md:border-r md:border-border';

/**
 * Tela cheia no estilo de mensageiro: `data-layout="full"` faz o AppShell tirar a margem e limitar a
 * altura (cada coluna rola sozinha); `conversas-theme` aplica a paleta local (tokens.css).
 */
export function ConversasPage() {
  return (
    <div
      data-layout="full"
      className="conversas-theme flex min-h-0 flex-1 flex-col bg-background text-foreground"
    >
      <h1 className="sr-only">Conversas</h1>
      <Suspense
        fallback={<ListSkeleton rows={6} label="Carregando conversas" className={LIST_SKELETON} />}
      >
        <ConversasWorkspace />
      </Suspense>
    </div>
  );
}

function ConversasWorkspace() {
  const params = useSearchParams();
  const router = useRouter();
  const cParam = params?.get('c') ?? null;
  const leadParam = params?.get('lead') ?? null;
  const filter = parseStateFilter(params?.get('state'));
  const conversations = useConversations();
  const open = useOpenConversation();
  const { mutate: openFor } = open;
  const openedFor = useRef<string | null>(null);

  /** URL é a única fonte da seleção (`c`) e do filtro (`state`): voltar/avançar e recarregar funcionam. */
  const navigate = (changes: Record<string, string | null>) => {
    const next = new URLSearchParams(params?.toString());
    for (const [key, value] of Object.entries(changes))
      if (value === null) next.delete(key);
      else next.set(key, value);
    const qs = next.toString();
    router.push(qs ? `/conversas?${qs}` : '/conversas', { scroll: false });
  };

  // ?lead=<id>: abre (ou retorna) a conversa do lead uma única vez por lead; vale enquanto não houver ?c=.
  useEffect(() => {
    if (leadParam && openedFor.current !== leadParam) {
      openedFor.current = leadParam;
      openFor(leadParam);
    }
  }, [leadParam, openFor]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {open.isPending && (
        <p
          role="status"
          className="shrink-0 border-b border-border bg-subtle px-4 py-2 text-sm text-muted-foreground"
        >
          Abrindo a conversa do lead…
        </p>
      )}
      {open.isError && (
        <div
          role="alert"
          className="flex shrink-0 items-start gap-3 border-b border-border bg-tint-danger px-4 py-3 text-sm"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <div>
            <p className="font-medium">Não foi possível abrir a conversa deste lead</p>
            <p>{describeError(open.error)}</p>
          </div>
        </div>
      )}
      <QueryState
        query={conversations}
        loading={<ListSkeleton rows={6} label="Carregando conversas" className={LIST_SKELETON} />}
        isEmpty={(d) => d.length === 0}
        empty={
          <EmptyState
            title="Nenhuma conversa ainda"
            description="Abra uma conversa a partir de um lead com contato permitido no CRM."
            action={
              <Link
                href="/crm"
                className="text-sm font-medium text-link underline underline-offset-4"
              >
                Ir para o CRM
              </Link>
            }
          />
        }
      >
        {(list) => {
          const fromLink = cParam && list.some((c) => c.id === cParam) ? cParam : null;
          const selectedId = fromLink ?? (leadParam ? open.data?.id : undefined);
          const selected = list.find((c) => c.id === selectedId);
          return (
            <>
              {cParam && !fromLink && (
                <p
                  role="status"
                  className="shrink-0 border-b border-border bg-subtle px-4 py-2 text-sm text-muted-foreground"
                >
                  A conversa indicada no link não foi encontrada. Escolha uma na lista.
                </p>
              )}
              <Workspace
                conversations={list}
                selected={selected}
                filter={filter}
                onFilterChange={(f) => navigate({ state: f === 'all' ? null : f })}
                onSelect={(id) => navigate({ c: id, lead: null })}
                onBack={() => navigate({ c: null, lead: null })}
              />
            </>
          );
        }}
      </QueryState>
    </div>
  );
}

function Workspace({
  conversations,
  selected,
  filter,
  onFilterChange,
  onSelect,
  onBack,
}: {
  conversations: Conversation[];
  selected: Conversation | undefined;
  filter: StateFilter;
  onFilterChange: (filter: StateFilter) => void;
  onSelect: (id: string) => void;
  onBack: () => void;
}) {
  // Um rascunho por conversa (texto + sugestão de origem + sinais da IA): trocar de conversa, recarregar ou
  // a sessão expirar não apaga; envio confirmado ou de resultado incerto limpa (onDraftChange(null)).
  const [draft, setDraft] = useDraft<Draft | null>(`conversa:${selected?.id ?? ''}`, null);
  const [insightsOpen, setInsightsOpen] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const { mutate: markRead } = useMarkRead();
  const unread = selected ? selected.unread_count : 0;

  // Conversa aberta = lida; mensagem nova chegando pelo polling com ela aberta também é zerada.
  useEffect(() => {
    if (selected?.id && unread > 0) markRead(selected.id);
  }, [selected?.id, unread, markRead]);

  const applySuggestion = (conv: Conversation, s: SuggestedReply) => {
    setDraft({ conversationId: conv.id, text: s.text, source: s.text, flags: s.guardrail_flags });
    if (insightsOpen) {
      // o Sheet devolve o foco ao fechar; onCloseAutoFocus redireciona para o campo de resposta
      setInsightsOpen(false);
    } else {
      setTimeout(() => composerRef.current?.focus(), 0);
    }
  };

  // Celular: lista OU conversa (data-view); tablet: lista + conversa; desktop (xl): + painel da IA.
  return (
    <div
      data-view={selected ? 'chat' : 'list'}
      className="grid min-h-0 flex-1 grid-cols-1 grid-rows-[minmax(0,1fr)] overflow-hidden md:grid-cols-[minmax(0,18rem)_minmax(0,1fr)] lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] xl:grid-cols-[minmax(0,20rem)_minmax(0,1fr)_minmax(0,19rem)] 2xl:grid-cols-[minmax(0,26rem)_minmax(0,1fr)_minmax(0,24rem)]"
    >
      <ConversationList
        conversations={conversations}
        filter={filter}
        onFilterChange={onFilterChange}
        selectedId={selected?.id}
        onSelect={onSelect}
        className={cn('md:flex md:border-r md:border-border', selected ? 'hidden' : 'flex')}
      />
      {selected ? (
        <>
          <ChatPanel
            conversation={selected}
            draft={draft}
            onDraftChange={setDraft}
            composerRef={composerRef}
            onOpenInsights={() => setInsightsOpen(true)}
            onBack={onBack}
          />
          <aside
            aria-label="Painel do Agente IA"
            className="hidden min-h-0 min-w-0 overflow-y-auto border-l border-border bg-background p-4 xl:block"
          >
            <InsightsPanel
              key={selected.id}
              conversation={selected}
              onUseSuggestion={(s) => applySuggestion(selected, s)}
            />
          </aside>
          <Sheet open={insightsOpen} onOpenChange={setInsightsOpen}>
            <SheetContent
              className="conversas-theme w-full overflow-y-auto sm:max-w-md"
              onCloseAutoFocus={(e) => {
                if (draft?.conversationId !== selected.id) return;
                e.preventDefault();
                composerRef.current?.focus();
              }}
            >
              <SheetHeader className="sr-only">
                <SheetTitle>Agente IA</SheetTitle>
                <SheetDescription>
                  Análise da conversa com {selected.company_name} e próximas ações
                </SheetDescription>
              </SheetHeader>
              <div className="px-4 pt-10 pb-6">
                <InsightsPanel
                  key={selected.id}
                  conversation={selected}
                  onUseSuggestion={(s) => applySuggestion(selected, s)}
                />
              </div>
            </SheetContent>
          </Sheet>
        </>
      ) : (
        <div className="hidden min-h-0 flex-col items-center justify-center gap-4 bg-subtle p-6 md:flex xl:col-span-2">
          <EmptyState
            icon={<MessagesSquare className="size-5" aria-hidden="true" />}
            title="Selecione uma conversa"
            description="Escolha um contato na lista para ver as mensagens, responder e consultar o Agente IA."
          />
          <ChannelStatus />
        </div>
      )}
    </div>
  );
}
