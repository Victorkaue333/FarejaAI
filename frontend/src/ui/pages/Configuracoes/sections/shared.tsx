'use client';

import { createContext, type ReactNode, useContext, useEffect, useState } from 'react';
import { CheckCircle2, Lock } from 'lucide-react';
import { SectionCard } from '@/components/app/section-card';
import { Button } from '@/components/ui/button';
import { atLeast, roleLabel } from '@/features/agente/lib/permissions';
import { useSession } from '@/features/auth/hooks/use-session';
import type { Role } from '@/lib/api/provisional';
import { cn } from '@/lib/utils';

/** Papel da sessão; a permissão real é sempre decidida no backend. */
export function useRole(): Role | undefined {
  return useSession().data?.role;
}
export const canAdmin = (role: Role | undefined) => Boolean(role && atLeast(role, 'admin'));

/** Rótulo + controle + dica/erro ligados por id (o controle recebe aria-describedby). */
export function Field({
  id,
  label,
  hint,
  error,
  children,
  className,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string | null;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('flex min-w-0 flex-col gap-2', className)}>
      <label htmlFor={id} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && (
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={`${id}-error`} className="text-xs font-medium text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
export const describedBy = (id: string, hint?: boolean, error?: string | null) =>
  [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ') || undefined;

/** Resultado do salvar, anunciado ao leitor de tela. */
export function SaveStatus({ ok, error }: { ok?: string | null; error?: string | null }) {
  return (
    <p role="status" aria-live="polite" className="min-h-5 text-sm">
      {error ? (
        <span className="font-medium text-danger">{error}</span>
      ) : ok ? (
        <span className="inline-flex items-center gap-2 text-foreground">
          <CheckCircle2 className="size-4" aria-hidden="true" /> {ok}
        </span>
      ) : null}
    </p>
  );
}

/** Aviso de leitura para quem não pode editar. */
export function ReadOnlyNote({ role, min = 'admin' }: { role: Role | undefined; min?: Role }) {
  if (!role || atLeast(role, min)) return null;
  return (
    <p className="flex items-center gap-2 rounded-lg border border-border bg-subtle px-3 py-2 text-sm text-muted-foreground">
      <Lock className="size-4 shrink-0" aria-hidden="true" />
      Somente leitura: só proprietário e administradores alteram. Seu papel: {roleLabel[role]}.
    </p>
  );
}

/** Aviso de rascunho recuperado (useDraft): o que está na tela ainda não foi salvo. */
export function DraftNotice({ onDiscard }: { onDiscard: () => void }) {
  return (
    <p className="flex flex-wrap items-center gap-2 rounded-md bg-subtle px-3 py-2 text-sm">
      Rascunho recuperado: estas alterações ainda não foram salvas.
      <Button type="button" size="sm" variant="ghost" onClick={onDiscard}>
        Descartar
      </Button>
    </p>
  );
}

/** A página registra aqui quais formulários têm alteração não salva; fora dela (testes da seção), nada. */
export const UnsavedContext = createContext<(key: string, dirty: boolean) => void>(() => {});

/**
 * Compara `value` com o último estado salvo e avisa a página. Devolve `markSaved`, para chamar no sucesso
 * do salvar (o snapshot é o do momento do envio; editar durante o envio continua contando como pendente).
 */
export function useUnsaved(key: string, value: unknown, restored = false) {
  const snap = JSON.stringify(value);
  const [saved, setSaved] = useState(snap);
  const report = useContext(UnsavedContext);
  // Rascunho recuperado (useDraft) também é alteração não salva, mesmo igual ao valor da montagem.
  const dirty = restored || snap !== saved;
  useEffect(() => report(key, dirty), [report, key, dirty]);
  useEffect(() => () => report(key, false), [report, key]);
  return () => setSaved(snap);
}

/**
 * Molde de todas as abas: formulário com largura de leitura e o painel ao lado (a partir de lg) ou
 * abaixo dele. Sem `sticky`: o painel rola com a página.
 */
export function SettingsLayout({ children, aside }: { children: ReactNode; aside?: ReactNode }) {
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,40rem)_minmax(16rem,28rem)] lg:items-start">
      <div className="grid max-w-[40rem] min-w-0 content-start gap-4">{children}</div>
      {aside && (
        <div className="grid max-w-[40rem] min-w-0 content-start gap-4 lg:max-w-none">{aside}</div>
      )}
    </div>
  );
}

/** Painel "Onde isso aparece": só usos que existem no produto. */
export function WherePanel({ children }: { children: ReactNode }) {
  return (
    <SectionCard title="Onde isso aparece" bodyClassName="grid gap-5 pt-4">
      {children}
    </SectionCard>
  );
}

export function WhereItem({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="grid gap-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </div>
  );
}

/** Texto de exemplo, sempre rotulado como exemplo. */
export function Example({ label = 'Exemplo', children }: { label?: string; children: ReactNode }) {
  return (
    <figure className="grid gap-1">
      <figcaption className="text-xs text-muted-foreground">{label}</figcaption>
      {children}
    </figure>
  );
}
