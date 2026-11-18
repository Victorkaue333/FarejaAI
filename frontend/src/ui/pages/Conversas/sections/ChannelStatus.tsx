'use client';

import { FlaskConical, Loader2, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useMessagingStatus } from '@/features/conversas/hooks/use-conversas';
import type { MessagingStatus } from '@/lib/api/contracts';
import { describeError } from '@/lib/api/errors';
import { formatDateTime } from '@/lib/format';

const connectionLabel: Record<MessagingStatus['connection'], string> = {
  not_applicable: 'Não se aplica (canal simulado)',
  connected: 'Conectado',
  connecting: 'Conectando…',
  pairing: 'Aguardando pareamento',
  disconnected: 'Desconectado',
  logged_out: 'Sessão encerrada',
  auth_failed: 'Falha de autenticação',
  unreachable: 'Gateway inacessível',
};

const providerLabel = (s: MessagingStatus) =>
  s.provider === 'simulated'
    ? 'Simulado: nenhuma mensagem sai do sistema'
    : `Gateway WhatsApp${s.gateway_mode === 'simulated' ? ' (modo simulado)' : s.gateway_mode === 'baileys' ? ' (Baileys)' : ''}`;

/** Painel somente leitura do canal WhatsApp (FR-INT-001). Não pareia nem habilita envio real. */
export function ChannelStatus() {
  const query = useMessagingStatus();
  const s = query.data;
  const summary = query.isPending
    ? 'verificando…'
    : query.isError || !s
      ? 'estado não informado'
      : s.provider === 'simulated'
        ? 'simulado'
        : connectionLabel[s.connection].toLowerCase();

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" aria-label={`Canal WhatsApp: ${summary}`}>
          {query.isPending ? (
            <Loader2 className="animate-spin" aria-hidden="true" />
          ) : s?.provider === 'whatsapp_gateway' ? (
            <Smartphone aria-hidden="true" />
          ) : (
            <FlaskConical aria-hidden="true" />
          )}
          <span className="sr-only sm:not-sr-only">WhatsApp: {summary}</span>
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80" aria-label="Canal WhatsApp">
        <p className="text-sm font-semibold">Canal WhatsApp</p>
        <div aria-live="polite" className="mt-2 text-sm">
          {query.isPending ? (
            <p className="text-muted-foreground">Consultando o servidor…</p>
          ) : query.isError ? (
            <p className="text-muted-foreground">{describeError(query.error)}</p>
          ) : !s ? (
            <p className="text-muted-foreground">
              O servidor ainda não informa o estado do canal. Nenhuma conexão real é exibida aqui
              sem essa confirmação.
            </p>
          ) : (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5">
              <dt className="text-muted-foreground">Provedor</dt>
              <dd>{providerLabel(s)}</dd>
              <dt className="text-muted-foreground">Conexão</dt>
              <dd>{connectionLabel[s.connection]}</dd>
              <dt className="text-muted-foreground">Envio real</dt>
              <dd className="font-medium">
                {s.real_sending_enabled ? 'Habilitado' : 'Desabilitado'}
              </dd>
              {s.checked_at && (
                <>
                  <dt className="text-muted-foreground">Verificado em</dt>
                  <dd>{formatDateTime(s.checked_at)}</dd>
                </>
              )}
            </dl>
          )}
        </div>
        <div className="mt-3 border-t border-border pt-3">
          {/* aria-disabled (e não disabled) para continuar focável e anunciar o motivo. */}
          <Button
            variant="outline"
            size="sm"
            aria-disabled="true"
            aria-describedby="connect-whatsapp-why"
            className="w-full cursor-not-allowed opacity-60"
            onClick={(e) => e.preventDefault()}
          >
            <Smartphone aria-hidden="true" /> Conectar WhatsApp
          </Button>
          <p id="connect-whatsapp-why" className="mt-2 text-xs text-muted-foreground">
            Conectar um número real exige aprovação explícita do responsável e configuração no
            servidor. O pareamento não é feito por esta tela.
          </p>
        </div>
      </PopoverContent>
    </Popover>
  );
}
