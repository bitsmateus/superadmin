/**
 * Endereço "bonito" de uma aba do Comercial, sem mexer no id dela no banco. O CRM unificado do Luis guarda o id
 * antigo `crm-arthur` (é por ele que os quadros, a régua do n8n e a consolidação se acham), mas o Arthur saiu: na
 * barra de endereço ele aparece como /comercial/crm-luis. O endereço antigo continua abrindo (redireciona).
 * Se um dia existir uma aba ativa com id `crm-luis` de verdade, ela ganha: o apelido some.
 */
export const APELIDO_DA_ABA: Record<string, string> = { 'crm-arthur': 'crm-luis' }

const ABA_DO_APELIDO: Record<string, string> = Object.fromEntries(Object.entries(APELIDO_DA_ABA).map(([id, ap]) => [ap, id]))

/** O que vai na URL pra essa aba (o apelido, se não tiver aba ativa com esse nome). */
export function slugDaAba(id: string, idsAtivos: readonly string[]): string {
  const apelido = APELIDO_DA_ABA[id]
  return apelido && !idsAtivos.includes(apelido) ? apelido : id
}

/** A aba (id do banco) de um pedaço da URL: a própria, ou a dona do apelido. */
export function abaDoSlug(slug: string, idsAtivos: readonly string[]): string {
  if (idsAtivos.includes(slug)) return slug
  return ABA_DO_APELIDO[slug] ?? slug
}

/** Caminho com o id do banco (pro catálogo da tela inicial, que guarda /comercial/crm-arthur). */
export function caminhoComIdDaAba(pathname: string): string {
  const m = /^\/comercial\/([^/?#]+)(.*)$/.exec(pathname)
  if (!m || !ABA_DO_APELIDO[m[1]]) return pathname
  return `/comercial/${ABA_DO_APELIDO[m[1]]}${m[2]}`
}
