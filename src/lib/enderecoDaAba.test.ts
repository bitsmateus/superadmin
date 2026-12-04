import { test } from 'node:test'
import assert from 'node:assert/strict'
import { abaDoSlug, caminhoComIdDaAba, slugDaAba } from './enderecoDaAba'

test('CRM do Luis aparece como crm-luis na URL e continua sendo a aba crm-arthur', () => {
  const ativas = ['novos_leads', 'crm-arthur', 'crm-ia-luiza']
  assert.equal(slugDaAba('crm-arthur', ativas), 'crm-luis')
  assert.equal(slugDaAba('novos_leads', ativas), 'novos_leads')
  assert.equal(abaDoSlug('crm-luis', ativas), 'crm-arthur')
  assert.equal(abaDoSlug('crm-arthur', ativas), 'crm-arthur')
  assert.equal(abaDoSlug('novos_leads', ativas), 'novos_leads')
})

test('se existir uma aba crm-luis ativa de verdade, o apelido some', () => {
  const ativas = ['crm-arthur', 'crm-luis']
  assert.equal(slugDaAba('crm-arthur', ativas), 'crm-arthur')
  assert.equal(abaDoSlug('crm-luis', ativas), 'crm-luis')
})

test('tela inicial reconhece o endereço novo', () => {
  assert.equal(caminhoComIdDaAba('/comercial/crm-luis'), '/comercial/crm-arthur')
  assert.equal(caminhoComIdDaAba('/comercial/novos_leads'), '/comercial/novos_leads')
  assert.equal(caminhoComIdDaAba('/agenda'), '/agenda')
})
