import { paginaDoCloser } from '../lib/crmConsolidado.js';
import { query, queryOne } from '../db.js';
import { REUNIAO_STATUSES } from '../routes/leadBoards.js';
import {
  blocoLigacoes, blocoReunioes, blocoRetornos, montarResumoAgendamentos,
  type AgendamentoDoDia, type LigacoesDoDia, type RetornosDoDia,
} from '../lib/resumoAgendamentos.js';
import { ROTULO_ADIADO, ROTULO_RETORNOU, ROTULO_SEM_RESPOSTA } from '../lib/retornoProposta.js';
import { quemAgendouAviso } from '../lib/avisoAgendamento.js';
import { sendToGroupWith } from '../lib/supportGroup.js';
import { config3C, listarLigacoes, normalizarLigacao, type Ligacao } from '../lib/tresC.js';
import { agentesPorAba, ehDaPessoa } from '../routes/ligacoes3c.js';

/**
 * Resumo diário de agendamentos no grupo LEADS do WhatsApp (19h, America/Sao_Paulo): total de A.G, quem agendou e
 * por qual canal. Sai pela MESMA conexão que já avisa "Novo lead" no grupo (settings.leads_group: apiId, token,
 * groupId) — sem ela configurada, não envia nada. Um envio por dia (traffic_report_log), mesmo se o servidor
 * reiniciar dentro da janela.
 */

const TZ = 'America/Sao_Paulo';
const HORA = 19;
const JANELA_MIN = 9;
const KIND = 'leads_agendamentos';

function spAgora(): { dia: string; hora: number; minuto: number } {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
  }).formatToParts(new Date());
  const g = (t: string) => p.find((x) => x.type === t)?.value ?? '0';
  return { dia: `${g('year')}-${g('month')}-${g('day')}`, hora: Number(g('hour')) % 24, minuto: Number(g('minute')) };
}

/**
 * Os agendamentos do dia: os "Agendou ✅" que saíram no grupo nesse dia (agendamento_avisos), pra o total bater com o
 * que o grupo viu. Pega o que a conta antiga (1ª mudança de Status pra "Reunião agendada" na Linha do tempo) perdia: o
 * card que a IA Luiza já cria em Reunião agendada, a etiqueta escrita diferente em outra aba e o lead reagendado pra
 * outro horário (que avisa de novo). Quem agendou vem do próprio aviso; nos avisos de antes disso, da Linha do tempo da
 * lead achada pela chave do aviso (telefone ou id). O canal é o "Agendado por" do card.
 */
export async function agendamentosDoDia(dia: string): Promise<AgendamentoDoDia[]> {
  const rows = await query<{ quem: string | null; ator: string | null; sdr: string; canal: string }>(
    `SELECT a.quem, ev.actor_name AS ator, COALESCE(lr.sdr, '') AS sdr, COALESCE(lr.agendado_por, '') AS canal
     FROM agendamento_avisos a
     LEFT JOIN LATERAL (
       SELECT r.id, r.sdr, r.agendado_por FROM lead_rows r
       WHERE r.id = a.lead_row_id
          OR (a.lead_row_id IS NULL AND (r.id::text = a.chave
              OR (length(a.chave) = 8 AND right(regexp_replace(COALESCE(r.telefone, ''), '[^0-9]', '', 'g'), 8) = a.chave)))
       ORDER BY (r.id = a.lead_row_id) DESC NULLS LAST, (r.deleted_at IS NULL) DESC,
                (r.espelho_origem_id IS NULL AND r.copia_ia_origem_id IS NULL AND r.venda_origem_id IS NULL) DESC, r.updated_at DESC
       LIMIT 1
     ) lr ON true
     LEFT JOIN LATERAL (
       SELECT le.actor_name FROM lead_events le
       WHERE a.quem IS NULL AND le.lead_row_id = lr.id AND le.type IN ('status', 'board')
         AND translate(lower(COALESCE(le.to_value, '')), 'ãâá', 'aaa') LIKE '%reuniao%agendada%'
         AND le.created_at <= a.enviado_em + interval '1 minute'
       ORDER BY le.created_at DESC LIMIT 1
     ) ev ON true
     WHERE (a.enviado_em AT TIME ZONE '${TZ}')::date = $1::date
     ORDER BY a.enviado_em`,
    [dia]
  );
  return rows.map((r) => ({ autor: r.quem ?? quemAgendouAviso(r.ator ?? '', r.sdr), sdr: r.sdr, canal: r.canal }));
}

/**
 * Retornos de proposta do dia: o que o closer registrou no popup (evento "retorno" na Linha do
 * tempo) e o que venceu sem registro nenhum. O rótulo do evento é a fonte — é o mesmo texto que
 * contarHistorico já lê, então não inventamos um campo novo só pro relatório.
 */
export async function retornosDoDia(dia: string): Promise<RetornosDoDia> {
  const eventos = await query<{ rotulo: string }>(
    `SELECT le.to_value AS rotulo
     FROM lead_events le
     WHERE le.type = 'retorno'
       AND (le.created_at AT TIME ZONE '${TZ}')::date = $1::date`,
    [dia]
  );
  let retornou = 0, semResposta = 0, adiado = 0;
  for (const e of eventos) {
    const r = e.rotulo ?? '';
    if (r.startsWith(ROTULO_RETORNOU)) retornou++;
    else if (r.startsWith(ROTULO_SEM_RESPOSTA)) semResposta++;
    else if (r.startsWith(ROTULO_ADIADO)) adiado++;
    // "Em reunião" é adiamento técnico de 1h, não é desfecho — fica de fora da conta.
  }

  // Venceu HOJE e continua sem registro. De propósito só o dia do relatório: arrastar o atrasado
  // de semanas atrás repetiria os mesmos nomes todo dia até o grupo parar de ler. O acúmulo
  // antigo continua cobrado onde é o lugar dele — o popup do closer, que não deixa passar.
  const faltou = await query<{ nome: string }>(
    `SELECT COALESCE(NULLIF(r.empresa, ''), NULLIF(r.nome, ''), 'Sem nome') AS nome
     FROM lead_rows r
     JOIN lead_boards lb ON lb.id = r.board_id
     JOIN lead_pages lp ON lp.id = lb.page
     WHERE lp.id = $1 AND r.deleted_at IS NULL AND lp.archived_at IS NULL
       AND NOT COALESCE(r.retornado, false)
       AND r.retornar ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}'
       AND left(r.retornar, 10) = $2
     ORDER BY r.retornar`,
    [await paginaDoCloser(), dia]
  );
  return { retornou, semResposta, adiado, faltou: faltou.map((f) => f.nome) };
}

/**
 * As reuniões MARCADAS pro dia e no que deram.
 *
 * Parte do "Agendamento" do card (a reunião daquele dia), não da data em que alguém mexeu no
 * status — senão um no-show de ontem registrado hoje entraria no relatório de hoje.
 *
 * O desfecho vem do status atual: continua "Reunião agendada" = ainda não resolveram; virou
 * "Reunião não comparecida" = no-show; qualquer outro status = a reunião aconteceu e o lead
 * andou (Proposta Enviada, Vendido, Perdidos, e também os status próprios de cada quadro).
 * Ler assim, por exclusão, evita depender do popup de resultado — que o time usa pouco: no dia
 * 27 o popup registrou 1 no-show enquanto o status mostrava 3.
 */
export async function reunioesDoDia(dia: string): Promise<{ compareceu: string[]; noShow: string[]; pendentes: number }> {
  const rows = await query<{ nome: string; status: string }>(
    `SELECT COALESCE(NULLIF(lr.empresa, ''), NULLIF(lr.nome, ''), 'Sem nome') AS nome, lr.status
     FROM lead_rows lr
     JOIN lead_boards lb ON lb.id = lr.board_id
     WHERE lb.is_vendas = false AND lr.deleted_at IS NULL
       AND lr.espelho_origem_id IS NULL AND lr.copia_ia_origem_id IS NULL AND lr.venda_origem_id IS NULL
       AND left(lr.agendamento, 10) = $1
     ORDER BY lr.agendamento`,
    [dia]
  );
  const compareceu: string[] = [];
  const noShow: string[] = [];
  let pendentes = 0;
  for (const r of rows) {
    if (r.status === REUNIAO_STATUSES[1]) noShow.push(r.nome);
    else if (r.status === REUNIAO_STATUSES[0]) pendentes++;
    else compareceu.push(r.nome);
  }
  return { compareceu, noShow, pendentes };
}

/**
 * Ligações do dia da 3C Plus, do Luís (as mesmas do botão "Ligações" no CRM do closer: THREEC_AGENTES troca o nome do
 * agente na 3C). null = 3C não configurada ou fora do ar — o resumo sai sem o bloco em vez de não sair.
 */
export async function ligacoesDoDia(dia: string): Promise<LigacoesDoDia | null> {
  const cfg = config3C();
  if (!cfg) return null;
  try {
    const { itens } = await listarLigacoes(cfg, dia, dia);
    const lista = itens.map(normalizarLigacao).filter((l): l is Ligacao => !!l);
    const luis = agentesPorAba().get(await paginaDoCloser()) || agentesPorAba().get('crm-luis-closer') || 'Luis';
    return { luis: lista.filter((l) => ehDaPessoa(l.agente, luis)).length };
  } catch (err) {
    console.error('[leads-report] ligações da 3C indisponíveis:', err instanceof Error ? err.message : err);
    return null;
  }
}

export async function montarResumoDoDia(dia: string): Promise<string> {
  const [agendamentos, retornos, reunioes, ligacoes] = await Promise.all([
    agendamentosDoDia(dia), retornosDoDia(dia), reunioesDoDia(dia), ligacoesDoDia(dia),
  ]);
  return [
    montarResumoAgendamentos(dia, agendamentos),
    ...(ligacoes ? blocoLigacoes(ligacoes) : []),
    ...blocoReunioes(reunioes),
    ...blocoRetornos(retornos),
  ].join('\n');
}

async function conexaoDoGrupo() {
  const row = await queryOne<{ leads_group: Record<string, unknown> | null }>('SELECT leads_group FROM settings WHERE id = true');
  const g = (row?.leads_group ?? {}) as Record<string, unknown>;
  const conexao = { apiId: String(g.apiId ?? ''), token: String(g.token ?? ''), baseUrl: String(g.baseUrl ?? '') };
  const grupo = String(g.groupId ?? '');
  return conexao.apiId && conexao.token && grupo ? { conexao, grupo } : null;
}

/**
 * Envio na mão (botão de admin no painel de Ligações): manda o resumo do dia AGORA, fora do horário. Não mexe no
 * traffic_report_log, então o envio automático das 19h continua igual.
 */
export async function enviarResumoAgora(dia: string): Promise<{ ok: true } | { ok: false; motivo: string }> {
  const destino = await conexaoDoGrupo();
  if (!destino) return { ok: false, motivo: 'O grupo LEADS não está configurado (settings.leads_group).' };
  const res = await sendToGroupWith(destino.conexao, destino.grupo, await montarResumoDoDia(dia), `resumo-ag-manual-${Date.now()}`);
  if (!res.ok) return { ok: false, motivo: String(res.reason ?? res.status ?? res.detail ?? 'falha no envio') };
  return { ok: true };
}

async function enviar(dia: string): Promise<void> {
  const destino = await conexaoDoGrupo();
  if (!destino) return;
  const { conexao, grupo } = destino;

  const reservou = await query(
    `INSERT INTO traffic_report_log (dia, kind) VALUES ($1::date, $2) ON CONFLICT DO NOTHING RETURNING dia`, [dia, KIND]);
  if (!reservou.length) return;
  try {
    const res = await sendToGroupWith(conexao, grupo, await montarResumoDoDia(dia), `resumo-ag-${dia}`);
    if (!res.ok) {
      console.error('[leads-report] falha ao enviar:', res.reason ?? res.status ?? res.detail);
      await query(`DELETE FROM traffic_report_log WHERE dia = $1::date AND kind = $2`, [dia, KIND]); // tenta de novo na janela
    }
  } catch (err) {
    console.error('[leads-report] erro', err instanceof Error ? err.message : err);
    await query(`DELETE FROM traffic_report_log WHERE dia = $1::date AND kind = $2`, [dia, KIND]);
  }
}

export function hojeEmSaoPaulo(): string {
  return spAgora().dia;
}

export function startLeadsDailyReport(): void {
  setInterval(() => {
    const { dia, hora, minuto } = spAgora();
    if (hora !== HORA || minuto >= JANELA_MIN) return;
    void enviar(dia);
  }, 60_000);
  console.log('[leads-report] resumo de agendamentos no grupo LEADS ativo (19h, America/Sao_Paulo; sem settings.leads_group não envia)');
}
