import type { LeadPage } from '@/types/leadBoard'

const primeiroNome = (s: string | null | undefined) =>
  ((s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().split(/\s+/)[0] ?? '').toLowerCase()

/** A pessoa é do suporte: tem CRM do suporte (aba de Demandas dentro do Pipeline) com o primeiro nome dela. */
export function ehDoSuporte(nome: string | null | undefined, pages: LeadPage[]): boolean {
  const eu = primeiroNome(nome)
  return !!eu && pages.some((p) => p.section === 'demandas' && p.noPipeline && primeiroNome(p.name) === eu)
}

export { primeiroNome }
