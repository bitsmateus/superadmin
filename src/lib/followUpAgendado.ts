/**
 * Quadro "Follow-up Agendado" (CRM do Luis): o lead que pediu "me retorna tal data" fica guardado aqui, com a data no
 * campo "Retornar", até chegar o dia de retomar a conversa. É manual: sem régua do n8n, sem cadência D1/D3…, sem popup
 * do retorno da proposta. A tela agrupa pela semana do "Retornar" pra dar pra bater o olho e ver quem ligar.
 */

export const NOME_DO_QUADRO = 'Follow-up Agendado'

const normaliza = (s: string) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')

/** "Follow-up Agendado", "FOLLOW UP AGENDADO", "Followup agendado (retomar)"… */
export function ehQuadroDeFollowUpAgendado(nomeOuStatus: string | null | undefined): boolean {
  return normaliza(nomeOuStatus ?? '').startsWith('followupagendado')
}

export const FAIXAS = ['atrasados', 'hoje', 'esta_semana', 'proxima_semana', 'depois', 'sem_data'] as const
export type Faixa = (typeof FAIXAS)[number]

export const ROTULO_DA_FAIXA: Record<Faixa, string> = {
  atrasados: 'Atrasados',
  hoje: 'Hoje',
  esta_semana: 'Esta semana',
  proxima_semana: 'Próxima semana',
  depois: 'Mais pra frente',
  sem_data: 'Sem data',
}

/** Dia (AAAA-MM-DD) somado de n dias, sem fuso no meio. */
function somarDias(dia: string, n: number): string {
  const d = new Date(`${dia}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

/** Domingo que fecha a semana (segunda a domingo) do dia. */
function domingoDaSemana(dia: string): string {
  const dow = new Date(`${dia}T12:00:00Z`).getUTCDay() // 0 = domingo
  return somarDias(dia, dow === 0 ? 0 : 7 - dow)
}

/**
 * Em que faixa o "Retornar" cai, olhando o dia de hoje (AAAA-MM-DD). Semana = segunda a domingo. "Atrasados" só conta
 * quem ainda não foi marcado como retornado.
 */
export function faixaDoRetorno(retornar: string | null | undefined, hoje: string, retornado = false): Faixa {
  const dia = /^\d{4}-\d{2}-\d{2}/.test(retornar ?? '') ? (retornar as string).slice(0, 10) : ''
  if (!dia) return 'sem_data'
  if (dia < hoje) return retornado ? 'esta_semana' : 'atrasados'
  if (dia === hoje) return 'hoje'
  const fimDestaSemana = domingoDaSemana(hoje)
  if (dia <= fimDestaSemana) return 'esta_semana'
  if (dia <= somarDias(fimDestaSemana, 7)) return 'proxima_semana'
  return 'depois'
}

/** Quantos cards em cada faixa (todas as faixas aparecem, mesmo com zero). */
export function contarPorFaixa(rows: { retornar: string; retornado: boolean }[], hoje: string): Record<Faixa, number> {
  const c = Object.fromEntries(FAIXAS.map((f) => [f, 0])) as Record<Faixa, number>
  for (const r of rows) c[faixaDoRetorno(r.retornar, hoje, r.retornado)]++
  return c
}

/** Pra retomar hoje: o "Retornar" é hoje ou já passou, e ainda não foi marcado como retornado. */
export function retomarHoje(row: { status: string; retornar: string; retornado: boolean }, hoje: string): boolean {
  if (row.retornado || !ehQuadroDeFollowUpAgendado(row.status)) return false
  const f = faixaDoRetorno(row.retornar, hoje, row.retornado)
  return f === 'hoje' || f === 'atrasados'
}
