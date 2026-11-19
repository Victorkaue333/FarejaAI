'use client';

import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Loader2, Save, UserRound } from 'lucide-react';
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
import { describedBy, Field, SaveStatus } from './shared';

/** Perfil (FR-USER-001): nome de exibição editável por qualquer papel; e-mail só leitura. */
export function PerfilSection() {
  const session = useSession();
  if (!session.data) return <LoadingSkeleton rows={3} />;
  return <PerfilForm session={session.data} />;
}

function PerfilForm({ session }: { session: Session }) {
  const client = useQueryClient();
  const [name, setName] = useState(session.user.name);
  const [error, setError] = useState<string | null>(null);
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
    if (parsed.success) save.mutate(parsed.data);
  };
  return (
    <SectionCard title="Seu perfil" description="Como você aparece para a equipe" icon={UserRound}>
      <form onSubmit={submit} noValidate className="grid max-w-xl gap-4">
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
  );
}
