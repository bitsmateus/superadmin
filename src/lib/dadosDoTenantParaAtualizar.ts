import type { Tenant } from '@/types'

/**
 * A API do NX (tenantApiUpdateTenant) recusa a atualização sem o `identity` do tenant (ERR_TENANT_IDENTITY_REQUIRED).
 * Toda atualização manda junto o identity e os dados que o tenant já tem (nome, e-mail, limites), pra API não
 * zerar nada que não veio no pedido. O que a tela mudou entra por cima (ex.: só o status, no botão de inativar).
 */
export function dadosDoTenantParaAtualizar(atual: Tenant | null | undefined): Record<string, unknown> {
  if (!atual) return {}
  const dados: Record<string, unknown> = {}
  for (const campo of ['identity', 'name', 'email', 'maxUsers', 'maxConnections'] as const) {
    const valor = atual[campo]
    if (valor !== undefined && valor !== null && valor !== '') dados[campo] = valor
  }
  return dados
}

/** Só o que tem cara de documento: 11 dígitos (CPF) ou 14 (CNPJ). */
function soDocumento(valor: unknown): string {
  const digitos = typeof valor === 'string' ? valor.replace(/\D/g, '') : ''
  return digitos.length === 11 || digitos.length === 14 ? digitos : ''
}

type ClienteComDocumento = {
  cnpj?: string
  fichaCadastro?: { cnpj?: string }
  briefingData?: { cnpj?: string }
}

/** CNPJ/CPF do cliente no CRM (só dígitos): cadastro, ficha de cadastro ou briefing, nessa ordem. */
export function documentoDoCliente(cliente: ClienteComDocumento | null | undefined): string {
  if (!cliente) return ''
  return soDocumento(cliente.cnpj) || soDocumento(cliente.fichaCadastro?.cnpj) || soDocumento(cliente.briefingData?.cnpj)
}

/**
 * Pedido de atualização do tenant: dados atuais + o que mudou + identity. Muitos tenants estão com a "Identidade"
 * vazia no NX (a tela deles deixa), e aí a API recusa qualquer mudança. Nesse caso preenche (decisão de 08/12): o
 * CNPJ/CPF do cliente; sem documento, o ID do tenant (que nunca se repete). Identity que já existe não é trocado.
 */
export function pedidoDeAtualizacaoDoTenant(
  atual: Tenant | null | undefined,
  mudancas: Record<string, unknown>,
  { id, documento }: { id: string | number; documento?: string },
): Record<string, unknown> & { id: string | number } {
  const pedido: Record<string, unknown> & { id: string | number } = { ...dadosDoTenantParaAtualizar(atual), ...mudancas, id }
  const identity = typeof pedido.identity === 'string' ? pedido.identity.trim() : pedido.identity
  if (identity === undefined || identity === null || identity === '') {
    pedido.identity = soDocumento(documento) || String(id)
  }
  return pedido
}

/** O NX recusou o identity por já estar em uso em outro tenant (e não por estar faltando). */
export function identidadeJaUsada(mensagem: string): boolean {
  if (/REQUIRED/i.test(mensagem)) return false
  return /identit|identidade/i.test(mensagem) && /exist|uso|use|duplic|unique|única|unica|cadastrad|taken/i.test(mensagem)
}

/**
 * Manda a atualização; se o identity preenchido aqui (o CNPJ) já estiver em uso em outro tenant, tenta de novo com o
 * ID do tenant. Um identity que o tenant já tinha nunca é trocado.
 */
export async function atualizarTenantComIdentidade<T>(
  enviar: (pedido: Record<string, unknown> & { id: string | number }) => Promise<T>,
  pedido: Record<string, unknown> & { id: string | number },
  { identityOriginal, mensagemDoErro }: { identityOriginal: unknown; mensagemDoErro: (err: unknown) => string },
): Promise<T> {
  try {
    return await enviar(pedido)
  } catch (err) {
    const preenchidoAqui = !identityOriginal && pedido.identity !== String(pedido.id)
    if (preenchidoAqui && identidadeJaUsada(mensagemDoErro(err))) {
      return enviar({ ...pedido, identity: String(pedido.id) })
    }
    throw err
  }
}
