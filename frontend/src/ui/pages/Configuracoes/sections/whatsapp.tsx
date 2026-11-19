'use client';

import { useEffect, useMemo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  CircleHelp,
  FlaskConical,
  KeyRound,
  Loader2,
  LogOut,
  QrCode,
  RefreshCw,
  ServerCog,
  ShieldAlert,
  Smartphone,
  Unplug,
  XCircle,
  type LucideIcon,
} from 'lucide-react';
import { SectionCard } from '@/components/app/section-card';
import { ErrorState, LoadingSkeleton } from '@/components/app/states';
import { Pill, type Tone } from '@/components/app/status-badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  logoutWhatsApp,
  type PairingRequest,
  startPairing,
  type WhatsAppPairing,
} from '@/features/configuracoes/api/configuracoes';
import {
  settingsKeys,
  useChannelStatus,
  usePairing,
} from '@/features/configuracoes/hooks/use-configuracoes';
import {
  E164,
  formatPairingCode,
  normalizePhone,
  qrMatrixPath,
} from '@/features/configuracoes/lib/settings-lib';
import type { MessagingStatus } from '@/lib/api/contracts';
import { describeError } from '@/lib/api/errors';
import { formatDateTime } from '@/lib/format';
import { canAdmin, describedBy, Field, SaveStatus, useRole } from './shared';

const connectionStyle: Record<MessagingStatus['connection'], [Tone, LucideIcon, string]> = {
  not_applicable: ['muted', FlaskConical, 'Simulado'],
  connected: ['success', CheckCircle2, 'Conectado'],
  connecting: ['progress', Loader2, 'Conectando'],
  pairing: ['progress', QrCode, 'Aguardando pareamento'],
  disconnected: ['muted', Unplug, 'Desconectado'],
  logged_out: ['muted', LogOut, 'Sessão encerrada'],
  auth_failed: ['danger', XCircle, 'Falha de autenticação'],
  unreachable: ['danger', AlertTriangle, 'Gateway inacessível'],
};

/** Conexão do WhatsApp (FR-INT-003). Conectar não envia nada: o envio segue as políticas do backend. */
export function WhatsAppSection() {
  const role = useRole();
  // POST aceito, mas o gateway ainda não informou 'pairing': mostra o painel e consulta mais vezes.
  const [awaiting, setAwaiting] = useState(false);
  const status = useChannelStatus(awaiting);
  const s = status.data;
  const real = s?.provider === 'whatsapp_gateway' && s.gateway_mode === 'baileys';
  const admin = canAdmin(role);
  const showPairing = admin && real && (s?.connection === 'pairing' || awaiting);
  const reported = s?.connection;
  // Ajuste durante a renderização (sem efeito): o gateway já informou o pareamento ou a conexão.
  const [seen, setSeen] = useState(reported);
  if (reported !== seen) {
    setSeen(reported);
    if (reported === 'pairing' || reported === 'connected') setAwaiting(false);
  }

  return (
    <div className="grid gap-4">
      <RiskNotice />
      {status.isPending ? (
        <LoadingSkeleton rows={3} />
      ) : status.isError ? (
        <ErrorState error={status.error} onRetry={() => void status.refetch()} />
      ) : !s ? (
        <SectionCard title="Estado da conexão" icon={CircleHelp}>
          <p className="text-sm text-muted-foreground">
            O servidor ainda não informa o estado do canal. Nenhuma conexão é exibida sem essa
            confirmação.
          </p>
        </SectionCard>
      ) : (
        <>
          <StatusCard status={s} />
          {s.connection === 'unreachable' ? (
            <SectionCard title="Gateway inacessível" icon={AlertTriangle}>
              <p className="text-sm text-muted-foreground">
                O backend não conseguiu falar com o gateway WhatsApp. Confira se o serviço está no
                ar e tente de novo.
              </p>
              <Button
                variant="outline"
                size="sm"
                className="mt-3"
                onClick={() => void status.refetch()}
              >
                <RefreshCw aria-hidden="true" /> Verificar de novo
              </Button>
            </SectionCard>
          ) : !real ? (
            <SimulatedSetup status={s} />
          ) : !admin ? (
            <p className="rounded-lg border border-border bg-subtle px-3 py-2 text-sm text-muted-foreground">
              Somente proprietário e administradores conectam ou desconectam o WhatsApp.
            </p>
          ) : (
            <ConnectCard
              status={s}
              showPairing={showPairing}
              onStarted={() => setAwaiting(true)}
              onStopped={() => setAwaiting(false)}
            />
          )}
        </>
      )}
    </div>
  );
}

function RiskNotice() {
  return (
    <div
      role="note"
      className="flex gap-3 rounded-xl border border-attention bg-tint-attention p-4 text-sm text-foreground"
    >
      <ShieldAlert className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
      <div className="grid gap-1">
        <p className="font-semibold">Antes de conectar um número</p>
        <ul className="list-disc space-y-0.5 pl-4">
          <li>A conexão usa o Baileys, um cliente não oficial do WhatsApp.</li>
          <li>Use um número dedicado à empresa, nunca o seu número pessoal.</li>
          <li>
            O WhatsApp pode bloquear o número, principalmente se houver envio para quem nunca
            conversou com você.
          </li>
          <li>
            Conectar não envia mensagem: todo envio continua passando por opt-out, permissão e
            aprovação.
          </li>
        </ul>
      </div>
    </div>
  );
}

function StatusCard({ status: s }: { status: MessagingStatus }) {
  const [tone, Icon, label] = connectionStyle[s.connection];
  const mode =
    s.provider === 'simulated'
      ? 'Simulado no servidor (MESSAGING_PROVIDER)'
      : s.gateway_mode === 'baileys'
        ? 'Real (Baileys)'
        : s.gateway_mode === 'simulated'
          ? 'Gateway em modo simulado'
          : 'Não informado';
  return (
    <SectionCard
      title="Estado da conexão"
      description="Consultado no servidor agora"
      icon={Smartphone}
    >
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-[auto_1fr]">
        <dt className="text-muted-foreground">Conexão</dt>
        <dd>
          <Pill tone={tone} icon={Icon}>
            {label}
          </Pill>
        </dd>
        <dt className="text-muted-foreground">Modo</dt>
        <dd className="font-medium">{mode}</dd>
        <dt className="text-muted-foreground">Envio real</dt>
        <dd className="font-medium">
          {s.real_sending_enabled ? 'Habilitado no servidor' : 'Desabilitado'}
        </dd>
        {s.checked_at && (
          <>
            <dt className="text-muted-foreground">Verificado em</dt>
            <dd>{formatDateTime(s.checked_at)}</dd>
          </>
        )}
      </dl>
    </SectionCard>
  );
}

/** Passo a passo do servidor (sem valores): variáveis reais do gateway e do backend. */
function SimulatedSetup({ status: s }: { status: MessagingStatus }) {
  return (
    <SectionCard
      title="Modo simulado"
      description="Nenhuma mensagem sai do sistema. Para conectar um número de verdade, o servidor precisa ser configurado."
      icon={ServerCog}
    >
      <ol className="grid list-decimal gap-3 pl-5 text-sm">
        <li>
          Aprovação explícita do responsável para usar um cliente não oficial, com base legal (LGPD)
          e política de opt-out definidas.
        </li>
        <li>
          Gateway WhatsApp (<code>backend/gateways/whatsapp</code>):{' '}
          <code>MESSAGING_MODE=baileys</code> e <code>WA_REAL_SESSION_ENABLED=true</code> (as duas
          travas).
        </li>
        <li>
          Gateway: <code>WA_CREDENTIALS_KEY</code> (32 bytes em base64, guardada fora do
          repositório), <code>WA_ORGANIZATION_ID</code> (id desta organização) e{' '}
          <code>WA_SESSION_ID</code>.
        </li>
        <li>
          Gateway e backend com os mesmos segredos: <code>GATEWAY_INTERNAL_TOKEN</code>,{' '}
          <code>GATEWAY_SEND_SIGNING_SECRET</code> e <code>BACKEND_CALLBACK_TOKEN</code>; no
          gateway, <code>BACKEND_INTERNAL_URL</code> e <code>REDIS_URL</code>.
        </li>
        <li>
          Backend: <code>MESSAGING_PROVIDER=whatsapp_gateway</code>, <code>GATEWAY_URL</code>,{' '}
          <code>GATEWAY_SESSION_ID</code> (igual ao <code>WA_SESSION_ID</code>) e{' '}
          <code>GATEWAY_ORGANIZATION_ID</code> (igual ao <code>WA_ORGANIZATION_ID</code>).
        </li>
        <li>
          Docker: o <code>docker/compose.yml</code> fixa <code>MESSAGING_MODE: simulated</code> no
          gateway, não repassa <code>WA_REAL_SESSION_ENABLED</code> e não entrega ao backend as
          variáveis <code>GATEWAY_*</code> nem <code>BACKEND_CALLBACK_TOKEN</code>. É preciso um
          arquivo de override aprovado que faça isso, aponte <code>GATEWAY_URL</code> para{' '}
          <code>http://whatsapp-gateway:3100</code> e dê ao gateway uma rede com saída para a
          internet (a <code>internal</code> não tem). Subir com o perfil <code>whatsapp</code> e
          reiniciar gateway e backend.
        </li>
        <li>
          Voltar a esta aba: os botões &quot;Conectar com QR Code&quot; e &quot;Conectar com
          código&quot; aparecem.
        </li>
      </ol>
      <p className="mt-3 text-xs text-muted-foreground">
        Estado atual:{' '}
        {s.provider === 'simulated'
          ? 'backend em MESSAGING_PROVIDER=simulated.'
          : 'backend ligado ao gateway, mas o gateway está em MESSAGING_MODE=simulated.'}
      </p>
    </SectionCard>
  );
}

function ConnectCard({
  status: s,
  showPairing,
  onStarted,
  onStopped,
}: {
  status: MessagingStatus;
  showPairing: boolean;
  onStarted: () => void;
  onStopped: () => void;
}) {
  const client = useQueryClient();
  const [phone, setPhone] = useState('');
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [confirmLogout, setConfirmLogout] = useState(false);
  const refresh = () => {
    void client.invalidateQueries({ queryKey: settingsKeys.channel });
    void client.invalidateQueries({ queryKey: settingsKeys.pairing });
  };
  const start = useMutation({
    mutationFn: (body: PairingRequest) => startPairing(body),
    onSuccess: () => {
      onStarted();
      refresh();
    },
  });
  const logout = useMutation({
    mutationFn: logoutWhatsApp,
    onSuccess: () => {
      onStopped();
      setConfirmLogout(false);
      client.removeQueries({ queryKey: settingsKeys.pairing });
      refresh();
    },
  });

  const connected = s.connection === 'connected';
  const busy = s.connection === 'connecting';
  const requestCode = (e: React.FormEvent) => {
    e.preventDefault();
    const e164 = normalizePhone(phone);
    if (!E164.test(e164)) {
      setPhoneError('Informe o número com DDI e DDD, por exemplo +55 11 98765-4321.');
      return;
    }
    setPhoneError(null);
    start.mutate({ method: 'code', phone_e164: e164 });
  };

  return (
    <SectionCard
      title={connected ? 'WhatsApp conectado' : 'Conectar o WhatsApp'}
      description={
        connected
          ? 'O número está vinculado. Envios continuam sujeitos às políticas do Fareja.AI.'
          : 'Escolha como vincular o número dedicado da empresa'
      }
      icon={Smartphone}
    >
      {!connected && !showPairing && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="grid content-start gap-3 rounded-lg border border-border p-4">
            <p className="flex items-center gap-2 font-medium">
              <QrCode className="size-4" aria-hidden="true" /> QR Code
            </p>
            <p className="text-sm text-muted-foreground">
              No celular: WhatsApp → Aparelhos conectados → Conectar um aparelho, e aponte a câmera
              para o código.
            </p>
            <Button
              disabled={start.isPending || busy}
              onClick={() => start.mutate({ method: 'qr' })}
            >
              {start.isPending && start.variables?.method === 'qr' ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <QrCode aria-hidden="true" />
              )}
              Conectar com QR Code
            </Button>
          </div>
          <form
            onSubmit={requestCode}
            noValidate
            className="grid content-start gap-3 rounded-lg border border-border p-4"
          >
            <p className="flex items-center gap-2 font-medium">
              <KeyRound className="size-4" aria-hidden="true" /> Código de pareamento
            </p>
            <Field
              id="wa-phone"
              label="Número do WhatsApp (com DDI)"
              hint="O mesmo número que será conectado. Ex.: +55 11 98765-4321."
              error={phoneError}
            >
              <Input
                id="wa-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="+55 11 98765-4321"
                value={phone}
                aria-invalid={Boolean(phoneError)}
                aria-describedby={describedBy('wa-phone', true, phoneError)}
                onChange={(e) => setPhone(e.target.value)}
              />
            </Field>
            <Button type="submit" variant="outline" disabled={start.isPending || busy}>
              {start.isPending && start.variables?.method === 'code' ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <KeyRound aria-hidden="true" />
              )}
              Conectar com código
            </Button>
          </form>
        </div>
      )}

      {!connected && showPairing && (
        <PairingPanel
          onRenew={(method) =>
            method === 'code' && E164.test(normalizePhone(phone))
              ? start.mutate({ method: 'code', phone_e164: normalizePhone(phone) })
              : start.mutate({ method: 'qr' })
          }
          renewing={start.isPending}
        />
      )}

      <div className="mt-4 flex flex-wrap items-center gap-3">
        {(connected || showPairing || busy || s.connection === 'auth_failed') &&
          (confirmLogout ? (
            <>
              <Button
                variant="destructive"
                disabled={logout.isPending}
                onClick={() => logout.mutate()}
              >
                {logout.isPending ? (
                  <Loader2 className="animate-spin" aria-hidden="true" />
                ) : (
                  <LogOut aria-hidden="true" />
                )}
                Confirmar desconexão
              </Button>
              <Button variant="ghost" onClick={() => setConfirmLogout(false)}>
                Manter
              </Button>
              <p className="w-full text-xs text-muted-foreground">
                Desvincula o aparelho e apaga as credenciais guardadas no gateway. Para voltar, será
                preciso parear de novo.
              </p>
            </>
          ) : (
            <Button variant="outline" onClick={() => setConfirmLogout(true)}>
              <LogOut aria-hidden="true" />{' '}
              {connected || busy ? 'Desconectar' : 'Cancelar pareamento'}
            </Button>
          ))}
        <SaveStatus
          error={
            start.isError
              ? describeError(start.error)
              : logout.isError
                ? describeError(logout.error)
                : null
          }
        />
      </div>
    </SectionCard>
  );
}

/** Segundos até `iso`, atualizado a cada segundo. */
function useSecondsLeft(iso: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!iso) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [iso]);
  return iso ? Math.max(0, Math.round((Date.parse(iso) - now) / 1000)) : null;
}

function PairingPanel({
  onRenew,
  renewing,
}: {
  onRenew: (method: 'qr' | 'code') => void;
  renewing: boolean;
}) {
  const pairing = usePairing(true);
  const p = pairing.data;
  const left = useSecondsLeft(p?.expires_at ?? null);
  if (pairing.isPending) return <LoadingSkeleton rows={3} />;
  if (pairing.isError)
    return <ErrorState error={pairing.error} onRetry={() => void pairing.refetch()} />;
  if (!p?.qr && !p?.pairing_code)
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
        <Loader2 className="size-4 animate-spin" aria-hidden="true" /> Preparando o pareamento no
        gateway…
      </p>
    );
  const expired = left === 0;
  return (
    <div className="grid gap-4 md:grid-cols-[auto_1fr] md:items-start">
      {p.qr ? <QrImage value={p.qr} /> : <CodeBox code={p.pairing_code!} />}
      <div className="grid gap-3 text-sm">
        <p aria-live="polite" className="font-medium">
          {left === null
            ? 'Validade não informada pelo gateway.'
            : expired
              ? p.qr
                ? 'Este QR expirou. O gateway gera outro sozinho; se não aparecer, gere um novo.'
                : 'O tempo estimado acabou. Se o WhatsApp recusar o código, gere um novo.'
              : `${p.qr ? 'QR' : 'Código'} válido por mais ${left} s.`}
        </p>
        <PairingSteps p={p} />
        <div>
          <Button
            variant="outline"
            size="sm"
            disabled={renewing}
            onClick={() => onRenew(p.qr ? 'qr' : 'code')}
          >
            {renewing ? (
              <Loader2 className="animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw aria-hidden="true" />
            )}
            {p.qr ? 'Gerar novo QR' : 'Gerar novo código'}
          </Button>
        </div>
      </div>
    </div>
  );
}

function PairingSteps({ p }: { p: WhatsAppPairing }) {
  return (
    <ol className="grid list-decimal gap-1 pl-5 text-muted-foreground">
      <li>Abra o WhatsApp no celular do número dedicado.</li>
      <li>
        Toque em Mais opções (⋮) ou Configurações → Aparelhos conectados → Conectar um aparelho.
      </li>
      {p.qr ? (
        <li>Aponte a câmera para o QR ao lado. Ele se renova sozinho a cada poucos segundos.</li>
      ) : (
        <li>Toque em &quot;Conectar com número de telefone&quot; e digite o código ao lado.</li>
      )}
    </ol>
  );
}

/** QR gerado no navegador; sempre escuro sobre branco com margem, também no tema escuro (senão não lê). */
function QrImage({ value }: { value: string }) {
  const { size, path } = useMemo(() => qrMatrixPath(value), [value]);
  const quiet = 4;
  return (
    <div className="w-fit rounded-lg border border-border bg-qr-light p-2">
      <svg
        role="img"
        aria-label="QR Code de pareamento do WhatsApp"
        viewBox={`${-quiet} ${-quiet} ${size + quiet * 2} ${size + quiet * 2}`}
        className="size-56 sm:size-64"
        shapeRendering="crispEdges"
      >
        <rect
          x={-quiet}
          y={-quiet}
          width={size + quiet * 2}
          height={size + quiet * 2}
          fill="var(--qr-light)"
        />
        <path d={path} fill="var(--qr-dark)" />
      </svg>
    </div>
  );
}

function CodeBox({ code }: { code: string }) {
  return (
    <div className="grid w-fit gap-1 rounded-lg border border-border bg-subtle px-5 py-4 text-center">
      <span className="text-xs text-muted-foreground">Código de pareamento</span>
      <span
        className="font-mono text-3xl font-semibold tracking-[0.2em]"
        aria-label={`Código ${code.split('').join(' ')}`}
      >
        {formatPairingCode(code)}
      </span>
    </div>
  );
}
