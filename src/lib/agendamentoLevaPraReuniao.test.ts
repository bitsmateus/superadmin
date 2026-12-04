import { test } from 'node:test'
import assert from 'node:assert/strict'
import { agendamentoLevaPraReuniao, quadroDeReuniaoAgendada } from './agendamentoLevaPraReuniao'

test('preencher o agendamento leva pra Reunião agendada quando o lead ainda não chegou lá', () => {
  const novo = '2026-12-07T09:00'
  assert.equal(agendamentoLevaPraReuniao({ status: 'Disparo em massa', agendamento: '' }, novo), true)
  assert.equal(agendamentoLevaPraReuniao({ status: 'Primeiro contato', agendamento: '' }, novo), true)
  assert.equal(agendamentoLevaPraReuniao({ status: 'Follow-up Agendado', agendamento: '' }, novo), true)
  // Faltou na reunião e reagendou.
  assert.equal(agendamentoLevaPraReuniao({ status: 'Reunião não comparecida', agendamento: '2026-12-03T15:00' }, novo), true)
})

test('não mexe quando já é reunião ou passou dela, nem quando a data não mudou ou foi apagada', () => {
  const novo = '2026-12-07T09:00'
  assert.equal(agendamentoLevaPraReuniao({ status: 'Reunião agendada', agendamento: '' }, novo), false)
  assert.equal(agendamentoLevaPraReuniao({ status: 'Proposta Enviada', agendamento: '' }, novo), false)
  assert.equal(agendamentoLevaPraReuniao({ status: 'FOLLOW UP PROPOSTAS (APÓS 3 TENTATIVAS)', agendamento: '' }, novo), false)
  assert.equal(agendamentoLevaPraReuniao({ status: 'Vendido', agendamento: '' }, novo), false)
  assert.equal(agendamentoLevaPraReuniao({ status: 'Primeiro contato', agendamento: novo }, novo), false)
  assert.equal(agendamentoLevaPraReuniao({ status: 'Primeiro contato', agendamento: '2026-12-01T10:00' }, ''), false)
})

test('acha o quadro Reunião agendada da aba', () => {
  const qs = [{ name: 'REUNIÃO AGENDADA', page: 'crm-arthur' }, { name: 'Reunião agendada', page: 'outra' }]
  assert.equal(quadroDeReuniaoAgendada(qs, 'crm-arthur'), qs[0])
  assert.equal(quadroDeReuniaoAgendada(qs, 'crm-joao'), undefined)
})
