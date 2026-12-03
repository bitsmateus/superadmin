import test from 'node:test';
import assert from 'node:assert/strict';
import { comissaoDaEntrega, detalhesDoBriefing, itensDaEntrega, jaPagaAEntrega, quemRecebe, type Lancamento } from './comissaoPipeline.js';
import type { TipoDeComissao } from './comissaoBase.js';

const TIPOS: TipoDeComissao[] = [
  { id: 'c', label: 'Entrega API comum', kind: 'fixed', rate_cents: 800 },
  { id: 'o', label: 'Entrega API oficial', kind: 'fixed', rate_cents: 1400 },
  { id: 'b', label: 'Entrega IA Básica', kind: 'fixed', rate_cents: 2500 },
  { id: 'a', label: 'Entrega IA Avançada', kind: 'fixed', rate_cents: 4500 },
];
const base = { has_api_oficial: false, has_ia: false, has_automacao_externa: false };

test('itensDaEntrega: o que o briefing diz', () => {
  assert.deepEqual(itensDaEntrega({ ...base, briefing_config: { connectionTypes: ['api_oficial'], automationTypes: ['chatbot', 'ia_avancada'] } }),
    ['API oficial', 'IA Avançada', 'Chatbot']);
  assert.deepEqual(itensDaEntrega({ ...base, briefing_config: { siteOnly: true, connectionTypes: ['api_comum'] } }), ['Site']);
  assert.deepEqual(itensDaEntrega({ ...base, briefing_config: null }), []);
});

test('comissaoDaEntrega: paga só o item de maior valor', () => {
  assert.deepEqual(comissaoDaEntrega(['API oficial', 'IA Avançada'], TIPOS),
    { typeId: 'a', typeLabel: 'Entrega IA Avançada', amountCents: 4500, referencia: 'API oficial + IA Avançada' });
  assert.equal(comissaoDaEntrega(['API comum', 'Chatbot'], TIPOS).amountCents, 800);
  assert.equal(comissaoDaEntrega(['Site'], TIPOS).amountCents, 0);
  assert.equal(comissaoDaEntrega([], TIPOS).typeLabel, 'Entrega (sem briefing)');
});

test('quemRecebe: só entrega feita, a partir do início, de quem é do suporte', () => {
  const s = new Set(['Jean', 'Joao']);
  const c = { stage: 'delivered', entregue_em: '2026-12-02T12:00:00Z', responsavel_entrega: 'João Pedro' };
  assert.equal(quemRecebe(c, s), 'Joao');
  assert.equal(quemRecebe({ ...c, stage: 'setup' }, s), '');
  assert.equal(quemRecebe({ ...c, entregue_em: '2026-10-20T12:00:00Z' }, s), '');
  assert.equal(quemRecebe({ ...c, responsavel_entrega: 'Mateus' }, s), '');
});

test('jaPagaAEntrega: card ligado, mesmo cliente em mês vizinho ou lançamento à mão; outro card de "configuração nova" não', () => {
  const cliente = { id: 'x', name: 'Maria', company: 'Padaria Sol', phone: '5548999990000', crm_card_id: 'card1' };
  const l: Lancamento = {
    id: '1', person: 'Jean', nome: 'Padaria Sol', type_label: 'Entrega API comum', reference: '', amount_cents: 800, month: '2026-12',
    status: 'pendente', lead_row_id: null, client_id: null, card_nome: null, card_empresa: null, card_telefone: null, card_categoria: null,
  };
  assert.equal(jaPagaAEntrega(l, cliente, '2026-12'), true);
  assert.equal(jaPagaAEntrega(l, cliente, '2027-03'), false);
  assert.equal(jaPagaAEntrega({ ...l, type_label: 'Venda IA Básica' }, cliente, '2026-12'), false);
  assert.equal(jaPagaAEntrega({ ...l, lead_row_id: 'card1', month: '2027-03' }, cliente, '2026-12'), true);
  const outroCard = { ...l, lead_row_id: 'card2', nome: '', card_telefone: '48 99999-0000' };
  assert.equal(jaPagaAEntrega(outroCard, cliente, '2026-12'), true);
  assert.equal(jaPagaAEntrega({ ...outroCard, card_categoria: 'CONFIGURAÇÃO NOVA' }, cliente, '2026-12'), false);
  assert.equal(jaPagaAEntrega({ ...l, client_id: 'y' }, cliente, '2026-12'), false);
});

test('detalhesDoBriefing: nunca leva senha nem token', () => {
  const d = detalhesDoBriefing({ briefing_config: { channels: ['whatsapp'] }, briefing_data: { users: [{}, {}], facebookPassword: 'segredo', facebookToken: 'tkn' } });
  assert.deepEqual(d, ['Canais: WhatsApp', 'Usuários: 2']);
});
