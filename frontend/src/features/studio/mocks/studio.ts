import type { StudioProject, StudioTemplate } from '@/lib/api/provisional';
import { opportunityId } from '@/features/crm/mocks/leads';

/** Templates FICTÍCIOS: prévias são ilustrações em CSS/SVG, sem fotos. */
export const mockTemplates: StudioTemplate[] = [
  {
    id: 'tpl-navalha',
    name: 'Navalha Clássica',
    niche: 'Barbearia',
    description: 'Agenda em destaque, serviços com duração e galeria de cortes.',
    license: 'OWN',
    pages: ['Início', 'Serviços', 'Equipe', 'Agendamento', 'Contato'],
    palette: ['carbon', 'gold', 'orange'],
  },
  {
    id: 'tpl-corte-fino',
    name: 'Corte Fino',
    niche: 'Barbearia',
    description: 'Visual sóbrio com tabela de serviços e botão de WhatsApp fixo.',
    license: 'LICENSED',
    pages: ['Início', 'Serviços', 'Sobre', 'Contato'],
    palette: ['petroleum', 'cream', 'gold'],
  },
  {
    id: 'tpl-sabor-caseiro',
    name: 'Sabor Caseiro',
    niche: 'Restaurante',
    description: 'Cardápio por categoria, horários e reservas pelo WhatsApp.',
    license: 'OWN',
    pages: ['Início', 'Cardápio', 'Reservas', 'Contato'],
    palette: ['cream', 'orange', 'carbon'],
  },
  {
    id: 'tpl-cardapio-aberto',
    name: 'Cardápio Aberto',
    niche: 'Restaurante',
    description: 'Cardápio digital com destaques do dia e mapa de entrega.',
    license: 'LICENSED',
    pages: ['Início', 'Cardápio', 'Delivery', 'Sobre', 'Contato'],
    palette: ['carbon', 'orange', 'cream'],
  },
  {
    id: 'tpl-clinica-serena',
    name: 'Clínica Serena',
    niche: 'Clínica',
    description: 'Especialidades, corpo clínico e pedido de agendamento.',
    license: 'OWN',
    pages: ['Início', 'Especialidades', 'Equipe', 'Convênios', 'Contato'],
    palette: ['cream', 'turquoise', 'petroleum'],
  },
  {
    id: 'tpl-vitrine-local',
    name: 'Vitrine Local',
    niche: 'Loja',
    description: 'Vitrine de produtos com pedido pelo WhatsApp, sem checkout.',
    license: 'OWN',
    pages: ['Início', 'Produtos', 'Ofertas', 'Contato'],
    palette: ['gold', 'carbon', 'cream'],
  },
  {
    id: 'tpl-lancamento',
    name: 'Lançamento Rápido',
    niche: 'Landing page',
    description: 'Uma página com proposta de valor, prova social e formulário.',
    license: 'OWN',
    pages: ['Página única'],
    palette: ['petroleum', 'turquoise', 'gold'],
  },
  {
    id: 'tpl-pro-servicos',
    name: 'Pro Serviços',
    niche: 'Serviços',
    description: 'Serviços, área de atendimento e pedido de orçamento.',
    license: 'LICENSED',
    pages: ['Início', 'Serviços', 'Área atendida', 'Orçamento', 'Contato'],
    palette: ['turquoise', 'carbon', 'cream'],
  },
];

/** Oportunidade 11 (TechMove, WON) já tem projeto: espelha `studio_project_id: 'sp-1'` do CRM. */
export const mockProjects: StudioProject[] = [
  {
    id: 'sp-1',
    opportunity_id: opportunityId(11),
    template_id: 'tpl-lancamento',
    company_name: 'TechMove',
    status: 'IN_PROGRESS',
    created_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
  },
];
