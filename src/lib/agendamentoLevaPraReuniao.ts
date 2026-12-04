/**
 * Preencher o "Agendamento" do lead (na ficha ou na coluna da lista) já leva ele pra "Reunião agendada": Status e
 * quadro juntos, com o popup de sempre (Agendado por, origem). Só quando o lead ainda não chegou na reunião — ou
 * faltou nela ("Reunião não comparecida": é um reagendamento). Proposta, Follow-up de propostas e Vendido não voltam.
 * Só em aba que tem o quadro "Reunião agendada" (o CRM do suporte usa o mesmo campo como "Finalizar até").
 */

const normaliza = (s: string) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')

/** Etapas em que mexer no Agendamento NÃO muda o Status (já é reunião ou já passou dela). */
function jaPassouDoAgendamento(status: string): boolean {
  const n = normaliza(status)
  return n.startsWith('reuniaoagendada') || n.startsWith('propostaenviada') || (n.startsWith('followup') && n.includes('proposta'))
    || n.startsWith('followpropostas') || n.startsWith('vendido')
}

export function agendamentoLevaPraReuniao(
  atual: { status: string; agendamento: string },
  agendamentoNovo: string | undefined,
): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(agendamentoNovo ?? '')) return false
  if ((agendamentoNovo ?? '').slice(0, 16) === (atual.agendamento ?? '').slice(0, 16)) return false
  return !jaPassouDoAgendamento(atual.status)
}

/** O quadro "Reunião agendada" da aba (nome sem maiúscula/acento/traço). */
export function quadroDeReuniaoAgendada<T extends { name: string; page: string }>(quadros: T[], page: string): T | undefined {
  return quadros.find((b) => b.page === page && normaliza(b.name) === 'reuniaoagendada')
}
