import { pessoaSuspensa } from './crmConsolidado.js';
import { query } from '../db.js';
import { COMISSAO_DESDE as DESDE, mesEmBrasilia, normalizar, pessoaDaAba, tipoDaEntrega, type TipoDeComissao } from './comissaoBase.js';
import { jaPagaAEntrega, SELECT_LANCAMENTO, sincronizarComissoesDoPipeline, type Lancamento, type QuemEOCliente } from './comissaoPipeline.js';

/**
 * Comissão de entrega do time do suporte (pedido de 12/11): card do CRM do Jean/João (aba de Demandas com no_pipeline)
 * que entra no quadro de entregas ("ENTREGAS REALIZADAS") vira um lançamento de comissão de Suporte (commission_entries,
 * a mesma tabela da aba Comissões em Vendas), ligado ao card por lead_row_id:
 *  - o tipo sai do Tipo do card: "API OFICIAL" -> "Entrega API oficial" (ou um tipo de Suporte com o mesmo nome do
 *    Tipo, ex. "Configuração"); valor fixo do tipo. Sem tipo que bata (ou tipo em %), entra com R$ 0 "a definir";
 *  - o mês é o do dia em que o card entrou no quadro (entrou_coluna_em), no horário de Brasília;
 *  - o card saiu do quadro de entregas (ou foi excluído) e a comissão ainda está Pendente: o lançamento sai. Já Paga,
 *    fica;
 *  - trocou o Tipo do card com a comissão Pendente: o tipo e o valor são refeitos;
 *  - Tipo "SUPORTE" não é entrega: nunca gera comissão (e, se o card virar SUPORTE com a comissão Pendente, ela sai).
 * A entrega do cliente que passa por "Entregas Recentes" no Pipeline é lançada antes (ver comissaoPipeline.ts); o card
 * da mesma entrega não lança de novo.
 * Só conta o que entrou no quadro a partir de COMISSAO_SUPORTE_DESDE (padrão: 01/11/2026), pra não lançar entrega
 * antiga que já foi paga por fora.
 */

export { normalizar, pessoaDaAba, mesEmBrasilia, tipoDaEntrega, type TipoDeComissao };

/** "ENTREGAS REALIZADAS", "Entrega" etc. */
export const ehQuadroDeEntrega = (nomeDoQuadro: string) => normalizar(nomeDoQuadro).includes('entrega');

/** Tipo "SUPORTE" (antes "SUPORTE COMUM"): atendimento do dia a dia. Não é entrega: não gera comissão nem conta como entrega feita. */
export const ehTipoSuporte = (tipoDoCard: string) => ['suporte', 'suportecomum'].includes(normalizar(tipoDoCard));

/** O lançamento que um card entregue gera (tipo, rótulo e valor). */
export function lancamentoDaEntrega(tipoDoCard: string, tipos: TipoDeComissao[]) {
  const tipo = tipoDaEntrega(tipoDoCard, tipos);
  const rotulo = tipo?.label ?? (tipoDoCard.trim() ? `Entrega ${tipoDoCard.trim()}` : 'Entrega (sem tipo)');
  const valor = tipo?.kind === 'fixed' ? Math.max(0, tipo.rate_cents ?? 0) : 0;
  return { typeId: tipo?.id ?? null, typeLabel: rotulo, amountCents: valor };
}

type CardDoSuporte = {
  id: string; nome: string; empresa: string; telefone: string; categoria: string; tipo: string; entrou: string | null; deleted_at: string | null;
  quadro: string; is_vendas: boolean; page: string; page_name: string; venda_origem_id: string | null;
};

const SELECT_CARD = `
  SELECT r.id, r.nome, r.empresa, r.telefone, r.categoria, r.tipo, COALESCE(r.entrou_coluna_em, r.updated_at) AS entrou, r.deleted_at,
         b.name AS quadro, b.is_vendas, p.id AS page, p.name AS page_name, r.venda_origem_id
  FROM lead_rows r
  JOIN lead_boards b ON b.id = r.board_id
  JOIN lead_pages p ON p.id = b.page AND p.section = 'demandas' AND p.no_pipeline`;

function entregue(c: CardDoSuporte | undefined): c is CardDoSuporte {
  return !!c && !c.deleted_at && !c.is_vendas && !c.venda_origem_id && ehQuadroDeEntrega(c.quadro)
    && !ehTipoSuporte(c.tipo ?? '')
    && !!c.entrou && new Date(c.entrou).getTime() >= new Date(DESDE).getTime();
}

let rodando: Promise<void> | null = null;

/** Deixa os lançamentos iguais aos cards entregues. Idempotente; duas chamadas juntas viram uma só. */
export function sincronizarComissoesDoSuporte(): Promise<void> {
  if (!rodando) rodando = sincronizar().finally(() => { rodando = null; });
  return rodando;
}

async function sincronizar(): Promise<void> {
  // O Pipeline vem antes: é a origem principal da entrega.
  // Se falhar, a comissão dos cards continua rodando.
  await sincronizarComissoesDoPipeline().catch((err) => console.error('[comissao-pipeline] erro ao sincronizar', err));
  const tipos = await query<TipoDeComissao>(
    `SELECT id, label, kind, rate_cents FROM commission_types WHERE role = 'suporte' AND NOT archived ORDER BY position`
  );
  // Os já lançados, com o estado de agora do card (que pode ter saído do suporte, do quadro ou ido pra lixeira).
  const lancados = await query<{ id: string; lead_row_id: string; status: string; reference: string; nome: string }>(
    `SELECT id, lead_row_id, status, reference, nome FROM commission_entries WHERE lead_row_id IS NOT NULL`
  );
  const ids = lancados.map((l) => l.lead_row_id);
  const cardsLancados = ids.length ? await query<CardDoSuporte>(`${SELECT_CARD} WHERE r.id = ANY($1)`, [ids]) : [];
  const porId = new Map(cardsLancados.map((c) => [c.id, c]));

  for (const l of lancados) {
    const c = porId.get(l.lead_row_id);
    if (!entregue(c)) {
      if (l.status === 'pendente') await query(`DELETE FROM commission_entries WHERE id = $1 AND status = 'pendente'`, [l.id]);
      continue;
    }
    const nome = c.nome.trim() || c.empresa.trim();
    if (l.status === 'pendente' && (c.tipo ?? '') !== l.reference) {
      const novo = lancamentoDaEntrega(c.tipo ?? '', tipos);
      await query(
        `UPDATE commission_entries SET type_id = $2, type_label = $3, amount_cents = $4, reference = $5, nome = $6, updated_at = NOW()
         WHERE id = $1 AND status = 'pendente'`,
        [l.id, novo.typeId, novo.typeLabel, novo.amountCents, c.tipo ?? '', nome]
      );
    } else if (nome && nome !== l.nome) {
      await query(`UPDATE commission_entries SET nome = $2, updated_at = NOW() WHERE id = $1`, [l.id, nome]);
    }
  }

  const jaTem = new Set(ids);
  // Entregas já lançadas pelo Pipeline: o card da mesma entrega não vira outro lançamento.
  const doPipeline = await query<Lancamento>(`${SELECT_LANCAMENTO} WHERE e.client_id IS NOT NULL`);
  const clientesDoPipeline = doPipeline.length
    ? await query<QuemEOCliente>(`SELECT id, name, company, phone, crm_card_id FROM clients WHERE id = ANY($1::uuid[])`,
        [doPipeline.map((l) => l.client_id)])
    : [];
  const mesDoCliente = new Map(doPipeline.map((l) => [l.client_id!, l.month]));
  const candidatos = await query<CardDoSuporte>(
    `${SELECT_CARD} WHERE r.deleted_at IS NULL AND NOT b.is_vendas AND r.venda_origem_id IS NULL
       AND COALESCE(r.entrou_coluna_em, r.updated_at) >= $1::timestamptz`,
    [DESDE]
  );
  for (const c of candidatos) {
    if (jaTem.has(c.id) || !entregue(c)) continue;
    const pessoa = pessoaDaAba(c.page_name);
    if (!pessoa || await pessoaSuspensa(pessoa)) continue;
    const mes = mesEmBrasilia(c.entrou!);
    const comoLancamento: Lancamento = {
      id: '', person: pessoa, nome: c.nome, type_label: '', reference: '', amount_cents: 0, month: mes, status: 'pendente',
      lead_row_id: c.id, client_id: null, card_nome: c.nome, card_empresa: c.empresa, card_telefone: c.telefone, card_categoria: c.categoria,
    };
    if (clientesDoPipeline.some((cl) => jaPagaAEntrega(comoLancamento, cl, mesDoCliente.get(cl.id)!))) continue;
    const l = lancamentoDaEntrega(c.tipo ?? '', tipos);
    // Entrega feita = comissão devida: nasce como "Assinado" (é o que entra no pagamento na aba Comissões).
    await query(
      `INSERT INTO commission_entries (nome, person, role, type_id, type_label, reference, amount_cents, month, contrato_assinado, lead_row_id)
       VALUES ($1, $2, 'suporte', $3, $4, $5, $6, $7, true, $8)
       ON CONFLICT (lead_row_id) WHERE lead_row_id IS NOT NULL DO NOTHING`,
      [c.nome.trim() || c.empresa.trim(), pessoa, l.typeId, l.typeLabel, c.tipo ?? '', l.amountCents, mes, c.id]
    );
  }
}

/** Roda a cada minuto (e na subida): a aba Comissões fica em dia mesmo sem ninguém abrir o CRM do suporte. */
export function startComissaoSuporteSync(): void {
  const tick = () => {
    sincronizarComissoesDoSuporte().catch((err) => console.error('[comissao-suporte] erro ao sincronizar', err));
  };
  setTimeout(tick, 20_000);
  setInterval(tick, 60_000);
  console.log('[comissao-suporte] entregas do CRM do suporte viram comissão (a cada 1 min)');
}
