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
