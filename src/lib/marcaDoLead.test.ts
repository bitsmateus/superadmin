import test from 'node:test'
import assert from 'node:assert/strict'
import { desdeQuando, passaNaMarca, rotuloDaMarca } from './marcaDoLead.js'

test('passaNaMarca: sem filtro todos passam', () => {
  assert.ok(passaNaMarca({}, null))
  assert.ok(passaNaMarca({ tubarao: true }, null))
  assert.ok(passaNaMarca({ iaAtiva: true }, null))
})

test('passaNaMarca: Tubarão, sem Tubarão e com a Luiza', () => {
  assert.ok(passaNaMarca({ tubarao: true }, 'tubarao'))
  assert.equal(passaNaMarca({ tubarao: false }, 'tubarao'), false)
  assert.equal(passaNaMarca({}, 'tubarao'), false)

  assert.ok(passaNaMarca({ tubarao: false }, 'sem-tubarao'))
  assert.ok(passaNaMarca({}, 'sem-tubarao'))
  assert.equal(passaNaMarca({ tubarao: true }, 'sem-tubarao'), false)

  assert.ok(passaNaMarca({ iaAtiva: true }, 'ia-ativa'))
  assert.equal(passaNaMarca({ iaAtiva: false }, 'ia-ativa'), false)
  // as duas marcas são independentes: lead de Tubarão não passa no filtro da Luiza por ser de Tubarão
  assert.equal(passaNaMarca({ tubarao: true, iaAtiva: false }, 'ia-ativa'), false)
})

test('rotuloDaMarca: o que aparece no botão', () => {
  assert.equal(rotuloDaMarca('tubarao'), 'Só Tubarão')
  assert.equal(rotuloDaMarca('sem-tubarao'), 'Sem Tubarão')
  assert.equal(rotuloDaMarca('ia-ativa'), 'Com a Luiza')
})

test('desdeQuando: minutos, horas e, de um dia pra cima, a data', () => {
  const agora = new Date('2026-11-30T12:00:00Z').getTime()
  assert.equal(desdeQuando('2026-11-30T11:59:40Z', agora), 'agora')
  assert.equal(desdeQuando('2026-11-30T11:56:00Z', agora), 'há 4 min')
  assert.equal(desdeQuando('2026-11-30T09:00:00Z', agora), 'há 3h')
  assert.equal(desdeQuando('2026-11-28T09:00:00Z', agora), new Date('2026-11-28T09:00:00Z').toLocaleDateString('pt-BR'))
  // sem data, ou data torta, não inventa texto
  assert.equal(desdeQuando(null, agora), '')
  assert.equal(desdeQuando('', agora), '')
  assert.equal(desdeQuando('ontem', agora), '')
})
