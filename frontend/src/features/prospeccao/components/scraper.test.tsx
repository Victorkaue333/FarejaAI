import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import type { ProspectingSearchRequest, ScraperProgress } from '@/lib/api/contracts';
import { ApiError } from '@/lib/api/errors';
import { markerStyle } from '../lib/display';
import { gapsOf, scraperErrorMessage, SCRAPER_TERMS_NOTICE } from '../lib/scraper';
import {
  buildScraperEstimate,
  scraperLiveCandidates,
  scraperQuotaSeed,
} from '../mocks/maps-scraper';
import { buildMockEstimate, mockRun } from '../mocks/prospecting';
import { CompanyPanel } from './company-panel';
import { RankedLeadList } from './scraper-leads';
import { ScraperTermsNotice } from './scraper-options';
import { ScraperProgressPanel } from './scraper-progress';
import { SearchPanel } from './search-panel';

// Radix (Checkbox) mede o controle com ResizeObserver, ausente no jsdom.
vi.stubGlobal(
  'ResizeObserver',
  class {
    observe() {}
    unobserve() {}
    disconnect() {}
  },
);

const estimateSpy = vi.hoisted(() => vi.fn());
const runSpy = vi.hoisted(() => vi.fn());
vi.mock('../api/prospecting', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../api/prospecting')>()),
  estimateSearch: estimateSpy,
  runSearch: runSpy,
}));

const at = '2026-11-19T12:00:00.000Z';
const progress = (over: Partial<ScraperProgress>): ScraperProgress => ({
  stage: 'map',
  percent: 30,
  places: 6,
  log: [
    { at, stage: 'queued', message: 'Caçada na fila' },
    { at, stage: 'map', message: 'Mapa: 6 empresas encontradas' },
  ],
  ...over,
});

describe('progresso por etapas e registro ao vivo (maps_scraper)', () => {
  it('mostra a etapa atual, as concluídas, as não pedidas e o percentual', () => {
    render(
      <ScraperProgressPanel
        progress={progress({})}
        request={{ read_reviews: false, enrich_contacts: true } as ProspectingSearchRequest}
      />,
    );
    const steps = within(screen.getByRole('list', { name: 'Etapas da coleta' })).getAllByRole(
      'listitem',
    );
    expect(steps.map((s) => s.textContent)).toEqual([
      '1Mapaem andamento',
      'Avaliaçõesnão pedida',
      '3Sites & redesa seguir',
      '4Prontoa seguir',
    ]);
    expect(steps[0]).toHaveAttribute('aria-current', 'step');
    expect(screen.getByRole('progressbar', { name: 'Progresso da coleta' })).toHaveAttribute(
      'aria-valuenow',
      '30',
    );
  });

  it('registro tem role="log" sem leitura linha a linha; só a troca de etapa é anunciada', () => {
    const { rerender } = render(<ScraperProgressPanel progress={progress({})} />);
    const log = screen.getByRole('log');
    expect(log).toHaveAttribute('aria-live', 'off');
    expect(within(log).getAllByRole('listitem')).toHaveLength(2);
    const status = screen.getByRole('status');
    expect(status).toHaveTextContent('Etapa atual: Mapa.');

    // nova linha na mesma etapa: o registro cresce, o anúncio não muda
    const more = progress({});
    more.log.push({ at, stage: 'map', message: 'Mapa: 9 empresas encontradas' });
    rerender(<ScraperProgressPanel progress={{ ...more, places: 9, percent: 45 }} />);
    expect(within(screen.getByRole('log')).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByRole('status')).toHaveTextContent('Etapa atual: Mapa.');
    expect(screen.getByRole('status')).not.toHaveTextContent('9 empresas');

    rerender(<ScraperProgressPanel progress={{ ...more, stage: 'done', percent: 100 }} />);
    expect(screen.getByRole('status')).toHaveTextContent('Coleta concluída: 6 empresas.');
  });

  it('bloqueio do Google marca a etapa interrompida', () => {
    render(<ScraperProgressPanel progress={progress({ stage: 'blocked' })} />);
    const steps = within(screen.getByRole('list', { name: 'Etapas da coleta' })).getAllByRole(
      'listitem',
    );
    expect(steps[0]).toHaveTextContent('interrompida');
    expect(screen.getByRole('status')).toHaveTextContent('bloqueada pelo Google');
  });
});

describe('temperatura: pinos e lista alternativa acessível', () => {
  it('pino usa rótulo e forma por temperatura; já prospectada vence a temperatura', () => {
    const hot = scraperLiveCandidates.find((c) => c.temperature === 'hot')!;
    const cold = { ...hot, temperature: 'cold' as const };
    expect(markerStyle(hot).label).toBe('Quente');
    expect(markerStyle(cold).label).toBe('Frio');
    expect(markerStyle(cold).className).toContain('border-dashed');
    expect(markerStyle(hot).className).not.toContain('border-dashed');
    const lead = scraperLiveCandidates.find((c) => c.exclusion_reason === 'ALREADY_LEAD')!;
    expect(markerStyle(lead).label).toBe('Já prospectada');
  });

  it('lista ranqueia quente primeiro, rotula a temperatura em texto e liga foco/clique ao pino', async () => {
    const onOpen = vi.fn();
    const onHighlight = vi.fn();
    render(
      <RankedLeadList
        candidates={scraperLiveCandidates}
        selectedId={null}
        onHighlight={onHighlight}
        onOpen={onOpen}
      />,
    );
    const buttons = within(screen.getByTestId('ranked-leads')).getAllByRole('button');
    expect(buttons).toHaveLength(scraperLiveCandidates.length);
    expect(buttons[0]).toHaveTextContent('Quente');
    expect(buttons.at(-1)).not.toHaveTextContent('Quente');
    await userEvent.tab();
    expect(onHighlight).toHaveBeenCalled();
    await userEvent.click(buttons[0]!);
    expect(onOpen).toHaveBeenCalledWith(expect.stringContaining('ficticio-maps-live'));
  });
});

describe('formulário de busca (SCR-010)', () => {
  beforeEach(() => {
    sessionStorage.clear();
    estimateSpy.mockReset();
    runSpy.mockReset();
    runSpy.mockResolvedValue(mockRun);
  });

  const renderPanel = (scraper: boolean, onRunStarted = vi.fn()) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SearchPanel
          onRunStarted={onRunStarted}
          sourceInfo={
            scraper
              ? { source: 'maps_scraper', simulated: false, scraper_quota: scraperQuotaSeed }
              : { source: 'google_places', simulated: false, scraper_quota: null }
          }
        />
      </QueryClientProvider>,
    );

  it('opções avançadas começam fechadas, abrem com aria-expanded e ficam lembradas na sessão', async () => {
    const { unmount } = renderPanel(true);
    const toggle = screen.getByRole('button', { name: 'Opções avançadas' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByRole('checkbox', { name: 'E-mails & redes' })).toBeNull();
    await userEvent.click(toggle);
    expect(toggle).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('checkbox', { name: 'E-mails & redes' })).toBeVisible();
    unmount();
    renderPanel(true);
    expect(screen.getByRole('button', { name: 'Opções avançadas' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
  });

  it('fonte sem custo: estimativa e execução em sequência, sem passo de confirmação', async () => {
    estimateSpy.mockImplementation(async (req: ProspectingSearchRequest) =>
      buildScraperEstimate(req, scraperQuotaSeed),
    );
    const onRunStarted = vi.fn();
    renderPanel(true, onRunStarted);
    expect(screen.getByText(/3 de 5 buscas restantes hoje/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Opções avançadas' }));
    const contacts = screen.getByRole('checkbox', { name: 'E-mails & redes' });
    expect(contacts).not.toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Ler avaliações' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: /Bairro a bairro/ })).toBeDisabled();
    expect(screen.getByText(/Bairro a bairro está desligado no servidor/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Advocacia' }));
    await userEvent.click(contacts);
    await userEvent.click(screen.getByRole('button', { name: /Buscar empresas/ }));
    await waitFor(() => expect(runSpy).toHaveBeenCalled());
    expect(estimateSpy.mock.calls[0]![0]).toMatchObject({
      segment: 'Advocacia',
      mode: 'city',
      enrich_contacts: true,
      read_reviews: false,
    });
    const estimate = await estimateSpy.mock.results[0]!.value;
    expect(runSpy.mock.calls[0]![0]).toBe(estimate.estimate_id);
    await waitFor(() => expect(onRunStarted).toHaveBeenCalledWith(mockRun, estimate.request));
    expect(screen.queryByRole('button', { name: /Confirmar e executar/ })).toBeNull();
  });

  it('fonte paga (Google): estimativa e confirmação obrigatórias antes de executar', async () => {
    estimateSpy.mockImplementation(async (req: ProspectingSearchRequest) => buildMockEstimate(req));
    renderPanel(false);
    expect(screen.queryByRole('checkbox', { name: 'E-mails & redes' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Buscar empresas/ }));
    await waitFor(() => expect(estimateSpy).toHaveBeenCalled());
    expect(estimateSpy.mock.calls[0]![0]).not.toHaveProperty('mode');
    const confirm = await screen.findByRole('button', { name: /Confirmar e executar/ });
    expect(runSpy).not.toHaveBeenCalled();
    await userEvent.click(confirm);
    await waitFor(() => expect(runSpy).toHaveBeenCalledTimes(1));
  });

  it('erro em campo recolhido abre as opções avançadas', async () => {
    renderPanel(false);
    await userEvent.click(screen.getByRole('button', { name: 'Opções avançadas' }));
    const maxCalls = screen.getByRole('spinbutton', { name: 'Teto de chamadas' });
    await userEvent.clear(maxCalls);
    await userEvent.type(maxCalls, '99');
    await userEvent.click(screen.getByRole('button', { name: 'Opções avançadas' }));
    await userEvent.click(screen.getByRole('button', { name: /Buscar empresas/ }));
    expect(await screen.findByText('No máximo 21 chamadas por busca.')).toBeVisible();
    await waitFor(() =>
      expect(screen.getByRole('spinbutton', { name: 'Teto de chamadas' })).toHaveFocus(),
    );
    expect(estimateSpy).not.toHaveBeenCalled();
  });

  it('cota esgotada desabilita a busca e explica o motivo', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <SearchPanel
          onRunStarted={() => {}}
          sourceInfo={{
            source: 'maps_scraper',
            simulated: false,
            scraper_quota: { ...scraperQuotaSeed, searches_left_today: 0 },
          }}
        />
      </QueryClientProvider>,
    );
    expect(screen.getByRole('button', { name: /Buscar empresas/ })).toBeDisabled();
    expect(screen.getByRole('note')).toHaveTextContent('Limite diário atingido');
  });
});

describe('aviso, erros e painel da empresa (maps_scraper)', () => {
  it('aviso de termos fica visível com o texto decidido pelo dono', () => {
    render(<ScraperTermsNotice />);
    expect(screen.getByTestId('scraper-terms')).toHaveTextContent(SCRAPER_TERMS_NOTICE);
    expect(SCRAPER_TERMS_NOTICE).toContain('pode violar os termos do Google');
  });

  it('códigos de contenção viram mensagens claras', () => {
    const err = (code: string) =>
      new ApiError({ type: 'about:blank', title: 'x', status: 429, code, requestId: 'r' });
    expect(scraperErrorMessage(err('SCRAPER_DAILY_LIMIT'))).toMatch(/Limite diário/);
    expect(scraperErrorMessage(err('SCRAPER_REFETCH_REQUIRED'))).toMatch(/Refaça a busca/);
    expect(scraperErrorMessage(err('OUTRO'))).toBe('x');
  });

  it('painel mostra temperatura, lacunas, contatos e links para Conversas e Campanhas', () => {
    const c = scraperLiveCandidates.find((x) => x.display_name === 'Vet Amigo Fiel')!;
    expect(gapsOf(c)).toEqual(['Sem site', 'Poucas avaliações (12)']);
    render(
      <TooltipProvider>
        <CompanyPanel
          candidate={c}
          onImport={() => {}}
          onOpenConversation={() => {}}
          onFetchDetails={() => {}}
        />
      </TooltipProvider>,
    );
    expect(screen.getAllByText(c.temperature === 'hot' ? 'Quente' : 'Morno')[0]).toBeVisible();
    expect(screen.getByRole('list', { name: 'O que falta na presença digital' })).toHaveTextContent(
      'Sem site',
    );
    expect(screen.getByRole('link', { name: /Conversas/ })).toHaveAttribute('href', '/conversas');
    expect(screen.getByRole('link', { name: /Campanha/ })).toHaveAttribute('href', '/campanhas');
    expect(screen.getByRole('button', { name: /Mover para CRM/ })).toBeEnabled();
    expect(screen.queryByRole('button', { name: /Buscar detalhes/ })).toBeNull();
    expect(screen.getByText('Google Maps (coleta automatizada, não oficial)')).toBeVisible();
  });
});
