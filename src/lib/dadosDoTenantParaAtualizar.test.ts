import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dadosDoTenantParaAtualizar } from './dadosDoTenantParaAtualizar'

test('atualizar tenant leva o identity e os dados atuais (ERR_TENANT_IDENTITY_REQUIRED)', () => {
  assert.deepEqual(
    dadosDoTenantParaAtualizar({ id: 7, name: 'Seguir', identity: 'abc-123', email: 'a@b.com', maxUsers: 5, maxConnections: 2, status: 'active' }),
    { identity: 'abc-123', name: 'Seguir', email: 'a@b.com', maxUsers: 5, maxConnections: 2 },
  )
})

test('sem tenant ou com campo vazio não inventa nada', () => {
  assert.deepEqual(dadosDoTenantParaAtualizar(undefined), {})
  assert.deepEqual(dadosDoTenantParaAtualizar({ id: 1, name: 'X', identity: '', email: undefined }), { name: 'X' })
})
