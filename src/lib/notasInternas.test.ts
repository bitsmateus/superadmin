import test from 'node:test'
import assert from 'node:assert/strict'
import { entraEmNotasInternas } from './notasInternas'

test('Notas internas: as da aba e as antigas escritas à mão por Mateus, Jean e João', () => {
  assert.equal(entraEmNotasInternas({ origem: 'notas_internas', author: 'Cliente (briefing)' }), true)
  assert.equal(entraEmNotasInternas({ author: 'Mateus' }), true)
  assert.equal(entraEmNotasInternas({ author: 'Jean May' }), true)
  assert.equal(entraEmNotasInternas({ author: 'João Victor' }), true)
  assert.equal(entraEmNotasInternas({ author: 'Luis' }), false)
  assert.equal(entraEmNotasInternas({ author: 'Luiza (automação)' }), false)
  assert.equal(entraEmNotasInternas({ author: 'Sistema' }), false)
  assert.equal(entraEmNotasInternas({ author: '' }), false)
})
