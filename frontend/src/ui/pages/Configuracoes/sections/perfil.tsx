'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Save } from 'lucide-react';
import { SectionCard } from '@/components/app/section-card';
import { LoadingSkeleton } from '@/components/app/states';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { roleLabel } from '@/features/agente/lib/permissions';
import { sessionKey, useSession } from '@/features/auth/hooks/use-session';
import { updateMyName } from '@/features/configuracoes/api/configuracoes';
import { NameSchema } from '@/features/configuracoes/lib/settings-lib';
import type { Session } from '@/lib/api/provisional';
import { describeError } from '@/lib/api/errors';
import { useDraft } from '@/lib/hooks/use-draft';
import {
  describedBy,
  DraftNotice,
  Example,
  Field,
  SaveStatus,
  SettingsLayout,
  useUnsaved,
  WhereItem,
  WherePanel,
} from './shared';

/** Perfil (FR-USER-001): nome de exibição editável por qualquer papel; e-mail só leitura. */
export function PerfilSection() {
  const session = useSession();
  if (!session.data) return <LoadingSkeleton rows={3} />;
  return <PerfilForm session={session.data} />;
}

function PerfilForm({ session }: { session: Session }) {
  const client = useQueryClient();
  const [name, setName, draft] = useDraft('perfil', session.user.name);
  const [error, setError] = useState<string | null>(null);
  const markSaved = useUnsaved('perfil', name, draft.restored);
  const save = useMutation({
    mutationFn: updateMyName,
    onSuccess: (r) =>
      client.setQueryData<Session>(sessionKey, (s) =>
        s ? { ...s, user: { ...s.user, name: r.display_name } } : s,
      ),
  });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = NameSchema.safeParse(name);
    setError(parsed.success ? null : parsed.error.issues[0]!.message);
    if (parsed.success)
      save.mutate(parsed.data, {
        onSuccess: () => {
          draft.clear();
          markSaved();
        },
      });
  };
  // Campanhas assinam com o primeiro nome do Perfil (backend: campaigns.service, firstName).
  const first = name.trim().split(/\s+/)[0] || 'seu nome';
  return (
    <SettingsLayout
      aside={
        <WherePanel>
          <WhereItem title="Mensagens da campanha">
            <p className="text-sm text-muted-foreground">
              Os rascunhos saem em primeira pessoa, assinados com o seu primeiro nome
            </p>
            <Example label="Exemplo de abertura">
              <p className="rounded-lg border border-border bg-subtle px-3 py-2 text-sm">
                Oi, tudo bem? Prazer, meu nome é {first}. …
              </p>
            </Example>
          </WhereItem>
          <WhereItem title="Aprovação">
            <p className="text-sm text-muted-foreground">
              Para você aprovar um rascunho, o texto precisa trazer o seu primeiro nome
            </p>
          </WhereItem>
          <WhereItem title="Propostas e contratos">
            <p className="text-sm text-muted-foreground">
              Saem com o nome da empresa da aba Marca e documentos, não com o seu
            </p>
          </WhereItem>
        </WherePanel>
      }
    >
      <SectionCard title="Seu perfil" description="Como você aparece para a equipe">
        <form onSubmit={submit} noValidate className="grid gap-4">
          {draft.restored && (
            <DraftNotice
              onDiscard={() => {
                draft.clear();
                setName(session.user.name);
              }}
            />
          )}
          <Field
            id="profile-name"
            label="Nome de exibição"
            hint="De 2 a 120 caracteres."
            error={error}
          >
            <Input
              id="profile-name"
              value={name}
              maxLength={120}
              autoComplete="name"
              aria-invalid={Boolean(error)}
              aria-describedby={describedBy('profile-name', true, error)}
              onChange={(e) => {
                setName(e.target.value);
                save.reset();
              }}
            />
          </Field>
          <Field
            id="profile-email"
            label="E-mail"
            hint="Usado para entrar. Não é alterado por esta tela."
          >
            <Input
              id="profile-email"
              value={session.user.email}
              readOnly
              aria-describedby="profile-email-hint"
              className="bg-subtle text-muted-foreground"
            />
          </Field>
          <p className="text-sm text-muted-foreground">
            Papel nesta organização:{' '}
            <span className="font-medium text-foreground">{roleLabel[session.role]}</span>
          </p>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? (
                <Loader2 className="animate-spin" aria-hidden="true" />
              ) : (
                <Save aria-hidden="true" />
              )}
              Salvar nome
            </Button>
            <SaveStatus
              ok={save.isSuccess ? 'Nome salvo.' : null}
              error={save.isError ? describeError(save.error) : null}
            />
          </div>
        </form>
      </SectionCard>
    </SettingsLayout>
  );
}
