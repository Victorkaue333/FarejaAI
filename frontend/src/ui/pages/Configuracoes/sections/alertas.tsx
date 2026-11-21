'use client';

import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, Loader2, Save } from 'lucide-react';
import { SectionCard } from '@/components/app/section-card';
import { QueryState } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import {
  ALERT_EVENTS,
  type AlertEvent,
  type AlertSettings,
  type AlertTestStatus,
  getAlertSettings,
  isAlertPhone,
  saveAlertSettings,
  sendTestAlert,
} from '@/features/alertas/api/alertas';
import { describeError } from '@/lib/api/errors';
import {
  canAdmin,
  describedBy,
  Example,
  Field,
  ReadOnlyNote,
  SaveStatus,
  SettingsLayout,
  useRole,
  useUnsaved,
  WhereItem,
  WherePanel,
} from './shared';

const key = ['alert-settings'] as const;

const EVENT_LABEL: Record<AlertEvent, string> = {
  PURCHASE_INTENT: 'Cliente quer fechar, mostrou intenção de compra ou pediu preço',
  HUMAN_REQUESTED: 'Cliente pediu para falar com uma pessoa',
  PROPOSAL_ACCEPTED: 'Cliente aceitou a proposta',
  CAMPAIGN_REPLY: 'Lead de campanha respondeu',
};

const TEST_RESULT: Record<AlertTestStatus, string> = {
  SENT: 'Alerta de teste enviado. Confira o seu WhatsApp.',
  BELL_ONLY: 'WhatsApp da empresa desconectado: o teste ficou só no sino de notificações.',
  FAILED: 'O WhatsApp recusou o envio. O teste ficou no sino de notificações.',
  OUTCOME_UNKNOWN:
    'Não deu para confirmar o envio. Veja no seu WhatsApp; o aviso também está no sino.',
  RATE_LIMITED: 'Aguarde um minuto para mandar outro teste.',
  DISABLED: 'Alertas desligados.',
  NO_PHONE: 'Salve o número pessoal antes de testar.',
  DUPLICATE: 'Teste já enviado.',
};

/** Configurações → Alertas (SCR-075): o número conectado da empresa avisa o seu WhatsApp pessoal. */
export function AlertasSection() {
  const role = useRole();
  if (!role) return null;
  if (!canAdmin(role))
    return (
      <SettingsLayout>
        <ReadOnlyNote role={role} />
      </SettingsLayout>
    );
  return <AlertasLoader />;
}

function AlertasLoader() {
  const query = useQuery({ queryKey: key, queryFn: getAlertSettings });
  return <QueryState query={query}>{(s) => <AlertasForm settings={s} />}</QueryState>;
}

function AlertasForm({ settings }: { settings: AlertSettings }) {
  const client = useQueryClient();
  const [phone, setPhone] = useState(settings.phone_e164 ?? '');
  const [events, setEvents] = useState<AlertEvent[]>(settings.events);
  const [error, setError] = useState<string | null>(null);
  const markSaved = useUnsaved('alertas', { phone, events });
  const save = useMutation({
    mutationFn: saveAlertSettings,
    onSuccess: (s) => client.setQueryData(key, s),
  });
  const test = useMutation({ mutationFn: sendTestAlert });
  const trimmed = phone.replace(/[\s()-]/g, '');
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const bad = trimmed !== '' && !isAlertPhone(trimmed);
    setError(bad ? 'Use +55, o DDD e o celular com 9 (ex.: +5511987654321).' : null);
    if (!bad)
      save.mutate(
        { phone_e164: trimmed || null, events },
        { onSuccess: () => (test.reset(), markSaved()) },
      );
  };
  const toggle = (ev: AlertEvent, on: boolean) =>
    setEvents((cur) => (on ? [...new Set([...cur, ev])] : cur.filter((x) => x !== ev)));

  return (
    <SettingsLayout
      aside={
        <WherePanel>
          <WhereItem title="No seu WhatsApp">
            <p className="text-sm text-muted-foreground">
              O número conectado da empresa manda uma mensagem curta: só o nome da empresa, o motivo
              e o link da conversa. Nada da conversa é copiado
            </p>
            <Example label="Exemplo de alerta">
              <p className="rounded-lg border border-border bg-subtle px-3 py-2 text-sm">
                🔔 Fareja: Padaria Sol pediu para falar com uma pessoa. Abrir:
                https://…/conversas?c=…
              </p>
            </Example>
          </WhereItem>
          <WhereItem title="Limites">
            <p className="text-sm text-muted-foreground">
              No máximo um alerta a cada 30 minutos por conversa e motivo, e 30 por dia. Alertas não
              contam no teto das campanhas
            </p>
          </WhereItem>
          <WhereItem title="WhatsApp desconectado">
            <p className="text-sm text-muted-foreground">
              O aviso fica só no sino de notificações do Fareja
            </p>
          </WhereItem>
        </WherePanel>
      }
    >
      <SectionCard
        title="Alertas no seu WhatsApp"
        description="Para você não perder o momento em que um cliente precisa de você"
      >
        <form onSubmit={submit} noValidate className="grid gap-5">
          <Field
            id="alert-phone"
            label="Seu WhatsApp pessoal"
            hint="Com +55 e DDD. Vazio desliga os alertas no WhatsApp. Esse número não vira lead e nunca entra em campanha."
            error={error}
          >
            <Input
              id="alert-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              placeholder="+5511987654321"
              value={phone}
              maxLength={20}
              aria-invalid={Boolean(error)}
              aria-describedby={describedBy('alert-phone', true, error)}
              onChange={(e) => {
                setPhone(e.target.value);
                save.reset();
              }}
            />
          </Field>
          <fieldset className="grid gap-3">
            <legend className="mb-1 text-sm font-medium">Avisar quando</legend>
            {ALERT_EVENTS.map((ev) => (
              <div key={ev} className="flex items-start gap-3">
                <Checkbox
                  id={`alert-${ev}`}
                  checked={events.includes(ev)}
                  onCheckedChange={(v) => {
                    toggle(ev, v === true);
                    save.reset();
                  }}
                  className="mt-0.5"
                />
                <label htmlFor={`alert-${ev}`} className="text-sm">
                  {EVENT_LABEL[ev]}
                </label>
              </div>
            ))}
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <Save aria-hidden="true" />
              )}
              Salvar alertas
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={test.isPending || !settings.phone_e164}
              onClick={() => test.mutate()}
            >
              {test.isPending ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <BellRing aria-hidden="true" />
              )}
              Enviar alerta de teste
            </Button>
            <SaveStatus
              ok={
                test.isSuccess
                  ? TEST_RESULT[test.data.status]
                  : save.isSuccess
                    ? 'Alertas salvos.'
                    : null
              }
              error={
                test.isError
                  ? describeError(test.error)
                  : save.isError
                    ? describeError(save.error)
                    : null
              }
            />
          </div>
        </form>
      </SectionCard>
    </SettingsLayout>
  );
}
