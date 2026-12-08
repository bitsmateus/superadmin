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

/** A "Identidade" que o tenant tem no NX (vazia → ''). */
export function identidadeDoTenant(atual: Tenant | null | undefined): string {
  const valor = atual?.identity
  return typeof valor === 'string' ? valor.trim() : valor != null ? String(valor) : ''
}

/** Aviso quando o tenant está sem Identidade no NX — no lugar do código ERR_TENANT_IDENTITY_REQUIRED. */
export function avisoSemIdentidade(id: string | number): string {
  return (
    `Esse tenant está sem "Identidade" no NX, e sem ela o NX não deixa alterar por aqui. ` +
    `No NX, abra Editar Tenant, preencha Identidade com ${id} (o ID dele) e salve. Depois tente de novo.`
  )
}

/**
 * Pedido de atualização do tenant: dados atuais + o que mudou.
 *
 * Testado em 08/12 no tenant 157 (Chat): pra API externa do NX a Identidade é a CHAVE que acha o tenant — não um
 * dado a gravar. Sem ela → ERR_TENANT_IDENTITY_REQUIRED; com um valor que o tenant não tem → ERR_NO_TICKET_PROTOCOL_FOUND
 * (não acha). Então só dá pra alterar tenant que já tem Identidade no NX, e ela vai exatamente como está lá; sem
 * Identidade, nem tenta: devolve o aviso de como preencher. Padrão combinado: Identidade = ID do tenant.
 */
export function pedidoDeAtualizacaoDoTenant(
  atual: Tenant | null | undefined,
  mudancas: Record<string, unknown>,
  id: string | number,
): Record<string, unknown> & { id: string | number } {
  const identity = identidadeDoTenant(atual)
  if (!identity) throw new Error(avisoSemIdentidade(id))
  const { identity: _ignorada, ...semIdentidade } = mudancas
  return { ...dadosDoTenantParaAtualizar(atual), ...semIdentidade, id, identity }
}
