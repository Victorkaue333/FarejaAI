'use client';

import { useCallback, useEffect, useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { LogIn } from 'lucide-react';
import { DataSourceBadge } from '@/components/app/data-source-badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { devLogin, login } from '@/features/auth/api/session';
import { loginSchema, type LoginInput } from '@/features/auth/schemas/login';
import { takeReturnPath } from '@/lib/api/client';
import { describeError, isApiError } from '@/lib/api/errors';
import { DEV_AUTOLOGIN, isMock } from '@/lib/env';

/** SCR-001 / FR-AUTH-001. No modo mock qualquer credencial válida no formato entra. */
export function LoginPage() {
  const router = useRouter();
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const enterAsDevOwner = useCallback(async () => {
    setServerError(null);
    try {
      await devLogin();
      router.replace(takeReturnPath());
    } catch {
      setServerError(
        'Login automático indisponível: o servidor precisa estar em modo desenvolvimento.',
      );
    }
  }, [router]);

  // Uso local de um único dono: entra sozinho, sem digitar senha (setState só no callback assíncrono).
  useEffect(() => {
    if (!DEV_AUTOLOGIN) return;
    devLogin()
      .then(() => router.replace(takeReturnPath()))
      .catch(() =>
        setServerError(
          'Login automático indisponível: o servidor precisa estar em modo desenvolvimento.',
        ),
      );
  }, [router]);

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    try {
      await login(values);
      router.push(takeReturnPath());
    } catch (error) {
      // no login, 401 é credencial errada, não "sessão expirada" (mensagem padrão de describeError)
      setServerError(
        isApiError(error) && error.status === 401
          ? 'E-mail ou senha incorretos.'
          : describeError(error),
      );
    }
  });

  return (
    <main className="flex min-h-dvh items-center justify-center bg-subtle px-4 py-10">
      <div className="w-full max-w-sm rounded-xl border border-border bg-card p-6 shadow-card sm:p-8">
        <Image
          src="/fareja-logo-horizontal.webp"
          alt="Fareja.AI"
          width={210}
          height={70}
          priority
          className="mx-auto h-16 w-auto dark:hidden"
        />
        <Image
          src="/fareja-logo-horizontal-dark.webp"
          alt="Fareja.AI"
          width={210}
          height={70}
          className="mx-auto hidden h-16 w-auto dark:block"
        />
        <h1 className="mt-4 text-center text-xl font-semibold">Entrar</h1>
        <p className="mt-1 text-center text-sm text-muted-foreground">
          Prospecção, conversas e CRM da sua equipe
        </p>
        {isMock() && (
          <div className="mt-3 flex justify-center">
            <DataSourceBadge label="Modo demonstração: login fictício" />
          </div>
        )}
        {DEV_AUTOLOGIN && (
          <Button
            type="button"
            variant="outline"
            className="mt-6 w-full"
            onClick={() => void enterAsDevOwner()}
          >
            Entrar como dono (desenvolvimento)
          </Button>
        )}
        <form onSubmit={onSubmit} noValidate className="mt-6 flex flex-col gap-4">
          <div className="flex flex-col gap-2">
            <Label htmlFor="email">E-mail</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              aria-invalid={!!errors.email}
              aria-describedby={errors.email ? 'email-error' : undefined}
              {...register('email')}
            />
            {errors.email && (
              <p id="email-error" className="text-sm text-danger">
                {errors.email.message}
              </p>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="password">Senha</Label>
            <Input
              id="password"
              type="password"
              autoComplete="current-password"
              aria-invalid={!!errors.password}
              aria-describedby={errors.password ? 'password-error' : undefined}
              {...register('password')}
            />
            {errors.password && (
              <p id="password-error" className="text-sm text-danger">
                {errors.password.message}
              </p>
            )}
          </div>
          {serverError && (
            <p role="alert" className="rounded-md bg-tint-danger px-3 py-2 text-sm">
              {serverError}
            </p>
          )}
          <Button type="submit" disabled={isSubmitting} className="w-full">
            <LogIn aria-hidden="true" />
            {isSubmitting ? 'Entrando…' : 'Entrar'}
          </Button>
        </form>
      </div>
    </main>
  );
}
