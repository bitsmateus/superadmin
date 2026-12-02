import { ehTipoSuporte } from './demandaDoCliente'

/** Quadros na ordem da aba, com "Vendas do mês" sempre por último (CRM do Jean/João, aba de Demandas dentro do
 * Pipeline): quadro criado depois entra antes dele. */
export function vendasDoMesPorUltimo<T extends { name: string }>(quadros: T[]): T[] {
  const ehVendas = (q: T) => q.name.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase() === 'vendas do mes'
  return [...quadros.filter((q) => !ehVendas(q)), ...quadros.filter(ehVendas)]
}

// ── Entregas por mês (pedido de 02/12) ──────────────────────────────────────────────────────────────────────
// O quadro "ENTREGAS REALIZADAS" do CRM do Jean/João mostra as entregas de UM mês, com a MESMA regra da Comissão
// Suporte (server/src/lib/comissaoSuporte.ts): o mês é o do dia em que o card ENTROU no quadro, no horário de
// Brasília. Assim "12 entregas em dezembro" no CRM é "12 entregas em dezembro" na comissão.

const normalizar = (s: string) => (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')

/** "ENTREGAS REALIZADAS", "Entrega" etc. — mesma regra do servidor. */
export const ehQuadroDeEntrega = (nomeDoQuadro: string) => normalizar(nomeDoQuadro).includes('entrega')

/** Desde quando a entrega gera comissão (o padrão do servidor, COMISSAO_SUPORTE_DESDE). */
export const COMISSAO_SUPORTE_DESDE = '2026-11-01T00:00:00-03:00'

type CardDeEntrega = { entrouColunaEm: string | null; updatedAt: string; tipo: string }

/** Quando o card entrou no quadro (card antigo, de antes do campo, cai na última edição — como no servidor). */
const entrou = (c: CardDeEntrega) => c.entrouColunaEm ?? c.updatedAt

/** Mês (YYYY-MM) em que o card entrou no quadro, no horário de Brasília. */
export function mesQueEntrou(c: CardDeEntrega): string {
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' })
    .formatToParts(new Date(entrou(c)))
  return `${p.find((x) => x.type === 'year')?.value}-${p.find((x) => x.type === 'month')?.value}`
}

/** Este card entregue gera comissão? Tipo SUPORTE não é entrega; antes de COMISSAO_SUPORTE_DESDE não conta. */
export function entregaComComissao(c: CardDeEntrega): boolean {
  return !ehTipoSuporte(c.tipo) && new Date(entrou(c)).getTime() >= new Date(COMISSAO_SUPORTE_DESDE).getTime()
}

/** Mês de hoje (YYYY-MM) no horário de Brasília. */
export function mesDeHojeEmBrasilia(agora = new Date()): string {
  return mesQueEntrou({ entrouColunaEm: agora.toISOString(), updatedAt: '', tipo: '' })
}
