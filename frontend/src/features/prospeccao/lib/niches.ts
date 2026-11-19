/**
 * Nichos sugeridos no campo "Segmento". Cada rótulo é o texto enviado ao backend, que o mapeia para tags do
 * OpenStreetMap (ou usa como texto na Google). Ticket médio mais alto primeiro (pedido do dono).
 * shortcut: cópia manual dos segmentos de SEGMENT_RULES (backend/src/infra/osm/osm-places.client.ts); o
 * teste do backend confere que cada rótulo cai numa regra. Trocar por rota leve se a tabela mudar com frequência.
 */
export const NICHE_GROUPS = [
  {
    label: 'Ticket mais alto',
    items: [
      'Clínica odontológica',
      'Estética e harmonização facial',
      'Clínica médica',
      'Fisioterapia',
      'Psicologia',
      'Advocacia',
      'Contabilidade',
      'Imobiliária',
      'Arquitetura',
      'Design de interiores',
      'Energia solar',
      'Construtora',
      'Reformas e marcenaria',
      'Oficina mecânica',
      'Funilaria e pintura',
      'Estética automotiva',
      'Pilates e academia',
      'Escola e curso',
      'Buffet e eventos',
      'Pousada e hotel',
      'Clínica veterinária',
      'Pet shop',
    ],
  },
  {
    label: 'Outros nichos',
    items: [
      'Restaurante',
      'Pizzaria',
      'Lanchonete',
      'Cafeteria',
      'Bar',
      'Padaria',
      'Confeitaria',
      'Barbearia',
      'Salão de beleza',
      'Farmácia',
      'Ótica',
      'Loja de roupas',
      'Mercado',
      'Floricultura',
      'Açougue',
      'Sorveteria',
      'Autopeças',
      'Lava-jato',
      'Materiais de construção',
    ],
  },
] as const;

/** Sem acento/caixa, para filtrar enquanto digita. */
export const foldText = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
