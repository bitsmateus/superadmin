import test from 'node:test'
import assert from 'node:assert/strict'
import { ehQuadroLeadsFrios, ehTipoSocialSelling, etiquetaCabeAteODia, limiteDeDiasDoContato, limiteDeDiasDoTipo, numeroDoDia } from './diasDeContato'

test('os 4 tipos de Social Selling (frio, novos, curtiu, seguidor) limitam o dia de contato a 3', () => {
  for (const t of ['LEAD SOCIAL SELLING - FRIO', 'LEAD SOCIAL SELLING - NOVOS', 'LEAD SOCIAL SELLING - CURTIU', 'LEAD SOCIAL SELLING - SEGUIDOR', 'lead social selling – frio', 'Lead Social Selling Novo']) {
    assert.equal(ehTipoSocialSelling(t), true, t)
    assert.equal(limiteDeDiasDoTipo(t), 3, t)
  }
})

test('qualquer outro tipo segue com todos os dias', () => {
  for (const t of ['', undefined, null, '01 - FRIO - LEAD', 'Tubarão - anúncio', 'LEAD SOCIAL SELLING - ENGAJADO', 'social selling']) {
    assert.equal(limiteDeDiasDoTipo(t), undefined, String(t))
  }
})

test('Leads Frios: reconhece o quadro pelo nome', () => {
  for (const n of ['Leads Frios', 'LEADS FRIOS', 'Lead frio', 'leads-frios']) assert.equal(ehQuadroLeadsFrios(n), true, n)
  for (const n of ['Primeiro contato', 'Frios', '', undefined]) assert.equal(ehQuadroLeadsFrios(n), false, String(n))
})

test('Leads Frios: dono vai até o 2º dia, comercial até o 5º, sem informar mostra tudo', () => {
  assert.equal(limiteDeDiasDoContato('dono'), 2)
  assert.equal(limiteDeDiasDoContato('comercial'), 5)
  assert.equal(limiteDeDiasDoContato(''), undefined)
})

test('Leads Frios: só os dias até o limite e "Sem etiqueta" entram na lista', () => {
  const etiquetas = ['1o Dia - ChatBot', '2o Dia - ChatBot', '3o Dia - ChatBot', '4o Dia - ChatBot', '5o Dia - ChatBot',
    '6o Dia - ChatBot', '7o Dia - ChatBot', 'Sem contato', 'NoShow 1o Dia', 'NoShow 2o Dia', 'NEUTRO', 'SEM ETIQUETA']
  assert.deepEqual(etiquetas.filter((e) => etiquetaCabeAteODia(e, 2)), ['1o Dia - ChatBot', '2o Dia - ChatBot', 'SEM ETIQUETA'])
  assert.deepEqual(etiquetas.filter((e) => etiquetaCabeAteODia(e, 5)),
    ['1o Dia - ChatBot', '2o Dia - ChatBot', '3o Dia - ChatBot', '4o Dia - ChatBot', '5o Dia - ChatBot', 'SEM ETIQUETA'])
  assert.equal(numeroDoDia('2º Dia'), 2)
  assert.equal(numeroDoDia('Dia 3'), 3)
  assert.equal(numeroDoDia('NoShow 1o Dia'), undefined)
})

test('Leads Frios: só no CRM do Luis', async () => {
  const { ehLeadsFriosDoLuis } = await import('./diasDeContato')
  assert.equal(ehLeadsFriosDoLuis({ page: 'crm-arthur', name: 'Leads Frios' }), true)
  assert.equal(ehLeadsFriosDoLuis({ page: 'crm-ia-luiza', name: 'Leads Frios' }), false)
  // CRM TUBARAO novo (cópia do CRM do Luis): mesma regra.
  assert.equal(ehLeadsFriosDoLuis({ page: 'crm-tubarao-novo', name: 'Leads Frios' }), true)
  assert.equal(ehLeadsFriosDoLuis({ page: 'crm-outbound', name: 'Leads Frios' }), false)
  assert.equal(ehLeadsFriosDoLuis({ page: 'crm-arthur', name: 'Primeiro contato' }), false)
})
