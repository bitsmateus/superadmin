/**
 * Filtro rápido por marca do lead, na barra do Comercial: lead de Tubarão e lead que está com a IA Luiza agora.
 *
 * Fica separado do "Filtro" grande (filterRules) porque são duas perguntas que o time faz o tempo todo e que não
 * valem três cliques: "o que é de Tubarão?" e "no que a Luiza está mexendo agora?".
 */

export type MarcaDoLead = 'tubarao' | 'sem-tubarao' | 'ia-ativa'

export const MARCAS: { valor: MarcaDoLead; rotulo: string }[] = [
  { valor: 'tubarao', rotulo: 'Só Tubarão' },
  { valor: 'sem-tubarao', rotulo: 'Sem Tubarão' },
  { valor: 'ia-ativa', rotulo: 'Com a Luiza' },
]

export const rotuloDaMarca = (m: MarcaDoLead): string =>
  MARCAS.find((x) => x.valor === m)?.rotulo ?? ''

/** null = sem filtro (todos passam). */
export function passaNaMarca(lead: { tubarao?: boolean; iaAtiva?: boolean }, marca: MarcaDoLead | null): boolean {
  if (!marca) return true
  if (marca === 'tubarao') return !!lead.tubarao
  if (marca === 'sem-tubarao') return !lead.tubarao
  return !!lead.iaAtiva
}

/**
 * "há 4 min", pro texto do que a Luiza está fazendo não parecer do agora quando é de ontem. Sem data, devolve ''.
 * Acima de um dia a conta já não ajuda ninguém — aí vale a data.
 */
export function desdeQuando(iso: string | null | undefined, agora = Date.now()): string {
  if (!iso) return ''
  const t = new Date(iso).getTime()
  if (Number.isNaN(t)) return ''
  const min = Math.floor((agora - t) / 60000)
  if (min < 1) return 'agora'
  if (min < 60) return `há ${min} min`
  const h = Math.floor(min / 60)
  if (h < 24) return `há ${h}h`
  return new Date(iso).toLocaleDateString('pt-BR')
}
