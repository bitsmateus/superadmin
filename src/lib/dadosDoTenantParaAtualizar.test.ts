import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  atualizarTenantComIdentidade,
  dadosDoTenantParaAtualizar,
  documentoDoCliente,
  identidadeJaUsada,
  pedidoDeAtualizacaoDoTenant,
} from './dadosDoTenantParaAtualizar'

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

test('documento do cliente: cadastro, ficha ou briefing, só dígitos e só CPF/CNPJ válido de tamanho', () => {
  assert.equal(documentoDoCliente({ cnpj: '12.345.678/0001-90' }), '12345678000190')
  assert.equal(documentoDoCliente({ fichaCadastro: { cnpj: '123.456.789-01' } }), '12345678901')
  assert.equal(documentoDoCliente({ cnpj: '123', briefingData: { cnpj: '12345678000190' } }), '12345678000190')
  assert.equal(documentoDoCliente({ cnpj: '' }), '')
  assert.equal(documentoDoCliente(undefined), '')
})

test('identity vazio no NX: usa o CNPJ do cliente; sem documento, o ID do tenant', () => {
  const tenant = { id: 37, name: 'kennedy', identity: null as unknown as string, maxUsers: 6, maxConnections: 10 }
  assert.deepEqual(
    pedidoDeAtualizacaoDoTenant(tenant, { status: 'inactive' }, { id: 37, documento: '12.345.678/0001-90' }),
    { name: 'kennedy', maxUsers: 6, maxConnections: 10, status: 'inactive', id: 37, identity: '12345678000190' },
  )
  assert.equal(pedidoDeAtualizacaoDoTenant(tenant, { status: 'inactive' }, { id: 37 }).identity, '37')
  assert.equal(pedidoDeAtualizacaoDoTenant(undefined, { status: 'inactive' }, { id: '37', documento: '' }).identity, '37')
})

test('identity que o tenant já tem nunca é trocado', () => {
  const tenant = { id: 37, name: 'kennedy', identity: 'kennedy-01' }
  assert.equal(pedidoDeAtualizacaoDoTenant(tenant, { status: 'inactive' }, { id: 37, documento: '12345678000190' }).identity, 'kennedy-01')
})

test('identidadeJaUsada reconhece repetido, mas não o "faltando"', () => {
  assert.equal(identidadeJaUsada('ERR_TENANT_IDENTITY_REQUIRED'), false)
  assert.equal(identidadeJaUsada('ERR_TENANT_IDENTITY_ALREADY_EXISTS'), true)
  assert.equal(identidadeJaUsada('Identidade já está em uso'), true)
  assert.equal(identidadeJaUsada('ERR_NO_PERMISSION'), false)
})

test('CNPJ repetido em outro tenant: tenta de novo com o ID; identity original nunca é trocado', async () => {
  const enviados: unknown[] = []
  const enviar = async (p: Record<string, unknown>) => {
    enviados.push(p.identity)
    if (p.identity === '12345678000190') throw new Error('ERR_TENANT_IDENTITY_ALREADY_EXISTS')
    return 'ok'
  }
  const msg = (e: unknown) => (e as Error).message
  const r = await atualizarTenantComIdentidade(enviar, { id: 37, identity: '12345678000190', status: 'inactive' }, { identityOriginal: null, mensagemDoErro: msg })
  assert.equal(r, 'ok')
  assert.deepEqual(enviados, ['12345678000190', '37'])

  enviados.length = 0
  await assert.rejects(
    atualizarTenantComIdentidade(enviar, { id: 37, identity: '12345678000190' }, { identityOriginal: '12345678000190', mensagemDoErro: msg }),
  )
  assert.deepEqual(enviados, ['12345678000190'])
})
