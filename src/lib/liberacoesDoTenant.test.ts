import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  CANAIS_NX,
  MENUS_NX,
  camposDeLiberacao,
  liberacoesConferem,
  temLiberacoes,
  textoDasLiberacoes,
} from './liberacoesDoTenant'

test('listas sem código repetido', () => {
  assert.equal(new Set(CANAIS_NX.map((c) => c.codigo)).size, CANAIS_NX.length)
  assert.equal(new Set(MENUS_NX.map((m) => m.codigo)).size, MENUS_NX.length)
})

test('temLiberacoes: nada marcado = não mexe', () => {
  assert.equal(temLiberacoes({ canais: [], menus: [] }), false)
  assert.equal(temLiberacoes(undefined), false)
  assert.equal(temLiberacoes({ canais: ['waba'], menus: [] }), true)
})

test('camposDeLiberacao: canais = só os marcados, na ordem do NX; grupo vazio não vai', () => {
  const r = camposDeLiberacao({ allowedChannels: ['waba', 'olx', 'canal-novo'] }, { canais: ['uazapi', 'waba'], menus: [] })
  assert.deepEqual(r.allowedChannels, ['waba', 'uazapi'])
  assert.equal('menuVisibility' in r, false)
})

test('camposDeLiberacao: menus liga/desliga os conhecidos e mantém os desconhecidos como estão', () => {
  const atual = { menuVisibility: [{ atendimento: true, kanban: true, 'menu-novo': true }] }
  const r = camposDeLiberacao(atual, { canais: [], menus: ['atendimento', 'filas'] })
  assert.equal('allowedChannels' in r, false)
  const m = r.menuVisibility![0]
  assert.equal(m.atendimento, true)
  assert.equal(m.filas, true)
  assert.equal(m.kanban, false)
  assert.equal(m['menu-novo'], true)
  assert.equal(Object.keys(m).length, MENUS_NX.length + 1)
  // Não altera o objeto original do tenant.
  assert.equal(atual.menuVisibility[0].kanban, true)
})

test('liberacoesConferem: confere canais e menus lidos de volta', () => {
  const l = { canais: ['waba'], menus: ['atendimento'] }
  const lido = { allowedChannels: ['waba'], ...camposDeLiberacao({}, l) }
  assert.equal(liberacoesConferem(lido, l), true)
  assert.equal(liberacoesConferem({ ...lido, allowedChannels: ['waba', 'olx'] }, l), false)
  assert.equal(liberacoesConferem({ allowedChannels: ['waba'] }, l), false) // menus não vieram na leitura
  assert.equal(liberacoesConferem(undefined, l), false)
})

test('textoDasLiberacoes: lista legível pro suporte', () => {
  const t = textoDasLiberacoes({ canais: ['waba_oauth', 'uazapi'], menus: ['atendimento'] })
  assert.match(t, /Canais permitidos \(só estes\): Uazapi \(QRCode\), WhatsApp Oficial/)
  assert.match(t, /Menus liberados \(só estes\): Atendimentos/)
})

test('padrão: WABA, Evolution e Uazapi; todos os menus menos TikTok/YouTube comentários, WooCommerce, Nuvemshop e Wavoip', async () => {
  const { LIBERACOES_PADRAO } = await import('./liberacoesDoTenant')
  assert.deepEqual([...LIBERACOES_PADRAO.canais].sort(), ['evo', 'uazapi', 'waba'])
  const fora = MENUS_NX.map((m) => m.codigo).filter((c) => !LIBERACOES_PADRAO.menus.includes(c))
  assert.deepEqual(fora.sort(), ['nuvemshop', 'tiktok-comentarios', 'wavoip', 'woocommerce', 'youtube-comentarios'])
  assert.equal(LIBERACOES_PADRAO.menus.length, 46)
})
