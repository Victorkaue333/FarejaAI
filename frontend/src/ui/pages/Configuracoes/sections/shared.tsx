'use client';

import type { ReactNode } from 'react';
import { CheckCircle2, Lock } from 'lucide-react';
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
    <div className={cn('flex min-w-0 flex-col gap-1.5', className)}>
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
        <span className="inline-flex items-center gap-1.5 text-foreground">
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
