import { query } from '../db.js';
import { phoneKey } from './leadMatch.js';
import { pessoaSuspensa } from './crmConsolidado.js';
import { COMISSAO_DESDE, mesEmBrasilia, normalizar, pessoaDaAba, tipoDaEntrega, type TipoDeComissao } from './comissaoBase.js';

/**
 * Comissão das entregas do Pipeline do Suporte (pedido de 03/12): cliente que vai pra "Entregas Recentes" conta como
 * entrega do suporte que é o "Responsável de entrega" dele e vira um lançamento em commission_entries (client_id).
 *  - o que foi entregue sai do briefing (conexão, IA, chatbot, site…); com mais de um item, paga SÓ O DE MAIOR VALOR,
 *    pelos valores cadastrados nos tipos de comissão de Suporte. Sem item com valor, entra com R$ 0 "a definir";
 *  - só quem tem CRM do suporte (aba de Demandas no Pipeline) recebe; usuário suspenso não gera comissão nova;
 *  - sem duplicar: se a entrega já tem comissão (card do CRM ou lançamento à mão), não lança outra;
 *  - o cliente voltou de etapa, trocou pra quem não é do suporte ou foi excluído e a comissão está Pendente: ela sai.
 *    Já Paga, fica;
 *  - o briefing mudou o que foi entregue (comissão Pendente): tipo e valor são refeitos.
 */

/** Etapas em que a entrega já aconteceu. */
const ETAPAS_ENTREGUES = new Set(['delivered', 'active', 'churned']);

export type ClienteEntregue = {
  id: string; name: string | null; company: string | null; phone: string | null; stage: string;
  responsavel_entrega: string | null; entregue_em: string | Date | null; crm_card_id: string | null;
  briefing_config: unknown; briefing_data: unknown; has_api_oficial: boolean | null; has_ia: boolean | null;
  has_automacao_externa: boolean | null; implementation_value: string | number | null; monthly_value: string | number | null;
};

/** Data da entrega = a mais antiga entre "entrega concluída" e a primeira vez que entrou em Entregas Recentes. */
export const SELECT_CLIENTE_ENTREGUE = `
  SELECT c.id, c.name, c.company, c.phone, c.stage, c.responsavel_entrega, c.crm_card_id, c.briefing_config, c.briefing_data,
         c.has_api_oficial, c.has_ia, c.has_automacao_externa, c.implementation_value, c.monthly_value,
         LEAST(c.delivery_completed_at,
               (SELECT MIN(h.at) FROM stage_history h WHERE h.client_id = c.id AND h.to_stage::text = 'delivered')) AS entregue_em
  FROM clients c`;

const obj = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const lista = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x.trim()) : []);

export function temBriefing(c: Pick<ClienteEntregue, 'briefing_config' | 'briefing_data'>): boolean {
  const cfg = obj(c.briefing_config);
  return lista(cfg.connectionTypes).length > 0 || lista(cfg.automationTypes).length > 0 || cfg.siteOnly === true
    || !!obj(c.briefing_data).submittedAt;
}

/** O que foi entregue, pelo briefing (e pelas marcações do cliente, quando o briefing não diz). */
export function itensDaEntrega(c: Pick<ClienteEntregue, 'briefing_config' | 'has_api_oficial' | 'has_ia' | 'has_automacao_externa'>): string[] {
  const cfg = obj(c.briefing_config);
  if (cfg.siteOnly === true) return ['Site'];
  const conexoes = lista(cfg.connectionTypes);
  const automacoes = lista(cfg.automationTypes);
  const itens: string[] = [];
  if (conexoes.includes('api_oficial') || c.has_api_oficial) itens.push('API oficial');
  else if (conexoes.includes('api_comum')) itens.push('API comum');
  if (automacoes.includes('ia_avancada')) itens.push('IA Avançada');
  else if (automacoes.includes('ia_basica')) itens.push('IA Básica');
  else if (c.has_ia) itens.push('IA');
  if (automacoes.includes('chatbot')) itens.push('Chatbot');
  if (automacoes.includes('site')) itens.push('Site');
  if (cfg.hasExternalAutomation === true || c.has_automacao_externa) itens.push('Automação externa');
  return itens;
}

const CANAIS: Record<string, string> = {
  whatsapp: 'WhatsApp', instagram: 'Instagram', messenger: 'Messenger', wavoip: 'WaVoip', olx: 'OLX', mercadolivre: 'Mercado Livre', email: 'E-mail',
};

/** Resumo do briefing pra tela (sem senhas nem tokens: só estes campos saem daqui). */
export function detalhesDoBriefing(c: Pick<ClienteEntregue, 'briefing_config' | 'briefing_data'>): string[] {
  const cfg = obj(c.briefing_config);
  const d = obj(c.briefing_data);
  const out: string[] = [];
  const canais = lista(cfg.channels).map((x) => CANAIS[x] ?? x);
  if (canais.length) out.push(`Canais: ${canais.join(', ')}`);
  const usuarios = Array.isArray(d.users) ? d.users.length : 0;
  if (usuarios) out.push(`Usuários: ${usuarios}`);
  const numeros = lista(d.whatsappNumbers).length;
  if (numeros) out.push(`Números de WhatsApp: ${numeros}`);
  const setores = lista(d.departments);
  if (setores.length) out.push(`Setores: ${setores.join(', ')}`);
  if (typeof d.aiAgentName === 'string' && d.aiAgentName.trim()) out.push(`Nome da IA: ${d.aiAgentName.trim()}`);
  if (typeof d.aiExternalSystem === 'string' && d.aiExternalSystem.trim()) out.push(`Integração: ${d.aiExternalSystem.trim()}`);
  return out;
}

export type ItemComValor = { rotulo: string; valorCentavos: number; typeId: string | null; typeLabel: string };

export function valoresDosItens(itens: string[], tipos: TipoDeComissao[]): ItemComValor[] {
  return itens.map((rotulo) => {
    const tipo = tipoDaEntrega(rotulo, tipos);
    const valorCentavos = tipo?.kind === 'fixed' ? Math.max(0, tipo.rate_cents ?? 0) : 0;
    return { rotulo, valorCentavos, typeId: tipo?.id ?? null, typeLabel: tipo?.label ?? `Entrega ${rotulo}` };
  });
}

/** A comissão de uma entrega: só o item de maior valor. */
export function comissaoDaEntrega(itens: string[], tipos: TipoDeComissao[]) {
  const maior = valoresDosItens(itens, tipos).reduce<ItemComValor | null>((m, i) => (!m || i.valorCentavos > m.valorCentavos ? i : m), null);
  const referencia = itens.join(' + ');
  if (!maior) return { typeId: null, typeLabel: 'Entrega (sem briefing)', amountCents: 0, referencia };
  if (maior.valorCentavos <= 0) return { typeId: null, typeLabel: `Entrega ${referencia} (a definir)`, amountCents: 0, referencia };
  return { typeId: maior.typeId, typeLabel: maior.typeLabel, amountCents: maior.valorCentavos, referencia };
}

export type Lancamento = {
  id: string; person: string; nome: string; type_label: string; reference: string; amount_cents: number; month: string;
  status: string; lead_row_id: string | null; client_id: string | null;
  card_nome: string | null; card_empresa: string | null; card_telefone: string | null; card_categoria: string | null;
};

export const SELECT_LANCAMENTO = `
  SELECT e.id, e.person, e.nome, e.type_label, e.reference, e.amount_cents, e.month, e.status, e.lead_row_id, e.client_id,
         r.nome AS card_nome, r.empresa AS card_empresa, r.telefone AS card_telefone, r.categoria AS card_categoria
  FROM commission_entries e
  LEFT JOIN lead_rows r ON r.id = e.lead_row_id`;

const numeroDoMes = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7));
const mesesPerto = (a: string, b: string) => Math.abs(numeroDoMes(a) - numeroDoMes(b)) <= 1;

export type QuemEOCliente = Pick<ClienteEntregue, 'id' | 'name' | 'company' | 'phone' | 'crm_card_id'>;

function mesmoNome(cliente: QuemEOCliente, ...nomes: (string | null)[]): boolean {
  const doCliente = [cliente.name, cliente.company].map((n) => normalizar(n ?? '')).filter((n) => n.length >= 3);
  return nomes.some((n) => doCliente.includes(normalizar(n ?? '')));
}

/**
 * Esse lançamento já paga a entrega desse cliente? O do próprio cliente e o do card ligado a ele, sempre. Senão, mesmo
 * cliente (telefone ou nome igual) num mês vizinho: card, menos o de "CONFIGURAÇÃO NOVA" (serviço novo de quem já é
 * cliente); ou lançamento à mão de "Entrega …".
 */
export function jaPagaAEntrega(l: Lancamento, cliente: QuemEOCliente, mesDaEntrega: string): boolean {
  if (l.client_id) return l.client_id === cliente.id;
  if (l.lead_row_id && l.lead_row_id === cliente.crm_card_id) return true;
  if (!mesesPerto(l.month, mesDaEntrega)) return false;
  if (l.lead_row_id) {
    if (normalizar(l.card_categoria ?? '') === 'configuracaonova') return false;
    const tel = phoneKey(cliente.phone);
    return (!!tel && tel === phoneKey(l.card_telefone)) || mesmoNome(cliente, l.card_nome, l.card_empresa, l.nome);
  }
  return normalizar(l.type_label).startsWith('entrega') && mesmoNome(cliente, l.nome);
}

/** Quem é do suporte: o primeiro nome de cada CRM do suporte (aba de Demandas dentro do Pipeline). */
export async function pessoasDoSuporte(): Promise<{ pessoa: string; nome: string }[]> {
  const abas = await query<{ name: string }>(
    `SELECT name FROM lead_pages WHERE no_pipeline AND section = 'demandas' AND archived_at IS NULL ORDER BY name`
  );
  const out = new Map<string, string>();
  for (const a of abas) { const p = pessoaDaAba(a.name); if (p && !out.has(p)) out.set(p, a.name.trim()); }
  return [...out].map(([pessoa, nome]) => ({ pessoa, nome }));
}

export function tiposDeSuporte(): Promise<TipoDeComissao[]> {
  return query<TipoDeComissao>(
    `SELECT id, label, kind, rate_cents FROM commission_types WHERE role = 'suporte' AND NOT archived ORDER BY position`
  );
}

/** Pra quem a entrega desse cliente gera comissão. '' = não gera. */
export function quemRecebe(c: Pick<ClienteEntregue, 'stage' | 'entregue_em' | 'responsavel_entrega'>, suportes: Set<string>): string {
  if (!ETAPAS_ENTREGUES.has(c.stage) || !c.entregue_em) return '';
  if (new Date(c.entregue_em).getTime() < new Date(COMISSAO_DESDE).getTime()) return '';
  const pessoa = pessoaDaAba(c.responsavel_entrega ?? '');
  return suportes.has(pessoa) ? pessoa : '';
}

const nomeDoCliente = (c: ClienteEntregue) => c.company?.trim() || c.name?.trim() || '';

/** Deixa os lançamentos do Pipeline iguais às entregas. Idempotente. Chamado dentro de sincronizarComissoesDoSuporte. */
export async function sincronizarComissoesDoPipeline(): Promise<void> {
  const suportes = new Set((await pessoasDoSuporte()).map((s) => s.pessoa));
  if (!suportes.size) return;
  const tipos = await tiposDeSuporte();
  const lancamentos = await query<Lancamento>(SELECT_LANCAMENTO);
  const doPipeline = lancamentos.filter((l) => l.client_id);
  const clientes = await query<ClienteEntregue>(
    `SELECT * FROM (${SELECT_CLIENTE_ENTREGUE}) x
     WHERE x.id = ANY($1::uuid[]) OR (x.stage::text = ANY($2) AND x.entregue_em >= $3::timestamptz)`,
    [doPipeline.map((l) => l.client_id), [...ETAPAS_ENTREGUES], COMISSAO_DESDE]
  );
  const porId = new Map(clientes.map((c) => [c.id, c]));

  for (const l of doPipeline) {
    if (l.status !== 'pendente') continue;
    const c = porId.get(l.client_id!);
    const pessoa = c ? quemRecebe(c, suportes) : '';
    if (!c || !pessoa) {
      await query(`DELETE FROM commission_entries WHERE id = $1 AND status = 'pendente'`, [l.id]);
      continue;
    }
    const mes = mesEmBrasilia(c.entregue_em!);
    const nome = nomeDoCliente(c) || l.nome;
    const novo = comissaoDaEntrega(itensDaEntrega(c), tipos);
    // O valor só é refeito quando muda o que foi entregue: um acerto feito à mão em Comissões continua valendo.
    if (novo.referencia !== l.reference) {
      await query(
        `UPDATE commission_entries SET type_id = $2, type_label = $3, amount_cents = $4, reference = $5, updated_at = NOW()
         WHERE id = $1 AND status = 'pendente'`,
        [l.id, novo.typeId, novo.typeLabel, novo.amountCents, novo.referencia]
      );
    }
    if (pessoa !== l.person || mes !== l.month || nome !== l.nome) {
      await query(
        `UPDATE commission_entries SET person = $2, month = $3, nome = $4, updated_at = NOW() WHERE id = $1 AND status = 'pendente'`,
        [l.id, pessoa, mes, nome]
      );
    }
  }

  for (const c of clientes) {
    const pessoa = quemRecebe(c, suportes);
    if (!pessoa) continue;
    const mes = mesEmBrasilia(c.entregue_em!);
    if (lancamentos.some((l) => jaPagaAEntrega(l, c, mes))) continue;
    if (await pessoaSuspensa(pessoa)) continue;
    const n = comissaoDaEntrega(itensDaEntrega(c), tipos);
    await query(
      `INSERT INTO commission_entries (nome, person, role, type_id, type_label, reference, amount_cents, month, contrato_assinado, client_id)
       VALUES ($1, $2, 'suporte', $3, $4, $5, $6, $7, true, $8)
       ON CONFLICT (client_id) WHERE client_id IS NOT NULL DO NOTHING`,
      [nomeDoCliente(c), pessoa, n.typeId, n.typeLabel, n.referencia, n.amountCents, mes, c.id]
    );
  }
}
