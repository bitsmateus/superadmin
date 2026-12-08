import { test } from 'node:test';
import assert from 'node:assert/strict';
import { linhaDoCard, nomeDaPessoa, secoesDasDemandasPendentes, type CardPendente } from './demandasPendentesDoSuporte';

const card = (p: Partial<CardPendente>): CardPendente => ({
  aba: 'JEAN', id: 'x', nome: '', empresa: '', tipo: '', agendamento: '', created_at: '2026-12-01T13:00:00Z', ...p,
});

test('nome da pessoa a partir da aba', () => {
  assert.equal(nomeDaPessoa('JEAN'), 'Jean');
  assert.equal(nomeDaPessoa('CRM DO JOÃO'), 'João');
  assert.equal(nomeDaPessoa('joão victor'), 'João Victor');
});

test('linha do card: título, tipo e prazo (atrasado, hoje, futuro) ou "desde"', () => {
  const hoje = '2026-12-08';
  assert.equal(linhaDoCard(card({ nome: 'Trocar número', empresa: 'Aso Saúde', tipo: 'API OFICIAL', agendamento: '2026-12-05T10:00' }), hoje),
    '• Trocar número — Aso Saúde · API OFICIAL · ⚠️ prazo 05/12');
  assert.equal(linhaDoCard(card({ nome: 'Ajustar IA', agendamento: '2026-12-08T15:00' }), hoje), '• Ajustar IA · prazo hoje');
  assert.equal(linhaDoCard(card({ nome: 'Ajustar IA', agendamento: '2026-12-10T15:00' }), hoje), '• Ajustar IA · prazo 10/12');
  // Nome igual à empresa (card de cliente do Pipeline) não repete.
  assert.equal(linhaDoCard(card({ nome: 'Motorhome', empresa: 'MOTORHOME' }), hoje), '• Motorhome · desde 01/12');
  assert.equal(linhaDoCard(card({}), hoje), '• (sem nome) · desde 01/12');
});

test('separa por pessoa e não repete o que já apareceu no resumo', () => {
  const secoes = secoesDasDemandasPendentes([
    card({ aba: 'JEAN', id: '1', nome: 'A' }),
    card({ aba: 'JOÃO', id: '2', nome: 'B' }),
    card({ aba: 'JEAN', id: '3', nome: 'C' }),
    card({ aba: 'JOÃO', id: '4', nome: 'D' }),
  ], new Set(['4']), '2026-12-08');
  assert.deepEqual(secoes.map((s) => [s.pessoa, s.linhas.length]), [['Jean', 2], ['João', 1]]);
  // Quem não tem nada pendente (fora o que já apareceu) não ganha seção.
  assert.deepEqual(secoesDasDemandasPendentes([card({ aba: 'JOÃO', id: '4' })], new Set(['4']), '2026-12-08'), []);
});
