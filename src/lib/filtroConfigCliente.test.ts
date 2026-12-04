import test from 'node:test'
import assert from 'node:assert/strict'
import { atendeFiltroConfig, contarPorTag, tagsDoCliente, type TagConfig } from './filtroConfigCliente.ts'
import type { BriefingConfig } from '../types/client.ts'

const config = (patch: Partial<BriefingConfig>): BriefingConfig => ({
  connectionTypes: [],
  automationTypes: [],
  channels: [],
  maxUsers: 1,
  hasExternalAutomation: false,
  ...patch,
})

test('tira conexão, automação e canais da configuração do briefing', () => {
  const tags = tagsDoCliente({
    briefingConfig: config({
      connectionTypes: ['api_oficial'],
      automationTypes: ['chatbot', 'ia_avancada'],
      channels: ['instagram'],
    }),
  })
  assert.deepEqual([...tags].sort(), ['api_oficial', 'canal:instagram', 'chatbot', 'ia', 'ia_avancada'])
})

test('briefing só de site não conta como IA, mesmo com hasIa ligado', () => {
  const tags = tagsDoCliente({ briefingConfig: config({ automationTypes: ['site'] }), hasIa: true })
  assert.deepEqual([...tags], ['site'])
})

test('cadastro sem configuração usa a marcação interna', () => {
  const tags = tagsDoCliente({ hasApiOficial: true, hasIa: true })
  assert.deepEqual([...tags].sort(), ['api_oficial', 'ia'])
})

test('mesmo grupo soma, grupos diferentes cruzam', () => {
  const oficialComIa = new Set<TagConfig>(['api_oficial', 'ia'])
  const comumComChatbot = new Set<TagConfig>(['api_comum', 'chatbot'])
  const marcadas = new Set<TagConfig>(['ia', 'chatbot'])
  assert.equal(atendeFiltroConfig(oficialComIa, marcadas), true)
  assert.equal(atendeFiltroConfig(comumComChatbot, marcadas), true)
  marcadas.add('api_oficial')
  assert.equal(atendeFiltroConfig(comumComChatbot, marcadas), false)

  const contagem = contarPorTag([oficialComIa, comumComChatbot], new Set<TagConfig>(['api_oficial']))
  assert.equal(contagem.get('api_comum'), 1)
  assert.equal(contagem.get('chatbot'), 0)
  assert.equal(contagem.get('ia'), 1)
})
