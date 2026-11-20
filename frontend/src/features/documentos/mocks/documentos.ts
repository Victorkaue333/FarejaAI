import type { Brand, CatalogOptions, Contract, Proposal } from '../api/documentos';
import brand from './brand.json';

/** Dados de demonstração (FICTÍCIOS): marca e catálogo da VK Software, sem nenhum documento emitido. */
export const mockDocs = {
  // Cor da marca é dado do cliente (vai no PDF), não estilo da interface: fica no JSON.
  brand: { ...brand } as Brand,
  options: {
    services: [
      {
        service_id: 'landing-page',
        name: 'Landing Page',
        price_text: 'R$ 897',
        unit_price_cents: 89_700,
        recurring: false,
        lead_time_text: '5 dias úteis após receber o material',
        includes: [
          '1 página com até 7 seções: chamada principal, serviços, diferenciais, galeria, depoimentos, mapa e contato.',
          'Botão fixo de WhatsApp com mensagem pronta.',
          'Versão para celular.',
          'Publicação no domínio do cliente e certificado de segurança (HTTPS).',
          '2 rodadas de revisão.',
        ],
      },
      {
        service_id: 'site-profissional',
        name: 'Site Profissional (até 5 páginas)',
        price_text: 'R$ 1.497',
        unit_price_cents: 149_700,
        recurring: false,
        lead_time_text: '10 dias úteis após receber o material',
        includes: [
          'Até 5 páginas: Início, Sobre, Serviços, Galeria/Trabalhos, Contato.',
          'Formulário de contato e botão de WhatsApp em todas as páginas.',
          'SEO local: páginas otimizadas para "serviço + cidade".',
          'Google Meu Negócio ajustado.',
          'Aviso de cookies e política de privacidade (LGPD básica).',
          '3 rodadas de revisão.',
        ],
      },
      {
        service_id: 'site-completo',
        name: 'Site Completo (até 8 páginas, agendamento ou orçamento online)',
        price_text: 'R$ 1.997',
        unit_price_cents: 199_700,
        recurring: false,
        lead_time_text: '15 dias úteis após receber o material',
        includes: [
          'Até 8 páginas.',
          'Agendamento online ou formulário de orçamento.',
          'Portfólio/antes e depois ou blog com 3 artigos.',
          '1 mês de manutenção incluso.',
          '3 rodadas de revisão + 30 dias de ajustes pequenos.',
        ],
      },
      {
        service_id: 'manutencao-mensal',
        name: 'Manutenção mensal (hospedagem, segurança e 2 alterações/mês)',
        price_text: 'R$ 89 por mês',
        unit_price_cents: 8_900,
        recurring: true,
        lead_time_text: 'contínuo',
        includes: [
          'Hospedagem e certificado de segurança.',
          'Até 2 pequenas alterações por mês.',
          'Backup e atualização de segurança.',
        ],
      },
      {
        service_id: 'google-meu-negocio',
        name: 'Otimização do Google Meu Negócio',
        price_text: 'R$ 297',
        unit_price_cents: 29_700,
        recurring: false,
        lead_time_text: '3 dias úteis',
        includes: ['Revisão completa do perfil.', 'Até 15 fotos organizadas.'],
      },
    ],
    discount_policy: null,
    includes_source: 'Pacotes de serviço — o que cada um inclui',
  } as CatalogOptions,
  proposals: [] as Proposal[],
  contracts: [] as Contract[],
  seq: { PROP: 0, CONT: 0 },
};
