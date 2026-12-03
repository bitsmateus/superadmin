/**
 * O que entra na aba "Notas internas" do cliente.
 *
 * Até 23/11 as anotações do time eram escritas em "Mensagens registradas", na Visão geral. Esse campo saiu e a aba
 * nova só mostrava o que foi escrito nela (origem 'notas_internas'), então as anotações antigas sumiram da tela —
 * continuavam guardadas no cliente. Pedido de 03/12: as escritas À MÃO por Mateus, Jean e João voltam, aqui.
 * As que entraram sozinhas (cópia das Atualizações do CRM, escritas por SDR/Luiza/Sistema) continuam fora.
 */
export const AUTORES_DAS_NOTAS_ANTIGAS = ['mateus', 'jean', 'joao']

const primeiroNome = (s: string | null | undefined) =>
  (s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim().split(/\s+/)[0] ?? ''

export function entraEmNotasInternas(n: { origem?: string; author?: string }): boolean {
  if (n.origem === 'notas_internas') return true
  return !n.origem && AUTORES_DAS_NOTAS_ANTIGAS.includes(primeiroNome(n.author))
}
