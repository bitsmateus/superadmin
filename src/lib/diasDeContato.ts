/**
 * "Dia de contato" curto pra lead de Social Selling (pedido de 17/11): a coluna é padrão até o Dia 7, mas a lead cujo Tipo é
 * LEAD SOCIAL SELLING (frio, novos, curtiu ou seguidor) só trabalha até o Dia 3 — pra ela a lista de dias mostra só os 3 primeiros.
 */
export const LIMITE_DIAS_SOCIAL_SELLING = 3

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** Tipo "LEAD SOCIAL SELLING - FRIO / NOVOS / CURTIU / SEGUIDOR" (sem ligar pra maiúscula, acento, traço ou singular/plural). */
export function ehTipoSocialSelling(tipo: string | null | undefined): boolean {
  const t = semAcento(String(tipo ?? '')).replace(/[^a-z0-9]+/g, ' ').trim()
  if (!t.includes('social selling')) return false
  return /\b(frio|novo|novos|curtiu|seguidor|seguidores)\b/.test(t)
}

/** Quantos dias de contato essa lead pode escolher (undefined = todos, o normal). */
export function limiteDeDiasDoTipo(tipo: string | null | undefined): number | undefined {
  return ehTipoSocialSelling(tipo) ? LIMITE_DIAS_SOCIAL_SELLING : undefined
}

/**
 * Quadro "Leads Frios" do CRM do Luis (pedido de 08/12): o contato é o DONO da empresa (mensagem manual do SDR, até 2
 * tentativas) ou o número COMERCIAL dela (5 disparos em massa, até o 5º dia). Nos dois, além dos dias, só "Sem etiqueta".
 */
export type ContatoDe = '' | 'dono' | 'comercial'

export const CONTATOS_DE: { valor: Exclude<ContatoDe, ''>; rotulo: string; selo: string }[] = [
  { valor: 'dono', rotulo: 'Dono da empresa', selo: 'DONO' },
  { valor: 'comercial', rotulo: 'Número comercial da empresa', selo: 'COMERCIAL' },
]

export const LIMITE_DIAS_DONO = 2
export const LIMITE_DIAS_COMERCIAL = 5

/** É o quadro "Leads Frios" (sem ligar pra maiúscula, acento, espaço ou singular)? */
export function ehQuadroLeadsFrios(nomeDoQuadro: string | null | undefined): boolean {
  return /^leads?frios?/.test(semAcento(String(nomeDoQuadro ?? '')).replace(/[^a-z0-9]/g, ''))
}

/** Aba do CRM do Luis (o id ficou "crm-arthur" de quando a aba era do Arthur). */
export const PAGINA_CRM_DO_LUIS = 'crm-arthur'

/** CRM TUBARAO novo (10/12): cópia dos quadros do CRM do Luis, com a mesma regra no Leads Frios. */
export const PAGINA_CRM_TUBARAO_NOVO = 'crm-tubarao-novo'

/** O quadro é o Leads Frios do CRM do Luis (ou do CRM TUBARAO novo, igual a ele) — onde vale a regra de dono/comercial. */
export function ehLeadsFriosDoLuis(quadro: { page?: string; name?: string } | null | undefined): boolean {
  return !!quadro && (quadro.page === PAGINA_CRM_DO_LUIS || quadro.page === PAGINA_CRM_TUBARAO_NOVO) && ehQuadroLeadsFrios(quadro.name)
}

/** Até que dia de contato a lead do Leads Frios vai, pelo contato (undefined = não informado, mostra tudo). */
export function limiteDeDiasDoContato(contatoDe: string | null | undefined): number | undefined {
  if (contatoDe === 'dono') return LIMITE_DIAS_DONO
  if (contatoDe === 'comercial') return LIMITE_DIAS_COMERCIAL
  return undefined
}

/** Número do dia de uma etiqueta ("1o Dia - ChatBot", "2º dia", "Dia 3"…). undefined = não é etiqueta de dia. */
export function numeroDoDia(etiqueta: string): number | undefined {
  const t = semAcento(etiqueta).trim()
  const m = t.match(/^(\d+)\s*[oº°ª]?\s*dia\b/) ?? t.match(/^dia\s*(\d+)\b/)
  return m ? Number(m[1]) : undefined
}

/** A etiqueta entra na lista de quem vai só até o dia `limite`: os dias até ele e "Sem etiqueta". */
export function etiquetaCabeAteODia(etiqueta: string, limite: number): boolean {
  const dia = numeroDoDia(etiqueta)
  if (dia !== undefined) return dia <= limite
  return semAcento(etiqueta).replace(/[^a-z]/g, '') === 'semetiqueta'
}
