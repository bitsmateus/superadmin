import test from 'node:test'
import assert from 'node:assert/strict'
import { ehQuadroDeEntrega, entregaComComissao, mesDeHojeEmBrasilia, mesQueEntrou } from './crmDoSuporte'

const card = (entrouColunaEm: string | null, tipo = 'API COMUM', updatedAt = '2026-12-10T12:00:00Z') => ({ entrouColunaEm, updatedAt, tipo })

test('entrega é do mês em que entrou no quadro, no horário de Brasília (igual à comissão)', () => {
  assert.equal(mesQueEntrou(card('2026-12-01T02:30:00Z')), '2026-11') // 30/11 23h30 em Brasília
  assert.equal(mesQueEntrou(card('2026-12-01T03:30:00Z')), '2026-12')
  assert.equal(mesQueEntrou(card(null, 'API COMUM', '2026-11-15T12:00:00Z')), '2026-11') // sem o campo: última edição
  assert.equal(mesDeHojeEmBrasilia(new Date('2027-01-01T02:00:00Z')), '2026-12')
})

test('gera comissão: não é SUPORTE e entrou a partir de 01/11/2026', () => {
  assert.equal(entregaComComissao(card('2026-11-05T12:00:00Z', 'API OFICIAL')), true)
  assert.equal(entregaComComissao(card('2026-11-05T12:00:00Z', 'SUPORTE')), false)
  assert.equal(entregaComComissao(card('2026-10-31T12:00:00Z', 'API COMUM')), false)
  assert.equal(ehQuadroDeEntrega('ENTREGAS REALIZADAS'), true)
  assert.equal(ehQuadroDeEntrega('Vendas do mês'), false)
})
