import { FastifyInstance } from 'fastify';
import { query, queryOne } from '../db.js';
import { podeVerFinanceiro } from '../lib/financeiro.js';
import { COMISSAO_DESDE, mesEmBrasilia, pessoaDaAba } from '../lib/comissaoBase.js';
import { sincronizarComissoesDoSuporte } from '../lib/comissaoSuporte.js';
import {
  detalhesDoBriefing, itensDaEntrega, jaPagaAEntrega, pessoasDoSuporte, SELECT_CLIENTE_ENTREGUE, SELECT_LANCAMENTO, temBriefing,
  tiposDeSuporte, valoresDosItens, type ClienteEntregue, type Lancamento,
} from '../lib/comissaoPipeline.js';

const centavos = (v: string | number | null) => (v === null || v === '' || Number.isNaN(Number(v)) ? null : Math.round(Number(v) * 100));
const origemDe = (l: Lancamento) => (l.client_id ? 'pipeline' : l.lead_row_id ? 'card' : 'manual');

/**
 * Suporte > Entregas e comissão: o que foi pra "Entregas Recentes" em cada mês, por suporte, com o que foi entregue
 * (briefing) e a comissão. O Financeiro vê todo mundo e os valores do cliente; quem é do suporte vê só o próprio, sem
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
      const clientes = (await query<ClienteEntregue>(
        `SELECT * FROM (${SELECT_CLIENTE_ENTREGUE}) x WHERE x.stage::text IN ('delivered', 'active', 'churned') AND x.entregue_em IS NOT NULL
         ORDER BY x.entregue_em DESC`
      )).filter((c) => { const m = mesEmBrasilia(c.entregue_em!); return m >= de && m <= ate; });

      const usados = new Set<string>();
      const entregas = clientes.map((c) => {
        const pessoa = pessoaDaAba(c.responsavel_entrega ?? '');
        const doSuporte = suportes.some((s) => s.pessoa === pessoa);
        const mesDaEntrega = mesEmBrasilia(c.entregue_em!);
        const candidatos = lancamentos.filter((l) => !usados.has(l.id) && jaPagaAEntrega(l, c, mesDaEntrega));
        const l = candidatos.find((x) => x.client_id) ?? candidatos.find((x) => x.lead_row_id === c.crm_card_id) ?? candidatos[0];
        if (l) usados.add(l.id);
        const semComissao = l ? ''
          : !c.responsavel_entrega?.trim() ? 'Sem responsável de entrega'
          : !doSuporte ? 'Responsável não é do suporte'
          : new Date(c.entregue_em!).getTime() < new Date(COMISSAO_DESDE).getTime() ? 'Anterior ao início da contagem'
          : 'Ainda não lançada';
        return {
          clientId: c.id,
          nome: c.name ?? '',
          empresa: c.company ?? '',
          data: new Date(c.entregue_em!).toISOString(),
          pessoa: doSuporte ? pessoa : '',
          responsavel: c.responsavel_entrega ?? '',
          temBriefing: temBriefing(c),
          itens: valoresDosItens(itensDaEntrega(c), tipos).map((i) => ({ rotulo: i.rotulo, valorCentavos: i.valorCentavos })),
          detalhes: detalhesDoBriefing(c),
          implantacaoCentavos: financeiro ? centavos(c.implementation_value) : null,
          mensalidadeCentavos: financeiro ? centavos(c.monthly_value) : null,
          comissao: l && (financeiro || pessoaDaAba(l.person) === minhaPessoa)
            ? { id: l.id, valorCentavos: l.amount_cents, tipo: l.type_label, mes: l.month, pago: l.status === 'pago', origem: origemDe(l) }
            : null,
          semComissao,
        };
      }).filter((e) => financeiro || e.pessoa === minhaPessoa);

      // O fechamento: tudo o que cada suporte tem de comissão no período (entregas, cards do CRM e lançamentos à mão).
      const donos = suportes.filter((s) => financeiro || s.pessoa === minhaPessoa);
      const comissoes = lancamentos
        .filter((l) => l.month >= de && l.month <= ate && donos.some((s) => s.pessoa === pessoaDaAba(l.person)))
        .map((l) => ({
          id: l.id, pessoa: pessoaDaAba(l.person), nome: l.nome, tipo: l.type_label, valorCentavos: l.amount_cents, mes: l.month,
          pago: l.status === 'pago', origem: origemDe(l),
        }));

      return { financeiro, de, ate, desde: mesEmBrasilia(COMISSAO_DESDE), suportes: donos, entregas, comissoes };
    }
  );
}
