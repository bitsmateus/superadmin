import { test } from 'node:test'
import assert from 'node:assert/strict'
import { contarPorFaixa, ehQuadroDeFollowUpAgendado, faixaDoRetorno, retomarHoje } from './followUpAgendado'
import { classifyLeadToday } from './leadDates'

test('reconhece o quadro pelo nome, sem confundir com o Follow-up Propostas', () => {
  assert.equal(ehQuadroDeFollowUpAgendado('Follow-up Agendado'), true)
  assert.equal(ehQuadroDeFollowUpAgendado('FOLLOW UP AGENDADO'), true)
  assert.equal(ehQuadroDeFollowUpAgendado('Follow-up Propostas'), false)
  assert.equal(ehQuadroDeFollowUpAgendado('Reunião agendada'), false)
})

test('faixas da semana (segunda a domingo); hoje = quinta 03/12/2026', () => {
  const hoje = '2026-12-03'
  assert.equal(faixaDoRetorno('2026-12-01T10:00', hoje), 'atrasados')
  assert.equal(faixaDoRetorno('2026-12-01T10:00', hoje, true), 'esta_semana')
  assert.equal(faixaDoRetorno('2026-12-03T18:00', hoje), 'hoje')
  assert.equal(faixaDoRetorno('2026-12-06T09:00', hoje), 'esta_semana') // domingo
  assert.equal(faixaDoRetorno('2026-12-07T09:00', hoje), 'proxima_semana') // segunda
  assert.equal(faixaDoRetorno('2026-12-13T09:00', hoje), 'proxima_semana')
  assert.equal(faixaDoRetorno('2026-12-14T09:00', hoje), 'depois')
  assert.equal(faixaDoRetorno('', hoje), 'sem_data')
  // Domingo: a semana acaba hoje, segunda já é a próxima.
  assert.equal(faixaDoRetorno('2026-12-07T09:00', '2026-12-06'), 'proxima_semana')
})

test('conta por faixa', () => {
  const c = contarPorFaixa([
    { retornar: '2026-12-01T10:00', retornado: false },
    { retornar: '2026-12-03T10:00', retornado: false },
    { retornar: '2026-12-20T10:00', retornado: false },
    { retornar: '', retornado: false },
  ], '2026-12-03')
  assert.deepEqual(c, { atrasados: 1, hoje: 1, esta_semana: 0, proxima_semana: 0, depois: 1, sem_data: 1 })
})

test('retomar hoje: só no quadro, hoje ou atrasado, não retornado', () => {
  const hoje = '2026-12-03'
  assert.equal(retomarHoje({ status: 'Follow-up Agendado', retornar: '2026-12-03T10:00', retornado: false }, hoje), true)
  assert.equal(retomarHoje({ status: 'Follow-up Agendado', retornar: '2026-11-28T10:00', retornado: false }, hoje), true)
  assert.equal(retomarHoje({ status: 'Follow-up Agendado', retornar: '2026-12-03T10:00', retornado: true }, hoje), false)
  assert.equal(retomarHoje({ status: 'Follow-up Agendado', retornar: '2026-12-10T10:00', retornado: false }, hoje), false)
  assert.equal(retomarHoje({ status: 'Proposta Enviada', retornar: '2026-12-03T10:00', retornado: false }, hoje), false)
})

test('no painel do dia, o agendado vai pra "Retomar hoje", não pra "Propostas p/ retornar hoje"', () => {
  const hoje = '2026-12-03'
  const c = classifyLeadToday({ id: '1', status: 'Follow-up Agendado', retornar: '2026-12-03T10:00', retornado: false, agendamento: '' }, undefined, hoje)
  assert.equal(c.propostaHoje, false)
  assert.equal(c.retomarHoje, true)
  const p = classifyLeadToday({ id: '2', status: 'Proposta Enviada', retornar: '2026-12-03T10:00', retornado: false, agendamento: '' }, undefined, hoje)
  assert.equal(p.propostaHoje, true)
  assert.equal(p.retomarHoje, false)
})
