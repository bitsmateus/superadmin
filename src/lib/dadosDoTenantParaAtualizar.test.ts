import { test } from 'node:test'
import assert from 'node:assert/strict'
import { dadosDoTenantParaAtualizar, identidadeDoTenant, pedidoDeAtualizacaoDoTenant } from './dadosDoTenantParaAtualizar'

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

test('identidade do tenant: texto, número ou vazio', () => {
  assert.equal(identidadeDoTenant({ id: 1, name: 'x', identity: ' 157 ' }), '157')
  assert.equal(identidadeDoTenant({ id: 1, name: 'x', identity: 157 as unknown as string }), '157')
  assert.equal(identidadeDoTenant({ id: 1, name: 'x', identity: null as unknown as string }), '')
  assert.equal(identidadeDoTenant(undefined), '')
})

test('com Identidade no NX: manda ela como está + dados atuais + o que mudou', () => {
  const tenant = { id: 157, name: 'kennedy', identity: '157', maxUsers: 6, maxConnections: 10 }
  assert.deepEqual(pedidoDeAtualizacaoDoTenant(tenant, { status: 'inactive' }, 157), {
    identity: '157',
    name: 'kennedy',
    maxUsers: 6,
    maxConnections: 10,
    status: 'inactive',
    id: 157,
  })
})

test('a Identidade nunca é trocada pelo que vem da tela', () => {
  const tenant = { id: 157, name: 'kennedy', identity: '157' }
  assert.equal(pedidoDeAtualizacaoDoTenant(tenant, { identity: 'outra', name: 'k2' }, 157).identity, '157')
})

test('sem Identidade no NX: não tenta, explica como preencher (com o ID)', () => {
  assert.throws(
    () => pedidoDeAtualizacaoDoTenant({ id: 157, name: 'kennedy', identity: null as unknown as string }, { status: 'inactive' }, 157),
    /preencha Identidade com 157/,
  )
  assert.throws(() => pedidoDeAtualizacaoDoTenant(undefined, { status: 'inactive' }, '42'), /com 42/)
})
