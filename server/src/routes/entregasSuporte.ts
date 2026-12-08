import { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import { podeVerFinanceiro } from '../lib/financeiro.js';
import { COMISSAO_DESDE, mesEmBrasilia, pessoaDaAba } from '../lib/comissaoBase.js';
import { sincronizarComissoesDoSuporte } from '../lib/comissaoSuporte.js';
import {
  detalhesDoBriefing, itensDaEntrega, pessoasDoSuporte, SELECT_CLIENTE_ENTREGUE, SELECT_LANCAMENTO, temBriefing,
  tiposDeSuporte, valoresDosItens, type ClienteEntregue, type Lancamento,
} from '../lib/comissaoPipeline.js';

const centavos = (v: string | number | null) => (v === null || v === '' || Number.isNaN(Number(v)) ? null : Math.round(Number(v) * 100));
const origemDe = (l: Lancamento) => (l.client_id ? 'pipeline' : l.lead_row_id ? 'card' : 'manual');

/**
 * Suporte > Entregas e comissão: o que cada suporte pôs em "Entregas realizadas" no CRM dele em cada mês (a mesma
 * conta de Vendas > Comissões), com o que foi entregue (briefing, quando o card é de um cliente do Pipeline) e a comissão. O Financeiro vê todo mundo e os valores do cliente; quem é do suporte vê só o próprio, sem
 * implantação nem mensalidade; os demais recebem 403.
 */
export async function entregasSuporteRoutes(app: FastifyInstance) {
  app.get<{ Querystring: { de?: string; ate?: string } }>(
    '/api/entregas-suporte',
    { onRequest: [app.authenticate] },
    async (req, reply) => {
      const eu = req.user as { sub: string; role?: string };
      const financeiro = podeVerFinanceiro(eu.sub, eu.role);
      const suportes = await pessoasDoSuporte();
      const perfil = await queryOne<{ name: string | null }>('SELECT name FROM profiles WHERE id = $1', [eu.sub]);
      const minhaPessoa = pessoaDaAba(perfil?.name ?? '');
      if (!financeiro && !suportes.some((s) => s.pessoa === minhaPessoa)) {
        return reply.status(403).send({ message: 'Esta tela é do suporte e do Financeiro.' });
      }
      const mes = /^\d{4}-\d{2}$/;
      const de = mes.test(req.query.de ?? '') ? req.query.de! : mesEmBrasilia(new Date());
      const ate = mes.test(req.query.ate ?? '') ? req.query.ate! : de;

      await sincronizarComissoesDoSuporte();
      const tipos = await tiposDeSuporte();
      const lancamentos = await query<Lancamento>(`${SELECT_LANCAMENTO} ORDER BY e.month DESC, e.created_at DESC`);
      const donos = suportes.filter((s) => financeiro || s.pessoa === minhaPessoa);
      const doPeriodo = lancamentos.filter((l) => l.month >= de && l.month <= ate && donos.some((s) => s.pessoa === pessoaDaAba(l.person)));

      // Entrega = o que a pessoa pôs em "Entregas realizadas" no CRM dela, no mês em que pôs (a mesma conta da aba
      // Comissões em Vendas, "Comissão Suporte (entregas)"). O card ligado a um cliente do Pipeline traz o briefing e os
      // valores do cliente.
      const dosCards = doPeriodo.filter((l) => l.lead_row_id);
      const ids = dosCards.map((l) => l.lead_row_id as string);
      const cards = new Map((ids.length ? await query<{ id: string; tipo: string; entrou: string | Date }>(
        `SELECT id, tipo, COALESCE(entrou_coluna_em, updated_at) AS entrou FROM lead_rows WHERE id = ANY($1::uuid[])`, [ids]) : [])
        .map((c) => [c.id, c]));
      const clientes = new Map((ids.length ? await query<ClienteEntregue>(
        `SELECT * FROM (${SELECT_CLIENTE_ENTREGUE}) x WHERE x.crm_card_id = ANY($1::uuid[])`, [ids]) : [])
        .map((c) => [c.crm_card_id as string, c]));

      const entregas = dosCards.map((l) => {
        const card = cards.get(l.lead_row_id as string);
        const c = clientes.get(l.lead_row_id as string);
        const tipoDoCard = card?.tipo?.trim() || l.reference?.trim() || '';
        const itens = c && temBriefing(c)
          ? valoresDosItens(itensDaEntrega(c), tipos).map((i) => ({ rotulo: i.rotulo, valorCentavos: i.valorCentavos }))
          : [{ rotulo: tipoDoCard || l.type_label, valorCentavos: 0 }];
        return {
          id: l.id,
          nome: l.card_nome ?? l.nome ?? '',
          empresa: l.card_empresa ?? c?.company ?? '',
          data: new Date(card?.entrou ?? `${l.month}-01T12:00:00Z`).toISOString(),
          pessoa: pessoaDaAba(l.person),
          temBriefing: c ? temBriefing(c) : true,
          itens,
          detalhes: c ? detalhesDoBriefing(c) : [],
          implantacaoCentavos: financeiro && c ? centavos(c.implementation_value) : null,
          mensalidadeCentavos: financeiro && c ? centavos(c.monthly_value) : null,
          comissao: { id: l.id, valorCentavos: l.amount_cents, tipo: l.type_label, mes: l.month, pago: l.status === 'pago', origem: origemDe(l) },
        };
      });

      // O fechamento: tudo o que cada suporte tem de comissão no período (entregas, Pipeline e lançamentos à mão).
      const comissoes = doPeriodo
        .map((l) => ({
          id: l.id, pessoa: pessoaDaAba(l.person), nome: l.nome, tipo: l.type_label, valorCentavos: l.amount_cents, mes: l.month,
          pago: l.status === 'pago', origem: origemDe(l),
        }));

      return { financeiro, de, ate, desde: mesEmBrasilia(COMISSAO_DESDE), suportes: donos, entregas, comissoes };
    }
  );
}
