/**
 * Resumo das 7h (dailyDigest.ts): as "Demandas pendentes" do CRM de cada um do suporte (abas de Demandas dentro do
 * Pipeline: Jean, João…), uma seção por pessoa. O que já apareceu acima no resumo (tarefa com data ou cliente do
 * Pipeline, que também viram card nesse CRM) não repete aqui.
 */

export type CardPendente = {
  aba: string;
  id: string;
  nome: string;
  empresa: string;
  tipo: string;
  agendamento: string | null;
  created_at: Date | string;
};

export type SecaoDoCrm = { pessoa: string; linhas: string[] };

/** "CRM DO JOÃO" / "JOÃO" / "joão victor" → "João" / "João Victor". */
export function nomeDaPessoa(aba: string): string {
  const semCrm = aba.trim().replace(/^crm\s+(d[oa]\s+)?/i, '').trim() || aba.trim();
  return semCrm.toLocaleLowerCase('pt-BR').replace(/(^|\s)(\S)/g, (_m, esp: string, l: string) => esp + l.toLocaleUpperCase('pt-BR'));
}

/** dd/mm do dia (AAAA-MM-DD). */
const ddmm = (dia: string) => `${dia.slice(8, 10)}/${dia.slice(5, 7)}`;

/** Dia (AAAA-MM-DD) em São Paulo. */
function diaEmSaoPaulo(d: Date | string): string {
  const data = d instanceof Date ? d : new Date(d);
  if (Number.isNaN(data.getTime())) return '';
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(data);
}

export function linhaDoCard(c: CardPendente, hoje: string): string {
  const nome = c.nome.trim();
  const empresa = c.empresa.trim();
  const titulo = nome && empresa && nome.toLowerCase() !== empresa.toLowerCase() ? `${nome} — ${empresa}` : nome || empresa || '(sem nome)';
  const tipo = c.tipo.trim() ? ` · ${c.tipo.trim()}` : '';
  // O prazo da demanda fica no campo de data do card (agendamento, "AAAA-MM-DDTHH:MM" no horário de Brasília).
  const prazo = /^\d{4}-\d{2}-\d{2}/.test(c.agendamento ?? '') ? (c.agendamento as string).slice(0, 10) : '';
  let quando = '';
  if (prazo) quando = prazo < hoje ? ` · ⚠️ prazo ${ddmm(prazo)}` : prazo === hoje ? ' · prazo hoje' : ` · prazo ${ddmm(prazo)}`;
  else {
    const desde = diaEmSaoPaulo(c.created_at);
    if (desde) quando = ` · desde ${ddmm(desde)}`;
  }
  return `• ${titulo}${tipo}${quando}`;
}

/** Uma seção por pessoa (na ordem em que as abas vêm), só com quem tem demanda pendente que ainda não apareceu. */
export function secoesDasDemandasPendentes(cards: CardPendente[], jaListados: Set<string>, hoje: string): SecaoDoCrm[] {
  const porAba = new Map<string, SecaoDoCrm>();
  for (const c of cards) {
    if (jaListados.has(c.id)) continue;
    let sec = porAba.get(c.aba);
    if (!sec) {
      sec = { pessoa: nomeDaPessoa(c.aba), linhas: [] };
      porAba.set(c.aba, sec);
    }
    sec.linhas.push(linhaDoCard(c, hoje));
  }
  return [...porAba.values()];
}
