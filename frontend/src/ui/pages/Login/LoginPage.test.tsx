import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/lib/api/errors';
import { LoginPage } from './LoginPage';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('@/features/auth/api/session', () => ({
  login: () =>
    Promise.reject(
      new ApiError({
        type: 'about:blank',
        title: 'Unauthorized',
        status: 401,
        code: 'INVALID_CREDENTIALS',
        requestId: 'r1',
      }),
    ),
}));

describe('LoginPage', () => {
  it('401 no login diz credencial incorreta, não "sessão expirada"', async () => {
    render(<LoginPage />);
    await userEvent.type(screen.getByLabelText('E-mail'), 'alguem@exemplo.com');
    await userEvent.type(screen.getByLabelText('Senha'), 'senha-errada-123');
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('E-mail ou senha incorretos.');
  });
});
