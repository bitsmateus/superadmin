/** Peças comuns da comissão do suporte: a dos cards do CRM (comissaoSuporte.ts) e a das entregas do Pipeline (comissaoPipeline.ts). */

/** A partir de quando a entrega gera comissão (pra não lançar entrega antiga que já foi paga por fora). */
export const COMISSAO_DESDE = process.env.COMISSAO_SUPORTE_DESDE || '2026-11-01T00:00:00-03:00';

export const normalizar = (s: string) =>
  (s ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

/** Quem recebe, pelo primeiro nome ("João" -> "Joao", como a aba Comissões já escreve). */
export function pessoaDaAba(nomeDaAba: string): string {
  const primeiro = (nomeDaAba ?? '').trim().split(/\s+/)[0] ?? '';
  const limpo = primeiro.normalize('NFD').replace(/[̀-ͯ]/g, '');
  return limpo ? limpo[0].toUpperCase() + limpo.slice(1).toLowerCase() : '';
}

/** Mês (YYYY-MM) de um instante, no horário de Brasília. */
export function mesEmBrasilia(iso: string | Date): string {
  const d = new Date(iso);
  const p = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit' }).formatToParts(d);
  return `${p.find((x) => x.type === 'year')?.value}-${p.find((x) => x.type === 'month')?.value}`;
}

export type TipoDeComissao = { id: string; label: string; kind: 'fixed' | 'percent'; rate_cents: number | null };

/** O tipo de comissão de Suporte de um item entregue: "Entrega <item>" primeiro, depois um com o mesmo nome. */
export function tipoDaEntrega(item: string, tipos: TipoDeComissao[]): TipoDeComissao | null {
  const t = normalizar(item);
  if (!t) return null;
  return tipos.find((x) => normalizar(x.label) === `entrega${t}`) ?? tipos.find((x) => normalizar(x.label) === t) ?? null;
}
