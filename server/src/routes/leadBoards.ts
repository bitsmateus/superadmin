import { crmConsolidado, espelhoDeReuniao, pessoaSuspensa } from '../lib/crmConsolidado.js';
import { comissoesDaVenda, sqlCardCongelado } from '../lib/regrasDaConsolidacao.js';
import { MINIMO_DETALHE_MOTIVO, MOTIVOS_DESQUALIFICACAO } from '../lib/trafegoNicho.js';
import { textoDeVerdade } from '../lib/textoDeVerdade.js';
import { FastifyInstance } from 'fastify';
import { v4 as uuidv4 } from 'uuid';
import type { PoolClient } from 'pg';
import { query, queryOne, queryAsActor, withTransaction, ehNomeDeColuna } from '../db.js';
import { chaveTelefone, mesmoTelefone } from '../lib/integracaoCards.js';
import { allowedPageIds } from './leadPages.js';
import { comAbasJuntas, PAGINA_CRM_TUBARAO, saoAbasJuntas } from '../lib/abasJuntas.js';
import { CAMPOS_DA_LINHA_DO_TEMPO, ehCampoDaLinhaDoTempo, registrarMudancaDeCampo } from '../lib/linhaDoTempo.js';
import { ehDoFinanceiro, podeVerMetricasDoCloser } from '../lib/acessoMenu.js';
import { reunioesDoCloser } from '../lib/reunioesDoCloser.js';
import { podeVerFinanceiro } from '../lib/financeiro.js';
import { propagarAssinaturaDaVenda } from '../lib/contractSignal.js';
import { preencherSdrDaAba } from '../lib/sdrDaAba.js';
import { avisarAgendamentoNoGrupo } from '../jobs/avisoAgendamento.js';
import { enviarBoasVindasLead, listarTemplatesAprovados } from '../lib/leadWelcome.js';
import { findMatchingClientId, MIN_LEN, normalizeName, phoneKey } from '../lib/leadMatch.js';
import { normalizaNome } from '../lib/normalizaNome.js';
import { syncScheduledMeeting, localDateTimeToISO } from '../lib/calendarSync.js';

/** Preencher o Agendamento de um lead (Comercial) agendado/reagendado por aqui já cria/atualiza o
 * evento na Agenda (Google Calendar) — ver lib/calendarSync.ts. */
interface LeadAgendamentoRow {
  id: string;
  nome: string;
  empresa: string;
  sdr: string;
  responsavel: string;
  agendamento: string;
  calendar_event_id: string | null;
}

async function syncLeadAgendamentoCalendar(lead: LeadAgendamentoRow) {
  const eventId = await syncScheduledMeeting({
    calendarEventId: lead.calendar_event_id,
    scheduledAtISO: localDateTimeToISO(lead.agendamento),
    tipo: 'comercial',
    clienteNome: lead.empresa || lead.nome || 'Lead',
    responsavel: lead.sdr || lead.responsavel || 'Equipe',
  });
  if (eventId !== lead.calendar_event_id) {
    await query('UPDATE lead_rows SET calendar_event_id = $1 WHERE id = $2', [eventId, lead.id]);
  }
}

/** O tipo com que toda comissão de SDR nasce. Dá pra trocar depois, na coluna "Comissão" da aba Vendas. */
const SDR_TIPO_PADRAO = 'Venda sistema';

/**
 * Toda venda nova (funil ou avulsa) já cria sozinha a comissão do SDR dela, e ela já NASCE VALENDO: entra
 * como "Venda sistema", com o valor que estiver configurado nesse tipo. Quem precisa de outro tipo (ex.:
 * "Venda tráfego") troca na própria linha da venda, na coluna "Comissão" — não existe mais uma tabela à
 * parte pra preencher tipo e valor de cada lançamento. Se o tipo padrão não existir (apagado/arquivado),
 * cai no comportamento antigo: lançamento "(a definir)" zerado. Nunca lança: é efeito colateral de criar a
 * venda, não pode derrubar isso se der erro.
 */
async function createCommissionStub(nome: string, sdr: string, month: string, vendaLeadId: string | null = null) {
  try {
    if (!sdr?.trim() || await pessoaSuspensa(sdr)) return;
    const padrao = await queryOne<{ id: string; label: string; rate_cents: number | null }>(
      `SELECT id, label, rate_cents FROM commission_types
       WHERE role = 'sdr' AND label = $1 AND kind = 'fixed' AND NOT archived LIMIT 1`,
      [SDR_TIPO_PADRAO]
    );
    await query(
      `INSERT INTO commission_entries
        (nome, person, role, type_id, type_label, reference, base_value_cents, amount_cents, month, status, contrato_assinado, venda_lead_id)
       VALUES ($1,$2,'sdr',$3,$4,'',NULL,$5,$6,'pendente',false,$7)`,
      [nome, sdr, padrao?.id ?? null, padrao?.label ?? '(a definir)', padrao?.rate_cents ?? 0, month, vendaLeadId]
    );
  } catch (err) {
    console.error('[commissions] falha ao criar a comissão do SDR pra venda', nome, err);
  }
}

/**
 * Comissão do CLOSER — quem FECHA uma venda que veio do funil de OUTRO SDR (hoje o Luis, que
 * recebe as leads agendadas pelo Arthur através do espelho). É diferente da comissão de SDR:
 *  - o valor é escalonado pelo VOLUME de fechamentos do mês (1-14: R$60, 15-19: R$70, 20-29: R$90,
 *    30-35: R$100, 36-39: R$110, 40-45: R$120, 46+: R$130 por venda);
 *  - e a faixa vale RETROATIVO: ao chegar na 15ª venda do mês, as 14 anteriores também passam a
 *    valer R$70 (por isso todo fechamento novo recalcula o mês inteiro).
 * Venda do próprio CRM dele (onde é SDR e closer ao mesmo tempo) NÃO entra aqui: essa gera só a
 * comissão de SDR, e também não conta pra subir a faixa.
 */
const CLOSER_PERSON = 'Luis';
export const CLOSER_TYPE_LABEL = 'Fechamento closer';
const CLOSER_FAIXAS: { ateQtd: number; valorCents: number }[] = [
  { ateQtd: 14, valorCents: 6000 },
  { ateQtd: 19, valorCents: 7000 },
  { ateQtd: 29, valorCents: 9000 },
  { ateQtd: 35, valorCents: 10000 },
  { ateQtd: 39, valorCents: 11000 },
  { ateQtd: 45, valorCents: 12000 },
  { ateQtd: Number.MAX_SAFE_INTEGER, valorCents: 13000 },
];

function valorCloserPorVolume(qtd: number): number {
  const faixa = CLOSER_FAIXAS.find((f) => qtd <= f.ateQtd);
  return (faixa ?? CLOSER_FAIXAS[CLOSER_FAIXAS.length - 1]).valorCents;
}

/** O tipo "Fechamento closer" é criado sozinho na primeira vez — assim ele também aparece em
 * "Tipos de comissão" pra quem quiser conferir/renomear. */
async function garantirTipoCloser(): Promise<string | null> {
  try {
    const existente = await queryOne<{ id: string }>(
      `SELECT id FROM commission_types WHERE role = 'sdr' AND label = $1 LIMIT 1`,
      [CLOSER_TYPE_LABEL]
    );
    if (existente) return existente.id;
    const [{ max }] = await query<{ max: number | null }>(
      `SELECT MAX(position) as max FROM commission_types WHERE role = 'sdr'`
    );
    const [novo] = await query<{ id: string }>(
      `INSERT INTO commission_types (role, label, kind, rate_cents, position)
       VALUES ('sdr',$1,'fixed',$2,$3) RETURNING id`,
      [CLOSER_TYPE_LABEL, CLOSER_FAIXAS[0].valorCents, (max ?? -1) + 1]
    );
    return novo.id;
  } catch (err) {
    console.error('[commissions] falha ao garantir o tipo de comissão do closer', err);
    return null;
  }
}

/** Reaplica a faixa do mês, POR PESSOA: a quantidade que muda o valor é a de cada um, não a soma
 * do time (dois closers com 8 fechamentos cada continuam na primeira faixa, não viram 16). Dentro
 * de cada pessoa o valor é retroativo — todos os fechamentos dela no mês ficam na mesma faixa. */
export async function recalcularComissaoCloser(month: string): Promise<void> {
  try {
    const typeId = await garantirTipoCloser();
    if (!typeId) return;
    const porPessoa = await query<{ person: string; qtd: number }>(
      `SELECT person, count(*)::int AS qtd FROM commission_entries
       WHERE month = $1 AND type_id = $2 GROUP BY person`,
      [month, typeId]
    );
    for (const p of porPessoa) {
      const valor = valorCloserPorVolume(p.qtd);
      await query(
        `UPDATE commission_entries SET amount_cents = $1, updated_at = NOW()
         WHERE month = $2 AND type_id = $3 AND person = $4 AND amount_cents <> $1`,
        [valor, month, typeId, p.person]
      );
    }
  } catch (err) {
    console.error('[commissions] falha ao recalcular a faixa do closer', month, err);
  }
}

/**
 * Mantém a comissão de fechamento de UMA venda igual ao campo "Fechou" dela:
 *  - tem alguém no campo -> garante o lançamento de fechamento pra essa pessoa, MESMO que seja o
 *    próprio SDR da venda (agendar e fechar são dois trabalhos: quem faz os dois ganha nos dois);
 *  - campo vazio         -> não existe fechamento (ninguém informado ainda).
 * Reaplica a faixa do mês nos dois casos, já que a quantidade de fechamentos da pessoa muda o
 * valor. Uma venda nunca tem dois fechamentos: o lançamento é procurado pelo par (venda, tipo).
 */
async function sincronizarComissaoCloser(vendaLeadId: string) {
  try {
    const venda = await queryOne<{
      nome: string; sdr: string; closer: string; fechamento: string; created_at: string;
      contrato_assinado: boolean; is_vendas: boolean;
    }>(
      `SELECT r.nome, r.sdr, r.closer, r.fechamento, r.created_at, r.contrato_assinado, lb.is_vendas
       FROM lead_rows r JOIN lead_boards lb ON lb.id = r.board_id WHERE r.id = $1`,
      [vendaLeadId]
    );
    if (!venda?.is_vendas) return;

    const typeId = await garantirTipoCloser();
    if (!typeId) return;
    const month =
      (venda.fechamento || new Date(venda.created_at).toISOString()).slice(0, 7) ||
      new Date().toISOString().slice(0, 7);

    // Só o closer da casa (CLOSER_PERSON) tem a comissão escalonada de fechamento. O campo "Fechou"
    // aceita qualquer pessoa — serve pra registrar quem fechou —, mas para os demais isso não gera
    // lançamento nenhum: a venda deles já é remunerada pela comissão de SDR.
    const closer = (venda.closer ?? '').trim();
    const deveTer = closer.toLowerCase() === CLOSER_PERSON.toLowerCase();
    const atual = await queryOne<{ id: string; person: string }>(
      `SELECT id, person FROM commission_entries WHERE venda_lead_id = $1 AND type_id = $2`,
      [vendaLeadId, typeId]
    );

    if (deveTer && !atual && !(await pessoaSuspensa(closer))) {
      await query(
        // Nasce com o MESMO estado de contrato da venda — senão um fechamento lançado depois de o
        // contrato já ter sido assinado aparecia como pendente e exigia clicar de novo.
        `INSERT INTO commission_entries
          (nome, person, role, type_id, type_label, reference, base_value_cents, amount_cents, month, status, contrato_assinado, venda_lead_id)
         VALUES ($1,$2,'sdr',$3,$4,'',NULL,$5,$6,'pendente',$7,$8)`,
        [venda.nome, closer, typeId, CLOSER_TYPE_LABEL, CLOSER_FAIXAS[0].valorCents, month,
         venda.contrato_assinado ?? false, vendaLeadId]
      );
    } else if (deveTer && atual && atual.person !== closer) {
      await query(`UPDATE commission_entries SET person = $1, updated_at = NOW() WHERE id = $2`, [closer, atual.id]);
    } else if (!deveTer && atual) {
      await query('DELETE FROM commission_entries WHERE id = $1', [atual.id]);
    }

    await recalcularComissaoCloser(month);
  } catch (err) {
    console.error('[commissions] falha ao sincronizar a comissão do closer', vendaLeadId, err);
  }
}

/**
 * Regra de status (mesma do front, em src/lib/regraDoStatus.ts). Vale pra qualquer caminho que mude o status
 * (lista, Kanban, ficha, mover de quadro). Quem já estava no status sem o dado não é afetado até mudar de novo.
 *  - Lead que entrou de 01/10/2026 pra frente indo pra Disparo em massa / Perdidos / Desqualificado (qualquer aba):
 *    motivo da desqualificação ("Outro" só com o motivo escrito, mínimo 5 letras).
 *  - CRMs do Arthur e do Luis (inclui o Closer):
 *      Reunião agendada → dia e horário do agendamento + por onde foi agendado + origem;
 *      Proposta enviada → dia e horário em "Retornar" + valor MRR + valor de implementação;
 *      Vendido          → valor MRR + valor de implementação + origem.
 *    (Origem de lead que veio do anúncio já é Meta. Valor em R$ precisa ter sido digitado — R$ 0,00 conta.)
 * Devolve o que falta (e a mensagem) ou null.
 */
/**
 * CRMs dos SDRs, onde valem a regra de status e a agenda manual: Arthur, Luis (inclui o Closer), IA Luiza e o CRM
 * TUBARAO (id crm-outbound), que segue as mesmas regras do CRM ARTHUR (pedido de 16/11). Mesma regra do front
 * (abaComRegraDeStatus em src/lib/regraDoStatus.ts).
 */
export function ehAbaDeSdr(aba: { id: string; name: string } | null | undefined): boolean {
  return !!aba && (/(arthur|lu[ií]s|luiza|tubar[aã]o)/i.test(aba.name) || /(arthur|luis|luiza|outbound)/i.test(aba.id));
}

async function faltaDadoDoStatus(
  leadId: string, patch: Record<string, unknown>, semRegraDeOrigem = false,
): Promise<{ campos: string[]; mensagem: string } | null> {
  if (typeof patch.status !== 'string') return null;
  const atual = await queryOne<Record<string, unknown> & { status: string; board_id: string; cobra_motivo: boolean; do_anuncio: boolean }>(
    `SELECT status, board_id, agendamento, agendado_por, retornar, origem, valor_mrr, valor_implementacao, fidelidade, motivo_desqualificacao,
            (meta_lead_id IS NOT NULL OR meta_campaign_id IS NOT NULL OR meta_ad_id IS NOT NULL) AS do_anuncio,
            (created_at >= TIMESTAMPTZ '2026-10-01 00:00:00-03') AS cobra_motivo
     FROM lead_rows WHERE id = $1`, [leadId]
  );
  if (!atual) return null;
  const novo = normalizaNome(patch.status);
  if (novo === normalizaNome(atual.status ?? '')) return null;
  const final = (c: string) => String(c in patch ? patch[c] ?? '' : atual[c] ?? '').trim();
  const dataEHora = (v: string) => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v);
  const quadroDestino = typeof patch.board_id === 'string' ? patch.board_id : atual.board_id;
  // Origem vazia ("não informado") não passa de "Primeiro contato" (lead do anúncio já é Meta).
  const pedeOrigem = !semRegraDeOrigem && !atual.do_anuncio && !final('origem') && (await depoisDoPrimeiroContato(quadroDestino));
  const SO_ORIGEM = { campos: ['origem'], mensagem: 'Pra mover o lead pra essa etapa, informe a origem do lead.' };

  if (atual.cobra_motivo && (novo.includes('disparoemmassa') || novo.includes('perdido') || novo.includes('desqualificad'))) {
    // Motivo da lista + detalhe escrito com palavras (mínimo 10 letras, textoDeVerdade), salvo como "<Motivo>: <detalhe>".
    const motivo = final('motivo_desqualificacao');
    const i = motivo.indexOf(':');
    const nome = (i >= 0 ? motivo.slice(0, i) : motivo).trim();
    const detalhe = i >= 0 ? motivo.slice(i + 1).trim() : '';
    const valido = (MOTIVOS_DESQUALIFICACAO as readonly string[]).includes(nome) && textoDeVerdade(detalhe, MINIMO_DETALHE_MOTIVO);
    if (valido) return pedeOrigem ? SO_ORIGEM : null;
    return {
      campos: ['motivo_desqualificacao', ...(pedeOrigem ? ['origem'] : [])],
      mensagem: 'Pra tirar esse lead do funil, escolha o motivo da desqualificação e detalhe o porquê com palavras (mínimo de 10 letras)'
        + (pedeOrigem ? ', e informe a origem do lead.' : '.'),
    };
  }

  const exige = novo.includes('reuniaoagendada') ? { rotulo: 'Reunião agendada', campos: ['agendamento', 'agendado_por', 'origem'] }
    : novo.includes('propostaenviada') ? { rotulo: 'Proposta enviada', campos: ['retornar', 'valor_mrr', 'valor_implementacao'] }
    : novo.startsWith('vendido') ? { rotulo: 'Vendido', campos: ['valor_mrr', 'valor_implementacao', 'fidelidade', 'origem'] }
    // O lead pediu "me retorna tal data": sem a data no Retornar não entra (mesma regra do front, exigenciasDoStatus).
    : novo.startsWith('followupagendado') ? { rotulo: 'Follow-up Agendado', campos: ['retornar'] }
    : null;
  if (!exige) return pedeOrigem ? SO_ORIGEM : null;
  const aba = await queryOne<{ id: string; name: string }>(
    'SELECT lp.id, lp.name FROM lead_boards lb JOIN lead_pages lp ON lp.id = lb.page WHERE lb.id = $1',
    [quadroDestino]
  );
  if (!ehAbaDeSdr(aba)) return pedeOrigem ? SO_ORIGEM : null;

  const NOMES: Record<string, string> = {
    agendamento: 'dia e horário do agendamento', agendado_por: 'por onde foi agendado', retornar: 'dia e horário em "Retornar"', origem: 'origem do lead',
    valor_mrr: 'valor MRR', valor_implementacao: 'valor de implementação', fidelidade: 'fidelidade',
  };
  const faltando = exige.campos.filter((c) => {
    const v = final(c);
    if (c === 'agendamento' || c === 'retornar') return !dataEHora(v);
    // Origem: uma da lista; "outros" só vale com o texto escrito (mínimo 5 letras). Lead do anúncio já é Meta.
    // "Outro" só vale com o texto escrito (mínimo 5 letras).
    if (c === 'agendado_por') return !v || (/^outro\b/i.test(v) && v.replace(/^outro:?/i, '').trim().length < 5);
    if (c === 'origem') return !atual.do_anuncio && (!v || (/^outros/i.test(v) && v.replace(/^outros:?/i, '').trim().length < 5));
    if (c === 'fidelidade') return !v;
    return !/\d/.test(v);
  });
  if (pedeOrigem && !faltando.includes('origem')) faltando.push('origem');
  if (!faltando.length) return null;
  return { campos: faltando, mensagem: `Pra marcar como ${exige.rotulo}, preencha: ${faltando.map((c) => NOMES[c]).join(', ')}.` };
}

/**
 * O quadro fica depois de "Primeiro contato" na aba dele (pela ordem dos quadros)? Só nas abas do Comercial, fora
 * Vendas/Contrato. Aba sem quadro "Primeiro contato": não se aplica. É a partir daí que a origem do lead é obrigatória.
 */
async function depoisDoPrimeiroContato(boardId: string): Promise<boolean> {
  const r = await queryOne<{ depois: boolean }>(
    `SELECT lb.position > pc.position AS depois
     FROM lead_boards lb
     JOIN lead_pages lp ON lp.id = lb.page
     JOIN LATERAL (
       SELECT position FROM lead_boards b WHERE b.page = lb.page AND lower(b.name) ~ '^primeiro\\s*contato' ORDER BY position LIMIT 1
     ) pc ON true
     WHERE lb.id = $1 AND lp.section = 'comercial' AND NOT lb.is_vendas AND NOT lb.is_contrato
       -- "Leads Frios" é um Primeiro contato à parte: entra nele sem pedir a origem.
       AND NOT lower(lb.name) ~ '^leads?[^a-z]*frios?'`,
    [boardId]
  );
  return !!r?.depois;
}

/**
 * Ler o HISTÓRICO (Atualizações e Linha do tempo) de uma lead: vale pra quem enxerga ela OU uma cópia dela. A cópia
 * (CRM do closer, CRM IA LUIZA) não tem histórico próprio, mostra o da original, e quem só tem o CRM da cópia (o
 * closer) não enxerga o CRM de origem. Só leitura: escrever/editar continua pedindo acesso à própria linha.
 */
async function podeLerHistorico(allowed: string[], leadRowId: string): Promise<boolean> {
  const linhas = await query<{ board_id: string }>(
    `SELECT board_id FROM lead_rows
     WHERE id = $1 OR ((espelho_origem_id = $1 OR copia_ia_origem_id = $1 OR $1::uuid = ANY(espelho_origens_extras))
       AND deleted_at IS NULL)`,
    [leadRowId]
  );
  return linhas.some((l) => allowed.includes(l.board_id));
}

/**
 * Resolve a allowlist de quadros de um usuário restrito. A permissão de menu é só "comercial"
 * (tudo ou nada — as abas viraram gerenciáveis, não dá mais pra restringir por aba individual
 * nessa camada); a granularidade fina é por ABA inteira (user_page_access) — ex.: um SDR só
 * enxerga "Novos Leads" e "CRM Luis", nunca "CRM Arthur", com todos os quadros dessas 2 abas.
 * null = sem restrição (vê tudo) · [] = não vê nenhum quadro (inclui "nenhuma aba marcada ainda" —
 * quem gerencia Equipe precisa marcar manualmente cada aba liberada) · string[] = allowlist de
 * board ids. Só faz consulta extra pro papel 'suporte' ("Usuário") — admin/supervisor saem com null.
 */
export async function restrictedBoardFilter(userId: string, role: string): Promise<string[] | null> {
  // Ian e Mateus veem todos os quadros. Outro admin: todos menos Vendas/Contrato. Os demais: só as abas
  // marcadas, e nunca Vendas/Contrato.
  if (podeVerFinanceiro(userId, role)) return null;
  if (role === 'admin') {
    const todos = await query<{ id: string }>('SELECT id FROM lead_boards WHERE NOT is_vendas AND NOT is_contrato');
    return todos.map((r) => r.id);
  }

  const menuRows = await query<{ menu_key: string }>(
    'SELECT menu_key FROM user_menu_access WHERE user_id = $1',
    [userId]
  );
  // Sem nenhuma permissão de menu salva ainda = restrição não configurada por área, só por aba.
  const hasComercial = menuRows.length === 0 || menuRows.some((r) => r.menu_key === 'comercial');
  if (!hasComercial) return [];

  const pageAccess = await query<{ page_id: string }>(
    'SELECT page_id FROM user_page_access WHERE user_id = $1',
    [userId]
  );
  if (!pageAccess.length) return []; // nenhuma aba marcada ainda = não vê nenhum quadro

  const boards = await query<{ id: string }>(
    'SELECT id FROM lead_boards WHERE page = ANY($1) AND NOT is_vendas AND NOT is_contrato',
    [comAbasJuntas(pageAccess.map((r) => r.page_id))]
  );
  return boards.map((r) => r.id);
}

/** CRM TUBARAO (pedido de 13/11). O id é o de quando a aba foi criada; o nome na tela é "CRM TUBARAO". */
export const PAGINA_TUBARAO = 'crm-outbound';

/** O SDR humano do comercial (o do CRM TUBARAO). Ian e Mateus não viram SDR sozinhos. */
const SDR_HUMANO = 'luis';

/**
 * O SDR de uma lead que entra no CRM TUBARAO: "Arthur" (a etiqueta de SDR dele) se foi ele que moveu ou se a lead
 * não tem SDR; senão, o SDR que ela já tem.
 */
async function sdrDoTubarao(userId: string, sdrAtual: string): Promise<string> {
  const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
  const primeiro = (s: string) => semAcento(s.trim().split(/\s+/)[0] ?? '');
  const perfil = await queryOne<{ name: string | null }>('SELECT name FROM profiles WHERE id = $1', [userId]);
  // Lead que o Arthur trabalhou continua no nome dele (autoria não se reescreve).
  if (primeiro(sdrAtual) === 'arthur') return sdrAtual;
  const foiODono = primeiro(perfil?.name ?? '') === SDR_HUMANO;
  if (!foiODono && sdrAtual.trim()) return sdrAtual;
  const etiquetas = await query<{ name: string }>(`SELECT name FROM lead_labels WHERE field = 'sdr' ORDER BY position`);
  return etiquetas.find((l) => primeiro(l.name) === SDR_HUMANO)?.name ?? 'Luis';
}

async function getActorName(userId: string | null | undefined): Promise<string> {
  if (!userId) return 'Sistema';
  const profile = await queryOne<{ name: string | null; email: string }>(
    'SELECT name, email FROM profiles WHERE id = $1',
    [userId]
  );
  return profile?.name || profile?.email || 'Alguém';
}

/** Grava um evento na linha do tempo automática do lead (ver aba "Linha do tempo" no modal). */
export async function logLeadEvent(
  leadRowId: string,
  type: string,
  fromValue: string | null,
  toValue: string | null,
  actorName: string
): Promise<void> {
  await query(
    `INSERT INTO lead_events (lead_row_id, type, from_value, to_value, actor_name)
     VALUES ($1,$2,$3,$4,$5)`,
    [leadRowId, type, fromValue, toValue, actorName]
  );
}

/**
 * Demandas (CRM IAN e os pipes de cliente): marcar a etiqueta "Finalizado" leva o card pra coluna "Feito" da
 * mesma aba — o status vira "Feito" e, se a aba tem o quadro "Feito", o card vai pra ele (como arrastar).
 * Sem a coluna "Feito" na aba, não faz nada.
 */
async function finalizadoVaiProFeito(leadRowId: string, actorName: string): Promise<void> {
  try {
    const r = await queryOne<{ etiqueta: string | null; status: string | null; board_id: string; page: string }>(
      `SELECT r.etiqueta, r.status, r.board_id, lb.page
       FROM lead_rows r JOIN lead_boards lb ON lb.id = r.board_id JOIN lead_pages lp ON lp.id = lb.page
       WHERE r.id = $1 AND r.deleted_at IS NULL AND lp.section = 'demandas'`,
      [leadRowId]
    );
    if (!r || normalizaNome(r.etiqueta ?? '') !== 'finalizado') return;
    const [etiquetaFeito] = (await query<{ name: string }>(
      `SELECT name FROM lead_labels WHERE field = 'status' AND (page_id = $1 OR page_id IS NULL)
       ORDER BY page_id NULLS LAST, position`,
      [r.page]
    )).filter((l) => normalizaNome(l.name) === 'feito');
    const [quadroFeito] = (await query<{ id: string; name: string }>(
      'SELECT id, name FROM lead_boards WHERE page = $1 ORDER BY position', [r.page]
    )).filter((b) => normalizaNome(b.name) === 'feito');
    if (!etiquetaFeito && !quadroFeito) return;
    const status = etiquetaFeito?.name ?? quadroFeito!.name;
    const boardId = quadroFeito?.id ?? r.board_id;
    if (r.status === status && boardId === r.board_id) return;
    // Como ator, pro histórico de coluna (lead_board_history) registrar quem marcou.
    await queryAsActor(actorName, 'UPDATE lead_rows SET status = $2, board_id = $3 WHERE id = $1', [leadRowId, status, boardId]);
    if (r.status !== status) await logLeadEvent(leadRowId, 'status', r.status ?? '', status, actorName);
  } catch (err) {
    console.error('[demandas] erro ao levar o card Finalizado pro Feito', leadRowId, err);
  }
}

/** Campos rastreados na linha do tempo — chave da coluna ↔ tipo de evento gravado. */
const TRACKED_FIELDS: Record<string, string> = {
  status: 'status',
  dia_contato: 'dia_contato',
  sdr: 'sdr',
  retornado: 'retornado',
};

/**
 * Etiquetas de Status que contam como "marco" pro dashboard de SDR. A classificação de cada
 * lead usa sempre a ocorrência MAIS RECENTE de uma dessas três na linha do tempo (não o status
 * literal atual) — assim, se o lead voltou de "no-show" pra "Reunião agendada", conta como
 * agendada; se saiu de "no-show" pra um status fora dessa lista (ex.: disparo em massa), continua
 * contando como no-show.
 */
const MILESTONE_AGENDADA = 'Reunião agendada';
const MILESTONE_VENDIDO = 'Vendido';
const MILESTONE_STATUSES = [MILESTONE_AGENDADA, 'Reunião não comparecida', MILESTONE_VENDIDO];

/** O CAMINHO VÁLIDO depois de agendar uma reunião: continua agendada, virou no-show, seguiu pra
 * proposta/follow-up, ou fechou venda. Usado como o único critério de "ever_agendada" (denominador
 * do funil) — o status ATUAL do lead precisa estar aqui, não importa o que ele já foi no passado
 * (evita contar erro de SDR: marcar Reunião agendada e depois corrigir pra um status fora desse
 * caminho, tipo "Disparo em massa", não deve contar como agendamento de verdade). Não muda o
 * "milestone" (marco mais recente, usado separadamente pra no-show/vendas). */
const POST_AGENDAMENTO_STATUSES = [
  MILESTONE_AGENDADA,
  'Reunião não comparecida',
  'Proposta Enviada',
  'Follow-up Propostas',
  MILESTONE_VENDIDO,
];

/** Etapas que só existem DEPOIS da reunião ter acontecido: ninguém manda proposta, faz follow-up
 * de proposta ou fecha venda sem ter conversado. É a prova positiva de comparecimento — melhor do
 * que "agendou e não marcaram no-show", que contava como presente até quem tem reunião marcada
 * pra semana que vem. */
export const POS_REUNIAO_STATUSES = ['Proposta Enviada', 'Follow-up Propostas', MILESTONE_VENDIDO];

/** As DUAS etapas que provam que existiu reunião marcada — comparecida ou não. É o único jeito de
 * entrar na conta de "Reunião agendada": proposta enviada direto do primeiro contato, sem reunião
 * no meio, não é agendamento e não pode inflar o funil. */
export const REUNIAO_STATUSES = [MILESTONE_AGENDADA, 'Reunião não comparecida'];

/**
 * Sincroniza o registro de venda quando o status de um lead muda.
 *
 * Virou "Vendido"  → cria a oportunidade no quadro marcado com is_vendas, copiando nome, empresa,
 *                    SDR e os valores COMO ESTÃO AGORA (foto do momento — corrigir o lead depois
 *                    não altera o que já foi fechado). O lead continua no CRM do SDR, marcado
 *                    como vendido; a oportunidade é um registro novo, não uma mudança de lugar.
 * Saiu de "Vendido" → marca a oportunidade como revertida em vez de apagar, pra não perder o
 *                     histórico se alguém trocou o status por engano.
 * Voltou a "Vendido" → reaproveita a oportunidade que já existe (venda_origem_id é único), só
 *                      tira a marca de revertida. Assim ir e voltar não gera duplicata.
 *
 * Nunca lança: é chamado em background depois do UPDATE, e falhar aqui não pode derrubar a
 * edição do lead que o usuário acabou de fazer.
 */
async function syncVendaFromStatus(leadRowId: string, fromStatus: string, toStatus: string) {
  try {
    if (fromStatus === toStatus) return;

    // Cópia do espelho nunca registra venda: o closer pode ser quem marca "Vendido", mas a venda
    // (e a comissão) sai UMA vez só, sempre pela lead original do Arthur — quem chama por ela
    // nesse caso é o propagarEspelho.
    const espelho = await queryOne<{ espelho_origem_id: string | null; copia_ia_origem_id: string | null }>(
      'SELECT espelho_origem_id, copia_ia_origem_id FROM lead_rows WHERE id = $1',
      [leadRowId]
    );
    if (espelho?.espelho_origem_id || espelho?.copia_ia_origem_id) return;

    if (toStatus !== MILESTONE_VENDIDO) {
      if (fromStatus !== MILESTONE_VENDIDO) return;
      await query(
        'UPDATE lead_rows SET venda_revertida = true WHERE venda_origem_id = $1',
        [leadRowId]
      );
      return;
    }

    const existing = await queryOne<{ id: string }>(
      'SELECT id FROM lead_rows WHERE venda_origem_id = $1',
      [leadRowId]
    );
    if (existing) {
      await query('UPDATE lead_rows SET venda_revertida = false WHERE id = $1', [existing.id]);
      return;
    }

    const target = await queryOne<{ id: string }>('SELECT id FROM lead_boards WHERE is_vendas LIMIT 1');
    // Sem quadro de vendas configurado não há onde registrar — o lead vira Vendido normalmente e
    // o painel avisa que falta escolher o quadro. Silenciar aqui é de propósito.
    if (!target) return;

    const lead = await queryOne<{
      nome: string; empresa: string; telefone: string; sdr: string;
      valor_mrr: string; valor_implementacao: string; fidelidade: string;
    }>(
      `SELECT nome, empresa, telefone, sdr, valor_mrr, valor_implementacao, fidelidade
       FROM lead_rows WHERE id = $1`,
      [leadRowId]
    );
    if (!lead) return;

    const [{ max }] = await query<{ max: number | null }>(
      'SELECT MAX(position) as max FROM lead_rows WHERE board_id = $1',
      [target.id]
    );

    const [vendaRow] = await query<{ id: string }>(
      `INSERT INTO lead_rows (
        board_id, nome, empresa, telefone, sdr, status,
        valor_mrr, valor_implementacao, fidelidade, fechamento, venda_origem_id, position, veio_do_funil
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,true) RETURNING id`,
      [
        target.id, lead.nome, lead.empresa, lead.telefone, lead.sdr, MILESTONE_VENDIDO,
        lead.valor_mrr, lead.valor_implementacao, lead.fidelidade ?? '',
        new Date().toISOString().slice(0, 10),
        leadRowId,
        (max ?? -1) + 1,
      ]
    );
    // venda_lead_id liga o lançamento de comissão à linha da venda — é o que faz renomear a venda
    // (ou marcar o contrato como assinado) chegar sozinho na Comissão SDR.
    const mesDaVenda = new Date().toISOString().slice(0, 7);
    const copiaNoCloser = await queryOne<{ id: string }>('SELECT id FROM lead_rows WHERE espelho_origem_id = $1', [leadRowId]);
    const onde = await queryOne<{ page: string }>(
      'SELECT lb.page FROM lead_rows r JOIN lead_boards lb ON lb.id = r.board_id WHERE r.id = $1', [leadRowId]);
    const regra = comissoesDaVenda({
      sdr: lead.sdr, temCopiaNoCloser: !!copiaNoCloser, consolidado: await crmConsolidado(), pagina: onde?.page ?? '',
    });
    if (regra.sdr) void createCommissionStub(lead.nome, lead.sdr, mesDaVenda, vendaRow?.id ?? null);

    // Lead que foi espelhada pro CRM do closer = quem fechou foi ele, não o SDR que agendou. A
    // venda já nasce com o campo "Fechou" preenchido, e é dele que sai a comissão de fechamento
    // (ver sincronizarComissaoCloser) — dá pra corrigir depois direto na aba Vendas.
    if (vendaRow?.id) {
      if (regra.closerLuis) {
        await query('UPDATE lead_rows SET closer = $1 WHERE id = $2', [CLOSER_PERSON, vendaRow.id]);
        void sincronizarComissaoCloser(vendaRow.id);
      }
    }
  } catch (err) {
    console.error('[vendas] falha ao sincronizar venda do lead', leadRowId, err);
  }
}

/**
 * Espelho CRM ARTHUR -> CRM LUIS CLOSER.
 *
 * Quando uma lead do CRM do Arthur chega em "Reunião agendada" (pelo Status ou arrastada pro
 * quadro), o closer precisa dela no CRM dele com o mesmo conteúdo. O app cria UMA cópia lá, ligada
 * à original por espelho_origem_id, e daí em diante o conteúdo anda junto nos dois sentidos: quem
 * editar de um lado, edita dos dois. Fora do espelho, de propósito:
 *  - status/quadro: cada CRM toca o funil dele. Status compartilhado criaria venda e comissão em
 *    DOBRO (uma por CRM), já que virar "Vendido" dispara o registro de venda;
 *  - o sentido contrário: lead que nasce no CRM do Luis não vira nada no do Arthur;
 *  - saída: tirar de "Reunião agendada" ou excluir no Arthur não mexe na cópia — o closer continua
 *    com a lead que já estava trabalhando.
 * As Atualizações são compartilhadas (ver idCanonicoDasNotas): os dois escrevem no mesmo histórico.
 */
/* De onde sai e pra onde vai a cópia: lib/regrasDaConsolidacao.ts (muda quando os CRMs são consolidados). */

/** Campos de CONTEÚDO que andam juntos. Fora daqui: status e board_id (funil é de cada um),
 * position, notes_count e o pacote de venda (esse só existe na aba Vendas). */
const ESPELHO_CAMPOS = [
  'nome', 'tipo', 'empresa', 'telefone', 'dia_contato', 'ligacao', 'agendamento', 'retornar',
  'retornado', 'responsavel', 'sdr', 'numero', 'dor_cliente', 'numero_atendentes',
  'valor_mrr', 'valor_implementacao', 'fidelidade', 'observacoes', 'fechamento', 'origem', 'agendado_por', 'email', 'ticket_nx',
  'nicho', 'motivo_desqualificacao',
];

/** O que a cópia do closer leva da original quando nasce (ou volta da lixeira): o conteúdo que anda junto, o anúncio do
 * Meta de onde a lead veio (é o que monta o bloco "Origem (Meta Ads)" da ficha) e o resumo das Atualizações. A origem
 * vai à parte: lead do anúncio sem origem escrita entra como "meta". meta_lead_id NÃO vai (é único por lead). */
const COPIA_LEVA = [
  ...ESPELHO_CAMPOS.filter((c) => c !== 'origem'),
  'meta_campaign_id', 'meta_adset_id', 'meta_ad_id', 'origem_campanha', 'qualificacao', 'lead_raw',
  'prioridade', 'site_empresa',
  'notes_count', 'last_note_preview', 'last_note_at',
];
const ORIGEM_DA_COPIA = `COALESCE(NULLIF(o.origem, ''), CASE WHEN o.meta_lead_id IS NOT NULL OR o.meta_campaign_id IS NOT NULL
  OR o.meta_ad_id IS NOT NULL THEN 'meta' ELSE '' END)`;

/** "Reunião agendada"/"REUNIÃO AGENDADA" — nome do quadro varia de CRM pra CRM. "Reunião não
 * comparecida" não cai aqui porque não tem "agendada" no nome. */
function ehQuadroReuniaoAgendada(name: string): boolean {
  return name.toLowerCase().includes('agendada');
}

/** As etapas do funil compartilhado. Hoje TODO status atravessa o espelho (ver propagarEspelho) —
 * esta lista ficou só como referência de quais etapas o CRM do closer já nasce tendo. */
const ESPELHO_STATUS = [
  'Reunião agendada',
  'Reunião não comparecida',
  'Proposta Enviada',
  'Follow-up Propostas',
  'Vendido',
];

/** Quadro equivalente ao status dentro da página do parceiro — senão a etiqueta muda mas a lead
 * fica parada no grupo errado. Sem equivalente (o CRM do closer não tem "Vendido" nem "Reunião
 * não comparecida"), devolve null: muda só a etiqueta e a lead fica onde está. */
export async function quadroDoStatus(page: string, status: string): Promise<string | null> {
  const alvo = normalizaNome(status);
  const boards = await query<{ id: string; name: string }>(
    'SELECT id, name FROM lead_boards WHERE page = $1 ORDER BY position',
    [page]
  );
  const match =
    boards.find((b) => normalizaNome(b.name) === alvo) ??
    boards.find((b) => normalizaNome(b.name).startsWith(alvo));
  return match?.id ?? null;
}

/** A etiqueta de Status daquela aba com esse nome, ignorando maiúscula/acento — cada CRM escreve a
 * mesma etapa do jeito dele ("Reunião Não Comparecida" num, "Reunião não comparecida" no outro").
 * Devolve o nome exato da etiqueta de lá (é ele que tem cor na tela); sem equivalente, null. */
export async function etiquetaDeStatus(page: string, status: string): Promise<string | null> {
  const alvo = normalizaNome(status);
  const labels = await query<{ name: string }>(
    `SELECT name FROM lead_labels WHERE field = 'status' AND page_id = $1 ORDER BY position`,
    [page]
  );
  return labels.find((l) => normalizaNome(l.name) === alvo)?.name ?? null;
}

/** O contrário de quadroDoStatus: a etiqueta de Status equivalente ao quadro, dentro da mesma aba.
 * Grupo e Status são a MESMA informação escrita em dois lugares, então mudar um sem o outro deixa a
 * lead dizendo duas coisas diferentes. Devolve o nome exato da etiqueta (respeita como ela está
 * escrita na aba); quadro sem etiqueta equivalente (ex.: "SÓ LIGAÇÃO", "Projetos") devolve null e o
 * Status fica como está — melhor manter do que inventar uma etiqueta que não existe. */
export async function statusDoQuadro(boardId: string): Promise<string | null> {
  const board = await queryOne<{ name: string; page: string }>(
    'SELECT name, page FROM lead_boards WHERE id = $1',
    [boardId]
  );
  if (!board) return null;
  const alvo = normalizaNome(board.name);
  const labels = await query<{ name: string }>(
    `SELECT name FROM lead_labels WHERE field = 'status' AND page_id = $1 ORDER BY position`,
    [board.page]
  );
  const match =
    labels.find((l) => normalizaNome(l.name) === alvo) ??
    labels.find((l) => normalizaNome(l.name).startsWith(alvo));
  return match?.name ?? null;
}

/**
 * O quadro de mesmo nome na aba do parceiro — criando se não existir.
 *
 * Os dois CRMs do espelho têm que mostrar a MESMA lead no mesmo lugar: se o Arthur manda pra
 * "Disparo em massa", a cópia do closer vai pro quadro "Disparo em massa" dele. Como o CRM do
 * closer nasceu só com as colunas de reunião, o quadro que falta é criado na hora, no fim da
 * lista — melhor um quadro novo do que a cópia parada numa coluna que não corresponde ao que
 * aconteceu.
 */
async function quadroEquivalente(page: string, nomeQuadro: string, cor: string): Promise<string | null> {
  const existente = await quadroDoStatus(page, nomeQuadro);
  if (existente) return existente;
  if (!nomeQuadro.trim()) return null;
  const [{ max }] = await query<{ max: number | null }>(
    'SELECT MAX(position) as max FROM lead_boards WHERE page = $1',
    [page]
  );
  const [novo] = await query<{ id: string }>(
    `INSERT INTO lead_boards (name, color, page, position) VALUES ($1, $2, $3, $4) RETURNING id`,
    [nomeQuadro.trim(), cor || '#9CA3AF', page, (max ?? -1) + 1]
  );
  console.log('[espelho] quadro criado no CRM parceiro:', page, '->', nomeQuadro);
  return novo?.id ?? null;
}

/** A etiqueta de Status equivalente na aba do parceiro — criando com a mesma cor se faltar. */
async function etiquetaEquivalente(page: string, status: string, corOrigem: string | null): Promise<string> {
  const existente = await etiquetaDeStatus(page, status);
  if (existente) return existente;
  const [{ max }] = await query<{ max: number | null }>(
    `SELECT MAX(position) as max FROM lead_labels WHERE field = 'status' AND page_id = $1`,
    [page]
  );
  await query(
    `INSERT INTO lead_labels (field, name, color, position, page_id) VALUES ('status', $1, $2, $3, $4) ON CONFLICT DO NOTHING`,
    [status, corOrigem || '#9CA3AF', (max ?? -1) + 1, page]
  );
  console.log('[espelho] etiqueta de status criada no CRM parceiro:', page, '->', status);
  return status;
}

/** Card do closer já fechado (Vendido, Perdido, Desqualificado): não recebe outra origem — reunião nova vira card novo. */
function espelhoFechado(status: string, quadro: string): boolean {
  return [status, quadro].some((s) => /^(vendid|perdid|desqualificad)/.test(normalizaNome(s ?? '')));
}

/** As origens (cards do CRM ARTHUR / CRM IA LUIZA) de um card do closer `c`: a principal e as extras. */
const ORIGENS_DO_ESPELHO = `(o.id = c.espelho_origem_id OR o.id = ANY(c.espelho_origens_extras))`;

/**
 * Liga mais uma origem a um card do closer que já existe (mesma lead, mesmo telefone): ela entra nas origens extras
 * (e sai de qualquer outro card do closer em que estivesse), o agendamento passa a ser o dela e os campos vazios do
 * card são completados com os dela. O card volta pra "Reunião agendada" se estava em outra coluna (reunião nova).
 * Só usa a conexão da transação (`db`); devolve o status de antes, pra Linha do tempo ser gravada depois do COMMIT.
 */
async function juntarOrigemNoEspelho(
  db: PoolClient, espelhoId: string, origemId: string, quadroAgendada: string, status: string,
): Promise<string | null> {
  await db.query(
    `UPDATE lead_rows SET espelho_origens_extras = array_remove(espelho_origens_extras, $2::uuid)
     WHERE id <> $1 AND $2::uuid = ANY(espelho_origens_extras)`,
    [espelhoId, origemId]
  );
  const { rows: [antes] } = await db.query<{ status: string }>('SELECT status FROM lead_rows WHERE id = $1', [espelhoId]);
  await db.query(
    `UPDATE lead_rows c SET
       espelho_origens_extras = CASE WHEN c.espelho_origem_id = o.id OR o.id = ANY(c.espelho_origens_extras)
         THEN c.espelho_origens_extras ELSE array_append(c.espelho_origens_extras, o.id) END,
       agendamento = COALESCE(NULLIF(o.agendamento, ''), c.agendamento),
       empresa = COALESCE(NULLIF(c.empresa, ''), o.empresa),
       nicho = COALESCE(NULLIF(c.nicho, ''), o.nicho),
       dor_cliente = COALESCE(NULLIF(c.dor_cliente, ''), o.dor_cliente),
       numero_atendentes = COALESCE(NULLIF(c.numero_atendentes, ''), o.numero_atendentes),
       board_id = $3, status = $4
     FROM lead_rows o WHERE c.id = $1 AND o.id = $2`,
    [espelhoId, origemId, quadroAgendada, status]
  );
  return antes && normalizaNome(antes.status) !== normalizaNome(status) ? antes.status : null;
}

/**
 * Acerta o que o card do closer tira de TODAS as origens: SDR "IA Luiza" se alguma origem tem esse SDR, e o "Dia de
 * contato" (a cópia que vem do CRM IA LUIZA chega sem ele) do card do SDR, se o do closer estiver vazio.
 */
export async function completarEspelhoComAsOrigens(espelhoId: string) {
  await query(
    `UPDATE lead_rows c SET
       sdr = CASE WHEN c.espelho_origem_id IS NOT NULL
         AND EXISTS (SELECT 1 FROM lead_rows o WHERE ${ORIGENS_DO_ESPELHO} AND o.sdr ~* 'luiza') THEN $2 ELSE c.sdr END,
       dia_contato = COALESCE(NULLIF(c.dia_contato, ''), (
         SELECT o.dia_contato FROM lead_rows o JOIN lead_boards ob ON ob.id = o.board_id
         WHERE ${ORIGENS_DO_ESPELHO} AND o.dia_contato <> ''
         ORDER BY (ob.page = 'crm-ia-luiza'), o.updated_at DESC LIMIT 1), '')
     WHERE c.id = $1`,
    [espelhoId, SDR_IA]
  );
}

/**
 * Cria a cópia no CRM do closer — ou liga a lead ao card que o closer já tem. Um card por lead no closer: se ele já
 * tem um card ABERTO (fora de Vendido/Perdido/Desqualificado) com o mesmo telefone — ex.: o card do CRM ARTHUR e o do
 * CRM IA LUIZA da mesma lead, os dois agendados pela Luiza —, a segunda origem entra nele (juntarOrigemNoEspelho) em
 * vez de ganhar outro. Trava por telefone: as duas origens chegando juntas não criam dois. Nunca lança: roda em
 * background depois da edição, e falhar aqui não pode derrubar o que o usuário acabou de fazer.
 */
export async function syncEspelhoReuniaoAgendada(leadRowId: string) {
  try {
    const lead = await queryOne<{
      status: string; espelho_origem_id: string | null; copia_ia_origem_id: string | null; page: string;
      board_name: string; telefone: string;
    }>(
      `SELECT r.status, r.espelho_origem_id, r.copia_ia_origem_id, r.telefone, lb.page, lb.name AS board_name
       FROM lead_rows r JOIN lead_boards lb ON lb.id = r.board_id
       WHERE r.id = $1 AND r.deleted_at IS NULL`,
      [leadRowId]
    );
    if (!lead) return;
    // Só nasce dos CRMs de origem, e só quando está de fato em "Reunião agendada".
    const { origens, destino: paginaDestino } = await espelhoDeReuniao();
    if (!origens.includes(lead.page)) return;
    // A própria linha já é uma cópia (do closer ou da IA) — nunca espelha: a original já mandou a dela.
    if (lead.espelho_origem_id || lead.copia_ia_origem_id) return;
    if (lead.status !== MILESTONE_AGENDADA && !ehQuadroReuniaoAgendada(lead.board_name)) return;

    const destino =
      (await queryOne<{ id: string }>(
        `SELECT id FROM lead_boards WHERE page = $1 AND lower(name) LIKE '%agendada%'
         ORDER BY position LIMIT 1`,
        [paginaDestino]
      )) ??
      (await queryOne<{ id: string }>(
        'SELECT id FROM lead_boards WHERE page = $1 ORDER BY position LIMIT 1',
        [paginaDestino]
      ));
    // Sem CRM de destino configurado não há pra onde espelhar — silencioso de propósito: a lead do
    // Arthur segue normal.
    if (!destino) return;

    const ultimos8 = chaveTelefone(lead.telefone)?.ultimos8 ?? null;
    const statusAgendada = (await etiquetaDeStatus(paginaDestino, MILESTONE_AGENDADA)) ?? MILESTONE_AGENDADA;
    let statusDeAntes: string | null = null;
    // Dentro da transação, só a conexão dela (db): nada de query() do pool com a trava do telefone segura.
    const espelhoId = await withTransaction(async (db) => {
      await db.query(`SELECT set_config('app.actor', 'automação', true)`);
      await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`espelho-closer:${ultimos8 ?? leadRowId}`]);

      // Pode haver mais de uma (a congelada da consolidação + uma nova): vale a ativa; senão a da lixeira comum (que é
      // restaurada); a congelada nunca volta.
      const { rows: [jaEspelhada] } = await db.query<{ id: string; deleted_at: string | null }>(
        `SELECT id, deleted_at FROM lead_rows WHERE espelho_origem_id = $1 AND NOT ${sqlCardCongelado('lead_rows')}
         ORDER BY (deleted_at IS NULL) DESC, created_at DESC LIMIT 1`, [leadRowId]
      );
      if (jaEspelhada && !jaEspelhada.deleted_at) return null;

      // Card aberto do closer em que ela já está ligada, ou com o mesmo telefone: entra nele.
      const { rows: candidatos } = await db.query<{ id: string; telefone: string; status: string; quadro: string; ligada: boolean }>(
        `SELECT r.id, r.telefone, r.status, lb.name AS quadro, ($1::uuid = ANY(r.espelho_origens_extras)) AS ligada
         FROM lead_rows r JOIN lead_boards lb ON lb.id = r.board_id
         WHERE lb.page = $2 AND NOT lb.is_vendas AND r.deleted_at IS NULL
           AND ($1::uuid = ANY(r.espelho_origens_extras)
             OR ($3::text IS NOT NULL AND right(regexp_replace(r.telefone, '\\D', '', 'g'), 8) = $3::text))
         ORDER BY ($1::uuid = ANY(r.espelho_origens_extras)) DESC, r.created_at ASC`,
        [leadRowId, paginaDestino, ultimos8]
      );
      const aberto = candidatos.find((c) => !espelhoFechado(c.status, c.quadro) && (c.ligada || mesmoTelefone(c.telefone, lead.telefone)));
      if (aberto) {
        statusDeAntes = await juntarOrigemNoEspelho(db, aberto.id, leadRowId, destino.id, statusAgendada);
        return aberto.id;
      }

      const { rows: [{ max }] } = await db.query<{ max: number | null }>(
        'SELECT MAX(position) as max FROM lead_rows WHERE board_id = $1', [destino.id]
      );
      // A cópia foi retirada quando a lead voltou pro começo do funil e agora ela agendou de novo: restaura a mesma.
      // Volta já com o conteúdo de agora da original. Cópia congelada (arquivada na consolidação ou em aba arquivada)
      // fica de histórico: nasce uma nova no CRM do closer, como em qualquer reunião nova (o índice único só conta as ativas).
      if (jaEspelhada?.deleted_at) {
        await db.query(
          `UPDATE lead_rows c SET deleted_at = NULL, board_id = $2, status = $3, position = $4,
             ${COPIA_LEVA.map((k) => `${k} = o.${k}`).join(', ')}, origem = ${ORIGEM_DA_COPIA}
           FROM lead_rows o WHERE c.id = $1 AND o.id = $5`,
          [jaEspelhada.id, destino.id, MILESTONE_AGENDADA, (max ?? -1) + 1, leadRowId]
        );
        return jaEspelhada.id;
      }

      // A cópia nasce idêntica à original (antes ela vinha sem origem, sem o anúncio do Meta, sem nicho/motivo…).
      const { rows: [nova] } = await db.query<{ id: string }>(
        `INSERT INTO lead_rows (board_id, status, espelho_origem_id, position, origem, ${COPIA_LEVA.join(', ')})
         SELECT $1, $2, o.id, $3, ${ORIGEM_DA_COPIA}, ${COPIA_LEVA.map((k) => `o.${k}`).join(', ')}
         FROM lead_rows o WHERE o.id = $4
         ON CONFLICT DO NOTHING RETURNING id`,
        [destino.id, MILESTONE_AGENDADA, (max ?? -1) + 1, leadRowId]
      );
      return nova?.id ?? null;
    });
    if (espelhoId) {
      if (statusDeAntes) await logLeadEvent(espelhoId, 'status', statusDeAntes, statusAgendada, 'Automação');
      await completarEspelhoComAsOrigens(espelhoId);
      await sincronizarContagemNotas(await idCanonicoDasNotas(espelhoId));
    }
  } catch (err) {
    console.error('[espelho] falha ao espelhar lead pro CRM do closer', leadRowId, err);
  }
}

/**
 * Cards repetidos do closer (o mesmo telefone em mais de uma cópia aberta, de antes de existir a junção): fica um só —
 * o que está mais adiante no funil (empate: o que veio do CRM ARTHUR, depois o mais antigo). As origens dos outros
 * entram nele, os campos vazios dele são completados com os dos outros, e os outros vão pra lixeira (dá pra recuperar).
 * Roda uma vez por subida; sem repetidos, não faz nada.
 */
export async function juntarEspelhosRepetidos(): Promise<number> {
  const { destino: paginaDestino } = await espelhoDeReuniao();
  const cards = await query<{
    id: string; telefone: string; status: string; quadro: string; posicao: number; pagina_da_origem: string | null;
    espelho_origem_id: string; espelho_origens_extras: string[]; created_at: Date;
  }>(
    `SELECT r.id, r.telefone, r.status, lb.name AS quadro, lb.position AS posicao, ob.page AS pagina_da_origem,
            r.espelho_origem_id, r.espelho_origens_extras, r.created_at
     FROM lead_rows r JOIN lead_boards lb ON lb.id = r.board_id
     LEFT JOIN lead_rows o ON o.id = r.espelho_origem_id LEFT JOIN lead_boards ob ON ob.id = o.board_id
     WHERE lb.page = $1 AND NOT lb.is_vendas AND r.deleted_at IS NULL AND r.espelho_origem_id IS NOT NULL
       AND r.telefone <> ''`,
    [paginaDestino]
  );
  const porChave = new Map<string, typeof cards>();
  for (const c of cards) {
    const chave = chaveTelefone(c.telefone);
    if (!chave || espelhoFechado(c.status, c.quadro)) continue;
    porChave.set(chave.ultimos8, [...(porChave.get(chave.ultimos8) ?? []), c]);
  }
  let juntados = 0;
  for (const grupo of porChave.values()) {
    if (grupo.length < 2) continue;
    const [fica, ...resto] = [...grupo].sort((a, b) =>
      b.posicao - a.posicao
      || Number(b.pagina_da_origem === 'crm-arthur') - Number(a.pagina_da_origem === 'crm-arthur')
      || new Date(a.created_at).getTime() - new Date(b.created_at).getTime());
    const saem = resto.filter((c) => mesmoTelefone(c.telefone, fica.telefone));
    if (!saem.length) continue;
    const novasOrigens = [...new Set(saem.flatMap((c) => [c.espelho_origem_id, ...c.espelho_origens_extras]))]
      .filter((id) => id !== fica.espelho_origem_id && !fica.espelho_origens_extras.includes(id));
    const dosOutros = (campo: string) => `COALESCE(NULLIF(c.${campo}, ''), (SELECT max(o.${campo}) FROM lead_rows o WHERE o.id = ANY($3::uuid[])), '')`;
    await withTransaction(async (db) => {
      await db.query(
        `UPDATE lead_rows c SET
           espelho_origens_extras = c.espelho_origens_extras || $2::uuid[],
           agendamento = ${dosOutros('agendamento')}, empresa = ${dosOutros('empresa')}, nicho = ${dosOutros('nicho')},
           dor_cliente = ${dosOutros('dor_cliente')}, numero_atendentes = ${dosOutros('numero_atendentes')}
         WHERE c.id = $1`,
        [fica.id, novasOrigens, saem.map((c) => c.id)]
      );
      await db.query(
        `UPDATE lead_rows SET deleted_at = NOW(), delete_reason = 'Mesmo lead de outro card do closer: juntado nele'
         WHERE id = ANY($1::uuid[])`,
        [saem.map((c) => c.id)]
      );
    });
    await completarEspelhoComAsOrigens(fica.id);
    await sincronizarContagemNotas(fica.espelho_origem_id);
    console.log(`[espelho] closer: ${saem.length} card(s) repetido(s) juntado(s) no card ${fica.id}`);
    juntados += saem.length;
  }
  // Cópias que nasceram sem "Dia de contato" (as do CRM IA LUIZA): pega o do card do SDR, quando ele está ligado.
  const semDia = await query<{ id: string }>(
    `SELECT c.id FROM lead_rows c JOIN lead_boards lb ON lb.id = c.board_id
     WHERE lb.page = $1 AND c.deleted_at IS NULL AND c.dia_contato = ''
       AND EXISTS (SELECT 1 FROM lead_rows o WHERE ${ORIGENS_DO_ESPELHO} AND o.dia_contato <> '')`,
    [paginaDestino]
  );
  for (const c of semDia) await completarEspelhoComAsOrigens(c.id);
  return juntados;
}

/** Status do começo do funil: nunca chegam ao CRM do closer ("Qualificado" é a etapa antes de agendar, no CRM IA LUIZA). */
const STATUS_INICIO_DO_FUNIL = new Set(['primeirocontato', 'leadsnovos', 'qualificado']);

/** Edição de conteúdo vai pras outras linhas da mesma lead: a original e as cópias dela (a do CRM do closer e a do
 * CRM IA LUIZA). É um pulo só: o UPDATE daqui não passa pelo PATCH de novo, então não entra em loop. */
export async function propagarEspelho(
  leadRowId: string,
  espelhoOrigemId: string | null,
  patch: Record<string, unknown>,
  actorId: string,
  copiaIaOrigemId: string | null = null,
  /** Nome que vai na linha do tempo do parceiro quando quem editou não é uma pessoa (ex.: "Automação"). */
  nomeDoAtor?: string,
  /** A API de integração nunca cria venda: a cópia virar "Vendido" por ela só move a original. */
  semVenda = false
) {
  try {
    const camposDoPatch = Object.keys(patch).filter((k) => ESPELHO_CAMPOS.includes(k));
    // QUALQUER status atravessa o espelho, não só as etapas do funil: os dois CRMs mostram a mesma
    // lead, então ela tem que estar no mesmo lugar nos dois. Quando o Arthur manda pra "Disparo em
    // massa", a cópia do closer vai junto — antes ela ficava parada em "Reunião agendada" e os dois
    // quadros se contradiziam.
    const novoStatus = typeof patch.status === 'string' && patch.status.trim() ? patch.status : null;
    if (!camposDoPatch.length && !novoStatus) return;

    // Quem foi editado é uma cópia quando tem a original marcada; a original é a raiz da família.
    const editouCopia = !!(espelhoOrigemId || copiaIaOrigemId);
    const original = espelhoOrigemId ?? copiaIaOrigemId ?? leadRowId;
    // Um card do closer pode ter mais de uma origem (espelho_origens_extras: a mesma lead no CRM ARTHUR e no CRM IA
    // LUIZA). Aí a família é a do card do closer: ele, todas as origens dele e as cópias delas — o que muda numa
    // chega em todas.
    const espelhos = await query<{ id: string; espelho_origem_id: string | null; espelho_origens_extras: string[] }>(
      `SELECT id, espelho_origem_id, espelho_origens_extras FROM lead_rows
       WHERE deleted_at IS NULL AND (espelho_origem_id = $1 OR $1::uuid = ANY(espelho_origens_extras)
         OR (id = $2 AND cardinality(espelho_origens_extras) > 0))`,
      [original, leadRowId]
    );
    const espelhoIds = espelhos.map((e) => e.id);
    const raizes = [...new Set([original, ...espelhos.flatMap((e) => [e.espelho_origem_id ?? e.id, ...e.espelho_origens_extras])])];
    const parceiros = await query<{
      id: string; status: string; board_id: string; page: string;
      espelho_origem_id: string | null; copia_ia_origem_id: string | null; deleted_at: string | null;
    }>(
      `SELECT r.id, r.status, r.board_id, lb.page, r.espelho_origem_id, r.copia_ia_origem_id, r.deleted_at
       FROM lead_rows r JOIN lead_boards lb ON lb.id = r.board_id
       WHERE (r.id = ANY($1::uuid[]) OR r.espelho_origem_id = ANY($1::uuid[]) OR r.copia_ia_origem_id = ANY($1::uuid[])
              OR r.id = ANY($3::uuid[]))
         AND r.id <> $2
         -- Card congelado (arquivado na consolidação ou em aba arquivada) não acompanha mais a família.
         AND NOT ${sqlCardCongelado('r')}`,
      [raizes, leadRowId, espelhoIds]
    );

    // Lead que o Arthur devolve pro INÍCIO do funil (Primeiro Contato / Leads Novos) deixa de ser do closer
    // (e da IA): a reunião não vingou. A cópia sai do outro CRM (vai pra lixeira, dá pra recuperar) em vez de
    // virar um quadro "Primeiro Contato" lá. Se a lead voltar a "Reunião agendada", a cópia é restaurada.
    // Com outra origem do mesmo card do closer ainda no funil, o card fica (com ela) e só esta origem sai dele.
    const voltouProInicio = !editouCopia && !!novoStatus && STATUS_INICIO_DO_FUNIL.has(normalizaNome(novoStatus));
    const ehOutraRaiz = (id: string) => raizes.includes(id) && id !== original && !espelhoIds.includes(id);
    const outraOrigemNoFunil = parceiros.some((p) => ehOutraRaiz(p.id) && !p.deleted_at
      && !STATUS_INICIO_DO_FUNIL.has(normalizaNome(p.status)));

    for (const parceiro of parceiros) {
      const ehEspelho = espelhoIds.includes(parceiro.id);
      const parceiroEhOriginal = !parceiro.espelho_origem_id && !parceiro.copia_ia_origem_id && !ehEspelho;

      // Card do próprio closer (não é cópia) com origem extra: nunca é excluído por causa dela, só perde o vínculo.
      const cardProprio = ehEspelho && !parceiro.espelho_origem_id;
      if (voltouProInicio) {
        if (cardProprio || (ehEspelho && outraOrigemNoFunil)) {
          await query(
            'UPDATE lead_rows SET espelho_origens_extras = array_remove(espelho_origens_extras, $2::uuid) WHERE id = $1',
            [parceiro.id, original]
          );
          continue;
        }
        // As outras origens (e as cópias delas) seguem a vida delas.
        const daMesmaOrigem = ehEspelho || parceiro.espelho_origem_id === original || parceiro.copia_ia_origem_id === original;
        if (daMesmaOrigem) await query('UPDATE lead_rows SET deleted_at = NOW() WHERE id = $1 AND deleted_at IS NULL', [parceiro.id]);
        continue;
      }

      // O SDR da cópia da IA (e de qualquer card do CRM IA LUIZA) é sempre "IA Luiza" (é o CRM dela): ele não vai nem
      // vem por aqui. No card do closer, completarEspelhoComAsOrigens acerta o SDR depois.
      const campos = parceiro.copia_ia_origem_id || copiaIaOrigemId || parceiro.page === PAGE_IA || cardProprio
        ? camposDoPatch.filter((k) => k !== 'sdr')
        : camposDoPatch;
      const sets: string[] = [];
      const params: unknown[] = [];
      for (const k of campos) {
        sets.push(`${k} = $${params.length + 1}`);
        params.push(patch[k]);
      }

      // Grava a etapa com o nome que ELA tem na aba do parceiro (é o nome que tem cor lá); faltando
      // a etiqueta, ela é criada com a mesma cor da origem, pra não aparecer cinza do outro lado.
      const corDaOrigem = novoStatus
        ? (await queryOne<{ color: string }>(
            `SELECT color FROM lead_labels WHERE field = 'status' AND name = $1 LIMIT 1`,
            [novoStatus]
          ))?.color ?? null
        : null;
      const statusParceiro = novoStatus
        ? await etiquetaEquivalente(parceiro.page, novoStatus, corDaOrigem)
        : null;
      const statusMudou = !!statusParceiro && normalizaNome(statusParceiro) !== normalizaNome(parceiro.status);
      if (statusMudou) {
        sets.push(`status = $${params.length + 1}`);
        params.push(statusParceiro);
        // O quadro acompanha: mesmo nome do status, criado na aba do parceiro se ainda não existir.
        const quadro = await quadroEquivalente(parceiro.page, statusParceiro!, corDaOrigem ?? '#9CA3AF');
        if (quadro && quadro !== parceiro.board_id) {
          sets.push(`board_id = $${params.length + 1}`);
          params.push(quadro);
        }
      }
      if (!sets.length) continue;

      params.push(parceiro.id);
      await query(`UPDATE lead_rows SET ${sets.join(', ')} WHERE id = $${params.length}`, params);

      // Quem recebeu foi a lead ORIGINAL (ou seja, quem editou foi uma cópia): a correção segue pra
      // aba Vendas também, senão o nome novo só aparecia nos CRMs e não na lista de vendas.
      if (editouCopia && parceiroEhOriginal) void propagarVenda(parceiro.id, patch);

      if (statusMudou) {
        const actorName = nomeDoAtor ?? await getActorName(actorId);
        await logLeadEvent(parceiro.id, 'status', parceiro.status, statusParceiro, actorName);
        // Quem mexeu foi uma cópia: a venda nasce aqui, pela original PRINCIPAL, uma vez só (o card do closer com duas
        // origens não pode registrar a venda em dobro).
        if (editouCopia && parceiro.id === original && !semVenda) {
          await syncVendaFromStatus(parceiro.id, parceiro.status, statusParceiro!);
        }
      }
    }
    if ('sdr' in patch || 'dia_contato' in patch) {
      for (const id of espelhoIds) await completarEspelhoComAsOrigens(id);
    }
  } catch (err) {
    console.error('[espelho] falha ao propagar edição do lead', leadRowId, err);
  }
}

/**
 * Lead que a IA LUIZA agendou dentro do CRM de outro SDR.
 *
 * Quando o SDR marca que foi a IA que agendou, o SDR da lead vira "IA Luiza": ela sai das métricas dele (que só
 * contam as leads com o SDR dele) e passa a contar pra IA. A lead continua no CRM do SDR e ganha uma CÓPIA no CRM IA
 * LUIZA, ligada por copia_ia_origem_id, que anda junto com a original (ver propagarEspelho). As métricas da cópia
 * saem da linha do tempo da original (ver /api/lead-milestones) e os painéis gerais deixam a cópia de fora, pra não
 * contar a mesma lead duas vezes. Venda e comissão saem só pela original.
 *
 * Voltou o SDR (não foi a IA) ou a lead voltou pro início do funil: a cópia vai pra lixeira. Marcou de novo: ela
 * volta. Nunca lança: roda em background depois da edição.
 */
export const PAGE_IA = 'crm-ia-luiza';
export const SDR_IA = 'IA Luiza';
const ehSdrDaIa = (sdr: string | null | undefined) => /luiza/i.test(sdr ?? '');

export async function syncCopiaDaIa(leadRowId: string) {
  try {
    const lead = await queryOne<{
      id: string; sdr: string; status: string; page: string; board_name: string;
      espelho_origem_id: string | null; copia_ia_origem_id: string | null; venda_origem_id: string | null;
    }>(
      `SELECT r.id, r.sdr, r.status, lb.page, lb.name AS board_name, r.espelho_origem_id, r.copia_ia_origem_id, r.venda_origem_id
       FROM lead_rows r JOIN lead_boards lb ON lb.id = r.board_id
       WHERE r.id = $1 AND r.deleted_at IS NULL AND lb.is_vendas = false`,
      [leadRowId]
    );
    // Só a lead original, fora do CRM da própria IA.
    if (!lead || lead.espelho_origem_id || lead.copia_ia_origem_id || lead.venda_origem_id || lead.page === PAGE_IA) return;

    const copia = await queryOne<{ id: string; deleted_at: string | null }>(
      'SELECT id, deleted_at FROM lead_rows WHERE copia_ia_origem_id = $1',
      [leadRowId]
    );
    const etapa = lead.status || lead.board_name;

    // Aba junta (CRM ARTHUR mostra o CRM IA LUIZA por dentro): a lead da IA não vira cópia, ela MUDA
    // de quadro pro CRM da IA. Como as duas abas são a mesma tela, o Arthur continua enxergando — só
    // que o card passa a morar na aba de quem agendou, e para de contar como lead do Arthur.
    if (ehSdrDaIa(lead.sdr) && !!etapa && saoAbasJuntas(lead.page, PAGE_IA)) {
      const destino =
        (await quadroDoStatus(PAGE_IA, etapa)) ??
        (await quadroDoStatus(PAGE_IA, lead.board_name)) ??
        (await queryOne<{ id: string }>('SELECT id FROM lead_boards WHERE page = $1 ORDER BY position LIMIT 1', [PAGE_IA]))?.id ??
        null;
      // Sem a aba da IA (arquivada/excluída) não há pra onde mover: a lead segue onde está.
      if (destino) {
        const [{ max }] = await query<{ max: number | null }>(
          'SELECT MAX(position) as max FROM lead_rows WHERE board_id = $1', [destino]
        );
        await query('UPDATE lead_rows SET board_id = $2, position = $3 WHERE id = $1', [leadRowId, destino, (max ?? -1) + 1]);
        // Uma cópia antiga (de antes das abas ficarem juntas) perde o sentido: a original já está na aba da IA.
        if (copia && !copia.deleted_at) await query('UPDATE lead_rows SET deleted_at = NOW() WHERE id = $1', [copia.id]);
      }
      return;
    }

    // Abas separadas: a lead fica no CRM do SDR e ganha uma cópia no CRM IA LUIZA.
    // Uma cópia que já existia vai pra lixeira na próxima edição da original.
    // CRM TUBARAO (pedido de 13/11): a lead da Luiza que está lá NÃO ganha cópia no CRM IA LUIZA (o card dela fica só
    // no Tubarão, com SDR "IA Luiza"); uma cópia que já existia vai pra lixeira na próxima edição. O CRM TUBARAO novo
    // (10/12) segue a mesma regra.
    const deveTer = ehSdrDaIa(lead.sdr) && !!etapa && !STATUS_INICIO_DO_FUNIL.has(normalizaNome(etapa))
      && !saoAbasJuntas(lead.page, PAGE_IA) && lead.page !== PAGINA_TUBARAO && lead.page !== PAGINA_CRM_TUBARAO;
    if (!deveTer) {
      if (copia && !copia.deleted_at) await query('UPDATE lead_rows SET deleted_at = NOW() WHERE id = $1', [copia.id]);
      return;
    }
    if (copia && !copia.deleted_at) return;

    const quadro =
      (await quadroDoStatus(PAGE_IA, etapa)) ??
      (await quadroDoStatus(PAGE_IA, lead.board_name)) ??
      (await queryOne<{ id: string }>('SELECT id FROM lead_boards WHERE page = $1 ORDER BY position LIMIT 1', [PAGE_IA]))?.id ??
      null;
    // Sem o CRM IA LUIZA (arquivado/excluído) não há onde pôr a cópia: a lead segue normal.
    if (!quadro) return;
    const status = (await etiquetaDeStatus(PAGE_IA, etapa)) ?? etapa;
    const [{ max }] = await query<{ max: number | null }>(
      'SELECT MAX(position) as max FROM lead_rows WHERE board_id = $1',
      [quadro]
    );

    // Já existiu (foi pra lixeira quando desmarcaram): volta, com o conteúdo de agora.
    const conteudo = [...new Set([...ESPELHO_CAMPOS.filter((c) => c !== 'sdr'), 'nicho', 'motivo_desqualificacao', 'followup', 'disparo'])];
    if (copia) {
      await query(
        `UPDATE lead_rows c SET deleted_at = NULL, board_id = $2, status = $3, position = $4, sdr = $5,
           ${conteudo.map((k) => `${k} = o.${k}`).join(', ')}
         FROM lead_rows o WHERE c.id = $1 AND o.id = $6`,
        [copia.id, quadro, status, (max ?? -1) + 1, SDR_IA, leadRowId]
      );
      return;
    }
    // A cópia nasce com a data de entrada da original: no Dia a dia da IA ela cai no mesmo dia do lead.
    await query(
      `INSERT INTO lead_rows (board_id, status, position, sdr, copia_ia_origem_id, created_at,
         notes_count, last_note_preview, last_note_at, meta_campaign_id, meta_adset_id, meta_ad_id, ${conteudo.join(', ')})
       SELECT $2, $3, $4, $5, o.id, o.created_at,
         o.notes_count, o.last_note_preview, o.last_note_at, o.meta_campaign_id, o.meta_adset_id, o.meta_ad_id, ${conteudo.map((k) => `o.${k}`).join(', ')}
       FROM lead_rows o WHERE o.id = $1
       ON CONFLICT DO NOTHING`,
      [leadRowId, quadro, status, (max ?? -1) + 1, SDR_IA]
    );
  } catch (err) {
    console.error('[ia luiza] falha ao copiar lead pro CRM IA LUIZA', leadRowId, err);
  }
}

/** Campos de IDENTIDADE que a aba Vendas reflete do lead de origem — renomear/corrigir o lead no
 * CRM tem que aparecer na lista de Vendas também (a linha de lá é uma cópia tirada no momento da
 * venda, e antes ela nunca era atualizada depois disso). De fora ficam:
 *  - valor_mrr/valor_implementacao: andam no sentido CONTRÁRIO (Vendas -> CRM), porque o valor que
 *    vale é o fechado na venda — ver o PATCH mais abaixo;
 *  - status/quadro/fechamento/observações e as marcas de pagamento: são da vida da VENDA, não do
 *    lead (a venda segue "Vendido" mesmo que o lead mude de etapa depois no CRM). */
const VENDA_CAMPOS = ['nome', 'empresa', 'telefone', 'sdr'];

/** Do registro da venda pro lançamento na Comissão SDR (ligados por venda_lead_id): o nome
 * corrigido e o "Contrato assinado" marcado na aba Vendas chegam sozinhos na comissão — antes era
 * o mesmo trabalho feito duas vezes, um em cada tela. Só esses dois campos: valor, tipo e
 * referência da comissão continuam 100% manuais, como a tela foi pedida. */
async function propagarComissao(vendaLeadId: string, patch: Record<string, unknown>) {
  try {
    const sets: string[] = [];
    const params: unknown[] = [];
    if ('nome' in patch) { sets.push(`nome = $${params.length + 1}`); params.push(patch.nome); }
    if ('contrato_assinado' in patch) {
      sets.push(`contrato_assinado = $${params.length + 1}`);
      params.push(patch.contrato_assinado);
    }
    if (!sets.length) return;
    params.push(vendaLeadId);
    await query(
      `UPDATE commission_entries SET ${sets.join(', ')}, updated_at = NOW() WHERE venda_lead_id = $${params.length}`,
      params
    );
  } catch (err) {
    console.error('[commissions] falha ao propagar pro lançamento de comissão', vendaLeadId, err);
  }
}

/** Leva pro registro da aba Vendas as correções de identidade feitas no lead de origem. */
async function propagarVenda(origemId: string, patch: Record<string, unknown>) {
  try {
    const campos = Object.keys(patch).filter((k) => VENDA_CAMPOS.includes(k));
    if (!campos.length) return;
    const venda = await queryOne<{ id: string }>(
      'SELECT id FROM lead_rows WHERE venda_origem_id = $1',
      [origemId]
    );
    if (!venda) return;
    const params = campos.map((k) => patch[k]);
    const sets = campos.map((k, idx) => `${k} = $${idx + 1}`);
    params.push(venda.id);
    await query(`UPDATE lead_rows SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
    // O nome novo segue da venda pro lançamento de comissão daquela venda.
    void propagarComissao(venda.id, patch);
  } catch (err) {
    console.error('[vendas] falha ao propagar correção pro registro de venda', origemId, err);
  }
}

/** As Atualizações são compartilhadas: a cópia não tem histórico próprio, lê e escreve no da lead
 * original. É o que faz Arthur e Luis conversarem no mesmo lugar. */
/**
 * Todos os cards cujas Atualizações pertencem à mesma lead que `leadRowId`: ele mesmo, a venda -> o card que virou
 * Vendido (venda_origem_id) -> o original (espelho/cópia da IA), e as outras origens do card do closer.
 */
export async function idsDoHistoricoDaLead(leadRowId: string): Promise<string[]> {
  type Liga = { venda_origem_id: string | null; espelho_origem_id: string | null; copia_ia_origem_id: string | null; espelho_origens_extras: string[] | null };
  const ligacoes = (id: string) => queryOne<Liga>(
    'SELECT venda_origem_id, espelho_origem_id, copia_ia_origem_id, espelho_origens_extras FROM lead_rows WHERE id = $1',
    [id]
  );
  const ids = new Set<string>([leadRowId]);
  const fila = [leadRowId];
  // Poucos saltos (venda -> closer -> original); o limite só evita laço se algum dia um vínculo apontar pra trás.
  for (let i = 0; fila.length && i < 6; i++) {
    const l = await ligacoes(fila.shift()!);
    if (!l) continue;
    for (const prox of [l.venda_origem_id, l.espelho_origem_id, l.copia_ia_origem_id, ...(l.espelho_origens_extras ?? [])]) {
      if (prox && !ids.has(prox)) { ids.add(prox); fila.push(prox); }
    }
  }
  return [...ids];
}

export async function idCanonicoDasNotas(leadRowId: string): Promise<string> {
  const row = await queryOne<{ espelho_origem_id: string | null; copia_ia_origem_id: string | null }>(
    'SELECT espelho_origem_id, copia_ia_origem_id FROM lead_rows WHERE id = $1',
    [leadRowId]
  );
  return row?.espelho_origem_id ?? row?.copia_ia_origem_id ?? leadRowId;
}

/** Tira as tags HTML do rich-text da nota (ver RichTextEditor/LeadDetailModal) pra sobrar um
 * texto puro curto — o card do Kanban só precisa de uma prévia, não do HTML inteiro. */
function previewTextoNota(html: string): string {
  const texto = html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return texto.length > 140 ? `${texto.slice(0, 140)}…` : texto;
}

/** O gatilho do banco conta as notas só na linha dona do histórico — aqui o número (e a prévia da
 * última nota, pro card do Kanban) é refletido na cópia também, pra não aparecer zerado/vazio pro
 * closer. */
export async function sincronizarContagemNotas(canonicalId: string) {
  try {
    const ultima = await queryOne<{ content: string; created_at: string }>(
      'SELECT content, created_at FROM lead_notes WHERE lead_row_id = $1 ORDER BY created_at DESC LIMIT 1',
      [canonicalId]
    );
    await query(
      `UPDATE lead_rows SET
         notes_count = (SELECT count(*) FROM lead_notes WHERE lead_row_id = $1),
         last_note_preview = $2,
         last_note_at = $3
       WHERE id = $1 OR ((espelho_origem_id = $1 OR copia_ia_origem_id = $1) AND NOT ${sqlCardCongelado('lead_rows')})`,
      [canonicalId, ultima ? previewTextoNota(ultima.content) : '', ultima?.created_at ?? null]
    );
    // Card do closer com mais de uma origem (espelho_origens_extras): mostra as Atualizações de todas.
    const juntos = await query<{ id: string; origens: string[] }>(
      `SELECT id, array_prepend(COALESCE(espelho_origem_id, id), espelho_origens_extras) AS origens FROM lead_rows
       WHERE cardinality(espelho_origens_extras) > 0 AND (espelho_origem_id = $1 OR id = $1 OR $1::uuid = ANY(espelho_origens_extras))`,
      [canonicalId]
    );
    for (const j of juntos) {
      const ultimaDeTodas = await queryOne<{ content: string; created_at: string }>(
        'SELECT content, created_at FROM lead_notes WHERE lead_row_id = ANY($1::uuid[]) ORDER BY created_at DESC LIMIT 1',
        [j.origens]
      );
      await query(
        `UPDATE lead_rows SET notes_count = (SELECT count(*) FROM lead_notes WHERE lead_row_id = ANY($2::uuid[])),
           last_note_preview = $3, last_note_at = $4 WHERE id = $1`,
        [j.id, j.origens, ultimaDeTodas ? previewTextoNota(ultimaDeTodas.content) : '', ultimaDeTodas?.created_at ?? null]
      );
    }
  } catch (err) {
    console.error('[espelho] falha ao sincronizar contagem de notas', canonicalId, err);
  }
}

export async function leadBoardRoutes(app: FastifyInstance) {
  // GET /api/lead-rows/ficha-status-lote — o mesmo de baixo, mas pra TODAS as vendas de uma vez:
  // a lista de Vendas mostra o estado da ficha em cada linha, e uma consulta por linha deixaria a
  // tela lenta. Resolve em memória (poucas centenas de clientes) com a mesma regra: vínculo
  // confirmado no contrato primeiro, casamento por telefone/nome depois, sempre exigindo um único
  // candidato.
  app.get('/api/lead-rows/ficha-status-lote', { onRequest: [app.authenticate] }, async (req) => {
    if (!ehDoFinanceiro((req.user as { sub?: string }).sub, (req.user as { role?: string }).role)) return {};
    const vendas = await query<{ id: string; nome: string; empresa: string; telefone: string; venda_origem_id: string | null }>(
      `SELECT r.id, r.nome, r.empresa, r.telefone, r.venda_origem_id
       FROM lead_rows r JOIN lead_boards lb ON lb.id = r.board_id
       WHERE lb.is_vendas AND r.deleted_at IS NULL`
    );
    if (!vendas.length) return {};

    const clientes = await query<{ id: string; name: string; company: string; phone: string; tem_ficha: boolean; crm_lead_id: string | null }>(
      `SELECT id, name, company, phone, (ficha_cadastro IS NOT NULL) AS tem_ficha, crm_lead_id FROM clients`
    );
    const contratos = await query<{ venda_lead_id: string; client_id: string }>(
      `SELECT venda_lead_id, client_id FROM contracts
       WHERE venda_lead_id IS NOT NULL AND client_id IS NOT NULL ORDER BY created_at`
    );

    const clientePorId = new Map(clientes.map((c) => [c.id, c]));
    // Vínculo feito à mão (Boas-vindas ou aqui na lista de Vendas): ficha <-> lead. Vale mais que qualquer casamento automático.
    const clientePorVinculo = new Map<string, typeof clientes[number]>();
    for (const c of clientes) if (c.crm_lead_id) clientePorVinculo.set(c.crm_lead_id, c);
    const clientePorLead = new Map<string, typeof clientes[number]>();
    for (const ct of contratos) {
      const cli = clientePorId.get(ct.client_id);
      if (cli) clientePorLead.set(ct.venda_lead_id, cli);
    }
    const porTelefone = new Map<string, typeof clientes[number][]>();
    for (const c of clientes) {
      const k = phoneKey(c.phone);
      if (!k) continue;
      porTelefone.set(k, [...(porTelefone.get(k) ?? []), c]);
    }

    const resultado: Record<string, { status: string; clientId: string | null }> = {};
    for (const v of vendas) {
      let cli =
        clientePorVinculo.get(v.id) ?? (v.venda_origem_id ? clientePorVinculo.get(v.venda_origem_id) : undefined)
        ?? clientePorLead.get(v.id) ?? (v.venda_origem_id ? clientePorLead.get(v.venda_origem_id) : undefined);

      if (!cli) {
        const k = phoneKey(v.telefone);
        const porTel = k ? porTelefone.get(k) ?? [] : [];
        if (porTel.length === 1) cli = porTel[0];
      }
      if (!cli) {
        const alvo = normalizeName(v.empresa) || normalizeName(v.nome);
        if (alvo.length >= MIN_LEN) {
          const achados = clientes.filter((c) => {
            const n = normalizeName(c.company) || normalizeName(c.name);
            return n.length >= MIN_LEN && (n.includes(alvo) || alvo.includes(n));
          });
          if (achados.length === 1) cli = achados[0];
        }
      }

      resultado[v.id] = cli
        ? { status: cli.tem_ficha ? 'preenchida' : 'pendente', clientId: cli.id }
        : { status: 'nao_atrelada', clientId: null };
    }
    return resultado;
  });

  // GET /api/lead-rows/:id/ficha-status — essa lead já tem ficha de cadastro? (botão "Ficha de
  // cadastro" no cabeçalho da lead). Não existe vínculo direto lead <-> cliente (ver leadMatch.ts),
  // então procura primeiro o vínculo CONFIRMADO à mão (contracts.venda_lead_id), olhando também as
  // cópias da mesma lead (a da aba Vendas e a do espelho do closer), e só depois o casamento
  // automático por telefone/nome. "preenchida" = cliente achado e com ficha; "pendente" = cliente
  // achado mas sem ficha (cadastrado por outro caminho); "nao_atrelada" = nenhum cliente.
  app.get<{ Params: { id: string } }>(
    '/api/lead-rows/:id/ficha-status',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const lead = await queryOne<{
        id: string; telefone: string; nome: string; empresa: string;
        venda_origem_id: string | null; espelho_origem_id: string | null; copia_ia_origem_id: string | null;
      }>(
        'SELECT id, telefone, nome, empresa, venda_origem_id, espelho_origem_id, copia_ia_origem_id FROM lead_rows WHERE id = $1',
        [req.params.id]
      );
      if (!lead) return reply.status(404).send({ message: 'Lead não encontrada' });

      const base = [lead.id, lead.venda_origem_id, lead.espelho_origem_id, lead.copia_ia_origem_id].filter((v): v is string => !!v);
      const related = await query<{ id: string }>(
        `SELECT id FROM lead_rows
         WHERE id = ANY($1) OR venda_origem_id = ANY($1) OR espelho_origem_id = ANY($1) OR copia_ia_origem_id = ANY($1)`,
        [base]
      );

      // Vínculo feito à mão (ficha <-> lead) primeiro; depois o do contrato; depois o casamento por telefone/nome.
      let client = await queryOne<{ id: string; ficha_cadastro: unknown }>(
        'SELECT id, ficha_cadastro FROM clients WHERE crm_lead_id = ANY($1) LIMIT 1',
        [related.map((r) => r.id)]
      );
      if (!client) client = await queryOne<{ id: string; ficha_cadastro: unknown }>(
        `SELECT c.id, c.ficha_cadastro FROM contracts ct JOIN clients c ON c.id = ct.client_id
         WHERE ct.venda_lead_id = ANY($1) ORDER BY ct.created_at DESC LIMIT 1`,
        [related.map((r) => r.id)]
      );
      if (!client) {
        const matchId = await findMatchingClientId(lead.telefone, lead.nome, lead.empresa);
        if (matchId) {
          client = await queryOne<{ id: string; ficha_cadastro: unknown }>(
            'SELECT id, ficha_cadastro FROM clients WHERE id = $1',
            [matchId]
          );
        }
      }
      if (!client) return { status: 'nao_atrelada', clientId: null };
      return { status: client.ficha_cadastro ? 'preenchida' : 'pendente', clientId: client.id };
    }
  );

  // PUT /api/lead-rows/:id/ficha-cliente — liga (ou troca; clientId null desliga) a ficha de cadastro/cliente a esta venda. O
  // vínculo mora em clients.crm_lead_id (o mesmo da tela Boas-vindas) apontando pro lead ORIGINAL; um lead tem uma ficha só.
  app.put<{ Params: { id: string }; Body: { clientId?: string | null } }>(
    '/api/lead-rows/:id/ficha-cliente',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const u = req.user as { sub?: string; role?: string };
      if (!ehDoFinanceiro(u.sub, u.role)) return reply.status(403).send({ message: 'Só o administrador do Financeiro vincula a ficha.' });
      const lead = await queryOne<{ id: string; venda_origem_id: string | null }>('SELECT id, venda_origem_id FROM lead_rows WHERE id = $1', [req.params.id]);
      if (!lead) return reply.status(404).send({ message: 'Venda não encontrada' });
      const alvo = lead.venda_origem_id ?? lead.id;
      const clientId = req.body?.clientId ?? null;
      if (!clientId) {
        await query('UPDATE clients SET crm_lead_id = NULL WHERE crm_lead_id = ANY($1)', [[lead.id, alvo]]);
        return { clientId: null };
      }
      const cliente = await queryOne<{ id: string; tem_ficha: boolean }>('SELECT id, (ficha_cadastro IS NOT NULL) AS tem_ficha FROM clients WHERE id = $1', [clientId]);
      if (!cliente) return reply.status(404).send({ message: 'Cliente não encontrado' });
      await query('UPDATE clients SET crm_lead_id = NULL WHERE crm_lead_id = ANY($1) AND id <> $2', [[lead.id, alvo], clientId]);
      await query('UPDATE clients SET crm_lead_id = $1 WHERE id = $2', [alvo, clientId]);
      return { clientId, status: cliente.tem_ficha ? 'preenchida' : 'pendente' };
    }
  );

  // GET /api/lead-rows/:id/support-view — card de leitura de UMA lead específica (dados + as
  // Atualizações), SEM checar restrictedBoardFilter de propósito: é o que deixa o Suporte ver o
  // histórico do SDR com o cliente (aba Pipeline > "Lead do CRM", ver LeadLinkPanel) mesmo sem
  // nenhum acesso ao Comercial como um todo. Não é uma brecha de busca livre — só devolve dado de
  // um ID que a pessoa já tem em mãos por um vínculo que o próprio app já validou
  // (contracts.venda_lead_id ou a sugestão automática por telefone/nome), nunca uma listagem.
  app.get<{ Params: { id: string } }>(
    '/api/lead-rows/:id/support-view',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const lead = await queryOne(
        `SELECT id, nome, empresa, telefone, tipo, dia_contato, status, sdr, dor_cliente,
                numero_atendentes, valor_mrr, valor_implementacao, created_at
         FROM lead_rows WHERE id = $1`,
        [req.params.id]
      );
      if (!lead) return reply.status(404).send({ message: 'Lead não encontrada' });
      // O vínculo do cliente costuma ser a linha da aba Vendas (ou a cópia do closer), e as Atualizações moram no card
      // ORIGINAL do CRM (Arthur / IA Luiza), uma ou duas ligações pra trás: venda -> card que virou Vendido (às vezes o
      // do closer) -> original, mais as outras origens do card do closer. Sem isso o Suporte via "Nenhuma atualização".
      const ids = await idsDoHistoricoDaLead(req.params.id);
      const notes = await query(
        'SELECT id, author_name, content, attachments, created_at FROM lead_notes WHERE lead_row_id = ANY($1) ORDER BY created_at DESC',
        [ids]
      );
      return { lead, notes };
    }
  );

  // GET /api/lead-boards
  app.get('/api/lead-boards', { onRequest: [app.authenticate] }, async (req) => {
    const { sub, role } = req.user as { sub: string; role: string };
    const allowed = await restrictedBoardFilter(sub, role);
    if (allowed !== null) {
      if (!allowed.length) return [];
      return query('SELECT * FROM lead_boards WHERE id = ANY($1) ORDER BY position, created_at', [allowed]);
    }
    return query('SELECT * FROM lead_boards ORDER BY position, created_at');
  });

  // POST /api/lead-boards
  app.post<{ Body: Record<string, unknown> }>(
    '/api/lead-boards',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const { sub, role } = req.user as { sub: string; role: string };
      const b = req.body;
      const id = (b.id as string) || uuidv4();
      const page = (b.page as string) || 'novos_leads';
      // Criar quadro (coluna) é só do admin — o usuário trabalha nos quadros que já existem no CRM dele.
      if (role !== 'admin') return reply.status(403).send({ message: 'Só um admin pode criar quadro' });
      const abasPermitidas = await allowedPageIds(sub, role);
      if (abasPermitidas !== null && !abasPermitidas.includes(page)) {
        return reply.status(403).send({ message: 'Acesso negado' });
      }
      let position = b.position as number | undefined;
      if (position === undefined) {
        const [row] = await query<{ max: number | null }>(
          'SELECT MAX(position) as max FROM lead_boards WHERE page = $1',
          [page]
        );
        position = (row?.max ?? -1) + 1;
      }
      const [board] = await query(
        `INSERT INTO lead_boards (id, name, color, page, position) VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [id, b.name, b.color ?? '#4F8EF7', page, position]
      );
      return reply.status(201).send(board);
    }
  );

  // PATCH /api/lead-boards/:id
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/lead-boards/:id',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const { sub, role } = req.user as { sub: string; role: string };
      const allowed = await restrictedBoardFilter(sub, role);
      if (allowed !== null && !allowed.includes(req.params.id)) {
        return reply.status(403).send({ message: 'Acesso negado' });
      }

      const patch = req.body;
      const sets: string[] = [];
      const params: unknown[] = [];
      let i = 1;
      for (const [key, val] of Object.entries(patch)) {
        if (!ehNomeDeColuna(key)) continue;
        sets.push(`${key} = $${i++}`);
        params.push(val);
      }
      if (!sets.length) return reply.status(400).send({ message: 'Nada para atualizar' });
      params.push(req.params.id);
      const [board] = await query(
        `UPDATE lead_boards SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`,
        params
      );
      if (!board) return reply.status(404).send({ message: 'Quadro não encontrado' });
      return board;
    }
  );

  // POST /api/lead-boards/:id/set-vendas — admin only. Elege o quadro que recebe as oportunidades
  // quando um lead vira "Vendido". Só um no sistema inteiro (índice único), então tira a marca dos
  // outros antes — sem isso o UPDATE quebraria no índice em vez de trocar o quadro escolhido.
  app.post<{ Params: { id: string } }>(
    '/api/lead-boards/:id/set-vendas',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const { role } = req.user as { role: string };
      if (role !== 'admin') return reply.status(403).send({ message: 'Acesso negado' });
      await query('UPDATE lead_boards SET is_vendas = false WHERE is_vendas');
      const [board] = await query(
        'UPDATE lead_boards SET is_vendas = true WHERE id = $1 RETURNING *',
        [req.params.id]
      );
      if (!board) return reply.status(404).send({ message: 'Quadro não encontrado' });
      return board;
    }
  );

  // DELETE /api/lead-boards/:id
  app.delete<{ Params: { id: string } }>(
    '/api/lead-boards/:id',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const { sub, role } = req.user as { sub: string; role: string };
      const allowed = await restrictedBoardFilter(sub, role);
      if (allowed !== null && !allowed.includes(req.params.id)) {
        return reply.status(403).send({ message: 'Acesso negado' });
      }
      await query('DELETE FROM lead_boards WHERE id = $1', [req.params.id]);
      return reply.status(204).send();
    }
  );

  // GET /api/lead-rows — ?trash=1 lista os excluídos (pra Lixeira), em vez dos ativos.
  app.get<{ Querystring: { trash?: string } }>('/api/lead-rows', { onRequest: [app.authenticate] }, async (req) => {
    const { sub, role } = req.user as { sub: string; role: string };
    const allowed = await restrictedBoardFilter(sub, role);
    const trash = req.query.trash === '1';
    const deletedCond = trash ? 'deleted_at IS NOT NULL' : 'deleted_at IS NULL';
    const orderBy = trash ? 'deleted_at DESC' : 'position, created_at';
    if (allowed !== null) {
      if (!allowed.length) return [];
      return query(
        `SELECT * FROM lead_rows WHERE board_id = ANY($1) AND ${deletedCond} ORDER BY ${orderBy}`,
        [allowed]
      );
    }
    return query(`SELECT * FROM lead_rows WHERE ${deletedCond} ORDER BY ${orderBy}`);
  });

  // POST /api/lead-rows
  // POST /api/lead-rows/simular-trafego — botão "Simular lead" de Novos Leads: cria um lead de teste
  // no quadro de entrada (como o webhook do Meta faria) e dispara a boas-vindas de verdade, pra
  // conferir o fluxo todo pelo painel. Espera o envio terminar pra devolver o resultado na hora.
  app.get(
    '/api/lead-rows/simular-trafego/templates',
    { onRequest: [app.authenticate] },
    async () => {
      try {
        return { templates: await listarTemplatesAprovados() };
      } catch (err) {
        // Sem lista o painel deixa digitar o nome do template — não é erro pro usuário.
        console.error('[lead-welcome] falha ao listar templates', err);
        return { templates: [] };
      }
    }
  );

  app.post<{ Body: { nome?: string; telefone?: string; template?: string; language?: string; params?: string[] } }>(
    '/api/lead-rows/simular-trafego',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const { sub, role, name } = req.user as { sub: string; role: string; name?: string };
      const nome = (req.body?.nome ?? '').trim();
      const telefone = (req.body?.telefone ?? '').trim();
      if (!nome || !telefone) return reply.status(400).send({ message: 'Informe nome e telefone.' });
      const params = Array.isArray(req.body?.params) ? req.body.params.map((x) => String(x ?? '').trim()) : undefined;
      if (params?.some((x) => !x)) return reply.status(400).send({ message: 'Preencha todas as variáveis do template.' });

      const board = await queryOne<{ id: string }>(
        `SELECT lb.id FROM lead_boards lb JOIN lead_pages lp ON lp.id = lb.page
         WHERE lb.page = 'novos_leads' AND lp.archived_at IS NULL ORDER BY lb.position ASC LIMIT 1`
      );
      if (!board) return reply.status(500).send({ message: 'Quadro de Novos Leads não encontrado.' });
      const allowed = await restrictedBoardFilter(sub, role);
      if (allowed !== null && !allowed.includes(board.id)) {
        return reply.status(403).send({ message: 'Acesso negado' });
      }

      const [{ max }] = await query<{ max: number | null }>(
        'SELECT MAX(position) as max FROM lead_rows WHERE board_id = $1',
        [board.id]
      );
      const [lead] = await query<{ id: string }>(
        `INSERT INTO lead_rows (board_id, nome, telefone, position, origem_campanha)
         VALUES ($1,$2,$3,$4,$5) RETURNING id`,
        [board.id, nome, telefone, (max ?? -1) + 1, 'Simulação (teste)']
      );
      await query(
        `INSERT INTO lead_events (lead_row_id, type, from_value, to_value, actor_name) VALUES ($1,$2,$3,$4,$5)`,
        [lead.id, 'created', null, null, name || 'Simulação']
      );

      await enviarBoasVindasLead(lead.id, { template: req.body?.template, language: req.body?.language, params });
      const res = await queryOne<{ boas_vindas_enviada_em: string | null; boas_vindas_erro: string | null }>(
        'SELECT boas_vindas_enviada_em, boas_vindas_erro FROM lead_rows WHERE id = $1',
        [lead.id]
      );
      return reply.status(201).send({
        id: lead.id,
        enviada: !!res?.boas_vindas_enviada_em,
        erro: res?.boas_vindas_erro ?? (res?.boas_vindas_enviada_em ? null : 'Envio desligado: faltam LEAD_WELCOME_NX_API_ID/TOKEN no servidor.'),
      });
    }
  );

  app.post<{ Body: Record<string, unknown> }>(
    '/api/lead-rows',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const { sub, role } = req.user as { sub: string; role: string };
      const b = req.body;
      if (!b.board_id) return reply.status(400).send({ message: 'board_id é obrigatório' });

      const allowed = await restrictedBoardFilter(sub, role);
      if (allowed !== null && !allowed.includes(b.board_id as string)) {
        return reply.status(403).send({ message: 'Acesso negado' });
      }

      // Mesma trava do PATCH: nunca cria lead direto num quadro de página arquivada (ex.: um front
      // com a lista de quadros em cache desatualizado, de antes da página ter sido arquivada).
      const targetBoard = await queryOne<{ page_archived: string | null; is_vendas: boolean }>(
        `SELECT lp.archived_at as page_archived, lb.is_vendas FROM lead_boards lb
         JOIN lead_pages lp ON lp.id = lb.page WHERE lb.id = $1`,
        [b.board_id]
      );
      if (targetBoard?.page_archived) {
        return reply.status(400).send({ message: 'Não é possível criar o lead num quadro de uma página arquivada.' });
      }

      const id = (b.id as string) || uuidv4();
      let position = b.position as number | undefined;
      if (position === undefined) {
        const [row] = await query<{ max: number | null }>(
          'SELECT MAX(position) as max FROM lead_rows WHERE board_id = $1',
          [b.board_id]
        );
        position = (row?.max ?? -1) + 1;
      }
      // Quem criou entra no histórico de coluna (lead_board_history) via trigger — ver db.ts.
      const [leadRow] = await queryAsActor(
        await getActorName(sub),
        `INSERT INTO lead_rows (
          id, board_id, nome, tipo, empresa, telefone, dia_contato, ligacao, status,
          agendamento, retornar, responsavel, sdr, numero,
          dor_cliente, numero_atendentes, valor_mrr, valor_implementacao, position, created_at,
          fechamento, venda_origem_id, mrr_pendente, impl_pendente, observacoes, veio_do_funil, categoria
        ) VALUES (
          $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19, COALESCE($20::timestamptz, NOW()),
          $21,$22,$23,$24,$25,$26,$27
        ) RETURNING *`,
        [
          id, b.board_id, b.nome ?? '', b.tipo ?? '', b.empresa ?? '', b.telefone ?? '',
          b.dia_contato ?? '', b.ligacao ?? '', b.status ?? '',
          b.agendamento ?? '', b.retornar ?? '', b.responsavel ?? '', b.sdr ?? '', b.numero ?? '',
          b.dor_cliente ?? '', b.numero_atendentes ?? '', b.valor_mrr ?? '', b.valor_implementacao ?? '',
          position, b.created_at ?? null,
          b.fechamento ?? '', b.venda_origem_id ?? null, b.mrr_pendente ?? true, b.impl_pendente ?? true,
          b.observacoes ?? '', b.veio_do_funil ?? false, String(b.categoria ?? '').slice(0, 60),
        ]
      );
      // Criada sem SDR numa aba que é de um SDR: já sai marcada (a coluna SDR não aparece lá pra escolher).
      if (!(leadRow as { sdr?: string }).sdr) {
        const sdrDaAba = await preencherSdrDaAba(id).catch(() => null);
        if (sdrDaAba) (leadRow as { sdr?: string }).sdr = sdrDaAba;
      }
      void getActorName(sub).then((actorName) => logLeadEvent(id, 'created', null, null, actorName));
      // Venda avulsa registrada direto na aba Vendas (botão "Registrar venda") — mesma comissão em
      // branco que uma venda vinda do funil já ganha sozinha.
      if (targetBoard?.is_vendas) {
        const row = leadRow as { nome: string; sdr: string; fechamento: string; created_at: string };
        const month = (row.fechamento || row.created_at || '').slice(0, 7) || new Date().toISOString().slice(0, 7);
        void createCommissionStub(row.nome, row.sdr, month, id);
      }
      // Lead criada já dentro de "Reunião agendada" no CRM do Arthur também espelha pro closer (e avisa no grupo LEADS).
      void syncEspelhoReuniaoAgendada(id)
        .then(async () => avisarAgendamentoNoGrupo(id, await getActorName(sub)))
        .catch((err) => console.error('[aviso-agendamento] erro', err));
      void syncCopiaDaIa(id);
      return reply.status(201).send(leadRow);
    }
  );

  /**
   * POST /api/lead-rows/reorder — grava a ordem manual de um quadro inteiro de uma vez.
   *
   * Antes a tela reaproveitava os valores de `position` que já existiam, trocando-os de dono. Só
   * que posição repetida é a regra, não a exceção (um quadro com 1053 leads tinha 781 posições
   * distintas): com empate, a ordenação é arbitrária e arrastar não tinha efeito previsível —
   * a lead voltava pro lugar ou a lista inteira embaralhava.
   *
   * Aqui a lista chega na ordem final e os leads são renumerados 0, 1, 2… numa tacada só. Uma
   * requisição em vez de centenas, e sem empate pra desempatar errado depois.
   */
  app.post<{ Body: { boardId?: string; ids?: string[] } }>(
    '/api/lead-rows/reorder',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const { sub, role } = req.user as { sub: string; role: string };
      const boardId = req.body?.boardId;
      const ids = req.body?.ids;
      if (!boardId || !Array.isArray(ids) || !ids.length) {
        return reply.status(400).send({ message: 'boardId e ids são obrigatórios' });
      }
      const allowed = await restrictedBoardFilter(sub, role);
      if (allowed !== null && !allowed.includes(boardId)) {
        return reply.status(403).send({ message: 'Acesso negado' });
      }

      await query(
        `UPDATE lead_rows lr
         SET position = nova.pos, updated_at = NOW()
         FROM (
           SELECT id, (ordem - 1) AS pos
           FROM unnest($2::uuid[]) WITH ORDINALITY AS t(id, ordem)
         ) nova
         WHERE lr.id = nova.id AND lr.board_id = $1 AND lr.position IS DISTINCT FROM nova.pos`,
        [boardId, ids]
      );
      return reply.status(204).send();
    }
  );

  // PATCH /api/lead-rows/:id
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/lead-rows/:id',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const { sub, role } = req.user as { sub: string; role: string };
      const allowed = await restrictedBoardFilter(sub, role);
      if (allowed !== null) {
        const current = await queryOne<{ board_id: string }>(
          'SELECT board_id FROM lead_rows WHERE id = $1',
          [req.params.id]
        );
        const targetBoardId = (req.body.board_id as string | undefined) ?? current?.board_id;
        if (!current || !allowed.includes(current.board_id) || (targetBoardId && !allowed.includes(targetBoardId))) {
          return reply.status(403).send({ message: 'Acesso negado' });
        }
      }

      const patch = req.body;

      // Nunca deixa um lead ir pra um quadro de página ARQUIVADA — travado aqui no servidor (não só
      // escondendo a opção no front) porque uma página arquivada some da navegação normal e o lead
      // vira invisível pro SDR, mesmo com o dado intacto no banco. Vale pra qualquer caminho que
      // troque board_id (drag-and-drop, menu "Mover", mudança de status que arrasta o quadro junto).
      if (typeof patch.board_id === 'string') {
        const targetBoard = await queryOne<{ page_archived: string | null }>(
          `SELECT lp.archived_at as page_archived FROM lead_boards lb
           JOIN lead_pages lp ON lp.id = lb.page WHERE lb.id = $1`,
          [patch.board_id]
        );
        if (targetBoard?.page_archived) {
          return reply.status(400).send({ message: 'Não é possível mover o lead para um quadro de uma página arquivada.' });
        }
      }

      // Grupo e Status andam lado a lado: trocar o quadro (pelo select "Grupo" do modal, pelo menu
      // "Mover" ou arrastando o card) já acerta a etiqueta de Status junto — senão a lead fica
      // dizendo uma coisa no grupo e outra no status. Fica no servidor de propósito: vale pros três
      // caminhos de uma vez, e o resto da rota (linha do tempo, espelho do closer, venda ao cair em
      // "Vendido") enxerga a mudança como qualquer outra.
      // Quem já manda status junto no patch tem a palavra final — não sobrescreve.
      if (typeof patch.board_id === 'string' && !('status' in patch)) {
        const etiqueta = await statusDoQuadro(patch.board_id);
        if (etiqueta) patch.status = etiqueta;
      }
      // E o contrário: mudar só o Status leva a lead pro quadro dele na mesma aba, mesmo com o nome escrito diferente
      // ("Follow-up Propostas" → "FOLLOW UP PROPOSTAS (APÓS 3 TENTATIVAS)"). Status sem quadro (ex.: "Leads 3C") fica onde está.
      if (typeof patch.status === 'string' && patch.status.trim() && !('board_id' in patch)) {
        const atual = await queryOne<{ board_id: string; page: string }>(
          'SELECT r.board_id, lb.page FROM lead_rows r JOIN lead_boards lb ON lb.id = r.board_id WHERE r.id = $1 AND lb.is_vendas = false',
          [req.params.id]
        );
        const quadro = atual ? await quadroDoStatus(atual.page, patch.status) : null;
        if (atual && quadro && quadro !== atual.board_id) patch.board_id = quadro;
      }

      // Reunião agendada / Proposta enviada nos CRMs do Arthur e do Luis: sem data e horário, não muda.
      // O popup de resultado da reunião ("Não compareceu") move o card sem ficha aberta: lá a origem não é cobrada.
      const falta = await faltaDadoDoStatus(req.params.id, patch, req.headers['x-sem-regra-origem'] === '1');
      if (falta) return reply.status(400).send({ message: falta.mensagem, exigir: falta.campos });

      // Lead do CRM TUBARAO fica no CRM TUBARAO (pedido de 13/11): mudar de coluna lá dentro pode, ir pra outra aba não.
      if (typeof patch.board_id === 'string') {
        const sai = await queryOne<{ ok: boolean }>(
          `SELECT (ob.page = $3 AND nb.page <> $3) AS ok FROM lead_rows r JOIN lead_boards ob ON ob.id = r.board_id, lead_boards nb
           WHERE r.id = $1 AND nb.id = $2`,
          [req.params.id, patch.board_id, PAGINA_TUBARAO]
        );
        if (sai?.ok) return reply.status(400).send({ message: 'Lead do CRM TUBARAO fica no CRM TUBARAO: dá pra mudar de coluna lá dentro, não pra outro CRM.' });
      }

      // Lead que entra no CRM TUBARAO vindo de outra aba (pedido de 13/11). O SDR de verdade é o Arthur (ou a IA Luiza);
      // Ian, Mateus e Luis são sócios/closer e só às vezes agendam — aí trocam o SDR à mão no card. Então:
      //  - o Arthur moveu: SDR = Arthur;
      //  - outra pessoa moveu: o SDR que já está no card fica; card sem SDR fica com o Arthur;
      //  - lead da IA Luiza continua "IA Luiza"; patch que já traz o SDR (coluna SDR de Novos Leads) manda.
      if (typeof patch.board_id === 'string' && !('sdr' in patch)) {
        const mov = await queryOne<{ destino: string; origem: string; sdr: string }>(
          `SELECT nb.page AS destino, ob.page AS origem, COALESCE(r.sdr, '') AS sdr
           FROM lead_rows r JOIN lead_boards ob ON ob.id = r.board_id, lead_boards nb
           WHERE r.id = $1 AND nb.id = $2`,
          [req.params.id, patch.board_id]
        );
        if (mov && mov.destino === PAGINA_TUBARAO && mov.origem !== PAGINA_TUBARAO && !/luiza/i.test(mov.sdr)) {
          const sdr = await sdrDoTubarao(sub, mov.sdr);
          if (sdr && sdr !== mov.sdr) patch.sdr = sdr;
        }
      }

      const sets: string[] = [];
      const params: unknown[] = [];
      let i = 1;
      for (const [key, val] of Object.entries(patch)) {
        if (!ehNomeDeColuna(key)) continue;
        sets.push(`${key} = $${i++}`);
        params.push(val);
      }
      if (!sets.length) return reply.status(400).send({ message: 'Nada para atualizar' });

      // Snapshot "antes" só dos campos rastreados na linha do tempo — pra saber o que
      // realmente mudou depois do UPDATE (nada disso roda se não tiver campo rastreado no patch).
      // Os demais campos (agendamento, valores, origem, nome…) também entram, com "de → para" (lib/linhaDoTempo.ts).
      const trackedKeys = Object.keys(patch).filter((k) => k in TRACKED_FIELDS || k === 'board_id' || ehCampoDaLinhaDoTempo(k));
      const before = trackedKeys.length
        ? await queryOne<Record<string, unknown> & { status: string; dia_contato: string; sdr: string; retornado: boolean; board_id: string }>(
            `SELECT status, dia_contato, sdr, retornado, board_id, ${CAMPOS_DA_LINHA_DO_TEMPO.join(', ')} FROM lead_rows WHERE id = $1`,
            [req.params.id]
          )
        : null;

      params.push(req.params.id);
      // Troca de coluna grava o histórico (lead_board_history) por trigger; o "quem moveu" vai pela
      // sessão. Sem board_id no patch não precisa da transação extra.
      const [leadRow] = 'board_id' in patch
        ? await queryAsActor(await getActorName(sub), `UPDATE lead_rows SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`, params)
        : await query(`UPDATE lead_rows SET ${sets.join(', ')} WHERE id = $${i} RETURNING *`, params);
      if (!leadRow) return reply.status(404).send({ message: 'Linha não encontrada' });

      // Lead sem SDR numa aba que é de um SDR (chegou pelo Meta, foi movida de "Novos Leads"…): qualquer
      // edição já marca o SDR da aba, em vez de esperar o servidor reiniciar.
      if (!(leadRow as { sdr?: string }).sdr) {
        const sdrDaAba = await preencherSdrDaAba(req.params.id).catch(() => null);
        if (sdrDaAba) (leadRow as { sdr?: string }).sdr = sdrDaAba;
      }

      // Agendamento vai sozinho pra agenda (Google) — MENOS nos CRMs dos SDRs (Arthur, Luis/Closer, IA Luiza, Tubarão):
      // ali o SDR manda o link pro lead e põe na agenda à mão (o popup do agendamento lembra disso).
      if ('agendamento' in patch) {
        const aba = await queryOne<{ id: string; name: string }>(
          'SELECT lp.id, lp.name FROM lead_boards lb JOIN lead_pages lp ON lp.id = lb.page WHERE lb.id = $1',
          [(leadRow as { board_id: string }).board_id]
        );
        const agendaManual = ehAbaDeSdr(aba);
        if (!agendaManual) {
          void syncLeadAgendamentoCalendar(leadRow as unknown as LeadAgendamentoRow).catch((err) =>
            console.error('[calendarSync] lead-rows (agendamento):', err),
          );
        }
      }

      // Corrigir o MRR/Implementação numa venda sincronizada (ex.: desconto fechado depois)
      // atualiza o valor "oficial" no lead de origem também — só nesse sentido (Vendas -> CRM),
      // nunca o contrário, senão editar o lead depois apagaria a correção feita na venda.
      const vendaOrigemId = (leadRow as { venda_origem_id?: string | null }).venda_origem_id;
      if (vendaOrigemId && ('valor_mrr' in patch || 'valor_implementacao' in patch || 'fidelidade' in patch)) {
        const valores: Record<string, unknown> = {};
        if ('valor_mrr' in patch) valores.valor_mrr = patch.valor_mrr;
        if ('valor_implementacao' in patch) valores.valor_implementacao = patch.valor_implementacao;
        if ('fidelidade' in patch) valores.fidelidade = patch.fidelidade;
        const campos = Object.keys(valores);
        const originSets = campos.map((k, idx) => `${k} = $${idx + 1}`);
        const originParams = [...campos.map((k) => valores[k]), vendaOrigemId];
        void query(`UPDATE lead_rows SET ${originSets.join(', ')} WHERE id = $${originParams.length}`, originParams)
          .catch((err) => console.error('[vendas] falha ao propagar valor pro lead de origem', vendaOrigemId, err));
        // O CRM do closer (cópia do espelho) acompanha o mesmo valor corrigido.
        void propagarEspelho(vendaOrigemId, null, valores, sub);
      }

      // Espelho CRM ARTHUR <-> CRM LUIS CLOSER: conteúdo e etiqueta de funil editados de um lado
      // refletem no outro...
      void propagarEspelho(
        req.params.id,
        (leadRow as { espelho_origem_id?: string | null }).espelho_origem_id ?? null,
        patch,
        sub,
        (leadRow as { copia_ia_origem_id?: string | null }).copia_ia_origem_id ?? null
      );
      // ...e chegar em "Reunião agendada" (pelo Status ou arrastando de quadro) cria a cópia.
      if ('status' in patch || 'board_id' in patch) {
        // Depois do espelho, avisa no grupo LEADS ("Agendou ✅"; uma vez por lead e horário).
        void syncEspelhoReuniaoAgendada(req.params.id)
          .then(async () => avisarAgendamentoNoGrupo(req.params.id, await getActorName(sub)))
          .catch((err) => console.error('[aviso-agendamento] erro', err));
      }
      // Foi a IA Luiza que agendou (SDR "IA Luiza"): a lead ganha a cópia no CRM IA LUIZA (ou perde, se desmarcar).
      if ('sdr' in patch || 'status' in patch || 'board_id' in patch) {
        void syncCopiaDaIa(req.params.id);
      }
      // Corrigir nome/empresa/telefone/SDR do lead atualiza a linha dele na aba Vendas também...
      // Demandas: etiqueta "Finalizado" leva o card pra coluna "Feito".
      if ('etiqueta' in patch) void getActorName(sub).then((actorName) => finalizadoVaiProFeito(req.params.id, actorName));
      void propagarVenda(req.params.id, patch);
      // ...e editar direto na aba Vendas (nome ou "Contrato assinado") atualiza a Comissão SDR.
      void propagarComissao(req.params.id, patch);
      // Mudou quem fechou a venda (ou o SDR dela): a comissão de fechamento acompanha.
      if ('closer' in patch || 'sdr' in patch) void sincronizarComissaoCloser(req.params.id);
      // ...e marcar "Assinado" na venda assina o CONTRATO daquela venda também — o caminho
      // contrário (contrato -> venda -> comissão) já existia; agora os dois lados andam juntos.
      if ('contrato_assinado' in patch) {
        void propagarAssinaturaDaVenda(req.params.id, patch.contrato_assinado === true);
      }

      if (before) {
        void (async () => {
          const actorName = await getActorName(sub);
          // Campos editados: vão pra Linha do tempo da ORIGINAL (a que a ficha mostra, inclusive na cópia do closer).
          const camposMudados = trackedKeys.filter(ehCampoDaLinhaDoTempo);
          if (camposMudados.length) {
            const original = await idCanonicoDasNotas(req.params.id);
            for (const k of camposMudados) await registrarMudancaDeCampo(original, k, before[k], patch[k], actorName);
          }
          for (const key of trackedKeys) {
            if (ehCampoDaLinhaDoTempo(key)) continue;
            if (key === 'board_id') {
              const fromId = before.board_id;
              const toId = patch.board_id as string;
              if (fromId === toId) continue;
              const [fromBoard, toBoard] = await Promise.all([
                queryOne<{ name: string }>('SELECT name FROM lead_boards WHERE id = $1', [fromId]),
                queryOne<{ name: string }>('SELECT name FROM lead_boards WHERE id = $1', [toId]),
              ]);
              await logLeadEvent(req.params.id, 'board', fromBoard?.name ?? null, toBoard?.name ?? null, actorName);
              continue;
            }
            const type = TRACKED_FIELDS[key];
            const fromVal = before[key as 'status' | 'dia_contato' | 'sdr' | 'retornado'];
            const toVal = patch[key];
            if (String(fromVal ?? '') === String(toVal ?? '')) continue;
            // Marcar/desmarcar "Vendido" reflete na aba Vendas — mesmo lugar onde a linha do
            // tempo já detecta a troca de status, pra não varrer o status em dois pontos.
            // Numa cópia do espelho isso não roda (syncVendaFromStatus ignora cópia): a venda sai
            // pela lead original, chamada de dentro do propagarEspelho.
            if (key === 'status') {
              await syncVendaFromStatus(req.params.id, String(fromVal ?? ''), String(toVal ?? ''));
            }
            await logLeadEvent(
              req.params.id,
              type,
              fromVal === null || fromVal === undefined ? null : String(fromVal),
              toVal === null || toVal === undefined ? null : String(toVal),
              actorName
            );
          }
        })().catch((err) => console.error('[lead-rows] falha ao gravar a linha do tempo', req.params.id, err));
      }

      return leadRow;
    }
  );

  // DELETE /api/lead-rows/:id — soft delete (marca deleted_at, não apaga de verdade) pra dar
  // pra restaurar depois pela Lixeira. `reason` é opcional (só a aba Vendas pede motivo hoje).
  app.delete<{ Params: { id: string }; Body: { reason?: string } | undefined }>(
    '/api/lead-rows/:id',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const { sub, role } = req.user as { sub: string; role: string };
      const allowed = await restrictedBoardFilter(sub, role);
      if (allowed !== null) {
        const current = await queryOne<{ board_id: string }>(
          'SELECT board_id FROM lead_rows WHERE id = $1',
          [req.params.id]
        );
        if (!current || !allowed.includes(current.board_id)) {
          return reply.status(403).send({ message: 'Acesso negado' });
        }
      }
      const reason = req.body?.reason?.trim() || null;
      void (async () => {
        const original = await idCanonicoDasNotas(req.params.id);
        await logLeadEvent(original, 'excluido', null, reason, await getActorName(sub));
      })().catch((err) => console.error('[linha do tempo] exclusão', req.params.id, err));
      // A cópia do espelho (CRM do closer) vai junto: ela é derivada da lead original e, sem isso,
      // excluir no CRM do Arthur deixava um fantasma no CRM do Luis — com as Atualizações apontando
      // pra uma lead que não existe mais. No sentido contrário nada acontece: excluir a cópia tira
      // só ela, a lead do Arthur continua.
      // Card do closer que tem outra origem (espelho_origens_extras) fica: só esta origem sai dele.
      await query(
        `UPDATE lead_rows SET deleted_at = NOW(), delete_reason = $2
         WHERE id = $1 OR (((espelho_origem_id = $1 AND cardinality(espelho_origens_extras) = 0) OR copia_ia_origem_id = $1)
           AND NOT ${sqlCardCongelado('lead_rows')})`,
        [req.params.id, reason]
      );
      await query(
        `UPDATE lead_rows SET espelho_origens_extras = array_remove(espelho_origens_extras, $1::uuid)
         WHERE $1::uuid = ANY(espelho_origens_extras)`,
        [req.params.id]
      );
      return reply.status(204).send();
    }
  );

  // POST /api/lead-rows/:id/restore — tira da Lixeira, volta a aparecer normal no quadro.
  app.post<{ Params: { id: string } }>(
    '/api/lead-rows/:id/restore',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const { sub, role } = req.user as { sub: string; role: string };
      const allowed = await restrictedBoardFilter(sub, role);
      if (allowed !== null) {
        const current = await queryOne<{ board_id: string }>(
          'SELECT board_id FROM lead_rows WHERE id = $1',
          [req.params.id]
        );
        if (!current || !allowed.includes(current.board_id)) {
          return reply.status(403).send({ message: 'Acesso negado' });
        }
      }
      // Restaurar a original traz a cópia do closer de volta junto (foram excluídas juntas) — mas
      // quem volta pra tela é sempre a linha pedida, não a cópia que veio de carona.
      const restauradas = await query<{ id: string }>(
        `UPDATE lead_rows SET deleted_at = NULL
         WHERE id = $1 OR ((espelho_origem_id = $1 OR copia_ia_origem_id = $1) AND NOT ${sqlCardCongelado('lead_rows')})
         RETURNING *`,
        [req.params.id]
      );
      const row = restauradas.find((r) => r.id === req.params.id);
      if (!row) return reply.status(404).send({ message: 'Linha não encontrada' });
      void (async () => {
        const original = await idCanonicoDasNotas(req.params.id);
        await logLeadEvent(original, 'restaurado', null, null, await getActorName(sub));
      })().catch((err) => console.error('[linha do tempo] restauração', req.params.id, err));
      return row;
    }
  );

  // GET /api/lead-events?page=xxx&from=iso&to=iso — log de tudo que aconteceu numa aba (todos os
  // SDRs/leads dela), pro botão "Log" ao lado de Filtro. from/to são timestamps ISO já calculados
  // no fuso do navegador (evita ambiguidade de "hoje"/"ontem" por fuso do servidor). Mesmas 500
  // mais recentes DENTRO do período, sem paginação — o filtro de data entra na query, não só no
  // front, senão um dia muito movimentado empurra dias mais antigos pra fora do LIMIT antes mesmo
  // de filtrar.
  app.get<{ Querystring: { lead_row_id?: string; page?: string; from?: string; to?: string } }>(
    '/api/lead-events',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const { sub, role } = req.user as { sub: string; role: string };
      const allowed = await restrictedBoardFilter(sub, role);

      if (req.query.page) {
        const boardRows = await query<{ id: string }>('SELECT id FROM lead_boards WHERE page = $1', [req.query.page]);
        let boardIds = boardRows.map((r) => r.id);
        if (allowed !== null) boardIds = boardIds.filter((id) => allowed.includes(id));
        if (!boardIds.length) return [];
        const dateFilter = req.query.from && req.query.to ? 'AND le.created_at >= $2 AND le.created_at < $3' : '';
        const params: unknown[] = [boardIds];
        if (req.query.from && req.query.to) params.push(req.query.from, req.query.to);
        return query(
          `SELECT le.*, lr.nome AS lead_nome, lr.sdr AS lead_sdr
           FROM lead_events le
           JOIN lead_rows lr ON lr.id = le.lead_row_id
           WHERE lr.board_id = ANY($1) ${dateFilter}
           ORDER BY le.created_at DESC
           LIMIT 500`,
          params
        );
      }

      if (!req.query.lead_row_id) return reply.status(400).send({ message: 'lead_row_id ou page é obrigatório' });
      // A ficha da cópia mostra a Linha do tempo da original: quem só enxerga a cópia também lê.
      if (allowed !== null && !(await podeLerHistorico(allowed, req.query.lead_row_id))) {
        return reply.status(403).send({ message: 'Acesso negado' });
      }
      return query(
        'SELECT * FROM lead_events WHERE lead_row_id = $1 ORDER BY created_at DESC',
        [req.query.lead_row_id]
      );
    }
  );

  // GET /api/lead-activity — quando cada lead teve o "Dia de contato" alterado pela última vez
  // (ou a data de criação, se nunca mudou) — usado pra sinalizar quem está parado há mais de
  // 24h sem o SDR mexer (painel do dia, cartão "Status não atualizado").
  app.get('/api/lead-activity', { onRequest: [app.authenticate] }, async (req) => {
    const { sub, role } = req.user as { sub: string; role: string };
    const allowed = await restrictedBoardFilter(sub, role);
    if (allowed !== null && !allowed.length) return [];

    const boardFilter = allowed !== null ? 'WHERE lr.board_id = ANY($1)' : '';
    const params: unknown[] = allowed !== null ? [allowed] : [];

    // ultima_atividade: o último movimento da lead (Linha do tempo ou Atualização), contando o card e a original
    // da família (cópia do closer/IA grava a Linha do tempo e as Atualizações na original). Usado no closer pra
    // "Propostas paradas".
    return query(
      `SELECT lr.id, lr.board_id,
        COALESCE(
          (SELECT le.created_at FROM lead_events le
           WHERE le.lead_row_id = lr.id AND le.type = 'dia_contato'
           ORDER BY le.created_at DESC LIMIT 1),
          lr.created_at
        ) AS dia_contato_updated_at,
        GREATEST(
          lr.created_at,
          (SELECT MAX(le.created_at) FROM lead_events le
           WHERE le.lead_row_id IN (lr.id, COALESCE(lr.espelho_origem_id, lr.copia_ia_origem_id, lr.id))),
          (SELECT MAX(n.created_at) FROM lead_notes n
           WHERE n.lead_row_id IN (lr.id, COALESCE(lr.espelho_origem_id, lr.copia_ia_origem_id, lr.id))
              OR n.lead_row_id = ANY(lr.espelho_origens_extras))
        ) AS ultima_atividade
       FROM lead_rows lr
       ${boardFilter}`,
      params
    );
  });

  // GET /api/lead-milestones — status "que conta" de cada lead (Reunião agendada / Reunião
  // não comparecida / Vendido), pro Dashboard de SDR. "milestone" é sempre o STATUS ATUAL do
  // lead (só isso — se não for um dos três, não tem milestone) — NÃO o "último evento desse tipo
  // na história". Um lead marcado Vendido e depois mudado pra outro status (ex.: "Disparo em
  // massa") tem que SAIR da contagem de vendas: contar pelo último evento do tipo, ignorando
  // mudanças posteriores pra status não-milestone, inflava vendas/no-show com gente que já foi
  // corrigido/mudado de status depois.
  // "ever_agendada" (denominador do funil) exige um CAMINHO VÁLIDO: o status ATUAL tem que ser
  // Reunião agendada, Reunião não comparecida, Proposta Enviada, Follow-up Propostas ou Vendido —
  // ou seja, ou está agendado agora, ou seguiu o funil esperado dali em diante. NÃO basta ter tido
  // um evento de "virou Reunião agendada" em algum momento da história: se o SDR errou (marcou
  // Reunião agendada por engano e corrigiu pra outro status fora desse caminho, tipo "Disparo em
  // massa" ou de volta pra "Primeiro Contato"), isso não é um agendamento de verdade e não deve
  // contar — só o histórico de evento, sem olhar o status atual, deixava esse erro contando pra
  // sempre.
  // "milestone_at" é a data do evento de status mais recente do lead (se o status atual bate com
  // o milestone, foi essa mudança que colocou ele lá). "first_agendada_at" é a data do PRIMEIRO
  // "Reunião agendada" da história — fica fixa mesmo com reagendamento depois de um no-show.
  // EXCLUI quadros marcados is_vendas: quando um lead vira "Vendido", o app cria uma cópia dele
  // (oportunidade) no quadro de Vendas (ver comentário em POST/PATCH lead-rows) — sem excluir
  // esses quadros aqui, a mesma venda contava duas vezes (o lead original marcado Vendido E a
  // cópia da oportunidade), inflando "Vendas fechadas" nas métricas de SDR/Painel do Mês.
  app.get('/api/lead-milestones', { onRequest: [app.authenticate] }, async (req) => {
    const { sub, role } = req.user as { sub: string; role: string };
    const allowed = await restrictedBoardFilter(sub, role);
    if (allowed !== null && !allowed.length) return [];

    const boardFilter = allowed !== null ? 'AND lr.board_id = ANY($5)' : '';
    const params: unknown[] = [
      MILESTONE_STATUSES, REUNIAO_STATUSES, MILESTONE_AGENDADA, POS_REUNIAO_STATUSES,
    ];
    if (allowed !== null) params.push(allowed);

    // "ever_agendada" = o lead teve REUNIÃO MARCADA em algum momento: está hoje em "Reunião
    // agendada"/"Reunião não comparecida", ou passou por uma delas na história. Proposta enviada
    // direto do primeiro contato NÃO conta — é venda sem reunião, e deixar entrar inflava o
    // denominador do funil com quem nunca agendou nada.
    // E o lead SEGUE NO FUNIL: hoje está em Reunião agendada/não comparecida, seguiu pra proposta,
    // follow-up, venda, ou foi dado como Perdido depois da reunião. Quem teve a reunião marcada e
    // depois voltou pra Primeiro Contato ou foi pra Disparo em massa (marcação errada ou que não
    // aconteceu) não é agendamento de verdade — no mês do Arthur eram 13 dos 24 "agendados".
    const everAgendadaSql = `(
      (
        lr.status = ANY($2)
        OR EXISTS (
          SELECT 1 FROM lead_events le
          WHERE le.lead_row_id = COALESCE(lr.copia_ia_origem_id, lr.id) AND le.type = 'status' AND le.to_value = ANY($2)
        )
      )
      AND (lr.status = ANY($2) OR lr.status = ANY($4) OR lr.status = 'Perdidos')
    )`;
    // "ever_compareceu" = chegou a uma etapa que só existe depois da reunião (proposta, follow-up
    // de proposta, venda). Prova positiva de que a conversa aconteceu.
    const everCompareceuSql = `(
      lr.status = ANY($4)
      OR EXISTS (
        SELECT 1 FROM lead_events le
        WHERE le.lead_row_id = COALESCE(lr.copia_ia_origem_id, lr.id) AND le.type = 'status' AND le.to_value = ANY($4)
      )
    )`;

    // A cópia da IA (CRM IA LUIZA) não tem linha do tempo própria: usa a da lead original (COALESCE abaixo).
    return query(
      `SELECT lr.id, lr.board_id, lr.sdr,
        CASE WHEN lr.status = ANY($1) THEN lr.status END AS milestone,
        CASE WHEN lr.status = ANY($1) THEN
          COALESCE(
            (SELECT le.created_at FROM lead_events le
             WHERE le.lead_row_id = COALESCE(lr.copia_ia_origem_id, lr.id) AND le.type = 'status'
             ORDER BY le.created_at DESC LIMIT 1),
            lr.created_at
          )
        END AS milestone_at,
        ${everAgendadaSql} AS ever_agendada,
        ${everCompareceuSql} AS ever_compareceu,
        CASE WHEN ${everAgendadaSql} THEN
          COALESCE(
            (SELECT MIN(le.created_at) FROM lead_events le
             WHERE le.lead_row_id = COALESCE(lr.copia_ia_origem_id, lr.id) AND le.type = 'status' AND le.to_value = $3),
            lr.created_at
          )
        END AS first_agendada_at,
        -- Quem marcou a reunião: autor da PRIMEIRA mudança pra "Reunião agendada" na linha do tempo do lead.
        CASE WHEN ${everAgendadaSql} THEN
          (SELECT le.actor_name FROM lead_events le
           WHERE le.lead_row_id = COALESCE(lr.copia_ia_origem_id, lr.id) AND le.type = 'status' AND le.to_value = $3
           ORDER BY le.created_at ASC LIMIT 1)
        END AS first_agendada_by
       FROM lead_rows lr
       JOIN lead_boards lb ON lb.id = lr.board_id
       WHERE lb.is_vendas = false
       AND lr.espelho_origem_id IS NULL
       ${boardFilter}`,
      params
    );
  });

  // GET /api/closer-metrics?from=YYYY-MM-DD&to=YYYY-MM-DD — as métricas do CLOSER. É a MESMA conta do Arthur: as leads
  // do closer são as que o SDR agendou, então reunião agendada (teve reunião marcada e segue no funil), compareceu
  // (chegou em proposta/follow-up/venda) e no-show saem das mesmas regras e das mesmas leads — só que somadas
  // aqui, sem depender de quais quadros quem olha pode abrir. Só devolve contagens, nenhum dado de lead.
  app.get<{ Querystring: { from?: string; to?: string } }>(
    '/api/closer-metrics',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const eu = req.user as { sub: string; role?: string };
      if (!(await podeVerMetricasDoCloser(eu.sub, eu.role))) return reply.status(403).send({ message: 'Sem acesso' });
      const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from ?? '') ? req.query.from! : '1970-01-01';
      const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to ?? '') ? req.query.to! : '2999-12-31';
      const foiAgendada = `(
        (lr.status = ANY($1) OR EXISTS (
          SELECT 1 FROM lead_events le WHERE le.lead_row_id = lr.id AND le.type = 'status' AND le.to_value = ANY($1)
        ))
        AND (lr.status = ANY($1) OR lr.status = ANY($2) OR lr.status = 'Perdidos')
      )`;
      const compareceu = `(lr.status = ANY($2) OR EXISTS (
        SELECT 1 FROM lead_events le WHERE le.lead_row_id = lr.id AND le.type = 'status' AND le.to_value = ANY($2)
      ))`;
      const leads = await query<{ id: string; nome: string; status: string; agendada: boolean; compareceu: boolean; copia_id: string | null }>(
        `SELECT lr.id, lr.nome, lr.status,
           (SELECT c.id FROM lead_rows c WHERE c.espelho_origem_id = lr.id AND c.deleted_at IS NULL LIMIT 1) AS copia_id,
           ${foiAgendada} AS agendada,
           ${compareceu} AS compareceu
         FROM lead_rows lr
         JOIN lead_boards lb ON lb.id = lr.board_id
         WHERE lb.is_vendas = false AND lr.espelho_origem_id IS NULL AND lr.copia_ia_origem_id IS NULL AND lr.deleted_at IS NULL
           AND COALESCE(lr.sdr, '') <> ''
           AND (lr.created_at AT TIME ZONE 'America/Sao_Paulo')::date BETWEEN $3::date AND $4::date
         ORDER BY lr.nome`,
        [REUNIAO_STATUSES, POS_REUNIAO_STATUSES, from, to]
      );
      // Além das contagens, os nomes (e a etapa de hoje) de cada grupo — pra conferir passando o mouse.
      // `abrir_id`: a cópia do CRM do closer quando existe (é a que ele consegue abrir), senão a própria lead.
      const item = (l: { id: string; nome: string; status: string; copia_id: string | null }) => ({
        id: l.id, abrir_id: l.copia_id ?? l.id, nome: l.nome || 'Sem nome', status: l.status,
      });
      const agendadas = leads.filter((l) => l.agendada).map(item);
      const realizadas = leads.filter((l) => l.agendada && l.compareceu).map(item);
      const noShow = leads.filter((l) => l.status === 'Reunião não comparecida').map(item);
      const vendas = leads.filter((l) => l.status === MILESTONE_VENDIDO).map(item);
      return {
        agendadas: agendadas.length, compareceu: realizadas.length, no_show: noShow.length, vendas: vendas.length,
        lista: { agendadas, compareceu: realizadas, no_show: noShow, vendas },
      };
    }
  );

  // GET /api/dashboard-comercial/reunioes-do-closer?from&to — reuniões realizadas, no-shows e vendas do CRM do Luis no
  // período (ver lib/reunioesDoCloser.ts). Dashboard Comercial e Minhas métricas do CRM do Luis.
  app.get<{ Querystring: { from?: string; to?: string } }>(
    '/api/dashboard-comercial/reunioes-do-closer',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const eu = req.user as { sub: string; role?: string };
      if (!(await podeVerMetricasDoCloser(eu.sub, eu.role))) return reply.status(403).send({ message: 'Sem acesso' });
      const from = /^\d{4}-\d{2}-\d{2}$/.test(req.query.from ?? '') ? req.query.from! : '1970-01-01';
      const to = /^\d{4}-\d{2}-\d{2}$/.test(req.query.to ?? '') ? req.query.to! : '2999-12-31';
      return reunioesDoCloser(from, to);
    }
  );

  // GET /api/lead-notes?lead_row_id=xxx — bloco de anotações/atualizações do lead
  app.get<{ Querystring: { lead_row_id?: string } }>(
    '/api/lead-notes',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      if (!req.query.lead_row_id) return reply.status(400).send({ message: 'lead_row_id é obrigatório' });
      const { sub, role } = req.user as { sub: string; role: string };
      const allowed = await restrictedBoardFilter(sub, role);
      // O front pede pelo id da original; quem só enxerga a cópia (o closer) também lê.
      if (allowed !== null && !(await podeLerHistorico(allowed, req.query.lead_row_id))) {
        return reply.status(403).send({ message: 'Acesso negado' });
      }
      // Lead espelhada lê o histórico da original — os dois CRMs veem as mesmas Atualizações.
      const canonicalId = await idCanonicoDasNotas(req.query.lead_row_id as string);
      return query(
        'SELECT * FROM lead_notes WHERE lead_row_id = $1 ORDER BY created_at DESC',
        [canonicalId]
      );
    }
  );

  // POST /api/lead-notes
  app.post<{ Body: Record<string, unknown> }>(
    '/api/lead-notes',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const b = req.body;
      const hasAttachments = Array.isArray(b.attachments) && b.attachments.length > 0;
      // Conteúdo é opcional quando tem anexo — mandar só um print/arquivo sem texto é válido.
      if (!b.lead_row_id || (!b.content && !hasAttachments)) {
        return reply.status(400).send({ message: 'lead_row_id é obrigatório, e content ou attachments também' });
      }
      const { sub: authorId, role } = req.user as { sub: string; role: string };
      const allowed = await restrictedBoardFilter(authorId, role);
      if (allowed !== null) {
        const row = await queryOne<{ board_id: string }>(
          'SELECT board_id FROM lead_rows WHERE id = $1',
          [b.lead_row_id]
        );
        if (!row || !allowed.includes(row.board_id)) {
          return reply.status(403).send({ message: 'Acesso negado' });
        }
      }
      // Atualização escrita na cópia entra no histórico da lead original — um só pros dois CRMs.
      const canonicalId = await idCanonicoDasNotas(b.lead_row_id as string);
      const [note] = await query(
        `INSERT INTO lead_notes (lead_row_id, author_id, author_name, content, attachments, created_at)
         VALUES ($1,$2,$3,$4,$5, COALESCE($6::timestamptz, NOW())) RETURNING *`,
        [
          canonicalId, authorId ?? null, b.author_name ?? 'Alguém', b.content ?? '',
          JSON.stringify(b.attachments ?? []), b.created_at ?? null,
        ]
      );
      void sincronizarContagemNotas(canonicalId);
      return reply.status(201).send(note);
    }
  );

  // PATCH /api/lead-notes/:id — edita o texto de uma atualização
  app.patch<{ Params: { id: string }; Body: { content?: string } }>(
    '/api/lead-notes/:id',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const { sub, role } = req.user as { sub: string; role: string };
      const allowed = await restrictedBoardFilter(sub, role);
      if (allowed !== null) {
        const note = await queryOne<{ lead_row_id: string }>(
          'SELECT lead_row_id FROM lead_notes WHERE id = $1',
          [req.params.id]
        );
        const row = note && await queryOne<{ board_id: string }>(
          'SELECT board_id FROM lead_rows WHERE id = $1',
          [note.lead_row_id]
        );
        if (!row || !allowed.includes(row.board_id)) {
          return reply.status(403).send({ message: 'Acesso negado' });
        }
      }

      const content = req.body.content?.trim();
      if (!content) return reply.status(400).send({ message: 'content é obrigatório' });
      const [note] = await query(
        `UPDATE lead_notes SET content = $1 WHERE id = $2 RETURNING *`,
        [content, req.params.id]
      );
      if (!note) return reply.status(404).send({ message: 'Anotação não encontrada' });
      return note;
    }
  );

  // DELETE /api/lead-notes/:id
  app.delete<{ Params: { id: string } }>(
    '/api/lead-notes/:id',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const { sub, role } = req.user as { sub: string; role: string };
      const allowed = await restrictedBoardFilter(sub, role);
      if (allowed !== null) {
        const note = await queryOne<{ lead_row_id: string }>(
          'SELECT lead_row_id FROM lead_notes WHERE id = $1',
          [req.params.id]
        );
        const row = note && await queryOne<{ board_id: string }>(
          'SELECT board_id FROM lead_rows WHERE id = $1',
          [note.lead_row_id]
        );
        if (!row || !allowed.includes(row.board_id)) {
          return reply.status(403).send({ message: 'Acesso negado' });
        }
      }
      const noteRow = await queryOne<{ lead_row_id: string }>(
        'SELECT lead_row_id FROM lead_notes WHERE id = $1',
        [req.params.id]
      );
      await query('DELETE FROM lead_notes WHERE id = $1', [req.params.id]);
      if (noteRow) void sincronizarContagemNotas(noteRow.lead_row_id);
      return reply.status(204).send();
    }
  );
}
