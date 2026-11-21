import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { BIG_CITIES, cityLabel, suggestCities } from '../lib/cities';
import { foldText } from '../lib/niches';
import { CityCombobox } from './city-combobox';

const labels = (q: string) => suggestCities(q).map(cityLabel);

describe('sugestões de cidade (IBGE)', () => {
  it('começa em 2 letras, ignora acento/caixa e põe capital/cidade grande na frente', () => {
    expect(suggestCities('a')).toEqual([]);
    expect(labels('araca')[0]).toBe('Aracaju — SE');
    expect(labels('SAO P')[0]).toBe('São Paulo — SP');
    expect(labels('sao p').length).toBe(8);
    expect(labels('Belo Horizonte - MG')).toEqual(['Belo Horizonte — MG']); // valor já preenchido
    expect(labels('aracaju, se')).toEqual(['Aracaju — SE']);
  });

  it('quem começa com o texto vem antes de quem só o contém', () => {
    const starts = suggestCities('grande').map((c) => foldText(c.name).startsWith('grande'));
    expect(starts).toEqual([...starts].sort((a, b) => Number(b) - Number(a)));
    expect(starts).toContain(false); // "Campo Grande" etc. aparecem depois
    expect(labels('campo g')[0]).toBe('Campo Grande — MS');
  });

  it('toda cidade da lista de desempate existe na lista do IBGE', () => {
    for (const key of BIG_CITIES) {
      const [name, uf] = key.split('|');
      expect(suggestCities(`${name} - ${uf}`, 1)[0], key).toEqual({ name, uf });
    }
  });
});

function Harness({ onSubmit }: { onSubmit: (v: string) => void }) {
  const [value, setValue] = useState('');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(value);
      }}
    >
      <label htmlFor="city">Cidade</label>
      <CityCombobox id="city" value={value} onChange={setValue} />
    </form>
  );
}

describe('campo Cidade (combobox)', () => {
  it('digitar "araca" sugere "Aracaju — SE"; setas + Enter preenchem "Aracaju - SE"', async () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const input = screen.getByRole('combobox', { name: 'Cidade' });
    await userEvent.type(input, 'araca');
    const first = await screen.findByRole('option', { name: 'Aracaju — SE' });
    expect(input).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('status')).toHaveTextContent(/\d+ cidades? sugeridas?/);
    await userEvent.keyboard('{ArrowDown}');
    expect(input.getAttribute('aria-activedescendant')).toBe(first.id);
    await userEvent.keyboard('{Enter}');
    expect(input).toHaveValue('Aracaju - SE');
    expect(input).toHaveAttribute('aria-expanded', 'false');
    expect(onSubmit).not.toHaveBeenCalled(); // Enter escolheu a opção, não enviou
  });

  it('"sao p" traz São Paulo primeiro; Esc fecha', async () => {
    render(<Harness onSubmit={() => {}} />);
    const input = screen.getByRole('combobox', { name: 'Cidade' });
    await userEvent.type(input, 'sao p');
    const options = await screen.findAllByRole('option');
    expect(options[0]).toHaveTextContent('São Paulo — SP');
    expect(options.length).toBeLessThanOrEqual(8);
    await userEvent.keyboard('{Escape}');
    expect(input).toHaveAttribute('aria-expanded', 'false');
  });

  it('aceita texto livre (bairro) e o Enter sem opção ativa envia o texto', async () => {
    const onSubmit = vi.fn();
    render(<Harness onSubmit={onSubmit} />);
    const input = screen.getByRole('combobox', { name: 'Cidade' });
    await userEvent.type(input, 'Savassi, Belo Horizonte{Enter}');
    expect(onSubmit).toHaveBeenCalledWith('Savassi, Belo Horizonte');
  });
});
