import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { IdentityHint } from './identity-hint';

describe('IdentityHint (ADR-04)', () => {
  it('só aparece quando o nome vem do contato da conversa', () => {
    const { rerender } = render(<IdentityHint source="conversation" />);
    expect(screen.getByText('contato da conversa')).toBeInTheDocument();
    rerender(<IdentityHint source="conversation" simulated />);
    expect(screen.getByText('contato da conversa (simulado)')).toBeInTheDocument();
    rerender(<IdentityHint source="google_places" />);
    expect(screen.queryByText('contato da conversa')).toBeNull();
    rerender(<IdentityHint source="unidentified" />);
    expect(screen.queryByText('contato da conversa')).toBeNull();
  });
});
