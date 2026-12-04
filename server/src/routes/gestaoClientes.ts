import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import crypto from 'node:crypto';
import sharp from 'sharp';
import { pool, query, queryOne, withTransaction } from '../db.js';
import { guardaDoCliente, sqlSoDoGestor, veTodosOsClientes, type UsuarioGc } from '../lib/gcAcesso.js';
import { interpretarFinanceiro, resumirSaldos, type FinanceiroMeta } from '../lib/gcSaldo.js';
import { renderFullHtmlToPdf } from '../lib/htmlPdf.js';
import { montarHtmlSocialPdf, type ItemPdfSocial } from '../lib/gcSocialPdf.js';
import { contaDoCliente, midiaPublica } from '../lib/gcSocialPublicar.js';
import { avisarMudanca, carimbosDaEtapa, ehEtapa, ehMes, imagensFinais, registrarEventoArte, NOME_ETAPA, type Etapa } from '../lib/gcSocialFluxo.js';
import { aoAprovar } from '../lib/gcSocialIa.js';
import { driveConfigurado } from '../lib/gcDrive.js';
import { anunciosDoCliente } from '../lib/gcTrafego.js';
import { diasAtras } from '../lib/metaInsights.js';
import { desempenhoDasArtes } from '../lib/gcSocialDesempenho.js';
import { montarHtmlRelatorio, type GcSnapshot } from '../lib/gcRelatorioHtml.js';
import { validarMetricas } from '../lib/gcValidacao.js';
import { garantirRecorrentes, sincronizarRotinaAutomatica } from '../lib/gcRecorrentes.js';
import { CHAVES_REALIZADO_PUBLICO, limparRoteiro, montarJornadaPublica } from '../lib/gcPortalJornada.js';
import {
  CAMPOS_COM_ORIGEM, CHAVES_DIGITADAS, HORIZONTES_PLANEJAMENTO, baseDoPontoA, derivadosDoPontoA, diffDeCampos,
  sanearOrigens, somarMesesNaData,
  type Mudanca, type PontoA,
} from '../lib/gcPlanejamento.js';

/**
 * Módulo "Clientes NX Digital" — gestão dos clientes de tráfego.
 *
 * Ilhado de propósito: só mexe nas tabelas `gc_*` (ver src/db/gestaoClientes.ts). Não lê nem
 * escreve em `clients`, `contracts`, ficha de cadastro ou vendas — quem usa esta tela tem um
 * cadastro próprio, e a ligação com o cadastro antigo fica pra depois (coluna
 * `gc_clientes.cliente_externo_id`, hoje sempre NULL).
 *
 * Rotas sob /api/gc/*.
 */

/** Só deixa passar as colunas que a tela realmente edita — o resto do body é ignorado. */
const CAMPOS_CLIENTE = [
  'nome_empresa', 'nome_contato', 'whatsapp_contato', 'email_contato', 'cnpj', 'cidade',
  'segmento', 'logo_url', 'responsavel_id', 'status', 'prioridade', 'fora_dos_totais',
  'data_inicio', 'observacoes_gerais', 'estrategia_usada', 'falta_acompanhar', 'cliente_externo_id',
  'ultima_reuniao', 'proxima_reuniao',
] as const;

/**
 * Colunas de texto do cliente que são NOT NULL DEFAULT '': campo apagado na tela tem que gravar ''.
 * Mandar NULL nelas quebrava o "Editar cliente" (só salvava com tudo preenchido).
 */
const TEXTOS_DO_CLIENTE = new Set([
  'nome_contato', 'whatsapp_contato', 'email_contato', 'cidade', 'segmento', 'observacoes_gerais', 'falta_acompanhar', 'estrategia_usada',
]);

/** O agendamento de postagem mais recente (não cancelado) de um card do Social media, como JSON. */
const SQL_AGENDAMENTO_DO_CARD = `(SELECT row_to_json(x) FROM (
    SELECT a.id, a.redes, a.formato, a.legenda, a.agendado_para, a.status, a.erro, a.resultado, a.publicado_em
    FROM gc_social_agendamentos a WHERE a.gc_producao_id = d.id AND a.status <> 'cancelado'
    ORDER BY a.created_at DESC LIMIT 1) x) AS agendamento`;

/**
 * Os anexos do card SEM o arquivo (dataUrl e capa em base64 chegam a 5MB cada): a lista do Social media de um
 * cliente com muitas artes passava de dezenas de MB e travava a tela. O arquivo vai por link (comLinks).
 */
const SQL_ANEXOS_LEVES = `COALESCE((SELECT jsonb_agg((t.a - 'dataUrl' - 'capa') || jsonb_build_object(
      'tem_dados', COALESCE(t.a->>'dataUrl', '') <> '',
      'capa_v', CASE WHEN COALESCE(t.a->>'capa', '') <> '' THEN left(md5(t.a->>'capa'), 10) ELSE '' END) ORDER BY t.ord)
    FROM jsonb_array_elements(d.anexos) WITH ORDINALITY AS t(a, ord)), '[]'::jsonb) AS anexos`;

const UUID_MIDIA = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assinarMidia(origem: string, dono: string, anexo: string): string {
  return crypto.createHmac('sha256', `social-midia:${process.env.JWT_SECRET ?? ''}`)
    .update(`${origem}:${dono}:${anexo}`).digest('hex').slice(0, 32);
}

function assinaturaConfere(origem: string, dono: string, anexo: string, k: string): boolean {
  const certo = Buffer.from(assinarMidia(origem, dono, anexo));
  const veio = Buffer.from(k);
  return veio.length === certo.length && crypto.timingSafeEqual(veio, certo);
}

/** Caminho (relativo à API) do arquivo de um anexo do Social media. A tela soma o endereço da API. */
export function linkDaMidia(origem: 'p' | 'm', dono: string, anexo: string, tipo: 'arquivo' | 'mini' | 'capa', versao = ''): string {
  return `/api/public/social-arquivo/${origem}/${dono}/${encodeURIComponent(anexo)}/${tipo}?k=${assinarMidia(origem, dono, anexo)}${versao ? `&v=${versao}` : ''}`;
}

type AnexoLeve = Record<string, unknown> & { id: string; type?: string; tem_dados?: boolean; capa_v?: string };
type CardComAnexosLeves = Record<string, unknown> & { id: string; anexos: AnexoLeve[] | null };

/** Troca o arquivo de cada anexo por links: dataUrl = o original, miniatura = imagem reduzida, capa = capa do Reels. */
export function comLinks<T extends CardComAnexosLeves>(card: T): T {
  const anexos = (card.anexos ?? []).map(({ tem_dados, capa_v, ...a }) => ({
    ...a,
    dataUrl: tem_dados ? linkDaMidia('p', card.id, a.id, 'arquivo') : '',
    miniatura: tem_dados && String(a.type ?? '').startsWith('image/') ? linkDaMidia('p', card.id, a.id, 'mini') : '',
    capa: capa_v ? linkDaMidia('p', card.id, a.id, 'capa', capa_v) : '',
  }));
  return { ...card, anexos };
}

const CAMPOS_SERVICO = [
  'tipo', 'descricao_plano', 'investimento_previsto_mensal', 'data_inicio', 'data_renovacao', 'status',
] as const;

/** Monta `SET a = $1, b = $2` só com os campos presentes no body. */
const COLUNAS_FUNIL = ['mes1', '6_meses', '12_meses'] as const;
const CAMPOS_FUNIL = ['cpl', 'agendamento', 'conversao', 'ticket'] as const;
/** O funil como { coluna: { cpl, agendamento, conversao, ticket } } com números ou null; qualquer outra coisa some. */
function limparFunil(bruto: unknown): Record<string, Record<string, number | null>> {
  const saida: Record<string, Record<string, number | null>> = {};
  const origem = (bruto && typeof bruto === 'object' ? bruto : {}) as Record<string, Record<string, unknown>>;
  for (const col of COLUNAS_FUNIL) {
    saida[col] = {};
    for (const campo of CAMPOS_FUNIL) {
      const v = origem[col]?.[campo];
      const n = v === null || v === undefined || v === '' ? null : Number(v);
      saida[col][campo] = n !== null && Number.isFinite(n) && n >= 0 ? n : null;
    }
  }
  return saida;
}

function montarUpdate(
  permitidos: readonly string[],
  body: Record<string, unknown>,
  inicioEm = 1,
  textos: ReadonlySet<string> = new Set()
): { sets: string[]; params: unknown[] } {
  const sets: string[] = [];
  const params: unknown[] = [];
  let i = inicioEm;
  for (const campo of permitidos) {
    if (body[campo] === undefined) continue;
    // Campo de data/UUID vazio na tela significa "sem valor", não string vazia: o Postgres
    // recusaria '' num DATE/UUID.
    sets.push(`${campo} = $${i++}`);
    params.push(body[campo] === '' && !textos.has(campo) ? null : body[campo]);
  }
  return { sets, params };
}

/** O que `withTransaction` entrega e o que a criação da jornada precisa dele. */
type ClienteSql = { query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }> };

/**
 * Copia a jornada modelo pro cliente novo. O nome da etapa é COPIADO (não referenciado): renomear
 * a etapa padrão amanhã não reescreve o histórico de quem já passou por ela.
 */
async function criarJornadaDoCliente(client: ClienteSql, clienteId: string) {
  const { rows: etapas } = await client.query(
    'SELECT id, nome, ordem FROM gc_jornada_etapas_modelo WHERE ativo ORDER BY ordem, created_at'
  );
  for (const [indice, etapa] of etapas.entries()) {
    const { rows: criada } = await client.query(
      `INSERT INTO gc_cliente_jornada (gc_cliente_id, etapa_id, nome, ordem, status)
       VALUES ($1, $2, $3, $4, $5) RETURNING id`,
      // A primeira etapa já nasce em andamento: cliente novo está, por definição, nela.
      [clienteId, etapa.id, etapa.nome, etapa.ordem, indice === 0 ? 'em_andamento' : 'pendente']
    );
    const { rows: itens } = await client.query(
      `SELECT titulo, ordem FROM gc_checklist_modelo_itens
       WHERE etapa_modelo_id = $1 AND ativo ORDER BY ordem, created_at`,
      [etapa.id]
    );
    for (const item of itens) {
      await client.query(
        `INSERT INTO gc_checklist_itens (gc_cliente_id, gc_cliente_jornada_id, titulo, ordem)
         VALUES ($1, $2, $3, $4)`,
        [clienteId, criada[0].id, item.titulo, item.ordem]
      );
    }
  }
  return etapas.length;
}

/** Registra um evento automático no histórico do cliente (aparece junto das notas do time). */
async function registrarEvento(clienteId: string, titulo: string, descricao = '', autorId?: string) {
  await query(
    `INSERT INTO gc_historico (gc_cliente_id, tipo, titulo, descricao, autor_id)
     VALUES ($1, 'evento_sistema', $2, $3, $4)`,
    [clienteId, titulo, descricao, autorId ?? null]
  );
}

/**
 * "Cliente já em andamento": fecha as etapas até o Go-live (inclusive) como concluídas ANTES DO MÓDULO,
 * sem data de conclusão, com os itens delas concluídos também sem data nem autor, e abre a etapa
 * seguinte. Aceita o cliente de uma transação (cadastro) ou usa o pool.
 */
async function aplicarJaEmAndamento(
  clienteId: string,
  conexao?: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }> }
): Promise<{ etapas: number }> {
  const exec = conexao ?? { query: (sql: string, params?: unknown[]) => pool.query(sql, params) };
  const go = await exec.query(
    `SELECT ordem FROM gc_cliente_jornada WHERE gc_cliente_id = $1 AND lower(nome) LIKE 'go-live%' ORDER BY ordem LIMIT 1`,
    [clienteId]
  );
  if (!go.rows[0]) return { etapas: 0 };
  const ordemGo = go.rows[0].ordem;
  const etapas = await exec.query(
    `UPDATE gc_cliente_jornada
     SET status = 'concluida', concluida_em = NULL, concluida_antes = true, updated_at = NOW()
     WHERE gc_cliente_id = $1 AND ordem <= $2 RETURNING id`,
    [clienteId, ordemGo]
  );
  await exec.query(
    `UPDATE gc_checklist_itens
     SET concluido = true, concluido_em = NULL, concluido_por = NULL, updated_at = NOW()
     WHERE gc_cliente_jornada_id = ANY($1::uuid[]) AND NOT concluido`,
    [etapas.rows.map((e) => e.id)]
  );
  await exec.query(
    `UPDATE gc_cliente_jornada SET status = 'em_andamento', updated_at = NOW()
     WHERE id = (
       SELECT id FROM gc_cliente_jornada
       WHERE gc_cliente_id = $1 AND ordem > $2 AND status = 'pendente'
       ORDER BY ordem, created_at LIMIT 1
     ) AND NOT EXISTS (SELECT 1 FROM gc_cliente_jornada WHERE gc_cliente_id = $1 AND status = 'em_andamento')`,
    [clienteId, ordemGo]
  );
  return { etapas: etapas.rows.length };
}

/** Põe a próxima etapa pendente do cliente em andamento — a jornada anda sozinha. */
async function abrirProximaEtapa(clienteId: string) {
  await query(
    `UPDATE gc_cliente_jornada SET status = 'em_andamento', updated_at = NOW()
     WHERE id = (
       SELECT id FROM gc_cliente_jornada
       WHERE gc_cliente_id = $1 AND status = 'pendente'
       ORDER BY ordem, created_at LIMIT 1
     )`,
    [clienteId]
  );
}

/**
 * Mantém o status da etapa coerente com o checklist dela: todos os itens feitos = concluída,
 * algum feito = em andamento, nenhum = pendente. Só roda quando o gatilho foi um item do
 * checklist — quem mexeu no status da etapa à mão não é atropelado.
 */
async function recalcularEtapa(etapaId: string, autorId?: string) {
  const etapa = await queryOne<{ gc_cliente_id: string; nome: string; status: string }>(
    'SELECT gc_cliente_id, nome, status FROM gc_cliente_jornada WHERE id = $1',
    [etapaId]
  );
  if (!etapa) return;
  const contagem = await queryOne<{ total: string; feitos: string }>(
    `SELECT count(*) AS total, count(*) FILTER (WHERE concluido) AS feitos
     FROM gc_checklist_itens WHERE gc_cliente_jornada_id = $1
       AND titulo NOT IN ${TITULOS_AUTOMATICOS_SQL}`,
    [etapaId]
  );
  const total = Number(contagem?.total ?? 0);
  const feitos = Number(contagem?.feitos ?? 0);
  // Etapa sem checklist nenhum fica como a pessoa deixou: não há o que inferir.
  if (total === 0) return;

  const novo = feitos === total ? 'concluida' : feitos > 0 ? 'em_andamento' : 'pendente';
  if (novo === etapa.status) return;

  await query(
    `UPDATE gc_cliente_jornada
     SET status = $1,
         concluida_em = CASE WHEN $1 = 'concluida' THEN NOW() ELSE NULL END,
         updated_at = NOW()
     WHERE id = $2`,
    [novo, etapaId]
  );
  if (novo === 'concluida') {
    await registrarEvento(etapa.gc_cliente_id, `Etapa concluída: ${etapa.nome}`, '', autorId);
    await abrirProximaEtapa(etapa.gc_cliente_id);
  }
}

/**
 * Hoje e o começo do mês em horário de Brasília, não em UTC. Comparar prazo com `CURRENT_DATE`
 * (UTC) joga a virada do dia pras 21h e faz item vencer antes da hora — o mesmo erro que já tinha
 * dado nas métricas do comercial.
 */
const HOJE = `(NOW() AT TIME ZONE 'America/Sao_Paulo')::date`;

/**
 * Itens da etapa "Acompanhamento mensal" da jornada que NÃO se marcam à mão: o estado vem dos fatos do
 * mês que fechou (relatório publicado; nota de reunião/alinhamento). São derivados na leitura, nunca
 * gravados como concluídos — senão o do mês passado continuaria "feito" no mês seguinte.
 */
const REUNIAO_TIPOS = ['alinhamento', 'entrega', 'ia', 'retencao'];
const TITULOS_AUTOMATICOS_SQL = `('Relatório do mês publicado', 'Alinhamento mensal com o cliente')`;
/** O mês que fechou, como a data do primeiro dia. */
const MES_QUE_FECHOU_SQL = `(date_trunc('month', ${HOJE}) - INTERVAL '1 month')::date`;

/** Pacote de métricas de um mês, pivotado ({ leads: 42 }). `$n` é o primeiro dia do mês. */
function pivotMetricas(parametro: string): string {
  return `COALESCE((
    SELECT json_object_agg(m.chave, m.valor) FROM gc_metricas m
    WHERE m.gc_cliente_id = c.id
      AND m.periodo_inicio = ${parametro}::date
      AND m.periodo_fim = (date_trunc('month', ${parametro}::date) + INTERVAL '1 month - 1 day')::date
  ), '{}'::json)`;
}

/**
 * A consulta das telas de lista e de Tráfego. Além do cadastro, traz TUDO o que o semáforo de
 * saúde precisa (atrasos, último contato, último relatório, números do mês e do mês anterior,
 * metas) — numa consulta só, porque o semáforo tem que estar na lista, e um pedido por cliente
 * ali seriam dezenas de chamadas.
 *
 * `$1` é o primeiro dia do mês de referência; `$2`, o do mês anterior.
 */
const SQL_CLIENTES = `
  SELECT c.*, p.name AS responsavel_nome,
    (SELECT g.name FROM profiles g WHERE g.id = c.gestor_trafego_id) AS gestor_trafego_nome,
    (SELECT j.nome FROM gc_cliente_jornada j
      WHERE j.gc_cliente_id = c.id AND j.status <> 'concluida'
      ORDER BY j.ordem, j.created_at LIMIT 1) AS etapa_atual,
    (SELECT count(*) FROM gc_cliente_jornada j WHERE j.gc_cliente_id = c.id) AS etapas_total,
    (SELECT count(*) FROM gc_cliente_jornada j
      WHERE j.gc_cliente_id = c.id AND j.status = 'concluida') AS etapas_concluidas,
    (SELECT count(*) FROM gc_cliente_jornada j
      WHERE j.gc_cliente_id = c.id AND j.status <> 'concluida' AND j.prazo IS NOT NULL
        AND j.prazo < ${HOJE}) AS etapas_atrasadas,
    -- Progresso da IMPLANTAÇÃO: os itens da rotina mensal ficam de fora, senão todo mês um item novo
    -- em aberto puxaria o percentual de um cliente já implantado pra baixo.
    (SELECT count(*) FROM gc_checklist_itens i
      WHERE i.gc_cliente_id = c.id AND i.recorrente_chave IS NULL
        AND i.titulo NOT IN ${TITULOS_AUTOMATICOS_SQL}) AS itens_total,
    (SELECT count(*) FROM gc_checklist_itens i
      WHERE i.gc_cliente_id = c.id AND i.concluido AND i.recorrente_chave IS NULL
        AND i.titulo NOT IN ${TITULOS_AUTOMATICOS_SQL}) AS itens_concluidos,
    (SELECT count(*) FROM gc_checklist_itens i
      WHERE i.gc_cliente_id = c.id AND NOT i.concluido
        AND i.prazo IS NOT NULL AND i.prazo < ${HOJE}) AS itens_atrasados,
    -- Último contato = o que uma PESSOA registrou. Evento do sistema não conta: "etapa concluída"
    -- não é conversa com o cliente, e contar isso faria um cliente abandonado parecer ativo.
    (SELECT max(h.created_at) FROM gc_historico h
      WHERE h.gc_cliente_id = c.id AND h.tipo <> 'evento_sistema') AS ultimo_contato,
    (SELECT max(r.periodo_inicio) FROM gc_relatorios r
      WHERE r.gc_cliente_id = c.id AND r.status = 'publicado') AS ultimo_relatorio,
    -- Reuniões por subtipo (total e do mês corrente): base pra metrificar o atendimento.
    COALESCE((SELECT json_object_agg(t.reuniao_tipo, json_build_object('total', t.total, 'mes', t.mes))
      FROM (SELECT h.reuniao_tipo, count(*) AS total,
                   count(*) FILTER (WHERE date_trunc('month', h.created_at) = date_trunc('month', NOW())) AS mes
            FROM gc_historico h
            WHERE h.gc_cliente_id = c.id AND h.tipo = 'reuniao' AND h.reuniao_tipo IS NOT NULL
            GROUP BY h.reuniao_tipo) t), '{}'::json) AS reunioes,
    -- Quando o cliente abriu o portal pela última vez: responde "ele está lendo o que mandamos?".
    (SELECT max(a.acessado_em) FROM gc_acessos_link a
      JOIN gc_links_publicos l ON l.id = a.link_id
      WHERE l.gc_cliente_id = c.id) AS ultimo_acesso_portal,
    -- Próxima renovação entre os serviços ATIVOS (a mais cedo, vencida ou não).
    (SELECT min(s.data_renovacao) FROM gc_servicos s
      WHERE s.gc_cliente_id = c.id AND s.status = 'ativo' AND s.data_renovacao IS NOT NULL) AS proxima_renovacao,
    -- Id do MODELO da etapa atual: é com ele que o Kanban sabe em que coluna o cliente está.
    (SELECT j.etapa_id FROM gc_cliente_jornada j
      WHERE j.gc_cliente_id = c.id AND j.status <> 'concluida'
      ORDER BY j.ordem, j.created_at LIMIT 1) AS etapa_atual_modelo_id,
    COALESCE((SELECT json_agg(json_build_object(
        'id', s.id, 'tipo', s.tipo, 'status', s.status,
        'investimento_previsto_mensal', s.investimento_previsto_mensal,
        'data_renovacao', s.data_renovacao
      ) ORDER BY s.created_at)
      FROM gc_servicos s WHERE s.gc_cliente_id = c.id), '[]'::json) AS servicos,
    COALESCE((SELECT json_agg(json_build_object(
        'id', g.id, 'chave_metrica', g.chave_metrica, 'horizonte', g.horizonte,
        'valor_base', g.valor_base, 'valor_meta', g.valor_meta, 'prazo', g.prazo,
        'data_base', g.data_base, 'status', g.status
      ) ORDER BY g.created_at)
      FROM gc_metas g WHERE g.gc_cliente_id = c.id), '[]'::json) AS metas,
    (SELECT r.status FROM gc_relatorios r
      WHERE r.gc_cliente_id = c.id AND r.periodo_inicio = $1::date LIMIT 1) AS relatorio_mes,
    to_char($1::date, 'YYYY-MM') AS periodo_referencia,
    (SELECT to_char(MIN(m.periodo_inicio), 'YYYY-MM') FROM gc_metricas m
      WHERE m.gc_cliente_id = c.id) AS primeiro_mes_metricas,
    -- Ponto A e curva do planejamento: o semáforo ("Metas combinadas") compara o realizado do mês
    -- com a projeção, e pra isso precisa disso na lista, sem um pedido por cliente.
    (SELECT json_build_object(
        'curva', pl.curva,
        'data_diagnostico', to_char(pl.data_diagnostico, 'YYYY-MM-DD'),
        'leads', pl.leads_mes, 'investimento', pl.investimento_mes, 'vendas', pl.vendas_mes,
        'ticket', pl.ticket_medio, 'conversao', pl.taxa_conversao, 'receita', pl.faturamento_mensal,
        'mes1_investimento', pl.mes1_investimento, 'mes1_vendas', pl.mes1_vendas,
        'mes1_faturamento', pl.mes1_faturamento, 'cpl_medio', pl.cpl_medio,
        'aguardando_cliente', pl.aguardando_cliente,
        'lembrar_em', to_char(pl.lembrar_em, 'YYYY-MM-DD'),
        'plano_escrito', (btrim(pl.texto_plano) <> ''),
        'plano_marcados', jsonb_array_length(pl.checklist_plano))
      FROM gc_planejamento pl WHERE pl.gc_cliente_id = c.id) AS planejamento,
    ${pivotMetricas('$1')} AS metricas_mes,
    ${pivotMetricas('$2')} AS metricas_mes_anterior,
    (SELECT json_build_object(
        'nivel', a.nivel, 'comentario', a.comentario, 'atualizado_em', a.updated_at,
        'autor_nome', pa.name, 'periodo_inicio', a.periodo_inicio)
      FROM gc_avaliacoes a
      LEFT JOIN profiles pa ON pa.id = a.autor_id
      WHERE a.gc_cliente_id = c.id AND a.periodo_inicio = $1::date) AS avaliacao
  FROM gc_clientes c
  LEFT JOIN profiles p ON p.id = c.responsavel_id`;

/** O mês de hoje em Brasília, 'YYYY-MM'. Em UTC, de madrugada o mês podia ser o seguinte. */
function mesDeHoje(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo',
    year: 'numeric',
    month: '2-digit',
  }).format(new Date());
}

/** 'YYYY-MM' → primeiro dia daquele mês e do mês anterior. Sem mês, usa o de hoje em Brasília. */
function mesesDeReferencia(periodo?: string): [string, string] {
  const mes = /^\d{4}-\d{2}$/.test(periodo ?? '') ? periodo! : mesDeHoje();
  const [ano, m] = mes.split('-').map(Number);
  const anterior = m === 1 ? `${ano - 1}-12` : `${ano}-${String(m - 1).padStart(2, '0')}`;
  return [`${mes}-01`, `${anterior}-01`];
}

/** Itens que o link do briefing pergunta: chaves simples ('site', 'instagram'…), 'p:<posição da pergunta>' ou 'x:<código>' (pergunta acrescentada pela equipe). Qualquer outra coisa é descartada;
 * lista vazia = null = o briefing completo. */
function itensDoBriefing(bruto: unknown): string[] | null {
  if (!Array.isArray(bruto)) return null;
  const itens = Array.from(new Set(bruto.filter((c): c is string => typeof c === 'string' && /^([a-z_]{1,40}|p:\d{1,3}|x:[a-z0-9]{1,12})$/.test(c)))).slice(0, 120);
  return itens.length ? itens : null;
}

/**
 * Usuário com acesso restrito só entra no módulo se a chave "nxdigital" estiver liberada pra ele
 * (Equipe → Permissões). Esconder o menu não basta: sem esta checagem, quem conhece a URL da API
 * leria os clientes de tráfego mesmo sem ver o item no menu.
 */
export async function podeUsarModulo(userId: string, role: string): Promise<boolean> {
  // Só administrador entra sem marca; os demais precisam de uma aba do NX DIGITAL marcada.
  if (role === 'admin') return true;
  const chave = await queryOne(
    `SELECT 1 FROM user_menu_access WHERE user_id = $1 AND menu_key LIKE 'nxdigital%'`,
    [userId]
  );
  return !!chave;
}

/**
 * Os números que o cliente teria no período DEPOIS de aplicar `alteracoes` (valor vazio apaga).
 * A conferência de coerência olha o conjunto final, não só o que veio na chamada: "vendas > leads"
 * só aparece vendo os dois lados, e um deles pode já estar gravado de antes.
 */
async function valoresFinais(
  clienteId: string,
  periodoInicio: string,
  fonte: string,
  alteracoes: Record<string, number | string | null | undefined>
): Promise<Record<string, number>> {
  const atuais = await query<{ chave: string; valor: string }>(
    `SELECT chave, valor FROM gc_metricas
     WHERE gc_cliente_id = $1 AND periodo_inicio = $2::date AND fonte = $3`,
    [clienteId, periodoInicio, fonte]
  );
  const finais: Record<string, number> = {};
  for (const r of atuais) finais[r.chave] = Number(r.valor);
  for (const [chave, valor] of Object.entries(alteracoes)) {
    if (valor === null || valor === undefined || valor === '') delete finais[chave];
    else finais[chave] = Number(valor);
  }
  return finais;
}

export async function gestaoClientesRoutes(app: FastifyInstance) {
  // Gestor que não é admin só mexe nos clientes em que é o gestor de tráfego (lib/gcAcesso.ts).
  app.addHook('preHandler', guardaDoCliente);
  const autenticado = {
    onRequest: [
      app.authenticate,
      async (req: FastifyRequest, reply: FastifyReply) => {
        const { sub, role } = req.user as { sub: string; role: string };
        if (!(await podeUsarModulo(sub, role))) {
          return reply.status(403).send({ message: 'Sem acesso ao módulo NX DIGITAL' });
        }
      },
    ],
  };

  // ------------------------------------------------------------------ modelos
  // GET /api/gc/fichas?busca= — leads que já preencheram a FICHA DE CADASTRO (tabela clients), pra vincular
  // ao cliente de tráfego e preencher o cadastro sozinho. Só LEITURA da tabela clients: nada é gravado lá.
  // O vínculo fica em gc_clientes.cliente_externo_id.
  app.get<{ Querystring: { busca?: string } }>('/api/gc/fichas', autenticado, async (req) => {
    const busca = String(req.query.busca ?? '').trim();
    const digitos = busca.replace(/\D/g, '');
    const params: unknown[] = [];
    let filtro = '';
    if (busca) {
      params.push(`%${busca}%`);
      const cond = [`c.name ILIKE $1`, `c.company ILIKE $1`];
      if (digitos.length >= 4) {
        params.push(`%${digitos}%`);
        cond.push(`regexp_replace(COALESCE(c.phone, ''), '\\D', '', 'g') LIKE $2`);
        cond.push(`regexp_replace(COALESCE(c.ficha_cadastro->>'cnpj', c.cnpj, ''), '\\D', '', 'g') LIKE $2`);
      }
      filtro = `AND (${cond.join(' OR ')})`;
    }
    const linhas = await query<{
      id: string; name: string | null; company: string | null; phone: string | null; email: string | null;
      cnpj: string | null; ficha: Record<string, unknown> | null; vinculado: string | null;
    }>(
      `SELECT c.id, c.name, c.company, c.phone, c.email, c.cnpj, c.ficha_cadastro AS ficha,
              (SELECT CASE WHEN ${sqlSoDoGestor(req.user as UsuarioGc, 'g')} THEN g.nome_empresa ELSE 'outro cliente' END
                 FROM gc_clientes g WHERE g.cliente_externo_id = c.id LIMIT 1) AS vinculado
       FROM clients c
       WHERE c.ficha_cadastro IS NOT NULL AND c.archived_at IS NULL ${filtro}
       ORDER BY (c.ficha_cadastro->>'submittedAt') DESC NULLS LAST, c.created_at DESC
       LIMIT 40`,
      params
    );
    const texto = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    return linhas.map((l) => {
      const f = l.ficha ?? {};
      const empresa = texto(l.company) || texto(l.name);
      const contato = texto(l.name) && texto(l.name) !== empresa ? texto(l.name) : '';
      const endereco = texto(f.address);
      // "Rua X, 468, Navegantes, Santa Catarina" → a cidade é o penúltimo pedaço quando o endereço vem completo.
      const partes = endereco.split(',').map((p) => p.trim()).filter(Boolean);
      const cidade = partes.length >= 3 ? partes[partes.length - 2] : '';
      return {
        id: l.id,
        empresa,
        contato,
        whatsapp: texto(l.phone) || texto(f.nfNumber),
        email: texto(l.email) || texto(f.nfEmail),
        cnpj: texto(f.cnpj) || texto(l.cnpj),
        cidade,
        endereco,
        enviada_em: texto(f.submittedAt) || null,
        vinculado_a: l.vinculado,
      };
    });
  });

  // GET /api/gc/modelos — jornada padrão e estratégias prontas, pra montar os seletores da tela.
  app.get<{ Querystring: { todos?: string } }>('/api/gc/modelos', autenticado, async (req) => {
    // Os seletores só oferecem modelo ATIVO; a tela de gestão pede "todos" pra poder reativar.
    const filtroEstrategia = req.query.todos === '1' ? '' : 'WHERE e.ativo';
    const etapas = await query(
      `SELECT e.*, COALESCE(
         (SELECT json_agg(json_build_object('id', i.id, 'titulo', i.titulo, 'ordem', i.ordem) ORDER BY i.ordem)
          FROM gc_checklist_modelo_itens i WHERE i.etapa_modelo_id = e.id AND i.ativo),
         '[]'::json) AS itens
       FROM gc_jornada_etapas_modelo e WHERE e.ativo ORDER BY e.ordem, e.created_at`
    );
    const estrategias = await query(
      `SELECT e.*, COALESCE(
         (SELECT json_agg(json_build_object('id', i.id, 'titulo', i.titulo, 'ordem', i.ordem) ORDER BY i.ordem)
          FROM gc_estrategias_modelo_itens i WHERE i.estrategia_modelo_id = e.id),
         '[]'::json) AS passos
       FROM gc_estrategias_modelo e ${filtroEstrategia} ORDER BY e.ativo DESC, e.nome`
    );
    return { etapas, estrategias };
  });

  // ------------------------------------------------------------------ clientes
  // GET /api/gc/clientes?periodo=YYYY-MM — lista da tela, com o que o semáforo precisa. São poucas
  // dezenas de clientes, então não vale paginar: a tela filtra no front igual ao resto do painel.
  app.get<{ Querystring: { periodo?: string } }>('/api/gc/clientes', autenticado, async (req) => {
    await garantirRecorrentes();
    const [mes, anterior] = mesesDeReferencia(req.query.periodo);
    const clientes = await query<{ id: string }>(
      `${SQL_CLIENTES} WHERE ${sqlSoDoGestor(req.user as UsuarioGc)} ORDER BY c.nome_empresa`, [mes, anterior]
    );
    // Coluna "Saldo": saldo pré-pago (ou forma de pagamento) das contas de anúncio, lido da Meta (lib/gcSaldo.ts).
    const contas = await query<{ gc_cliente_id: string; financeiro: FinanceiroMeta; gasto_dia: string | null }>(
      `SELECT t.gc_cliente_id, t.financeiro,
              (SELECT SUM(i.gasto) / 7 FROM gc_meta_insights_dia i JOIN gc_meta_anuncios a ON a.ad_id = i.ad_id
                WHERE a.ad_account_id = t.ad_account_id AND i.dia BETWEEN $1::date AND $2::date) AS gasto_dia
       FROM gc_trafego_contas t
       WHERE t.ativo AND t.financeiro IS NOT NULL AND t.gc_cliente_id = ANY($3::uuid[])`,
      [diasAtras(7), diasAtras(1), clientes.map((c) => c.id)]
    );
    const porCliente = new Map<string, { fin: ReturnType<typeof interpretarFinanceiro>; gastoDia: number }[]>();
    for (const c of contas) {
      const lista = porCliente.get(c.gc_cliente_id) ?? [];
      lista.push({ fin: interpretarFinanceiro(c.financeiro), gastoDia: Number(c.gasto_dia ?? 0) || 0 });
      porCliente.set(c.gc_cliente_id, lista);
    }
    return clientes.map((c) => ({ ...c, saldo_trafego: resumirSaldos(porCliente.get(c.id) ?? []) }));
  });

  // GET /api/gc/clientes/:id — tudo do cliente numa tacada: a tela de detalhe abre as abas
  // Visão geral, Jornada, Estratégias e Histórico sem ida e volta ao servidor.
  app.get<{ Params: { id: string } }>('/api/gc/clientes/:id', autenticado, async (req, reply) => {
    // A MESMA consulta da lista, filtrada num cliente: o detalhe mostra o semáforo, e ele tem que
    // sair igualzinho ao da lista — dois caminhos pro mesmo cálculo é como eles se separam.
    await garantirRecorrentes();
    await sincronizarRotinaAutomatica(req.params.id);
    const [mes, anterior] = mesesDeReferencia();
    const cliente = await queryOne(`${SQL_CLIENTES} WHERE c.id = $3`, [mes, anterior, req.params.id]);
    if (!cliente) return reply.status(404).send({ message: 'Cliente não encontrado' });

    const [servicos, jornada, estrategias, historico, rotina] = await Promise.all([
      query('SELECT * FROM gc_servicos WHERE gc_cliente_id = $1 ORDER BY created_at', [req.params.id]),
      query(
        `SELECT j.*, p.name AS responsavel_nome, COALESCE(
           (SELECT json_agg(json_build_object(
               'id', i.id, 'titulo', i.titulo, 'ordem', i.ordem,
               'automatico', CASE i.titulo
                  WHEN 'Relatório do mês publicado' THEN 'relatorio'
                  WHEN 'Alinhamento mensal com o cliente' THEN 'alinhamento' END,
               'concluido', CASE i.titulo
                  WHEN 'Relatório do mês publicado' THEN EXISTS (
                    SELECT 1 FROM gc_relatorios r WHERE r.gc_cliente_id = j.gc_cliente_id
                      AND r.status = 'publicado' AND r.periodo_inicio = ${MES_QUE_FECHOU_SQL})
                  WHEN 'Alinhamento mensal com o cliente' THEN EXISTS (
                    SELECT 1 FROM gc_historico h WHERE h.gc_cliente_id = j.gc_cliente_id AND h.tipo = 'reuniao'
                      AND (h.created_at AT TIME ZONE 'America/Sao_Paulo')::date >= ${MES_QUE_FECHOU_SQL}
                      AND (h.created_at AT TIME ZONE 'America/Sao_Paulo')::date < (${MES_QUE_FECHOU_SQL} + INTERVAL '2 months')::date)
                  ELSE i.concluido END,
               'concluido_em', i.concluido_em, 'prazo', i.prazo, 'responsavel_id', i.responsavel_id
             ) ORDER BY i.ordem, i.created_at)
            FROM gc_checklist_itens i WHERE i.gc_cliente_jornada_id = j.id),
           '[]'::json) AS itens
         FROM gc_cliente_jornada j
         LEFT JOIN profiles p ON p.id = j.responsavel_id
         WHERE j.gc_cliente_id = $1 ORDER BY j.ordem, j.created_at`,
        [req.params.id]
      ),
      query(
        `SELECT e.*, p.name AS responsavel_nome, COALESCE(
           (SELECT json_agg(json_build_object(
               'id', i.id, 'titulo', i.titulo, 'ordem', i.ordem, 'concluido', i.concluido,
               'concluido_em', i.concluido_em, 'prazo', i.prazo
             ) ORDER BY i.ordem, i.created_at)
            FROM gc_checklist_itens i WHERE i.gc_cliente_estrategia_id = e.id),
           '[]'::json) AS itens
         FROM gc_cliente_estrategias e
         LEFT JOIN profiles p ON p.id = e.responsavel_id
         WHERE e.gc_cliente_id = $1 ORDER BY e.created_at DESC`,
        [req.params.id]
      ),
      query(
        `SELECT h.*, p.name AS autor_nome
         FROM gc_historico h LEFT JOIN profiles p ON p.id = h.autor_id
         WHERE h.gc_cliente_id = $1
         ORDER BY h.fixado DESC, h.created_at DESC`,
        [req.params.id]
      ),
      // Itens da rotina mensal: dos 6 últimos meses, que é o que dá pra agir. Mais antigo que isso
      // é histórico, e o histórico do cliente já guarda.
      query(
        `SELECT i.id, i.titulo, i.prazo, i.concluido, i.concluido_em, i.recorrente_chave, i.mes_referencia,
                (NOT i.concluido AND i.prazo IS NOT NULL AND i.prazo < ${HOJE}) AS atrasado
         FROM gc_checklist_itens i
         WHERE i.gc_cliente_id = $1 AND i.recorrente_chave IS NOT NULL
           AND i.mes_referencia >= (date_trunc('month', ${HOJE}) - INTERVAL '6 months')::date
         ORDER BY i.mes_referencia DESC, i.ordem`,
        [req.params.id]
      ),
    ]);

    return { cliente, servicos, jornada, estrategias, historico, rotina };
  });

  // POST /api/gc/clientes — cria o cliente E a jornada dele na mesma transação. Cliente sem
  // jornada não serve pra nada nesta tela, então os dois nascem juntos ou nenhum nasce.
  app.post<{ Body: Record<string, unknown> }>('/api/gc/clientes', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const body = req.body ?? {};
    const nome = String(body.nome_empresa ?? '').trim();
    if (!nome) return reply.status(400).send({ message: 'nome_empresa é obrigatório' });
    // Cliente sem dono é cliente que ninguém acompanha — e é o responsável que aparece na lista de
    // pendências e no filtro. Por isso é obrigatório já no cadastro.
    if (!body.responsavel_id) {
      return reply.status(400).send({ message: 'Escolha o responsável pelo cliente' });
    }

    if (!veTodosOsClientes(req.user as UsuarioGc)) body.gestor_trafego_id = sub;
    else if (!body.gestor_trafego_id) delete body.gestor_trafego_id;

    const criado = await withTransaction(async (client) => {
      const campos = [...CAMPOS_CLIENTE.filter((c) => body[c] !== undefined), ...(body.gestor_trafego_id ? ['gestor_trafego_id'] : [])];
      const valores = campos.map((c) => (body[c] === '' && !TEXTOS_DO_CLIENTE.has(c) ? null : body[c]));
      const { rows } = await client.query(
        `INSERT INTO gc_clientes (${campos.join(', ')})
         VALUES (${campos.map((_, i) => `$${i + 1}`).join(', ')})
         RETURNING *`,
        valores
      );
      await criarJornadaDoCliente(client, rows[0].id);
      if (body.ja_em_andamento === true) await aplicarJaEmAndamento(rows[0].id, client);
      return rows[0];
    });

    await registrarEvento(criado.id, 'Cliente cadastrado', '', sub);
    if (body.ja_em_andamento === true) {
      await registrarEvento(criado.id, 'Cliente já em andamento', 'Etapas até o Go-live: concluídas antes do módulo', sub);
    }
    return reply.status(201).send(criado);
  });

  // PATCH /api/gc/clientes/:id
  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/gc/clientes/:id',
    autenticado,
    async (req, reply) => {
      const { sub } = req.user as { sub: string };
      const anterior = await queryOne<{ status: string }>(
        'SELECT status FROM gc_clientes WHERE id = $1',
        [req.params.id]
      );
      if (!anterior) return reply.status(404).send({ message: 'Cliente não encontrado' });

      // Tirar o responsável (mandar vazio) não pode: troca-se por outra pessoa, não se deixa sem dono.
      const corpo = req.body ?? {};
      if ('responsavel_id' in corpo && !corpo.responsavel_id) {
        return reply.status(400).send({ message: 'O responsável é obrigatório — escolha outra pessoa em vez de remover' });
      }
      if (corpo.logo_url && !/^(data:image\/(png|jpeg|webp|gif);base64,|https?:\/\/)/.test(String(corpo.logo_url))) {
        return reply.status(400).send({ message: 'A logo precisa ser uma imagem' });
      }
      // O gestor de tráfego decide quem enxerga o cliente (lib/gcAcesso.ts): só o administrador troca.
      const trocaGestor = 'gestor_trafego_id' in corpo;
      if (trocaGestor && !veTodosOsClientes(req.user as UsuarioGc)) {
        return reply.status(403).send({ message: 'Só o administrador pode trocar o gestor de tráfego do cliente.' });
      }
      if (trocaGestor) corpo.gestor_trafego_id = corpo.gestor_trafego_id || null;
      const { sets, params } = montarUpdate([...CAMPOS_CLIENTE, ...(trocaGestor ? ['gestor_trafego_id'] : [])], corpo, 1, TEXTOS_DO_CLIENTE);
      if (!sets.length) return reply.status(400).send({ message: 'Nada para atualizar' });
      params.push(req.params.id);
      const atualizado = await queryOne(
        `UPDATE gc_clientes SET ${sets.join(', ')}, updated_at = NOW()
         WHERE id = $${params.length} RETURNING *`,
        params
      );

      const novoStatus = (req.body ?? {}).status;
      if (typeof novoStatus === 'string' && novoStatus !== anterior.status) {
        await registrarEvento(req.params.id, `Status do cliente: ${anterior.status} → ${novoStatus}`, '', sub);
      }
      return atualizado;
    }
  );

  // DELETE /api/gc/clientes/:id — leva jornada, checklist, métricas e histórico com ele (cascade).
  // Cliente que saiu da base mas precisa continuar aparecendo vira status 'encerrado', não DELETE.
  app.delete<{ Params: { id: string } }>('/api/gc/clientes/:id', autenticado, async (req, reply) => {
    const apagado = await queryOne('DELETE FROM gc_clientes WHERE id = $1 RETURNING id', [req.params.id]);
    if (!apagado) return reply.status(404).send({ message: 'Cliente não encontrado' });
    return reply.status(204).send();
  });

  // ------------------------------------------------------------------ mover de etapa (Kanban)
  // POST /api/gc/clientes/:id/mover-etapa — leva o cliente pra outra etapa da jornada.
  //
  // Mover NÃO é só trocar uma etiqueta: pra frente, as etapas que ficam pra trás são concluídas
  // (com os itens delas); pra trás, as etapas reabertas voltam a ter os itens desmarcados. Por isso
  // a rota tem DOIS passos: sem `confirmar` ela só descreve o que aconteceria, e a tela mostra isso
  // numa janela de confirmação; com `confirmar: true` ela executa. Arrastar um card sem saber que
  // isso fecha 17 itens de checklist seria um efeito escondido demais.
  //
  // `etapa_modelo_id` = 'fim' leva pra "jornada concluída".
  app.post<{ Params: { id: string }; Body: { etapa_modelo_id?: string; confirmar?: boolean } }>(
    '/api/gc/clientes/:id/mover-etapa',
    autenticado,
    async (req, reply) => {
      const { sub } = req.user as { sub: string };
      const { etapa_modelo_id, confirmar } = req.body ?? {};
      if (!etapa_modelo_id) return reply.status(400).send({ message: 'Informe a etapa de destino' });

      const jornada = await query<{
        id: string; nome: string; status: string; etapa_id: string | null; abertos: string; marcados: string;
      }>(
        `SELECT j.id, j.nome, j.status, j.etapa_id,
           count(i.id) FILTER (WHERE NOT i.concluido) AS abertos,
           count(i.id) FILTER (WHERE i.concluido) AS marcados
         FROM gc_cliente_jornada j
         LEFT JOIN gc_checklist_itens i ON i.gc_cliente_jornada_id = j.id
         WHERE j.gc_cliente_id = $1
         GROUP BY j.id ORDER BY j.ordem, j.created_at`,
        [req.params.id]
      );
      if (jornada.length === 0) return reply.status(404).send({ message: 'Cliente sem jornada' });

      const alvo = etapa_modelo_id === 'fim' ? jornada.length : jornada.findIndex((j) => j.etapa_id === etapa_modelo_id);
      if (alvo < 0) return reply.status(404).send({ message: 'Etapa de destino não encontrada' });
      const atual = jornada.findIndex((j) => j.status !== 'concluida');
      const atualIdx = atual < 0 ? jornada.length : atual;
      const destinoNome = alvo >= jornada.length ? 'Churn' : jornada[alvo].nome;
      const origemNome = atualIdx >= jornada.length ? 'Churn' : jornada[atualIdx].nome;

      if (alvo === atualIdx) return { sem_mudanca: true, origem: origemNome, destino: destinoNome };

      const fechar = jornada
        .slice(0, alvo)
        .filter((j) => j.status !== 'concluida' || Number(j.abertos) > 0)
        .map((j) => ({ nome: j.nome, itens_abertos: Number(j.abertos) }));
      const reabrir = jornada
        .slice(alvo)
        .filter((j) => j.status === 'concluida')
        .map((j) => ({ nome: j.nome, itens_marcados: Number(j.marcados) }));

      if (!confirmar) return { origem: origemNome, destino: destinoNome, fechar, reabrir };

      await withTransaction(async (client) => {
        for (const [i, j] of jornada.entries()) {
          if (i < alvo) {
            // Ficou pra trás: concluída, com os itens que faltavam.
            await client.query(
              `UPDATE gc_cliente_jornada SET status = 'concluida', concluida_em = COALESCE(concluida_em, NOW()),
                 updated_at = NOW() WHERE id = $1`,
              [j.id]
            );
            await client.query(
              `UPDATE gc_checklist_itens
               SET concluido = true, concluido_por = COALESCE(concluido_por, $2),
                   concluido_em = COALESCE(concluido_em, NOW()), updated_at = NOW()
               WHERE gc_cliente_jornada_id = $1 AND NOT concluido`,
              [j.id, sub]
            );
            continue;
          }
          const reabre = j.status === 'concluida';
          if (reabre) {
            // Reaberta: sem desmarcar os itens ela ficaria "em andamento" com checklist 100%.
            await client.query(
              `UPDATE gc_checklist_itens
               SET concluido = false, concluido_por = NULL, concluido_em = NULL, updated_at = NOW()
               WHERE gc_cliente_jornada_id = $1`,
              [j.id]
            );
          }
          const novoStatus = i === alvo ? 'em_andamento' : reabre || j.status === 'em_andamento' ? 'pendente' : j.status;
          await client.query(
            `UPDATE gc_cliente_jornada SET status = $2,
               concluida_em = CASE WHEN $2 = 'concluida' THEN concluida_em ELSE NULL END, updated_at = NOW()
             WHERE id = $1`,
            [j.id, novoStatus]
          );
        }
      });

      const efeitos = [
        fechar.length ? `Concluídas: ${fechar.map((f) => f.nome).join(', ')}` : '',
        reabrir.length ? `Reabertas: ${reabrir.map((r) => r.nome).join(', ')}` : '',
      ].filter(Boolean).join(' · ');
      await registrarEvento(req.params.id, `Etapa movida: ${origemNome} → ${destinoNome}`, efeitos, sub);
      return { ok: true, origem: origemNome, destino: destinoNome };
    }
  );

  // ------------------------------------------------------------------ serviços
  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/gc/clientes/:id/servicos',
    autenticado,
    async (req, reply) => {
      const { sub } = req.user as { sub: string };
      const body = req.body ?? {};
      if (!body.tipo) return reply.status(400).send({ message: 'tipo é obrigatório' });
      const informados = CAMPOS_SERVICO.filter((c) => body[c] !== undefined);
      const campos = ['gc_cliente_id', ...informados];
      const valores = [req.params.id, ...informados.map((c) => (body[c] === '' ? null : body[c]))];
      const criado = await queryOne<{ id: string }>(
        `INSERT INTO gc_servicos (${campos.join(', ')})
         VALUES (${campos.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`,
        valores
      );
      await registrarEvento(req.params.id, `Serviço adicionado: ${String(body.tipo)}`, '', sub);
      return reply.status(201).send(criado);
    }
  );

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/gc/servicos/:id',
    autenticado,
    async (req, reply) => {
      const { sets, params } = montarUpdate(CAMPOS_SERVICO, req.body ?? {});
      if (!sets.length) return reply.status(400).send({ message: 'Nada para atualizar' });
      params.push(req.params.id);
      const atualizado = await queryOne(
        `UPDATE gc_servicos SET ${sets.join(', ')}, updated_at = NOW()
         WHERE id = $${params.length} RETURNING *`,
        params
      );
      if (!atualizado) return reply.status(404).send({ message: 'Serviço não encontrado' });
      return atualizado;
    }
  );

  app.delete<{ Params: { id: string } }>('/api/gc/servicos/:id', autenticado, async (req, reply) => {
    const apagado = await queryOne('DELETE FROM gc_servicos WHERE id = $1 RETURNING id', [req.params.id]);
    if (!apagado) return reply.status(404).send({ message: 'Serviço não encontrado' });
    return reply.status(204).send();
  });

  // ------------------------------------------------------------------ jornada
  // PATCH /api/gc/jornada/:id — status, responsável e prazo da etapa. Marcar a etapa como
  // concluída à mão fecha o checklist dela: a tela mostra 100%, e é isso que a pessoa quis dizer.
  app.patch<{
    Params: { id: string };
    Body: { status?: string; responsavel_id?: string | null; prazo?: string | null };
  }>('/api/gc/jornada/:id', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const etapa = await queryOne<{ gc_cliente_id: string; nome: string; status: string }>(
      'SELECT gc_cliente_id, nome, status FROM gc_cliente_jornada WHERE id = $1',
      [req.params.id]
    );
    if (!etapa) return reply.status(404).send({ message: 'Etapa não encontrada' });

    const { sets, params } = montarUpdate(['status', 'responsavel_id', 'prazo'], req.body ?? {});
    if (!sets.length) return reply.status(400).send({ message: 'Nada para atualizar' });
    const status = req.body?.status;
    if (status !== undefined) {
      sets.push(`concluida_em = ${status === 'concluida' ? 'NOW()' : 'NULL'}`);
    }
    params.push(req.params.id);
    const atualizada = await queryOne(
      `UPDATE gc_cliente_jornada SET ${sets.join(', ')}, updated_at = NOW()
       WHERE id = $${params.length} RETURNING *`,
      params
    );

    if (status === 'concluida' && etapa.status !== 'concluida') {
      await query(
        `UPDATE gc_checklist_itens
         SET concluido = true,
             concluido_por = COALESCE(concluido_por, $2),
             concluido_em = COALESCE(concluido_em, NOW()),
             updated_at = NOW()
         WHERE gc_cliente_jornada_id = $1 AND NOT concluido`,
        [req.params.id, sub]
      );
      await registrarEvento(etapa.gc_cliente_id, `Etapa concluída: ${etapa.nome}`, '', sub);
      await abrirProximaEtapa(etapa.gc_cliente_id);
    }
    return atualizada;
  });

  // POST /api/gc/clientes/:id/jornada/ja-em-andamento — "este cliente já estava rodando antes do módulo":
  // todas as etapas até o Go-live ficam "concluídas antes do módulo", SEM data (não há data verdadeira
  // pra colocar) e a etapa seguinte abre. Etapas depois do Go-live seguem normais.
  app.post<{ Params: { id: string } }>(
    '/api/gc/clientes/:id/jornada/ja-em-andamento',
    autenticado,
    async (req, reply) => {
      const { sub } = req.user as { sub: string };
      const existe = await queryOne('SELECT 1 FROM gc_clientes WHERE id = $1', [req.params.id]);
      if (!existe) return reply.status(404).send({ message: 'Cliente não encontrado' });
      const resultado = await aplicarJaEmAndamento(req.params.id);
      if (resultado.etapas === 0) {
        return reply.status(409).send({ message: 'Não achei a etapa "Go-live" na jornada deste cliente.' });
      }
      await registrarEvento(
        req.params.id, 'Cliente já em andamento',
        `${resultado.etapas} etapa(s) até o Go-live marcadas como concluídas antes do módulo`, sub
      );
      return resultado;
    }
  );

  // ------------------------------------------------------------------ checklist
  // POST /api/gc/checklist — item novo, numa etapa da jornada OU numa estratégia (nunca nos dois:
  // o banco tem CHECK pra isso).
  app.post<{
    Body: {
      gc_cliente_jornada_id?: string; gc_cliente_estrategia_id?: string;
      titulo?: string; prazo?: string | null; responsavel_id?: string | null;
    };
  }>('/api/gc/checklist', autenticado, async (req, reply) => {
    const { gc_cliente_jornada_id, gc_cliente_estrategia_id, titulo, prazo, responsavel_id } = req.body ?? {};
    if (!titulo?.trim()) return reply.status(400).send({ message: 'titulo é obrigatório' });
    if (!gc_cliente_jornada_id === !gc_cliente_estrategia_id) {
      return reply.status(400).send({ message: 'Informe a etapa da jornada OU a estratégia do item' });
    }
    const dono = gc_cliente_jornada_id
      ? await queryOne<{ gc_cliente_id: string }>(
          'SELECT gc_cliente_id FROM gc_cliente_jornada WHERE id = $1', [gc_cliente_jornada_id])
      : await queryOne<{ gc_cliente_id: string }>(
          'SELECT gc_cliente_id FROM gc_cliente_estrategias WHERE id = $1', [gc_cliente_estrategia_id]);
    if (!dono) return reply.status(404).send({ message: 'Etapa ou estratégia não encontrada' });

    const ordem = await queryOne<{ proxima: number }>(
      `SELECT COALESCE(MAX(ordem), -1) + 1 AS proxima FROM gc_checklist_itens
       WHERE gc_cliente_jornada_id IS NOT DISTINCT FROM $1
         AND gc_cliente_estrategia_id IS NOT DISTINCT FROM $2`,
      [gc_cliente_jornada_id ?? null, gc_cliente_estrategia_id ?? null]
    );
    const criado = await queryOne(
      `INSERT INTO gc_checklist_itens
         (gc_cliente_id, gc_cliente_jornada_id, gc_cliente_estrategia_id, titulo, ordem, prazo, responsavel_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
      [
        dono.gc_cliente_id, gc_cliente_jornada_id ?? null, gc_cliente_estrategia_id ?? null,
        titulo.trim(), ordem?.proxima ?? 0, prazo || null, responsavel_id || null,
      ]
    );
    // A etapa volta pra "em andamento" se estava concluída e ganhou item novo em aberto.
    if (gc_cliente_jornada_id) await recalcularEtapa(gc_cliente_jornada_id);
    return reply.status(201).send(criado);
  });

  // PATCH /api/gc/checklist/:id — marcar/desmarcar, renomear, prazo, responsável.
  app.patch<{
    Params: { id: string };
    Body: { concluido?: boolean; titulo?: string; prazo?: string | null; responsavel_id?: string | null };
  }>('/api/gc/checklist/:id', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const item = await queryOne<{ gc_cliente_jornada_id: string | null; titulo: string; recorrente_chave: string | null }>(
      'SELECT gc_cliente_jornada_id, titulo, recorrente_chave FROM gc_checklist_itens WHERE id = $1',
      [req.params.id]
    );
    if (!item) return reply.status(404).send({ message: 'Item não encontrado' });

    const { concluido, titulo, prazo, responsavel_id } = req.body ?? {};
    // Relatório publicado e alinhamento do mês se marcam sozinhos, a partir dos fatos (o relatório
    // publicado; a nota de reunião/alinhamento). Marcar à mão deixaria o item mentir.
    const automatico =
      (item.gc_cliente_jornada_id !== null &&
        ['Relatório do mês publicado', 'Alinhamento mensal com o cliente'].includes(item.titulo)) ||
      item.recorrente_chave === 'relatorio' ||
      item.recorrente_chave === 'alinhamento';
    if (automatico && concluido !== undefined) {
      return reply.status(409).send({
        message: 'Esse item se marca sozinho: o relatório precisa ser publicado, ou uma nota de "Reunião/alinhamento" registrada.',
      });
    }
    const sets: string[] = [];
    const params: unknown[] = [];
    let i = 1;
    if (concluido !== undefined) {
      sets.push(`concluido = $${i++}`); params.push(concluido);
      // Quem marcou e quando só fazem sentido no item marcado — desmarcar limpa os dois.
      sets.push(`concluido_por = $${i++}`); params.push(concluido ? sub : null);
      sets.push(`concluido_em = ${concluido ? 'NOW()' : 'NULL'}`);
    }
    if (titulo !== undefined) { sets.push(`titulo = $${i++}`); params.push(titulo); }
    if (prazo !== undefined) { sets.push(`prazo = $${i++}`); params.push(prazo || null); }
    if (responsavel_id !== undefined) { sets.push(`responsavel_id = $${i++}`); params.push(responsavel_id || null); }
    if (!sets.length) return reply.status(400).send({ message: 'Nada para atualizar' });

    params.push(req.params.id);
    const atualizado = await queryOne(
      `UPDATE gc_checklist_itens SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${i} RETURNING *`,
      params
    );
    if (concluido !== undefined && item.gc_cliente_jornada_id) {
      await recalcularEtapa(item.gc_cliente_jornada_id, sub);
    }
    return atualizado;
  });

  app.delete<{ Params: { id: string } }>('/api/gc/checklist/:id', autenticado, async (req, reply) => {
    const apagado = await queryOne<{ gc_cliente_jornada_id: string | null }>(
      'DELETE FROM gc_checklist_itens WHERE id = $1 RETURNING gc_cliente_jornada_id',
      [req.params.id]
    );
    if (!apagado) return reply.status(404).send({ message: 'Item não encontrado' });
    if (apagado.gc_cliente_jornada_id) await recalcularEtapa(apagado.gc_cliente_jornada_id);
    return reply.status(204).send();
  });

  // ------------------------------------------------------------------ histórico
  app.post<{
    Params: { id: string };
    Body: {
      tipo?: string; reuniao_tipo?: string | null; titulo?: string; descricao?: string; fixado?: boolean;
      no_portal?: boolean;
      anexos?: { id: string; name: string; type: string; size: number; dataUrl: string }[];
    };
  }>('/api/gc/clientes/:id/historico', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const { tipo, titulo, descricao, fixado, anexos } = req.body ?? {};
    const reuniaoTipo = tipo === 'reuniao' ? (req.body?.reuniao_tipo ?? 'alinhamento') : null;
    if (reuniaoTipo && !REUNIAO_TIPOS.includes(reuniaoTipo)) {
      return reply.status(400).send({ message: 'Tipo de reunião inválido' });
    }
    const comAnexo = Array.isArray(anexos) && anexos.length > 0;
    // Print colado sem texto é um registro válido ("olha o que apareceu no painel") — por isso o
    // anexo também conta como conteúdo.
    if (!descricao?.trim() && !titulo?.trim() && !comAnexo) {
      return reply.status(400).send({ message: 'Escreva algo ou anexe um print' });
    }
    const criado = await queryOne(
      `INSERT INTO gc_historico (gc_cliente_id, tipo, reuniao_tipo, titulo, descricao, autor_id, fixado, anexos, no_portal)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`,
      [
        req.params.id, tipo ?? 'nota', reuniaoTipo, titulo ?? '', descricao ?? '', sub, fixado ?? false,
        JSON.stringify(anexos ?? []), req.body?.no_portal === true,
      ]
    );
    await sincronizarRotinaAutomatica(req.params.id);
    return reply.status(201).send(criado);
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/gc/historico/:id',
    autenticado,
    async (req, reply) => {
      const corpo = { ...(req.body ?? {}) };
      // Subtipo só existe em reunião: virou outro tipo, zera; virou reunião sem subtipo, é alinhamento.
      if (corpo.tipo !== undefined && corpo.tipo !== 'reuniao') corpo.reuniao_tipo = null;
      else if (corpo.tipo === 'reuniao' && corpo.reuniao_tipo == null) corpo.reuniao_tipo = 'alinhamento';
      if (corpo.reuniao_tipo != null && !REUNIAO_TIPOS.includes(String(corpo.reuniao_tipo))) {
        return reply.status(400).send({ message: 'Tipo de reunião inválido' });
      }
      // JSONB precisa chegar como texto JSON; mandar o array cru viraria "{...}" do Postgres.
      if (corpo.anexos !== undefined) corpo.anexos = JSON.stringify(corpo.anexos);
      if (corpo.no_portal !== undefined) corpo.no_portal = corpo.no_portal === true;
      const { sets, params } = montarUpdate(
        ['tipo', 'reuniao_tipo', 'titulo', 'descricao', 'fixado', 'anexos', 'no_portal'],
        corpo
      );
      if (!sets.length) return reply.status(400).send({ message: 'Nada para atualizar' });
      params.push(req.params.id);
      const atualizado = await queryOne(
        `UPDATE gc_historico SET ${sets.join(', ')}, updated_at = NOW()
         WHERE id = $${params.length} RETURNING *`,
        params
      );
      if (!atualizado) return reply.status(404).send({ message: 'Registro não encontrado' });
      await sincronizarRotinaAutomatica((atualizado as { gc_cliente_id: string }).gc_cliente_id);
      return atualizado;
    }
  );

  app.delete<{ Params: { id: string } }>('/api/gc/historico/:id', autenticado, async (req, reply) => {
    const apagado = await queryOne<{ gc_cliente_id: string }>(
      'DELETE FROM gc_historico WHERE id = $1 RETURNING gc_cliente_id',
      [req.params.id]
    );
    if (!apagado) return reply.status(404).send({ message: 'Registro não encontrado' });
    await sincronizarRotinaAutomatica(apagado.gc_cliente_id);
    return reply.status(204).send();
  });

  // ------------------------------------------------------------------ infos do mês ("Adicionar info")
  // GET /api/gc/clientes/:id/infos?periodo=YYYY-MM-DD — as informações livres do mês (ou de todos, sem período).
  app.get<{ Params: { id: string }; Querystring: { periodo?: string } }>(
    '/api/gc/clientes/:id/infos',
    autenticado,
    async (req) => {
      return query(
        `SELECT i.id, i.gc_cliente_id, to_char(i.periodo_inicio, 'YYYY-MM-DD') AS periodo_inicio, i.titulo, i.valor,
                i.observacao, i.no_relatorio, i.created_at, p.name AS autor_nome
         FROM gc_infos_mes i LEFT JOIN profiles p ON p.id = i.autor_id
         WHERE i.gc_cliente_id = $1 AND ($2::date IS NULL OR i.periodo_inicio = $2::date)
         ORDER BY i.periodo_inicio DESC, i.created_at`,
        [req.params.id, req.query.periodo ? req.query.periodo.slice(0, 10) : null]
      );
    }
  );

  app.post<{
    Params: { id: string };
    Body: { periodo_inicio?: string; titulo?: string; valor?: string; observacao?: string; no_relatorio?: boolean };
  }>('/api/gc/clientes/:id/infos', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const b = req.body ?? {};
    if (!b.titulo?.trim()) return reply.status(400).send({ message: 'Dê um título à informação' });
    if (!b.periodo_inicio || !/^\d{4}-\d{2}-\d{2}/.test(b.periodo_inicio)) {
      return reply.status(400).send({ message: 'periodo_inicio é obrigatório' });
    }
    const criada = await queryOne(
      `INSERT INTO gc_infos_mes (gc_cliente_id, periodo_inicio, titulo, valor, observacao, no_relatorio, autor_id)
       VALUES ($1, $2::date, $3, $4, $5, $6, $7)
       RETURNING id, gc_cliente_id, to_char(periodo_inicio, 'YYYY-MM-DD') AS periodo_inicio, titulo, valor,
                 observacao, no_relatorio, created_at`,
      [req.params.id, b.periodo_inicio.slice(0, 10), b.titulo.trim(), (b.valor ?? '').trim(), (b.observacao ?? '').trim(), Boolean(b.no_relatorio), sub]
    );
    return reply.status(201).send(criada);
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/gc/infos/:id',
    autenticado,
    async (req, reply) => {
      const corpo = { ...(req.body ?? {}) };
      if (typeof corpo.titulo === 'string' && !corpo.titulo.trim()) {
        return reply.status(400).send({ message: 'O título não pode ficar vazio' });
      }
      const { sets, params } = montarUpdate(['titulo', 'valor', 'observacao', 'no_relatorio'], corpo);
      if (!sets.length) return reply.status(400).send({ message: 'Nada para atualizar' });
      params.push(req.params.id);
      const atualizada = await queryOne(
        `UPDATE gc_infos_mes SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${params.length}
         RETURNING id, gc_cliente_id, to_char(periodo_inicio, 'YYYY-MM-DD') AS periodo_inicio, titulo, valor,
                   observacao, no_relatorio, created_at`,
        params
      );
      if (!atualizada) return reply.status(404).send({ message: 'Informação não encontrada' });
      return atualizada;
    }
  );

  app.delete<{ Params: { id: string } }>('/api/gc/infos/:id', autenticado, async (req, reply) => {
    const apagada = await queryOne('DELETE FROM gc_infos_mes WHERE id = $1 RETURNING id', [req.params.id]);
    if (!apagada) return reply.status(404).send({ message: 'Informação não encontrada' });
    return reply.status(204).send();
  });

  // ------------------------------------------------------------------ métricas
  // GET /api/gc/clientes/:id/metricas — tudo o que já foi lançado, do mês mais novo pro mais
  // velho. O recorte por período fica no front, que já sabe qual mês está aberto na tela.
  app.get<{ Params: { id: string } }>(
    '/api/gc/clientes/:id/metricas',
    autenticado,
    async (req) => {
      return query(
        `SELECT * FROM gc_metricas WHERE gc_cliente_id = $1
         ORDER BY periodo_inicio DESC, chave`,
        [req.params.id]
      );
    }
  );

  // PUT /api/gc/metricas — grava o mês inteiro de uma vez (é como a tela edita: uma coluna por
  // métrica, um botão de salvar). Chave vazia ou valor em branco APAGA o lançamento, em vez de
  // gravar zero: zero é um número que a pessoa digitou, branco é "não sei".
  app.put<{
    Body: {
      gc_cliente_id?: string; gc_servico_id?: string | null;
      periodo_inicio?: string; periodo_fim?: string; fonte?: string;
      valores?: Record<string, number | string | null>;
      /** A pessoa viu os avisos de números incoerentes e quer salvar mesmo assim. */
      confirmar_avisos?: boolean;
    };
  }>('/api/gc/metricas', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const {
      gc_cliente_id, gc_servico_id, periodo_inicio, periodo_fim, fonte, valores, confirmar_avisos,
    } = req.body ?? {};
    if (!gc_cliente_id || !periodo_inicio || !periodo_fim) {
      return reply.status(400).send({ message: 'Informe o cliente e o período' });
    }
    const origem = fonte ?? 'manual';

    // Número impossível (cliques acima de impressões...) só entra com confirmação explícita. A tela
    // já avisa, mas a regra vale AQUI: é o que impede a API direta de gravar sem ninguém ter visto.
    if (!confirmar_avisos) {
      const avisos = validarMetricas(await valoresFinais(gc_cliente_id, periodo_inicio, origem, valores ?? {}));
      if (avisos.length > 0) {
        return reply.status(409).send({
          message: 'Esses números não batem: ' + avisos.join('; '),
          avisos,
          exige_confirmacao: true,
        });
      }
    }
    for (const [chave, valor] of Object.entries(valores ?? {})) {
      if (valor === null || valor === undefined || valor === '') {
        await query(
          `DELETE FROM gc_metricas
           WHERE gc_cliente_id = $1 AND periodo_inicio = $2 AND periodo_fim = $3 AND fonte = $4 AND chave = $5`,
          [gc_cliente_id, periodo_inicio, periodo_fim, origem, chave]
        );
        continue;
      }
      await query(
        `INSERT INTO gc_metricas
           (gc_cliente_id, gc_servico_id, periodo_inicio, periodo_fim, fonte, chave, valor, criado_por)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
         ON CONFLICT (gc_cliente_id, periodo_inicio, periodo_fim, fonte, chave)
         DO UPDATE SET valor = EXCLUDED.valor, gc_servico_id = EXCLUDED.gc_servico_id,
                       criado_por = EXCLUDED.criado_por, updated_at = NOW()`,
        [gc_cliente_id, gc_servico_id || null, periodo_inicio, periodo_fim, origem, chave, Number(valor), sub]
      );
    }
    return query(
      `SELECT * FROM gc_metricas
       WHERE gc_cliente_id = $1 AND periodo_inicio = $2 AND periodo_fim = $3
       ORDER BY chave`,
      [gc_cliente_id, periodo_inicio, periodo_fim]
    );
  });

  // PUT /api/gc/metricas/lote — grava o mês de VÁRIOS clientes de uma vez (a grade "Lançar mês" da
  // tela de Tráfego). Tudo numa transação: ou entra o mês inteiro, ou nada — meio mês gravado
  // deixaria a carteira com uns clientes atualizados e outros não, sem ninguém saber quais.
  // Mesma regra do lançamento individual: valor vazio APAGA o lançamento, zero é um número.
  app.put<{
    Body: {
      periodo?: string;
      linhas?: { gc_cliente_id: string; valores: Record<string, number | string | null> }[];
      confirmar_avisos?: boolean;
    };
  }>('/api/gc/metricas/lote', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const { periodo, linhas, confirmar_avisos } = req.body ?? {};
    if (!periodo || !/^\d{4}-\d{2}$/.test(periodo)) {
      return reply.status(400).send({ message: 'periodo deve ser YYYY-MM' });
    }
    if (!Array.isArray(linhas) || linhas.length === 0) {
      return reply.status(400).send({ message: 'Nenhuma linha pra salvar' });
    }
    const [inicio] = mesesDeReferencia(periodo);

    // Mesma regra do lançamento individual, por cliente, com o nome na frente de cada aviso.
    if (!confirmar_avisos) {
      const avisos: string[] = [];
      for (const linha of linhas) {
        const achados = validarMetricas(
          await valoresFinais(linha.gc_cliente_id, inicio, 'manual', linha.valores ?? {})
        );
        if (achados.length === 0) continue;
        const cli = await queryOne<{ nome_empresa: string }>(
          'SELECT nome_empresa FROM gc_clientes WHERE id = $1',
          [linha.gc_cliente_id]
        );
        for (const a of achados) avisos.push(`${cli?.nome_empresa ?? 'Cliente'}: ${a}`);
      }
      if (avisos.length > 0) {
        return reply.status(409).send({
          message: 'Esses números não batem: ' + avisos.join('; '),
          avisos,
          exige_confirmacao: true,
        });
      }
    }

    let gravados = 0;
    let apagados = 0;
    await withTransaction(async (client) => {
      for (const linha of linhas) {
        for (const [chave, valor] of Object.entries(linha.valores ?? {})) {
          if (valor === null || valor === undefined || valor === '') {
            const r = await client.query(
              `DELETE FROM gc_metricas
               WHERE gc_cliente_id = $1 AND periodo_inicio = $2::date AND fonte = 'manual' AND chave = $3`,
              [linha.gc_cliente_id, inicio, chave]
            );
            apagados += r.rowCount ?? 0;
            continue;
          }
          await client.query(
            `INSERT INTO gc_metricas
               (gc_cliente_id, periodo_inicio, periodo_fim, fonte, chave, valor, criado_por)
             VALUES ($1, $2::date, (date_trunc('month', $2::date) + INTERVAL '1 month - 1 day')::date,
                     'manual', $3, $4, $5)
             ON CONFLICT (gc_cliente_id, periodo_inicio, periodo_fim, fonte, chave)
             DO UPDATE SET valor = EXCLUDED.valor, criado_por = EXCLUDED.criado_por, updated_at = NOW()`,
            [linha.gc_cliente_id, inicio, chave, Number(valor), sub]
          );
          gravados++;
        }
      }
    });
    return { clientes: linhas.length, gravados, apagados };
  });

  // GET /api/gc/trafego?periodo=YYYY-MM — a visão de todos os clientes num mês, uma linha por
  // cliente. Os números vêm pivotados ({ leads: 42, investimento: 1500 }) porque cada cliente
  // preenche um conjunto diferente de métricas, e a tela monta as colunas a partir disso.
  app.get<{ Querystring: { periodo?: string } }>('/api/gc/trafego', autenticado, async (req, reply) => {
    const periodo = req.query.periodo ?? '';
    if (!/^\d{4}-\d{2}$/.test(periodo)) {
      return reply.status(400).send({ message: 'periodo deve ser YYYY-MM' });
    }
    // Mesma consulta da lista: a tela de Tráfego mostra o semáforo do mesmo jeito, e dois
    // caminhos diferentes pros mesmos números é como eles começam a discordar.
    const [mes, anterior] = mesesDeReferencia(periodo);
    return query(
      `${SQL_CLIENTES} WHERE c.status <> 'encerrado' AND ${sqlSoDoGestor(req.user as UsuarioGc)} ORDER BY c.nome_empresa`,
      [mes, anterior]
    );
  });

  // ------------------------------------------------------------------ metas
  app.get<{ Params: { id: string } }>('/api/gc/clientes/:id/metas', autenticado, async (req) => {
    return query(
      `SELECT * FROM gc_metas WHERE gc_cliente_id = $1
       ORDER BY CASE horizonte WHEN 'mes' THEN 0 WHEN '6_meses' THEN 1 ELSE 2 END, created_at`,
      [req.params.id]
    );
  });

  app.post<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/gc/clientes/:id/metas',
    autenticado,
    async (req, reply) => {
      const b = req.body ?? {};
      if (!b.chave_metrica) return reply.status(400).send({ message: 'chave_metrica é obrigatória' });
      const criada = await queryOne(
        `INSERT INTO gc_metas
           (gc_cliente_id, chave_metrica, valor_base, data_base, valor_meta, prazo, horizonte)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [
          req.params.id, b.chave_metrica, Number(b.valor_base ?? 0) || 0, b.data_base || null,
          Number(b.valor_meta ?? 0) || 0, b.prazo || null, b.horizonte || 'mes',
        ]
      );
      return reply.status(201).send(criada);
    }
  );

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/gc/metas/:id',
    autenticado,
    async (req, reply) => {
      const { sets, params } = montarUpdate(
        ['chave_metrica', 'valor_base', 'data_base', 'valor_meta', 'prazo', 'status', 'horizonte'],
        req.body ?? {}
      );
      if (!sets.length) return reply.status(400).send({ message: 'Nada para atualizar' });
      params.push(req.params.id);
      const atualizada = await queryOne(
        `UPDATE gc_metas SET ${sets.join(', ')}, updated_at = NOW()
         WHERE id = $${params.length} RETURNING *`,
        params
      );
      if (!atualizada) return reply.status(404).send({ message: 'Meta não encontrada' });
      return atualizada;
    }
  );

  app.delete<{ Params: { id: string } }>('/api/gc/metas/:id', autenticado, async (req, reply) => {
    const apagada = await queryOne('DELETE FROM gc_metas WHERE id = $1 RETURNING id', [req.params.id]);
    if (!apagada) return reply.status(404).send({ message: 'Meta não encontrada' });
    return reply.status(204).send();
  });

  // ------------------------------------------------------------------ estratégias
  // POST /api/gc/clientes/:id/estrategias — aplica uma estratégia modelo (com os passos dela
  // viram checklist) ou cria uma em branco. Igual à jornada, nome e passos são COPIADOS: mexer no
  // modelo depois não reescreve o que já foi aplicado num cliente.
  app.post<{
    Params: { id: string };
    Body: { estrategia_modelo_id?: string; nome?: string; objetivo?: string; responsavel_id?: string | null; data_inicio?: string | null };
  }>('/api/gc/clientes/:id/estrategias', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const b = req.body ?? {};

    let nome = (b.nome ?? '').trim();
    let objetivo = b.objetivo ?? '';
    let passos: { titulo: string; ordem: number }[] = [];
    if (b.estrategia_modelo_id) {
      const modelo = await queryOne<{ nome: string; descricao: string }>(
        'SELECT nome, descricao FROM gc_estrategias_modelo WHERE id = $1',
        [b.estrategia_modelo_id]
      );
      if (!modelo) return reply.status(404).send({ message: 'Estratégia modelo não encontrada' });
      nome = nome || modelo.nome;
      objetivo = objetivo || modelo.descricao;
      passos = await query<{ titulo: string; ordem: number }>(
        'SELECT titulo, ordem FROM gc_estrategias_modelo_itens WHERE estrategia_modelo_id = $1 ORDER BY ordem',
        [b.estrategia_modelo_id]
      );
    }
    if (!nome) return reply.status(400).send({ message: 'Informe o nome da estratégia' });

    const criada = await withTransaction(async (client) => {
      const { rows: nova } = await client.query(
        `INSERT INTO gc_cliente_estrategias
           (gc_cliente_id, estrategia_modelo_id, nome, objetivo, responsavel_id, data_inicio)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [
          req.params.id, b.estrategia_modelo_id || null, nome, objetivo,
          b.responsavel_id || null, b.data_inicio || null,
        ]
      );
      for (const passo of passos) {
        await client.query(
          `INSERT INTO gc_checklist_itens (gc_cliente_id, gc_cliente_estrategia_id, titulo, ordem)
           VALUES ($1, $2, $3, $4)`,
          [req.params.id, nova[0].id, passo.titulo, passo.ordem]
        );
      }
      return nova[0];
    });

    await registrarEvento(req.params.id, `Estratégia aplicada: ${criada.nome}`, '', sub);
    return reply.status(201).send(criada);
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/gc/estrategias/:id',
    autenticado,
    async (req, reply) => {
      const { sets, params } = montarUpdate(
        ['nome', 'objetivo', 'status', 'data_inicio', 'responsavel_id'],
        req.body ?? {}
      );
      if (!sets.length) return reply.status(400).send({ message: 'Nada para atualizar' });
      params.push(req.params.id);
      const atualizada = await queryOne(
        `UPDATE gc_cliente_estrategias SET ${sets.join(', ')}, updated_at = NOW()
         WHERE id = $${params.length} RETURNING *`,
        params
      );
      if (!atualizada) return reply.status(404).send({ message: 'Estratégia não encontrada' });
      return atualizada;
    }
  );

  app.delete<{ Params: { id: string } }>('/api/gc/estrategias/:id', autenticado, async (req, reply) => {
    const apagada = await queryOne('DELETE FROM gc_cliente_estrategias WHERE id = $1 RETURNING id', [
      req.params.id,
    ]);
    if (!apagada) return reply.status(404).send({ message: 'Estratégia não encontrada' });
    return reply.status(204).send();
  });

  // ------------------------------------------------------------------ gestão dos modelos de estratégia
  // Criar, editar e desativar os MODELOS. Aplicar um modelo num cliente COPIA nome e passos, então
  // mexer aqui não reescreve o que já está rodando em ninguém — por isso editar é seguro e não
  // existe "excluir": o que não serve mais é desativado e some dos seletores, sem apagar a origem
  // das estratégias que já foram aplicadas.
  const TIPOS_SERVICO_VALIDOS = ['trafego_meta', 'trafego_google', 'central_ia', 'site', 'automacao', 'outro'];

  app.post<{
    Body: { nome?: string; descricao?: string; servico_tipo?: string | null; passos?: string[] };
  }>('/api/gc/modelos/estrategias', autenticado, async (req, reply) => {
    const { nome, descricao, servico_tipo, passos } = req.body ?? {};
    if (!nome?.trim()) return reply.status(400).send({ message: 'Dê um nome pra estratégia' });
    if (servico_tipo && !TIPOS_SERVICO_VALIDOS.includes(servico_tipo)) {
      return reply.status(400).send({ message: 'Tipo de serviço inválido' });
    }
    const criado = await withTransaction(async (client) => {
      const { rows } = await client.query(
        `INSERT INTO gc_estrategias_modelo (nome, descricao, servico_tipo)
         VALUES ($1, $2, $3) RETURNING *`,
        [nome.trim(), descricao ?? '', servico_tipo || null]
      );
      for (const [i, titulo] of (passos ?? []).filter((t) => t?.trim()).entries()) {
        await client.query(
          'INSERT INTO gc_estrategias_modelo_itens (estrategia_modelo_id, titulo, ordem) VALUES ($1, $2, $3)',
          [rows[0].id, titulo.trim(), i]
        );
      }
      return rows[0];
    });
    return reply.status(201).send(criado);
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/gc/modelos/estrategias/:id',
    autenticado,
    async (req, reply) => {
      const corpo = { ...(req.body ?? {}) };
      if (corpo.servico_tipo && !TIPOS_SERVICO_VALIDOS.includes(String(corpo.servico_tipo))) {
        return reply.status(400).send({ message: 'Tipo de serviço inválido' });
      }
      if (typeof corpo.nome === 'string' && !corpo.nome.trim()) {
        return reply.status(400).send({ message: 'O nome não pode ficar vazio' });
      }
      const { sets, params } = montarUpdate(['nome', 'descricao', 'servico_tipo', 'ativo'], corpo);
      if (!sets.length) return reply.status(400).send({ message: 'Nada para atualizar' });
      params.push(req.params.id);
      const atualizado = await queryOne(
        `UPDATE gc_estrategias_modelo SET ${sets.join(', ')}, updated_at = NOW()
         WHERE id = $${params.length} RETURNING *`,
        params
      );
      if (!atualizado) return reply.status(404).send({ message: 'Modelo não encontrado' });
      return atualizado;
    }
  );

  app.post<{ Params: { id: string }; Body: { titulo?: string } }>(
    '/api/gc/modelos/estrategias/:id/passos',
    autenticado,
    async (req, reply) => {
      const titulo = req.body?.titulo?.trim();
      if (!titulo) return reply.status(400).send({ message: 'Escreva o passo' });
      const criado = await queryOne(
        `INSERT INTO gc_estrategias_modelo_itens (estrategia_modelo_id, titulo, ordem)
         VALUES ($1, $2, (SELECT COALESCE(MAX(ordem), -1) + 1 FROM gc_estrategias_modelo_itens
                          WHERE estrategia_modelo_id = $1))
         RETURNING *`,
        [req.params.id, titulo]
      );
      return reply.status(201).send(criado);
    }
  );

  // PUT .../passos/ordem — define a ordem dos passos de uma vez, pela lista de ids na ordem nova.
  app.put<{ Params: { id: string }; Body: { ids?: string[] } }>(
    '/api/gc/modelos/estrategias/:id/passos/ordem',
    autenticado,
    async (req, reply) => {
      const ids = req.body?.ids;
      if (!Array.isArray(ids)) return reply.status(400).send({ message: 'ids é obrigatório' });
      await withTransaction(async (client) => {
        for (const [i, id] of ids.entries()) {
          await client.query(
            `UPDATE gc_estrategias_modelo_itens SET ordem = $1, updated_at = NOW()
             WHERE id = $2 AND estrategia_modelo_id = $3`,
            [i, id, req.params.id]
          );
        }
      });
      return { ok: true };
    }
  );

  app.patch<{ Params: { id: string }; Body: { titulo?: string } }>(
    '/api/gc/modelos/passos/:id',
    autenticado,
    async (req, reply) => {
      const titulo = req.body?.titulo?.trim();
      if (!titulo) return reply.status(400).send({ message: 'O passo não pode ficar vazio' });
      const atualizado = await queryOne(
        'UPDATE gc_estrategias_modelo_itens SET titulo = $1, updated_at = NOW() WHERE id = $2 RETURNING *',
        [titulo, req.params.id]
      );
      if (!atualizado) return reply.status(404).send({ message: 'Passo não encontrado' });
      return atualizado;
    }
  );

  app.delete<{ Params: { id: string } }>('/api/gc/modelos/passos/:id', autenticado, async (req, reply) => {
    const apagado = await queryOne('DELETE FROM gc_estrategias_modelo_itens WHERE id = $1 RETURNING id', [
      req.params.id,
    ]);
    if (!apagado) return reply.status(404).send({ message: 'Passo não encontrado' });
    return reply.status(204).send();
  });

  // ------------------------------------------------------------------ pendências (todos os clientes)
  // GET /api/gc/pendencias — os itens de checklist ABERTOS de todos os clientes que contam (ativos e
  // não-teste), numa lista só: é o "o que está pendente na carteira?" sem abrir cliente por cliente.
  //
  // O responsável efetivo cai em cascata — item, depois etapa/estratégia, depois o cliente —,
  // porque quase ninguém atribui item por item, e filtrar só pelo campo do item deixaria quase
  // tudo "sem responsável". Atraso é comparado em horário de Brasília.
  app.get('/api/gc/pendencias', autenticado, async (req) => {
    await garantirRecorrentes();
    await sincronizarRotinaAutomatica();
    const itens = await query<{ prazo: string | null; atrasado: boolean; cliente_nome: string }>(
      `SELECT i.id, i.titulo, i.prazo, i.ordem,
         c.id AS cliente_id, c.nome_empresa AS cliente_nome,
         CASE WHEN i.recorrente_chave IS NOT NULL THEN 'rotina'
              WHEN i.gc_cliente_jornada_id IS NOT NULL THEN 'jornada'
              ELSE 'estrategia' END AS origem,
         COALESCE(j.nome, e.nome, 'Rotina mensal') AS origem_nome,
         COALESCE(i.responsavel_id, j.responsavel_id, e.responsavel_id, c.responsavel_id) AS responsavel_id,
         pr.name AS responsavel_nome,
         (i.prazo IS NOT NULL AND i.prazo < ${HOJE}) AS atrasado
       FROM gc_checklist_itens i
       JOIN gc_clientes c ON c.id = i.gc_cliente_id
       LEFT JOIN gc_cliente_jornada j ON j.id = i.gc_cliente_jornada_id
       LEFT JOIN gc_cliente_estrategias e ON e.id = i.gc_cliente_estrategia_id
       LEFT JOIN profiles pr
         ON pr.id = COALESCE(i.responsavel_id, j.responsavel_id, e.responsavel_id, c.responsavel_id)
       WHERE NOT i.concluido
         AND c.status = 'ativo' AND NOT c.fora_dos_totais
         AND ${sqlSoDoGestor(req.user as UsuarioGc)}
         -- Etapa que ainda nem começou não é pendência de ninguém agora: o checklist dela só vira
         -- trabalho quando a etapa abre. Estratégia aplicada entra sempre.
         AND (j.id IS NULL OR j.status <> 'pendente')
         -- Itens automáticos da jornada têm a rotina mensal como pendência de verdade.
         AND NOT (i.gc_cliente_jornada_id IS NOT NULL AND i.titulo IN ${TITULOS_AUTOMATICOS_SQL})
       ORDER BY (i.prazo IS NOT NULL AND i.prazo < ${HOJE}) DESC, i.prazo ASC NULLS LAST,
                c.nome_empresa, i.ordem
       LIMIT 1000`
    );
    // (O lembrete "completar planejamento" saiu junto com o planejamento em formulário.)
    return [...itens].sort((a, b) => {
      if (a.atrasado !== b.atrasado) return a.atrasado ? -1 : 1;
      if (a.prazo !== b.prazo) return a.prazo === null ? 1 : b.prazo === null ? -1 : String(a.prazo).localeCompare(String(b.prazo));
      return String(a.cliente_nome).localeCompare(String(b.cliente_nome));
    });
  });

  // ------------------------------------------------------------------ avaliação do gestor
  // GET /api/gc/clientes/:id/avaliacoes — a régua do cliente mês a mês, pra ver se melhorou.
  app.get<{ Params: { id: string } }>('/api/gc/clientes/:id/avaliacoes', autenticado, async (req) => {
    return query(
      `SELECT a.*, p.name AS autor_nome
       FROM gc_avaliacoes a LEFT JOIN profiles p ON p.id = a.autor_id
       WHERE a.gc_cliente_id = $1 ORDER BY a.periodo_inicio DESC`,
      [req.params.id]
    );
  });

  // PUT /api/gc/clientes/:id/avaliacao — como ESTÁ o resultado, na opinião de quem acompanha.
  // Sem período no corpo, vale o mês de hoje em Brasília: é o caso de sempre, e obrigar a tela a
  // mandar a data só criaria chance de ela mandar o mês errado na virada.
  app.put<{
    Params: { id: string };
    Body: { nivel?: string; comentario?: string; periodo?: string };
  }>('/api/gc/clientes/:id/avaliacao', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const { nivel, comentario, periodo } = req.body ?? {};
    if (!nivel || !['otimo', 'bom', 'regular', 'ruim'].includes(nivel)) {
      return reply.status(400).send({ message: 'nivel deve ser otimo, bom, regular ou ruim' });
    }
    const [inicio] = mesesDeReferencia(periodo);

    const anterior = await queryOne<{ nivel: string }>(
      'SELECT nivel FROM gc_avaliacoes WHERE gc_cliente_id = $1 AND periodo_inicio = $2',
      [req.params.id, inicio]
    );
    const salva = await queryOne<{ nivel: string }>(
      `INSERT INTO gc_avaliacoes (gc_cliente_id, periodo_inicio, periodo_fim, nivel, comentario, autor_id)
       VALUES ($1, $2, (date_trunc('month', $2::date) + INTERVAL '1 month - 1 day')::date, $3, $4, $5)
       ON CONFLICT (gc_cliente_id, periodo_inicio, periodo_fim)
       DO UPDATE SET nivel = EXCLUDED.nivel, comentario = EXCLUDED.comentario,
                     autor_id = EXCLUDED.autor_id, updated_at = NOW()
       RETURNING *`,
      [req.params.id, inicio, nivel, comentario ?? '', sub]
    );

    // Só registra quando a nota MUDA: salvar o comentário de novo não é um acontecimento, e o
    // histórico viraria uma lista de "avaliou como bom" repetida.
    if (anterior?.nivel !== nivel) {
      await registrarEvento(
        req.params.id,
        `Resultado de ${String(inicio).slice(0, 7).split('-').reverse().join('/')}: ${nivel}`,
        comentario ?? '',
        sub
      );
    }
    return salva;
  });

  app.delete<{ Params: { id: string }; Querystring: { periodo?: string } }>(
    '/api/gc/clientes/:id/avaliacao',
    autenticado,
    async (req, reply) => {
      const [inicio] = mesesDeReferencia(req.query.periodo);
      const apagada = await queryOne(
        'DELETE FROM gc_avaliacoes WHERE gc_cliente_id = $1 AND periodo_inicio = $2 RETURNING id',
        [req.params.id, inicio]
      );
      if (!apagada) return reply.status(404).send({ message: 'Esse mês não tem avaliação' });
      return reply.status(204).send();
    }
  );

  // ------------------------------------------------------------------ planejamento do cliente
  type Num = number | null;
  const numero = (v: unknown): Num => {
    if (v === null || v === undefined || v === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  const texto = (v: unknown): string => (typeof v === 'string' ? v : '');

  /** O planejamento do cliente no formato que a tela edita: ponto A, textos e metas por horizonte. */
  async function lerPlanejamento(clienteId: string) {
    const p = await queryOne<Record<string, unknown>>(
      `SELECT situacao_atual, leads_mes, investimento_mes, vendas_mes, faturamento_mensal,
              to_char(data_diagnostico, 'YYYY-MM-DD') AS data_diagnostico,
              aguardando_cliente, to_char(lembrar_em, 'YYYY-MM-DD') AS lembrar_em,
              mes1_investimento, mes1_vendas, mes1_faturamento, cpl_medio, funil,
              portal_ativo, portal_mostrar_situacao, portal_mostrar_objetivo, origens
       FROM gc_planejamento WHERE gc_cliente_id = $1`,
      [clienteId]
    );
    // A estratégia e as premissas são UM texto só ("Estratégia e premissas"), guardado na coluna da estratégia.
    const cenarios = await query<{ horizonte: string; onde_quer_chegar: string; estrategia: string }>(
      'SELECT horizonte, onde_quer_chegar, estrategia FROM gc_planejamento_cenarios WHERE gc_cliente_id = $1',
      [clienteId]
    );
    // Se existirem duas metas ativas da mesma métrica e horizonte (dá pra criar na aba antiga), vale
    // a mais recente — é a que o editor atualiza. CPL e ROAS não entram: são calculados na tela.
    const metas = await query<{ horizonte: string; chave_metrica: string; valor_meta: string }>(
      `SELECT DISTINCT ON (horizonte, chave_metrica) horizonte, chave_metrica, valor_meta
       FROM gc_metas
       WHERE gc_cliente_id = $1 AND status = 'ativa' AND horizonte = ANY($2) AND chave_metrica = ANY($3)
       ORDER BY horizonte, chave_metrica, created_at DESC`,
      [clienteId, [...HORIZONTES_PLANEJAMENTO], [...CHAVES_DIGITADAS]]
    );
    const porHorizonte: Record<string, {
      onde_quer_chegar: string; estrategia: string; metas: Record<string, number>;
    }> = {};
    for (const h of HORIZONTES_PLANEJAMENTO) {
      const t = cenarios.find((c) => c.horizonte === h);
      porHorizonte[h] = {
        onde_quer_chegar: t?.onde_quer_chegar ?? '',
        estrategia: t?.estrategia ?? '',
        metas: Object.fromEntries(
          metas.filter((m) => m.horizonte === h).map((m) => [m.chave_metrica, Number(m.valor_meta)])
        ),
      };
    }
    const pontoA: PontoA = {
      leads_mes: numero(p?.leads_mes), investimento_mes: numero(p?.investimento_mes),
      vendas_mes: numero(p?.vendas_mes), faturamento_mensal: numero(p?.faturamento_mensal),
    };
    // A estratégia que está sendo usada hoje mora no cliente (gc_clientes), mas se edita junto do plano.
    const estrategiaUsada = await queryOne<{ estrategia_usada: string }>(
      'SELECT estrategia_usada FROM gc_clientes WHERE id = $1',
      [clienteId]
    );
    return {
      existe: !!p,
      estrategia_usada: estrategiaUsada?.estrategia_usada ?? '',
      atual: {
        situacao_atual: texto(p?.situacao_atual),
        ...pontoA,
        // Calculados: ticket = faturamento ÷ vendas; conversão = vendas ÷ leads (em %).
        ...derivadosDoPontoA(pontoA),
        data_diagnostico: (p?.data_diagnostico as string | null) ?? null,
        aguardando_cliente: Boolean(p?.aguardando_cliente),
        lembrar_em: (p?.lembrar_em as string | null) ?? null,
      },
      // O primeiro mês do plano e a premissa de CPL (os leads do mês 1 = investimento ÷ CPL médio).
      primeiro_mes: {
        investimento: numero(p?.mes1_investimento),
        vendas: numero(p?.mes1_vendas),
        faturamento: numero(p?.mes1_faturamento),
        cpl_medio: numero(p?.cpl_medio),
      },
      // A curva é sempre linear: o seletor linear/composta saiu da tela.
      curva: 'linear' as const,
      funil: limparFunil(p?.funil),
      origens: sanearOrigens(p?.origens),
      portal: {
        ativo: Boolean(p?.portal_ativo),
        mostrar_situacao: Boolean(p?.portal_mostrar_situacao),
        mostrar_objetivo: Boolean(p?.portal_mostrar_objetivo),
      },
      cenarios: porHorizonte,
    };
  }

  app.get<{ Params: { id: string } }>('/api/gc/clientes/:id/planejamento', autenticado, async (req) => {
    return lerPlanejamento(req.params.id);
  });

  app.get<{ Params: { id: string } }>(
    '/api/gc/clientes/:id/planejamento/historico',
    autenticado,
    async (req) => {
      return query(
        `SELECT h.id, h.alterado_em, h.mudancas, p.name AS autor_nome
         FROM gc_planejamento_historico h LEFT JOIN profiles p ON p.id = h.alterado_por
         WHERE h.gc_cliente_id = $1 ORDER BY h.alterado_em DESC LIMIT 100`,
        [req.params.id]
      );
    }
  );

  // ---- modelos de texto do planejamento (situação de hoje, onde quer chegar, estratégia e premissas)
  const CAMPOS_DE_MODELO = ['situacao', 'objetivo', 'estrategia'];

  app.get<{ Querystring: { todos?: string } }>('/api/gc/planejamento/modelos', autenticado, async (req) => {
    // O seletor só oferece modelo ATIVO; a janela de gestão pede "todos" pra poder reativar.
    return query(
      `SELECT id, campo, nome, texto, ordem, ativo FROM gc_planejamento_modelos
       ${req.query.todos === '1' ? '' : 'WHERE ativo'} ORDER BY campo, ordem, created_at`
    );
  });

  app.post<{ Body: { campo?: string; nome?: string; texto?: string } }>(
    '/api/gc/planejamento/modelos',
    autenticado,
    async (req, reply) => {
      const { campo, nome, texto: conteudo } = req.body ?? {};
      if (!campo || !CAMPOS_DE_MODELO.includes(campo)) return reply.status(400).send({ message: 'campo inválido' });
      if (!nome?.trim()) return reply.status(400).send({ message: 'Dê um nome ao modelo' });
      const criado = await queryOne(
        `INSERT INTO gc_planejamento_modelos (campo, nome, texto, ordem)
         VALUES ($1, $2, $3, (SELECT COALESCE(MAX(ordem), -1) + 1 FROM gc_planejamento_modelos WHERE campo = $1))
         RETURNING id, campo, nome, texto, ordem, ativo`,
        [campo, nome.trim(), conteudo ?? '']
      );
      return reply.status(201).send(criado);
    }
  );

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>(
    '/api/gc/planejamento/modelos/:id',
    autenticado,
    async (req, reply) => {
      const corpo = { ...(req.body ?? {}) };
      if (typeof corpo.nome === 'string' && !corpo.nome.trim()) {
        return reply.status(400).send({ message: 'O nome não pode ficar vazio' });
      }
      const { sets, params } = montarUpdate(['nome', 'texto', 'ordem', 'ativo'], corpo);
      if (!sets.length) return reply.status(400).send({ message: 'Nada para atualizar' });
      params.push(req.params.id);
      const atualizado = await queryOne(
        `UPDATE gc_planejamento_modelos SET ${sets.join(', ')}, updated_at = NOW()
         WHERE id = $${params.length} RETURNING id, campo, nome, texto, ordem, ativo`,
        params
      );
      if (!atualizado) return reply.status(404).send({ message: 'Modelo não encontrado' });
      return atualizado;
    }
  );

  // Modelo é só texto de apoio, sem referência de ninguém: pode apagar de verdade (o texto que já foi
  // aplicado num planejamento é cópia e continua lá).
  app.delete<{ Params: { id: string } }>('/api/gc/planejamento/modelos/:id', autenticado, async (req, reply) => {
    const apagado = await queryOne('DELETE FROM gc_planejamento_modelos WHERE id = $1 RETURNING id', [req.params.id]);
    if (!apagado) return reply.status(404).send({ message: 'Modelo não encontrado' });
    return reply.status(204).send();
  });

  app.put<{ Body: { campo?: string; ids?: string[] } }>(
    '/api/gc/planejamento/modelos/ordem',
    autenticado,
    async (req, reply) => {
      const { campo, ids } = req.body ?? {};
      if (!campo || !CAMPOS_DE_MODELO.includes(campo) || !Array.isArray(ids)) {
        return reply.status(400).send({ message: 'campo e ids são obrigatórios' });
      }
      await withTransaction(async (client) => {
        for (const [i, id] of ids.entries()) {
          await client.query(
            'UPDATE gc_planejamento_modelos SET ordem = $1, updated_at = NOW() WHERE id = $2 AND campo = $3',
            [i, id, campo]
          );
        }
      });
      return { ok: true };
    }
  );

  // GET /api/gc/clientes/:id/planejamento/previa-portal — "ver como o cliente vê". Devolve o bloco
  // "Nossa jornada" EXATAMENTE como o portal entregaria, montado pelo mesmo caminho, só que mesmo
  // com o toggle desligado — é pra conferir antes de ligar. Reflete o que está SALVO.
  app.get<{ Params: { id: string } }>(
    '/api/gc/clientes/:id/planejamento/previa-portal',
    autenticado,
    async (req) => {
      const ligado = Boolean(
        (await queryOne<{ portal_ativo: boolean }>(
          'SELECT portal_ativo FROM gc_planejamento WHERE gc_cliente_id = $1',
          [req.params.id]
        ))?.portal_ativo
      );
      return { ligado, jornada: await jornadaDoPortal(req.params.id, { ignorarToggle: true }) };
    }
  );

  // PUT /api/gc/clientes/:id/planejamento — grava o planejamento INTEIRO de uma vez: ponto A, lembrete
  // e, por horizonte, os dois textos e as quatro metas digitadas. Tudo numa transação, com o diff
  // contra o que estava gravado indo pro histórico.
  //
  // TUDO é opcional: salvar vazio, só com texto ou com parte dos números sempre funciona. Número
  // ausente vira NULL (não informado), que é diferente de zero.
  //
  // Os números das metas vão pra gc_metas (horizontes 6_meses e 12_meses), não pra tabela própria:
  //  - meta que já existe só tem o VALOR atualizado — base, data e prazo ficam como estavam, pra
  //    não mexer no progresso do que já foi combinado;
  //  - meta nova nasce com a base calculada do ponto A e o prazo a 6 ou 12 meses do diagnóstico;
  //  - campo deixado em branco no editor APAGA aquela meta (foi a pessoa que limpou), sem confirmação;
  //  - CPL e ROAS não se gravam: são calculados. Metas antigas dessas duas chaves nos horizontes de 6 e
  //    12 meses são removidas ao salvar, pra não sobrar um número que diverge do calculado.
  //
  // As opções do portal só mudam se vierem no corpo: a tela de Relatórios tem endpoint próprio pra elas.
  type CorpoPlanejamento = {
    atual?: Record<string, unknown>;
    portal?: { ativo?: boolean; mostrar_situacao?: boolean; mostrar_objetivo?: boolean };
    origens?: unknown;
    /** Opcional: só muda se vier. */
    estrategia_usada?: string;
    primeiro_mes?: Record<string, unknown>;
    funil?: unknown;
    cenarios?: Record<string, { onde_quer_chegar?: string; estrategia?: string; metas?: Record<string, unknown> }>;
  };
  const dataValida = (v: unknown): string | null =>
    typeof v === 'string' && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null;

  app.put<{ Params: { id: string }; Body: CorpoPlanejamento }>(
    '/api/gc/clientes/:id/planejamento',
    autenticado,
    async (req, reply) => {
      const { sub } = req.user as { sub: string };
      const corpo = req.body ?? {};
      const a = corpo.atual ?? {};

      const pontoA: PontoA = {
        leads_mes: numero(a.leads_mes), investimento_mes: numero(a.investimento_mes),
        vendas_mes: numero(a.vendas_mes), faturamento_mensal: numero(a.faturamento_mensal),
      };
      const NOMES: Record<string, string> = {
        leads_mes: 'Leads', investimento_mes: 'Investimento', vendas_mes: 'Vendas', faturamento_mensal: 'Faturamento',
      };
      for (const [k, v] of Object.entries(pontoA)) {
        if (v !== null && v < 0) return reply.status(400).send({ message: `${NOMES[k]} não pode ser negativo` });
      }
      for (const h of HORIZONTES_PLANEJAMENTO) {
        for (const [k, v] of Object.entries(corpo.cenarios?.[h]?.metas ?? {})) {
          const n = numero(v);
          if (n !== null && n < 0) return reply.status(400).send({ message: `A meta de ${k} não pode ser negativa` });
        }
      }
      const pm = corpo.primeiro_mes ?? {};
      const primeiroMes = {
        investimento: numero(pm.investimento), vendas: numero(pm.vendas),
        faturamento: numero(pm.faturamento), cpl_medio: numero(pm.cpl_medio),
      };
      for (const [k, v] of Object.entries(primeiroMes)) {
        if (v !== null && v < 0) return reply.status(400).send({ message: `${k === 'cpl_medio' ? 'O CPL médio' : 'O valor do mês 1'} não pode ser negativo` });
      }
      const dataDiag = dataValida(a.data_diagnostico);
      const aguardando = Boolean(a.aguardando_cliente);
      // O lembrete só faz sentido enquanto se está aguardando o cliente.
      const lembrarEm = aguardando ? dataValida(a.lembrar_em) : null;
      const { ticket_medio: ticket, taxa_conversao: conversao } = derivadosDoPontoA(pontoA);
      const portalNoCorpo = corpo.portal !== undefined;

      const antes = await lerPlanejamento(req.params.id);

      await withTransaction(async (client) => {
        await client.query(
          `INSERT INTO gc_planejamento
             (gc_cliente_id, situacao_atual, leads_mes, investimento_mes, vendas_mes, ticket_medio,
              taxa_conversao, faturamento_mensal, data_diagnostico, curva, aguardando_cliente, lembrar_em,
              portal_ativo, portal_mostrar_situacao, portal_mostrar_objetivo, atualizado_por, origens,
              mes1_investimento, mes1_vendas, mes1_faturamento, cpl_medio)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'linear',$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
           ON CONFLICT (gc_cliente_id) DO UPDATE SET
             situacao_atual = EXCLUDED.situacao_atual, leads_mes = EXCLUDED.leads_mes,
             investimento_mes = EXCLUDED.investimento_mes, vendas_mes = EXCLUDED.vendas_mes,
             ticket_medio = EXCLUDED.ticket_medio, taxa_conversao = EXCLUDED.taxa_conversao,
             faturamento_mensal = EXCLUDED.faturamento_mensal, data_diagnostico = EXCLUDED.data_diagnostico,
             curva = 'linear', aguardando_cliente = EXCLUDED.aguardando_cliente, lembrar_em = EXCLUDED.lembrar_em,
             ${portalNoCorpo
               ? `portal_ativo = EXCLUDED.portal_ativo, portal_mostrar_situacao = EXCLUDED.portal_mostrar_situacao,
             portal_mostrar_objetivo = EXCLUDED.portal_mostrar_objetivo,`
               : ''}
             mes1_investimento = EXCLUDED.mes1_investimento, mes1_vendas = EXCLUDED.mes1_vendas,
             mes1_faturamento = EXCLUDED.mes1_faturamento, cpl_medio = EXCLUDED.cpl_medio,
             atualizado_por = EXCLUDED.atualizado_por, origens = EXCLUDED.origens, updated_at = NOW()`,
          [
            req.params.id, texto(a.situacao_atual), pontoA.leads_mes, pontoA.investimento_mes,
            pontoA.vendas_mes, ticket, conversao, pontoA.faturamento_mensal, dataDiag, aguardando, lembrarEm,
            Boolean(corpo.portal?.ativo), Boolean(corpo.portal?.mostrar_situacao),
            Boolean(corpo.portal?.mostrar_objetivo), sub,
            // Campo sem número não tem origem: sobraria um "calculado" apontando pra nada.
            JSON.stringify(
              Object.fromEntries(
                Object.entries(sanearOrigens(corpo.origens)).filter(
                  ([campo]) => (pontoA as unknown as Record<string, unknown>)[campo] !== null
                )
              )
            ),
            primeiroMes.investimento, primeiroMes.vendas, primeiroMes.faturamento, primeiroMes.cpl_medio,
          ]
        );

        if (corpo.funil && typeof corpo.funil === 'object') {
          await client.query('UPDATE gc_planejamento SET funil = $2::jsonb WHERE gc_cliente_id = $1', [
            req.params.id, JSON.stringify(limparFunil(corpo.funil)),
          ]);
        }
        if (typeof corpo.estrategia_usada === 'string') {
          await client.query('UPDATE gc_clientes SET estrategia_usada = $2, updated_at = NOW() WHERE id = $1', [
            req.params.id, corpo.estrategia_usada,
          ]);
        }
        const base = baseDoPontoA(pontoA);
        // Sem data do diagnóstico, o prazo conta a partir de hoje (Brasília).
        const dataRef = dataDiag ?? `${mesDeHoje()}-01`;
        for (const h of HORIZONTES_PLANEJAMENTO) {
          const c = corpo.cenarios?.[h];
          if (!c) continue;
          await client.query(
            `INSERT INTO gc_planejamento_cenarios (gc_cliente_id, horizonte, onde_quer_chegar, estrategia, premissas)
             VALUES ($1,$2,$3,$4,'')
             ON CONFLICT (gc_cliente_id, horizonte) DO UPDATE SET
               onde_quer_chegar = EXCLUDED.onde_quer_chegar, estrategia = EXCLUDED.estrategia,
               premissas = '', updated_at = NOW()`,
            [req.params.id, h, texto(c.onde_quer_chegar), texto(c.estrategia)]
          );

          const meses = h === '6_meses' ? 6 : 12;
          for (const chave of CHAVES_DIGITADAS) {
            if (!(chave in (c.metas ?? {}))) continue;
            const valor = numero((c.metas ?? {})[chave]);
            const existente = await client.query(
              `SELECT id FROM gc_metas WHERE gc_cliente_id = $1 AND horizonte = $2 AND chave_metrica = $3
                 AND status = 'ativa' ORDER BY created_at DESC LIMIT 1`,
              [req.params.id, h, chave]
            );
            if (valor === null) {
              if (existente.rows[0]) await client.query('DELETE FROM gc_metas WHERE id = $1', [existente.rows[0].id]);
              continue;
            }
            if (existente.rows[0]) {
              await client.query(
                `UPDATE gc_metas SET valor_meta = $2, prazo = COALESCE(prazo, $3::date), updated_at = NOW() WHERE id = $1`,
                [existente.rows[0].id, valor, somarMesesNaData(dataRef, meses)]
              );
            } else {
              await client.query(
                `INSERT INTO gc_metas (gc_cliente_id, chave_metrica, horizonte, valor_base, data_base, valor_meta, prazo)
                 VALUES ($1,$2,$3,$4,$5,$6,$7)`,
                [req.params.id, chave, h, base[chave] ?? 0, dataRef, valor, somarMesesNaData(dataRef, meses)]
              );
            }
          }
        }
        await client.query(
          `DELETE FROM gc_metas WHERE gc_cliente_id = $1 AND horizonte = ANY($2) AND chave_metrica IN ('cpl','roas')`,
          [req.params.id, [...HORIZONTES_PLANEJAMENTO]]
        );
      });

      const depois = await lerPlanejamento(req.params.id);

      // O que mudou, por escopo — vira UMA linha de histórico.
      const origensComoCampos = (o: Record<string, { origem: string }>) =>
        Object.fromEntries(CAMPOS_COM_ORIGEM.map((c) => [`origem_${c}`, o[c]?.origem ?? null]));
      const escopoAtual = (x: typeof antes) => ({
        situacao_atual: x.atual.situacao_atual, leads_mes: x.atual.leads_mes, investimento_mes: x.atual.investimento_mes,
        vendas_mes: x.atual.vendas_mes, faturamento_mensal: x.atual.faturamento_mensal,
        data_diagnostico: x.atual.data_diagnostico, aguardando_cliente: x.atual.aguardando_cliente,
        lembrar_em: x.atual.lembrar_em, portal_ativo: x.portal.ativo,
        mes1_investimento: x.primeiro_mes.investimento, mes1_vendas: x.primeiro_mes.vendas,
        mes1_faturamento: x.primeiro_mes.faturamento, cpl_medio: x.primeiro_mes.cpl_medio,
        estrategia_usada: x.estrategia_usada,
        portal_mostrar_situacao: x.portal.mostrar_situacao, portal_mostrar_objetivo: x.portal.mostrar_objetivo,
        ...origensComoCampos(x.origens),
      });
      const mudancas: Mudanca[] = [...diffDeCampos('atual', escopoAtual(antes), escopoAtual(depois))];
      for (const h of HORIZONTES_PLANEJAMENTO) {
        const a0 = antes.cenarios[h];
        const d0 = depois.cenarios[h];
        const planos = (x: typeof a0) => ({
          onde_quer_chegar: x.onde_quer_chegar, estrategia: x.estrategia,
          ...Object.fromEntries(CHAVES_DIGITADAS.map((k) => [k, x.metas[k] ?? null])),
        });
        mudancas.push(...diffDeCampos(h, planos(a0), planos(d0)));
      }
      if (mudancas.length > 0) {
        await query(
          'INSERT INTO gc_planejamento_historico (gc_cliente_id, alterado_por, mudancas) VALUES ($1,$2,$3)',
          [req.params.id, sub, JSON.stringify(mudancas)]
        );
        const autor = await queryOne<{ name: string | null }>('SELECT name FROM profiles WHERE id = $1', [sub]);
        const mostra = (v: unknown) => (v === null || v === '' || v === undefined ? '—' : String(v).length > 60 ? `${String(v).slice(0, 60)}…` : String(v));
        const linhas = mudancas
          .slice(0, 15)
          .map((m) => `${m.escopo === 'atual' ? '' : `${m.escopo === '6_meses' ? '6 meses' : '12 meses'} · `}${m.rotulo}: ${mostra(m.antes)} → ${mostra(m.depois)}`);
        if (mudancas.length > 15) linhas.push(`… e mais ${mudancas.length - 15} alteração(ões)`);
        await registrarEvento(
          req.params.id,
          `Planejamento atualizado${autor?.name ? ` por ${autor.name}` : ''}`,
          linhas.join('\n'),
          sub
        );
      }
      return depois;
    }
  );

  // PUT /api/gc/clientes/:id/portal-jornada — as opções do bloco "Nossa jornada" do portal (ligar e os
  // dois textos opcionais). Mora na aba Relatórios, junto do link do portal, e muda só isso: o
  // planejamento em si não é tocado. Cria a linha do planejamento se ainda não existir (tudo em branco).
  app.put<{ Params: { id: string }; Body: { ativo?: boolean; mostrar_situacao?: boolean; mostrar_objetivo?: boolean } }>(
    '/api/gc/clientes/:id/portal-jornada',
    autenticado,
    async (req) => {
      const { sub } = req.user as { sub: string };
      const antes = await lerPlanejamento(req.params.id);
      const corpo = req.body ?? {};
      const ativo = Boolean(corpo.ativo);
      // Os textos só fazem sentido com o bloco ligado.
      const situacao = ativo && Boolean(corpo.mostrar_situacao);
      const objetivo = ativo && Boolean(corpo.mostrar_objetivo);
      await query(
        `INSERT INTO gc_planejamento (gc_cliente_id, portal_ativo, portal_mostrar_situacao, portal_mostrar_objetivo, atualizado_por)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (gc_cliente_id) DO UPDATE SET
           portal_ativo = EXCLUDED.portal_ativo, portal_mostrar_situacao = EXCLUDED.portal_mostrar_situacao,
           portal_mostrar_objetivo = EXCLUDED.portal_mostrar_objetivo, atualizado_por = EXCLUDED.atualizado_por,
           updated_at = NOW()`,
        [req.params.id, ativo, situacao, objetivo, sub]
      );
      const depois = await lerPlanejamento(req.params.id);
      const mudancas = diffDeCampos(
        'atual',
        { portal_ativo: antes.portal.ativo, portal_mostrar_situacao: antes.portal.mostrar_situacao, portal_mostrar_objetivo: antes.portal.mostrar_objetivo },
        { portal_ativo: depois.portal.ativo, portal_mostrar_situacao: depois.portal.mostrar_situacao, portal_mostrar_objetivo: depois.portal.mostrar_objetivo }
      );
      if (mudancas.length > 0) {
        await query(
          'INSERT INTO gc_planejamento_historico (gc_cliente_id, alterado_por, mudancas) VALUES ($1,$2,$3)',
          [req.params.id, sub, JSON.stringify(mudancas)]
        );
        await registrarEvento(req.params.id, 'Portal: "Nossa jornada" atualizado', `${mudancas.length} alteração(ões)`, sub);
      }
      return depois.portal;
    }
  );

  // O roteiro mês a mês: [{ mes, texto }]. Mora fora do PUT do planejamento pra salvar sozinho; vai pro portal.
  app.get<{ Params: { id: string } }>('/api/gc/clientes/:id/roteiro', autenticado, async (req) => {
    const p = await queryOne<{ roteiro: unknown }>('SELECT roteiro FROM gc_planejamento WHERE gc_cliente_id = $1', [req.params.id]);
    return { meses: limparRoteiro(p?.roteiro) };
  });

  app.put<{ Params: { id: string }; Body: { meses?: unknown } }>(
    '/api/gc/clientes/:id/roteiro',
    autenticado,
    async (req) => {
      const { sub } = req.user as { sub: string };
      const meses = limparRoteiro(req.body?.meses);
      await query(
        `INSERT INTO gc_planejamento (gc_cliente_id, roteiro, atualizado_por) VALUES ($1,$2::jsonb,$3)
         ON CONFLICT (gc_cliente_id) DO UPDATE SET roteiro = EXCLUDED.roteiro, atualizado_por = EXCLUDED.atualizado_por, updated_at = NOW()`,
        [req.params.id, JSON.stringify(meses), sub]
      );
      await registrarEvento(req.params.id, 'Roteiro mês a mês atualizado', `${meses.length} mês(es)`, sub);
      return { meses };
    }
  );

  // ------------------------------------------------------------------ kanban de demandas
  // Um quadro só, com as mesmas colunas pra todos os clientes. Dentro do cliente aparecem as demandas dele;
  // no quadro geral (menu NX DIGITAL) aparecem as de todos.
  const COLUNAS_PADRAO = [
    { nome: 'A fazer', concluida: false },
    { nome: 'Em andamento', concluida: false },
    { nome: 'Aguardando cliente', concluida: false },
    { nome: 'Em revisão', concluida: false },
    { nome: 'Concluído', concluida: true },
  ];

  async function colunasDeDemanda() {
    const existentes = await query<{ n: string }>('SELECT count(*)::text AS n FROM gc_demandas_colunas');
    if (Number(existentes[0]?.n ?? 0) === 0) {
      for (let i = 0; i < COLUNAS_PADRAO.length; i++) {
        await query('INSERT INTO gc_demandas_colunas (nome, ordem, concluida) VALUES ($1,$2,$3)', [
          COLUNAS_PADRAO[i].nome, i, COLUNAS_PADRAO[i].concluida,
        ]);
      }
    }
    return query('SELECT id, nome, ordem, concluida FROM gc_demandas_colunas ORDER BY ordem, created_at');
  }

  app.get('/api/gc/demandas/colunas', autenticado, async () => colunasDeDemanda());

  app.post<{ Body: { nome?: string; concluida?: boolean } }>('/api/gc/demandas/colunas', autenticado, async (req, reply) => {
    const nome = String(req.body?.nome ?? '').trim().slice(0, 60);
    if (!nome) return reply.status(400).send({ message: 'Dê um nome à coluna' });
    await colunasDeDemanda();
    const criada = await queryOne(
      `INSERT INTO gc_demandas_colunas (nome, ordem, concluida)
       VALUES ($1, COALESCE((SELECT max(ordem) + 1 FROM gc_demandas_colunas), 0), $2) RETURNING id, nome, ordem, concluida`,
      [nome, Boolean(req.body?.concluida)]
    );
    return reply.status(201).send(criada);
  });

  // A ordem das colunas: { ids: [...] } na ordem desejada. Declarada ANTES de /:id pra não ser tomada como id.
  app.put<{ Body: { ids?: string[] } }>('/api/gc/demandas/colunas/ordem', autenticado, async (req) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    for (let i = 0; i < ids.length; i++) {
      await query('UPDATE gc_demandas_colunas SET ordem = $2 WHERE id = $1', [ids[i], i]);
    }
    return colunasDeDemanda();
  });

  app.patch<{ Params: { id: string }; Body: { nome?: string; concluida?: boolean } }>(
    '/api/gc/demandas/colunas/:id',
    autenticado,
    async (req, reply) => {
      const sets: string[] = [];
      const params: unknown[] = [];
      if (req.body?.nome !== undefined) {
        const nome = String(req.body.nome).trim().slice(0, 60);
        if (!nome) return reply.status(400).send({ message: 'Dê um nome à coluna' });
        params.push(nome);
        sets.push(`nome = $${params.length}`);
      }
      if (req.body?.concluida !== undefined) {
        params.push(Boolean(req.body.concluida));
        sets.push(`concluida = $${params.length}`);
      }
      if (!sets.length) return reply.status(400).send({ message: 'Nada para atualizar' });
      params.push(req.params.id);
      const r = await queryOne(
        `UPDATE gc_demandas_colunas SET ${sets.join(', ')} WHERE id = $${params.length} RETURNING id, nome, ordem, concluida`,
        params
      );
      if (!r) return reply.status(404).send({ message: 'Coluna não encontrada' });
      return r;
    }
  );

  // Apagar coluna com cartões exige dizer pra onde eles vão (?mover_para=<id>).
  app.delete<{ Params: { id: string }; Querystring: { mover_para?: string } }>(
    '/api/gc/demandas/colunas/:id',
    autenticado,
    async (req, reply) => {
      const total = await queryOne<{ n: string }>('SELECT count(*)::text AS n FROM gc_demandas WHERE coluna_id = $1', [req.params.id]);
      if (Number(total?.n ?? 0) > 0) {
        const destino = req.query.mover_para;
        if (!destino || destino === req.params.id) {
          return reply.status(409).send({ message: 'Essa coluna tem demandas: escolha pra qual coluna elas vão.' });
        }
        await query(
          `UPDATE gc_demandas SET coluna_id = $2,
             ordem = ordem + COALESCE((SELECT max(ordem) + 1 FROM gc_demandas WHERE coluna_id = $2), 0)
           WHERE coluna_id = $1`,
          [req.params.id, destino]
        );
      }
      await query('DELETE FROM gc_demandas_colunas WHERE id = $1', [req.params.id]);
      return reply.status(204).send();
    }
  );

  const SELECT_DEMANDA = `
    SELECT d.id, d.gc_cliente_id, c.nome_empresa AS cliente_nome, c.logo_url AS cliente_logo, d.coluna_id, d.ordem,
           d.titulo, d.descricao, d.prioridade, to_char(d.prazo, 'YYYY-MM-DD') AS prazo,
           d.responsavel_id, p.name AS responsavel_nome, d.concluida_em, d.created_at, d.updated_at,
           COALESCE(d.coluna_desde, d.created_at) AS coluna_desde
    FROM gc_demandas d
    JOIN gc_clientes c ON c.id = d.gc_cliente_id
    LEFT JOIN profiles p ON p.id = d.responsavel_id`;

  app.get<{ Querystring: { cliente_id?: string } }>('/api/gc/demandas', autenticado, async (req) => {
    const filtro = req.query.cliente_id;
    return query(
      `${SELECT_DEMANDA} WHERE ${sqlSoDoGestor(req.user as UsuarioGc)} ${filtro ? 'AND d.gc_cliente_id = $1' : ''} ORDER BY d.coluna_id, d.ordem, d.created_at`,
      filtro ? [filtro] : []
    );
  });

  const PRIORIDADES_DEMANDA = ['baixa', 'media', 'alta'];

  app.post<{
    Body: {
      gc_cliente_id?: string; titulo?: string; descricao?: string; coluna_id?: string
      prioridade?: string; prazo?: string | null; responsavel_id?: string | null
    };
  }>('/api/gc/demandas', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const b = req.body ?? {};
    const titulo = String(b.titulo ?? '').trim().slice(0, 200);
    if (!titulo) return reply.status(400).send({ message: 'Dê um título à demanda' });
    if (!b.gc_cliente_id) return reply.status(400).send({ message: 'Escolha o cliente' });
    const colunas = await colunasDeDemanda();
    const coluna = (colunas as { id: string }[]).find((c) => c.id === b.coluna_id) ?? (colunas as { id: string }[])[0];
    const prioridade = PRIORIDADES_DEMANDA.includes(String(b.prioridade)) ? String(b.prioridade) : 'media';
    const criada = await queryOne<{ id: string }>(
      `INSERT INTO gc_demandas (gc_cliente_id, coluna_id, ordem, titulo, descricao, prioridade, prazo, responsavel_id, criado_por)
       VALUES ($1, $2, COALESCE((SELECT max(ordem) + 1 FROM gc_demandas WHERE coluna_id = $2), 0), $3, $4, $5, $6, $7, $8)
       RETURNING id`,
      [b.gc_cliente_id, coluna.id, titulo, String(b.descricao ?? ''), prioridade, b.prazo || null, b.responsavel_id || null, sub]
    );
    await registrarEvento(b.gc_cliente_id, `Demanda criada: ${titulo}`, '', sub);
    return reply.status(201).send(await queryOne(`${SELECT_DEMANDA} WHERE d.id = $1`, [criada!.id]));
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/gc/demandas/:id', autenticado, async (req, reply) => {
    const corpo = { ...(req.body ?? {}) };
    if (corpo.titulo !== undefined && !String(corpo.titulo).trim()) {
      return reply.status(400).send({ message: 'Dê um título à demanda' });
    }
    if (corpo.prioridade !== undefined && !PRIORIDADES_DEMANDA.includes(String(corpo.prioridade))) delete corpo.prioridade;
    const { sets, params } = montarUpdate(['titulo', 'descricao', 'prioridade', 'prazo', 'responsavel_id'], corpo);
    if (!sets.length) return reply.status(400).send({ message: 'Nada para atualizar' });
    params.push(req.params.id);
    const r = await queryOne(`UPDATE gc_demandas SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${params.length} RETURNING id`, params);
    if (!r) return reply.status(404).send({ message: 'Demanda não encontrada' });
    return queryOne(`${SELECT_DEMANDA} WHERE d.id = $1`, [req.params.id]);
  });

  // Mover (entre colunas ou dentro da coluna): { coluna_id, posicao } — posição 0 = topo.
  app.post<{ Params: { id: string }; Body: { coluna_id?: string; posicao?: number } }>(
    '/api/gc/demandas/:id/mover',
    autenticado,
    async (req, reply) => {
      const { sub } = req.user as { sub: string };
      const atual = await queryOne<{ gc_cliente_id: string; titulo: string; coluna_id: string }>(
        'SELECT gc_cliente_id, titulo, coluna_id FROM gc_demandas WHERE id = $1', [req.params.id]
      );
      if (!atual) return reply.status(404).send({ message: 'Demanda não encontrada' });
      const destino = await queryOne<{ id: string; nome: string; concluida: boolean }>(
        'SELECT id, nome, concluida FROM gc_demandas_colunas WHERE id = $1', [req.body?.coluna_id ?? '']
      );
      if (!destino) return reply.status(400).send({ message: 'Coluna inválida' });
      await withTransaction(async (client) => {
        const outras = await client.query(
          'SELECT id FROM gc_demandas WHERE coluna_id = $1 AND id <> $2 ORDER BY ordem, created_at', [destino.id, req.params.id]
        );
        const ids: string[] = outras.rows.map((r: { id: string }) => r.id);
        const pos = Math.max(0, Math.min(ids.length, Number(req.body?.posicao ?? ids.length)));
        ids.splice(pos, 0, req.params.id);
        for (let i = 0; i < ids.length; i++) {
          if (ids[i] === req.params.id) {
            await client.query(
              `UPDATE gc_demandas SET coluna_id = $2, ordem = $3, updated_at = NOW(),
                 coluna_desde = CASE WHEN coluna_id <> $2 THEN NOW() ELSE coluna_desde END,
                 concluida_em = CASE WHEN $4::boolean THEN COALESCE(concluida_em, NOW()) ELSE NULL END WHERE id = $1`,
              [ids[i], destino.id, i, destino.concluida]
            );
          } else {
            await client.query('UPDATE gc_demandas SET ordem = $2 WHERE id = $1', [ids[i], i]);
          }
        }
      });
      if (atual.coluna_id !== destino.id) {
        await registrarEvento(atual.gc_cliente_id, `Demanda "${atual.titulo}" movida para ${destino.nome}`, '', sub);
      }
      return queryOne(`${SELECT_DEMANDA} WHERE d.id = $1`, [req.params.id]);
    }
  );

  app.delete<{ Params: { id: string } }>('/api/gc/demandas/:id', autenticado, async (req, reply) => {
    const r = await queryOne('DELETE FROM gc_demandas WHERE id = $1 RETURNING id', [req.params.id]);
    if (!r) return reply.status(404).send({ message: 'Demanda não encontrada' });
    return reply.status(204).send();
  });

  // ------------------------------------------------------------------ demandas social (checklist do mês)
  // Cada cliente tem, por mês, 5 etapas: reunião (Stefane + gestor) → copy/roteiros → criativos enviados pra
  // aprovação → aprovação → agendamento das publicações. Da copy em diante a etapa se marca SOZINHA olhando as
  // artes do mês no Social media; a equipe também pode marcar à mão (ex.: copy feita fora da plataforma).
  const ETAPAS_SOCIAL = ['reuniao', 'copy', 'criativos', 'aprovacao', 'agendamento'] as const;
  type EtapaSocial = (typeof ETAPAS_SOCIAL)[number];

  type ArtesDoMes = {
    total: number; para_producao: number; em_producao: number; revisao: number; com_cliente: number;
    aprovado: number; trafego: number; aprovadas_sem_agendamento: number; agendadas: number; publicadas: number;
  };

  /** O que o Social media diz de cada etapa. A reunião não tem como saber sozinha: é sempre marcada à mão. */
  function etapasAutomaticas(a: ArtesDoMes): Record<EtapaSocial, boolean> {
    const enviadas = a.com_cliente + a.aprovado + a.trafego;
    const aprovadas = a.aprovado + a.trafego;
    return {
      reuniao: false,
      copy: a.total > 0,
      criativos: a.total > 0 && enviadas === a.total,
      aprovacao: a.total > 0 && aprovadas === a.total,
      agendamento: a.agendadas + a.publicadas > 0 && a.aprovadas_sem_agendamento === 0 && aprovadas === a.total,
    };
  }

  async function checklistDoMes(mes: string, usuario: UsuarioGc, clienteId?: string) {
    const params: unknown[] = [mes];
    let filtro = `c.status <> 'encerrado'`;
    if (clienteId) {
      params.push(clienteId);
      filtro = `c.id = $2`;
    }
    filtro += ` AND ${sqlSoDoGestor(usuario)}`;
    const clientes = await query<{
      id: string; nome_empresa: string; logo_url: string | null; segmento: string; status: string;
      gestor_nome: string | null; responsavel_nome: string | null; artes: ArtesDoMes;
    }>(
      `SELECT c.id, c.nome_empresa, c.logo_url, c.segmento, c.status, g.name AS gestor_nome, r.name AS responsavel_nome,
              (SELECT jsonb_build_object(
                 'total', count(*),
                 'para_producao', count(*) FILTER (WHERE p.status = 'para_producao'),
                 'em_producao', count(*) FILTER (WHERE p.status = 'em_producao'),
                 'revisao', count(*) FILTER (WHERE p.status = 'revisao'),
                 'com_cliente', count(*) FILTER (WHERE p.status = 'com_cliente'),
                 'aprovado', count(*) FILTER (WHERE p.status = 'aprovado'),
                 'trafego', count(*) FILTER (WHERE p.status = 'trafego'),
                 'aprovadas_sem_agendamento', count(*) FILTER (WHERE p.status = 'aprovado' AND NOT EXISTS (
                     SELECT 1 FROM gc_social_agendamentos s WHERE s.gc_producao_id = p.id AND s.status IN ('agendado','publicando','publicado'))),
                 'agendadas', count(*) FILTER (WHERE EXISTS (
                     SELECT 1 FROM gc_social_agendamentos s WHERE s.gc_producao_id = p.id AND s.status IN ('agendado','publicando'))),
                 'publicadas', count(*) FILTER (WHERE EXISTS (
                     SELECT 1 FROM gc_social_agendamentos s WHERE s.gc_producao_id = p.id AND s.status = 'publicado')))
               FROM gc_social_producao p WHERE p.gc_cliente_id = c.id AND p.mes = $1 AND NOT p.avulso) AS artes
       FROM gc_clientes c
       LEFT JOIN profiles g ON g.id = c.gestor_trafego_id
       LEFT JOIN profiles r ON r.id = c.responsavel_id
       WHERE ${filtro}
       ORDER BY c.nome_empresa`,
      params
    );
    const marcas = await query<{
      gc_cliente_id: string; etapa: EtapaSocial; feito: boolean; feito_em: string | null; feito_por_nome: string | null;
      data: string | null; obs: string;
    }>(
      `SELECT k.gc_cliente_id, k.etapa, k.feito, k.feito_em, p.name AS feito_por_nome, to_char(k.data, 'YYYY-MM-DD') AS data, k.obs
       FROM gc_social_checklist k LEFT JOIN profiles p ON p.id = k.feito_por
       WHERE k.mes = $1 ${clienteId ? 'AND k.gc_cliente_id = $2' : ''}`,
      params
    );
    const porCliente = new Map<string, Map<string, (typeof marcas)[number]>>();
    for (const m of marcas) {
      if (!porCliente.has(m.gc_cliente_id)) porCliente.set(m.gc_cliente_id, new Map());
      porCliente.get(m.gc_cliente_id)!.set(m.etapa, m);
    }
    return clientes.map((c) => {
      const auto = etapasAutomaticas(c.artes);
      const salvas = porCliente.get(c.id);
      const etapas = Object.fromEntries(
        ETAPAS_SOCIAL.map((e) => {
          const m = salvas?.get(e);
          return [e, {
            feito: Boolean(m?.feito) || auto[e],
            manual: Boolean(m?.feito),
            auto: auto[e],
            feito_em: m?.feito_em ?? null,
            feito_por_nome: m?.feito_por_nome ?? null,
            data: m?.data ?? null,
            obs: m?.obs ?? '',
          }];
        })
      );
      return { ...c, etapas };
    });
  }

  // GET /api/gc/social/checklist?mes=YYYY-MM[&cliente_id=] — o checklist do mês de todos os clientes (ou de um).
  app.get<{ Querystring: { mes?: string; cliente_id?: string } }>('/api/gc/social/checklist', autenticado, async (req, reply) => {
    const mes = req.query.mes;
    if (!ehMes(mes)) return reply.status(400).send({ message: 'Mês inválido (use AAAA-MM)' });
    return checklistDoMes(mes, req.user as UsuarioGc, req.query.cliente_id || undefined);
  });

  // PUT /api/gc/social/checklist/:clienteId/:mes/:etapa — marca/desmarca a etapa, ou guarda a data e a observação.
  // Marcar a reunião como feita registra a reunião no histórico do cliente (uma vez por mês).
  app.put<{
    Params: { clienteId: string; mes: string; etapa: string };
    Body: { feito?: boolean; data?: string | null; obs?: string };
  }>('/api/gc/social/checklist/:clienteId/:mes/:etapa', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const { clienteId, mes, etapa } = req.params;
    if (!ehMes(mes)) return reply.status(400).send({ message: 'Mês inválido (use AAAA-MM)' });
    if (!(ETAPAS_SOCIAL as readonly string[]).includes(etapa)) return reply.status(400).send({ message: 'Etapa inválida' });
    const cliente = await queryOne<{ id: string }>('SELECT id FROM gc_clientes WHERE id = $1', [clienteId]);
    if (!cliente) return reply.status(404).send({ message: 'Cliente não encontrado' });
    const b = req.body ?? {};
    const data = b.data === null || b.data === '' ? null : b.data;
    if (data !== undefined && data !== null && !/^\d{4}-\d{2}-\d{2}$/.test(data)) {
      return reply.status(400).send({ message: 'Data inválida' });
    }
    const antes = await queryOne<{ feito: boolean }>(
      'SELECT feito FROM gc_social_checklist WHERE gc_cliente_id = $1 AND mes = $2 AND etapa = $3', [clienteId, mes, etapa]
    );
    await query(
      `INSERT INTO gc_social_checklist (gc_cliente_id, mes, etapa, feito, feito_em, feito_por, data, obs)
       VALUES ($1, $2, $3, COALESCE($4, false), CASE WHEN $4 THEN NOW() END, CASE WHEN $4 THEN $5::uuid END, $6, COALESCE($7, ''))
       ON CONFLICT (gc_cliente_id, mes, etapa) DO UPDATE SET
         feito = COALESCE($4, gc_social_checklist.feito),
         feito_em = CASE WHEN $4 IS NULL THEN gc_social_checklist.feito_em WHEN $4 THEN NOW() ELSE NULL END,
         feito_por = CASE WHEN $4 IS NULL THEN gc_social_checklist.feito_por WHEN $4 THEN $5::uuid ELSE NULL END,
         data = CASE WHEN $8 THEN $6::date ELSE gc_social_checklist.data END,
         obs = COALESCE($7, gc_social_checklist.obs),
         updated_at = NOW()`,
      [clienteId, mes, etapa, typeof b.feito === 'boolean' ? b.feito : null, sub, data ?? null,
        typeof b.obs === 'string' ? b.obs.slice(0, 2000) : null, data !== undefined]
    );
    if (etapa === 'reuniao' && b.feito === true && !antes?.feito) {
      const [ano, m] = mes.split('-');
      const ja = await queryOne(
        `SELECT 1 FROM gc_historico WHERE gc_cliente_id = $1 AND tipo = 'reuniao' AND titulo = $2`,
        [clienteId, `Reunião de social media — ${m}/${ano}`]
      );
      if (!ja) {
        await query(
          `INSERT INTO gc_historico (gc_cliente_id, tipo, reuniao_tipo, titulo, descricao, autor_id)
           VALUES ($1, 'reuniao', 'alinhamento', $2, $3, $4)`,
          [clienteId, `Reunião de social media — ${m}/${ano}`,
            'Planejamento do conteúdo do mês com a social media e o gestor (marcado em Demandas social).', sub]
        );
      }
    }
    const [linha] = await checklistDoMes(mes, req.user as UsuarioGc, clienteId);
    return linha;
  });

  // ------------------------------------------------------------------ social media
  // A designer anexa fotos/arquivos e links (Drive etc.) por cliente e acompanha a produção: o que falta produzir,
  // o que está em produção e qual editor está editando.
  // Um card de produção como a tela usa: dados, etapa, carimbos da aprovação, IA, desempenho e o histórico.
  const SELECT_PRODUCAO = `
    SELECT d.id, d.gc_cliente_id, d.titulo, d.descricao, d.status, d.editor_id, e.name AS editor_nome, ${SQL_ANEXOS_LEVES}, ${SQL_AGENDAMENTO_DO_CARD},
           to_char(d.prazo, 'YYYY-MM-DD') AS prazo, d.mes, d.ajuste_pedido, d.enviado_cliente_em, d.aprovado_em, d.aprovado_por,
           d.trafego_em, d.visto_trafego_em, d.revisao_ia, d.copy_anuncio, d.ad_ids, d.drive_link, d.drive_enviado_em,
           d.criado_por, cp.name AS criado_por_nome, d.created_at, d.updated_at,
           COALESCE((SELECT jsonb_agg(jsonb_build_object('id', ev.id, 'tipo', ev.tipo, 'texto', ev.texto, 'autor_nome', ev.autor_nome,
                       'created_at', ev.created_at) ORDER BY ev.created_at)
                     FROM gc_social_eventos ev WHERE ev.gc_producao_id = d.id), '[]'::jsonb) AS eventos
    FROM gc_social_producao d LEFT JOIN profiles e ON e.id = d.editor_id LEFT JOIN profiles cp ON cp.id = d.criado_por`;

  /** Um card pronto pra tela: anexos com links no lugar do arquivo. */
  const cardPorId = async (id: string) => {
    const c = await queryOne<CardComAnexosLeves>(`${SELECT_PRODUCAO} WHERE d.id = $1`, [id]);
    return c ? comLinks(c) : c;
  };

  // GET /api/public/social-arquivo/:origem/:dono/:anexo/:tipo?k= — o arquivo de um anexo do Social media.
  // origem p = card de produção (dono = card, anexo = id do anexo); m = material (dono = material).
  // tipo: arquivo (o original), mini (imagem reduzida pro quadro) ou capa (a capa do Reels).
  // Sem login porque <img> não manda o token: quem abre precisa do k, a assinatura que só o servidor gera
  // (linkDaMidia) e que só sai pra quem já pode ver o card. O conteúdo de um anexo não muda (cada upload
  // ganha id novo; a capa leva ?v=), então o navegador guarda por um ano.
  app.get<{ Params: { origem: string; dono: string; anexo: string; tipo: string }; Querystring: { k?: string; baixar?: string } }>(
    '/api/public/social-arquivo/:origem/:dono/:anexo/:tipo',
    async (req, reply) => {
      const { origem, dono, anexo, tipo } = req.params;
      const naoAchei = () => reply.status(404).send({ message: 'Arquivo não encontrado' });
      if ((origem !== 'p' && origem !== 'm') || !['arquivo', 'mini', 'capa'].includes(tipo) || !UUID_MIDIA.test(dono)) return naoAchei();
      if (!assinaturaConfere(origem, dono, anexo, String(req.query.k ?? ''))) return naoAchei();
      const r = origem === 'p'
        ? await queryOne<{ a: { dataUrl?: string; capa?: string; name?: string } | null }>(
          `SELECT (SELECT a FROM jsonb_array_elements(anexos) a WHERE a->>'id' = $2 LIMIT 1) AS a FROM gc_social_producao WHERE id = $1`,
          [dono, anexo])
        : await queryOne<{ a: { dataUrl?: string; capa?: string; name?: string } | null }>('SELECT anexo AS a FROM gc_social_materiais WHERE id = $1', [dono]);
      const a = r?.a;
      const fonte = String((tipo === 'capa' ? a?.capa : a?.dataUrl) ?? '');
      const m = /^data:([\w.+-]+\/[\w.+-]+)(?:;[^,]*)?;base64,/.exec(fonte);
      if (!a || !m) return naoAchei();
      let tipoConteudo = m[1].toLowerCase();
      let corpo: Buffer = Buffer.from(fonte.slice(m[0].length), 'base64');
      if (tipo === 'mini' && /^image\/(jpeg|png|webp)$/.test(tipoConteudo)) {
        try {
          corpo = await sharp(corpo).rotate().resize(480, 480, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 72 }).toBuffer();
          tipoConteudo = 'image/webp';
        } catch {
          // Imagem que o sharp não lê: vai a original, que o navegador mostra do mesmo jeito.
        }
      }
      const nome = String(a.name || 'arquivo').replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'arquivo';
      // Só imagem (menos SVG), vídeo e PDF abrem no navegador; o resto sempre baixa. CSP sandbox: nada roda.
      const abreNaTela = /^(image\/(?!svg)|video\/|application\/pdf$)/.test(tipoConteudo) && !req.query.baixar;
      return reply
        .header('Content-Type', tipoConteudo)
        .header('Cache-Control', 'private, max-age=31536000, immutable')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Security-Policy', "sandbox; default-src 'none'")
        .header('Content-Disposition', `${abreNaTela ? 'inline' : 'attachment'}; filename="${nome}"`)
        .send(corpo);
    },
  );

  // Resumo de TODOS os clientes: a lista da aba. Sem os arquivos (são pesados), só as contagens e os editores.
  app.get('/api/gc/social/resumo', autenticado, async (req) => {
    return query(
      `SELECT c.id, c.nome_empresa, c.logo_url, c.segmento, c.status,
              (SELECT count(*) FROM gc_social_materiais m WHERE m.gc_cliente_id = c.id)::int AS materiais,
              (SELECT count(*) FROM gc_social_producao p WHERE p.gc_cliente_id = c.id AND NOT p.avulso AND p.status = 'para_producao')::int AS para_producao,
              (SELECT count(*) FROM gc_social_producao p WHERE p.gc_cliente_id = c.id AND NOT p.avulso AND p.status = 'em_producao')::int AS em_producao,
              (SELECT count(*) FROM gc_social_producao p WHERE p.gc_cliente_id = c.id AND NOT p.avulso AND p.status IN ('revisao','com_cliente'))::int AS em_aprovacao,
              (SELECT count(*) FROM gc_social_producao p WHERE p.gc_cliente_id = c.id AND NOT p.avulso AND p.status IN ('aprovado','trafego'))::int AS prontas,
              (SELECT count(*) FROM gc_social_producao p WHERE p.gc_cliente_id = c.id AND NOT p.avulso AND p.ajuste_pedido)::int AS ajustes,
              COALESCE((SELECT array_agg(DISTINCT pr.name) FROM gc_social_producao p JOIN profiles pr ON pr.id = p.editor_id
                        WHERE p.gc_cliente_id = c.id AND p.status = 'em_producao'), '{}') AS editores
       FROM gc_clientes c
       WHERE c.status <> 'encerrado' AND ${sqlSoDoGestor(req.user as UsuarioGc)}
       ORDER BY c.nome_empresa`
    );
  });

  // Posts avulsos do cliente (os mais recentes): o que foi agendado/publicado pelo botão "Postar avulso".
  app.get<{ Params: { id: string } }>('/api/gc/clientes/:id/social/avulsos', autenticado, async (req) => {
    return (await query<CardComAnexosLeves>(`${SELECT_PRODUCAO} WHERE d.gc_cliente_id = $1 AND d.avulso ORDER BY d.created_at DESC LIMIT 40`, [req.params.id])).map(comLinks);
  });

  app.get<{ Params: { id: string } }>('/api/gc/clientes/:id/social', autenticado, async (req) => {
    // O arquivo do material vai por link (ver /api/public/social-arquivo), não embutido: são até 5MB cada.
    const materiais = (await query<{ id: string; anexo: Record<string, unknown> | null }>(
      `SELECT m.id, m.tipo, m.titulo, m.url, m.anexo - 'dataUrl' AS anexo, m.created_at, p.name AS autor_nome
       FROM gc_social_materiais m LEFT JOIN profiles p ON p.id = m.criado_por
       WHERE m.gc_cliente_id = $1 ORDER BY m.created_at DESC`,
      [req.params.id]
    )).map((m) => (m.anexo ? { ...m, anexo: { ...m.anexo, dataUrl: linkDaMidia('m', m.id, 'a', 'arquivo') } } : m));
    const producao = (await query<CardComAnexosLeves>(`${SELECT_PRODUCAO} WHERE d.gc_cliente_id = $1 AND NOT d.avulso ORDER BY d.created_at DESC`, [req.params.id])).map(comLinks);
    const config = await queryOne<{ gestor_trafego_id: string | null; drive_pasta_artes: string }>(
      'SELECT gestor_trafego_id, drive_pasta_artes FROM gc_clientes WHERE id = $1', [req.params.id]
    );
    return {
      materiais, producao,
      gestor_trafego_id: config?.gestor_trafego_id ?? null,
      drive_pasta_artes: config?.drive_pasta_artes ?? '',
      drive_configurado: driveConfigurado(),
    };
  });

  app.post<{
    Params: { id: string };
    Body: { tipo?: string; titulo?: string; url?: string; anexo?: Record<string, unknown> | null };
  }>('/api/gc/clientes/:id/social/materiais', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const b = req.body ?? {};
    const tipo = b.tipo === 'arquivo' ? 'arquivo' : 'link';
    const titulo = String(b.titulo ?? '').trim().slice(0, 200);
    const url = String(b.url ?? '').trim();
    if (tipo === 'link' && !/^https?:\/\//i.test(url)) {
      return reply.status(400).send({ message: 'O link precisa começar com http:// ou https://' });
    }
    if (tipo === 'arquivo' && !(b.anexo && typeof b.anexo.dataUrl === 'string')) {
      return reply.status(400).send({ message: 'Envie um arquivo' });
    }
    if (tipo === 'link' && !titulo) return reply.status(400).send({ message: 'Dê um nome ao link' });
    const criado = await queryOne(
      `INSERT INTO gc_social_materiais (gc_cliente_id, tipo, titulo, url, anexo, criado_por)
       VALUES ($1,$2,$3,$4,$5::jsonb,$6)
       RETURNING id, tipo, titulo, url, anexo, created_at`,
      [req.params.id, tipo, titulo || String(b.anexo?.name ?? 'arquivo'), tipo === 'link' ? url : '', b.anexo ? JSON.stringify(b.anexo) : null, sub]
    );
    return reply.status(201).send(criado);
  });

  app.delete<{ Params: { id: string } }>('/api/gc/social/materiais/:id', autenticado, async (req, reply) => {
    const r = await queryOne('DELETE FROM gc_social_materiais WHERE id = $1 RETURNING id', [req.params.id]);
    if (!r) return reply.status(404).send({ message: 'Material não encontrado' });
    return reply.status(204).send();
  });

  app.post<{
    Params: { id: string };
    Body: { titulo?: string; descricao?: string; status?: string; editor_id?: string | null; prazo?: string | null; mes?: string; avulso?: boolean };
  }>('/api/gc/clientes/:id/social/producao', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const b = req.body ?? {};
    const titulo = String(b.titulo ?? '').trim().slice(0, 200);
    if (!titulo) return reply.status(400).send({ message: 'Dê um título à demanda de produção' });
    const status: Etapa = ehEtapa(b.status) ? b.status : 'para_producao';
    const criado = await queryOne<{ id: string }>(
      `INSERT INTO gc_social_producao (gc_cliente_id, titulo, descricao, status, editor_id, prazo, criado_por, mes, avulso)
       VALUES ($1,$2,$3,$4,$5,$6,$7, COALESCE($8, to_char(NOW() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM')), $9) RETURNING id`,
      [req.params.id, titulo, String(b.descricao ?? ''), status, b.editor_id || null, b.prazo || null, sub, ehMes(b.mes) ? b.mes : null, b.avulso === true]
    );
    const carimbos = carimbosDaEtapa(status);
    if (carimbos.length) await query(`UPDATE gc_social_producao SET ${carimbos.join(', ')} WHERE id = $1`, [criado!.id]);
    return reply.status(201).send(await cardPorId(criado!.id));
  });

  app.patch<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/gc/social/producao/:id', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const corpo = { ...(req.body ?? {}) };
    if (corpo.titulo !== undefined && !String(corpo.titulo).trim()) {
      return reply.status(400).send({ message: 'Dê um título à demanda de produção' });
    }
    if (corpo.status !== undefined && !ehEtapa(corpo.status)) delete corpo.status;
    if (corpo.mes !== undefined && !ehMes(corpo.mes)) delete corpo.mes;
    const antes = await queryOne<{ status: Etapa }>('SELECT status FROM gc_social_producao WHERE id = $1', [req.params.id]);
    if (!antes) return reply.status(404).send({ message: 'Demanda não encontrada' });
    const { sets, params } = montarUpdate(['titulo', 'descricao', 'status', 'editor_id', 'prazo', 'mes'], corpo);
    if (!sets.length) return reply.status(400).send({ message: 'Nada para atualizar' });
    const novaEtapa = ehEtapa(corpo.status) && corpo.status !== antes.status ? (corpo.status as Etapa) : null;
    if (novaEtapa) {
      sets.push(...carimbosDaEtapa(novaEtapa));
      // Aprovado pela equipe (sem passar pelo portal): fica registrado quem marcou.
      if (novaEtapa === 'aprovado' || novaEtapa === 'trafego') {
        sets.push(`aprovado_por = CASE WHEN aprovado_por = '' THEN 'Equipe' ELSE aprovado_por END`);
      }
    }
    params.push(req.params.id);
    await query(`UPDATE gc_social_producao SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${params.length}`, params);
    if (novaEtapa) {
      const nome = (await queryOne<{ name: string }>('SELECT name FROM profiles WHERE id = $1', [sub]))?.name ?? '';
      await registrarEventoArte(req.params.id, 'etapa', `${NOME_ETAPA[antes.status] ?? antes.status} → ${NOME_ETAPA[novaEtapa]}`, { id: sub, nome });
      void avisarMudanca(req.params.id, novaEtapa, sub);
      if (novaEtapa === 'aprovado' || novaEtapa === 'trafego') void aoAprovar(req.params.id);
    }
    return cardPorId(req.params.id);
  });

  app.delete<{ Params: { id: string } }>('/api/gc/social/producao/:id', autenticado, async (req, reply) => {
    const r = await queryOne('DELETE FROM gc_social_producao WHERE id = $1 RETURNING id', [req.params.id]);
    if (!r) return reply.status(404).send({ message: 'Demanda não encontrada' });
    return reply.status(204).send();
  });

  // ------------------------------------------------------------------ postagem agendada (Instagram / Facebook)
  // POST /api/gc/social/producao/:id/agendar — agenda (ou reagenda) a postagem do card. Data no passado ou
  // "agora" = sai na próxima rodada do job (em até 1 minuto). Confere antes o que dá pra conferir sem
  // publicar: Instagram vinculado, mídia anexada e vídeo quando é Reels.
  app.post<{
    Params: { id: string };
    Body: { redes?: string[]; formato?: string; legenda?: string; agendado_para?: string; base_url?: string };
  }>('/api/gc/social/producao/:id/agendar', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const b = req.body ?? {};
    const redes = [...new Set((b.redes ?? []).filter((r) => r === 'instagram' || r === 'facebook'))];
    if (redes.length === 0) return reply.status(400).send({ message: 'Escolha Instagram e/ou Facebook' });
    const formato = ['feed', 'reels', 'story'].includes(String(b.formato)) ? String(b.formato) : 'feed';
    if (formato === 'story' && redes.includes('facebook')) {
      return reply.status(400).send({ message: 'Story pela API só no Instagram. Desmarque o Facebook.' });
    }
    const quando = b.agendado_para ? new Date(b.agendado_para) : new Date();
    if (Number.isNaN(quando.getTime())) return reply.status(400).send({ message: 'Data e hora inválidas' });
    const baseUrl = String(process.env.SOCIAL_MIDIA_BASE_URL || b.base_url || '').trim().replace(/\/+$/, '');
    if (!/^https:\/\//.test(baseUrl)) {
      return reply.status(400).send({ message: 'A Meta só baixa mídia de endereço https público (configure SOCIAL_MIDIA_BASE_URL no servidor).' });
    }
    const card = await queryOne<{ gc_cliente_id: string; anexos: { type?: string; papel?: string }[] }>(
      'SELECT gc_cliente_id, anexos FROM gc_social_producao WHERE id = $1',
      [req.params.id]
    );
    if (!card) return reply.status(404).send({ message: 'Demanda não encontrada' });
    const midias = (card.anexos ?? []).filter((a) => a.papel !== 'referencia' && /^(image|video)\//.test(String(a.type ?? '')));
    if (midias.length === 0) return reply.status(400).send({ message: 'Anexe a arte (imagem ou vídeo) no card antes de agendar' });
    if (formato === 'reels' && !midias.some((a) => String(a.type).startsWith('video/'))) {
      return reply.status(400).send({ message: 'Reels precisa de um vídeo anexado no card' });
    }
    try {
      await contaDoCliente(card.gc_cliente_id);
    } catch (err) {
      return reply.status(400).send({ message: (err as Error).message });
    }
    await withTransaction(async (client) => {
      await client.query(
        `UPDATE gc_social_agendamentos SET status = 'cancelado', updated_at = NOW()
         WHERE gc_producao_id = $1 AND status = 'agendado'`,
        [req.params.id]
      );
      await client.query(
        `INSERT INTO gc_social_agendamentos
           (gc_producao_id, gc_cliente_id, redes, formato, legenda, agendado_para, midia_token, base_url, criado_por)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [req.params.id, card.gc_cliente_id, redes, formato, String(b.legenda ?? '').slice(0, 2200), quando.toISOString(),
          crypto.randomBytes(24).toString('hex'), baseUrl, sub]
      );
    }).catch((err: Error) => {
      // O índice de "um ativo por card" barra reagendar enquanto ele está sendo publicado.
      throw Object.assign(new Error(/gc_social_agendamentos_ativo/.test(err.message)
        ? 'Esse post está sendo publicado agora. Espere terminar.' : err.message), { statusCode: 409 });
    });
    return cardPorId(req.params.id);
  });

  // DELETE /api/gc/social/agendamentos/:id — cancela um agendamento que ainda não saiu.
  app.delete<{ Params: { id: string } }>('/api/gc/social/agendamentos/:id', autenticado, async (req, reply) => {
    const r = await queryOne<{ gc_producao_id: string }>(
      `UPDATE gc_social_agendamentos SET status = 'cancelado', updated_at = NOW()
       WHERE id = $1 AND status IN ('agendado','erro') RETURNING gc_producao_id`,
      [req.params.id]
    );
    if (!r) return reply.status(409).send({ message: 'Esse agendamento já foi publicado ou está publicando' });
    return cardPorId(r.gc_producao_id);
  });

  // GET /api/public/social-midia/:token/:arquivo — a mídia que a Meta baixa pra publicar. Sem login: o
  // token do agendamento (aleatório, 48 hex) é a chave, e só vale enquanto o agendamento está ativo.
  app.get<{ Params: { token: string; arquivo: string } }>('/api/public/social-midia/:token/:arquivo', async (req, reply) => {
    const m = await midiaPublica(req.params.token, req.params.arquivo).catch(() => null);
    if (!m) return reply.status(404).send({ message: 'Mídia não encontrada' });
    return reply.header('Content-Type', m.tipo).header('Cache-Control', 'no-store').send(m.corpo);
  });

  // ── Vídeo (Reels) do card ────────────────────────────────────────────────
  // O vídeo vai como corpo cru (Content-Type video/*), sem base64: até 100MB. Fica em gc_social_videos e o anexo
  // do card guarda só { videoId, capa }. A tela baixa pra assistir em GET /api/gc/social/video/:id.
  const MAX_VIDEO = 100 * 1024 * 1024;
  app.addContentTypeParser(/^video\//, { parseAs: 'buffer', bodyLimit: MAX_VIDEO }, (_req, body, done) => done(null, body));

  app.post<{ Params: { id: string }; Querystring: { nome?: string; papel?: string } }>(
    '/api/gc/social/producao/:id/video',
    { ...autenticado, bodyLimit: MAX_VIDEO },
    async (req, reply) => {
      const corpo = req.body as Buffer | undefined;
      if (!Buffer.isBuffer(corpo) || corpo.length < 1024) return reply.status(400).send({ message: 'Vídeo inválido ou vazio' });
      const tipo = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      if (!/^video\/(mp4|quicktime|webm|x-m4v)$/.test(tipo)) return reply.status(400).send({ message: 'Use vídeo MP4 ou MOV (o Instagram não aceita outros).' });
      const nome = String(req.query.nome ?? 'video.mp4').slice(0, 200);
      const id = crypto.randomUUID();
      const card = await queryOne('SELECT id FROM gc_social_producao WHERE id = $1', [req.params.id]);
      if (!card) return reply.status(404).send({ message: 'Demanda não encontrada' });
      await query('INSERT INTO gc_social_videos (id, gc_producao_id, nome, tipo, dados) VALUES ($1,$2,$3,$4,$5)', [id, req.params.id, nome, tipo, corpo]);
      const anexo = { id, name: nome, type: tipo, size: corpo.length, dataUrl: '', papel: req.query.papel === 'referencia' ? 'referencia' : 'final', videoId: id, capa: '' };
      const r = await queryOne(
        `UPDATE gc_social_producao SET anexos = anexos || $2::jsonb, updated_at = NOW()
         WHERE id = $1 AND jsonb_array_length(anexos) < 30 RETURNING id`,
        [req.params.id, JSON.stringify([anexo])]
      );
      if (!r) {
        await query('DELETE FROM gc_social_videos WHERE id = $1', [id]);
        return reply.status(404).send({ message: 'Demanda com 30 anexos' });
      }
      return cardPorId(req.params.id);
    }
  );

  // GET /api/gc/social/video/:id — o arquivo, com Range (o player precisa pra avançar o vídeo).
  app.get<{ Params: { id: string } }>('/api/gc/social/video/:id', autenticado, async (req, reply) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return reply.status(404).send({ message: 'Vídeo não encontrado' });
    const v = await queryOne<{ tipo: string; dados: Buffer }>('SELECT tipo, dados FROM gc_social_videos WHERE id = $1', [req.params.id]);
    if (!v) return reply.status(404).send({ message: 'Vídeo não encontrado' });
    const dados = Buffer.from(v.dados);
    reply.header('Content-Type', v.tipo).header('Accept-Ranges', 'bytes').header('Cache-Control', 'private, max-age=300');
    const faixa = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
    if (faixa && (faixa[1] || faixa[2])) {
      const ini = faixa[1] ? Number(faixa[1]) : Math.max(0, dados.length - Number(faixa[2]));
      const fim = faixa[1] && faixa[2] ? Math.min(Number(faixa[2]), dados.length - 1) : dados.length - 1;
      if (ini > fim || ini >= dados.length) return reply.status(416).header('Content-Range', `bytes */${dados.length}`).send();
      return reply.status(206).header('Content-Range', `bytes ${ini}-${fim}/${dados.length}`).send(dados.subarray(ini, fim + 1));
    }
    return reply.send(dados);
  });

  // POST /api/gc/social/producao/:id/anexos/:anexo/capa — { dataUrl }: a capa do Reels (imagem; vira 9:16 na saída).
  app.post<{ Params: { id: string; anexo: string }; Body: { dataUrl?: string } }>(
    '/api/gc/social/producao/:id/anexos/:anexo/capa',
    { ...autenticado, bodyLimit: 6 * 1024 * 1024 },
    async (req, reply) => {
      const dataUrl = String(req.body?.dataUrl ?? '');
      if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)) return reply.status(400).send({ message: 'Capa inválida (use JPG ou PNG)' });
      if (dataUrl.length > 4 * 1024 * 1024) return reply.status(400).send({ message: 'Capa passa de 3MB' });
      const r = await queryOne(
        `UPDATE gc_social_producao
         SET anexos = (SELECT COALESCE(jsonb_agg(CASE WHEN t.a->>'id' = $2 THEN t.a || jsonb_build_object('capa', $3::text) ELSE t.a END
                                                 ORDER BY t.ord), '[]'::jsonb)
                       FROM jsonb_array_elements(anexos) WITH ORDINALITY AS t(a, ord)),
             updated_at = NOW()
         WHERE id = $1 RETURNING id`,
        [req.params.id, req.params.anexo, dataUrl]
      );
      if (!r) return reply.status(404).send({ message: 'Demanda não encontrada' });
      return cardPorId(req.params.id);
    }
  );

  // POST /api/gc/social/producao/:id/anexos — anexa UM arquivo (imagem de referência da copy). Um por
  // chamada, somado no banco: mandar a lista inteira a cada foto estouraria o limite do corpo.
  app.post<{ Params: { id: string }; Body: { name?: string; type?: string; size?: number; dataUrl?: string; papel?: string } }>(
    '/api/gc/social/producao/:id/anexos',
    autenticado,
    async (req, reply) => {
      const b = req.body ?? {};
      const dataUrl = String(b.dataUrl ?? '');
      if (!/^data:[\w.+-]+\/[\w.+-]+;base64,/.test(dataUrl)) return reply.status(400).send({ message: 'Arquivo inválido' });
      if (dataUrl.length > 7 * 1024 * 1024) return reply.status(400).send({ message: 'Arquivo passa de 5MB' });
      const anexo = {
        id: crypto.randomUUID(), name: String(b.name ?? 'arquivo').slice(0, 200), type: String(b.type ?? '').slice(0, 100),
        size: Number(b.size) || 0, dataUrl, papel: b.papel === 'referencia' ? 'referencia' : 'final',
      };
      const r = await queryOne(
        `UPDATE gc_social_producao SET anexos = anexos || $2::jsonb, updated_at = NOW()
         WHERE id = $1 AND jsonb_array_length(anexos) < 30 RETURNING id`,
        [req.params.id, JSON.stringify([anexo])]
      );
      if (!r) return reply.status(404).send({ message: 'Demanda não encontrada ou com 30 anexos' });
      return cardPorId(req.params.id);
    }
  );

  // PATCH /api/gc/social/producao/:id/anexos/:anexo — { papel: 'final' | 'referencia' }: move a imagem entre
  // "Arte final" e "Imagens de referência".
  app.patch<{ Params: { id: string; anexo: string }; Body: { papel?: string } }>(
    '/api/gc/social/producao/:id/anexos/:anexo',
    autenticado,
    async (req, reply) => {
      const papel = req.body?.papel === 'referencia' ? 'referencia' : 'final';
      const r = await queryOne(
        `UPDATE gc_social_producao
         SET anexos = (SELECT COALESCE(jsonb_agg(CASE WHEN t.a->>'id' = $2 THEN t.a || jsonb_build_object('papel', $3::text) ELSE t.a END
                                                 ORDER BY t.ord), '[]'::jsonb)
                       FROM jsonb_array_elements(anexos) WITH ORDINALITY AS t(a, ord)),
             updated_at = NOW()
         WHERE id = $1 RETURNING id`,
        [req.params.id, req.params.anexo, papel]
      );
      if (!r) return reply.status(404).send({ message: 'Demanda não encontrada' });
      return cardPorId(req.params.id);
    }
  );

  app.delete<{ Params: { id: string; anexo: string } }>(
    '/api/gc/social/producao/:id/anexos/:anexo',
    autenticado,
    async (req, reply) => {
      const r = await queryOne(
        `UPDATE gc_social_producao
         SET anexos = COALESCE((SELECT jsonb_agg(a) FROM jsonb_array_elements(anexos) a WHERE a->>'id' <> $2), '[]'::jsonb),
             updated_at = NOW()
         WHERE id = $1 RETURNING id`,
        [req.params.id, req.params.anexo]
      );
      if (!r) return reply.status(404).send({ message: 'Demanda não encontrada' });
      await query('DELETE FROM gc_social_videos WHERE id::text = $1 AND gc_producao_id = $2', [req.params.anexo, req.params.id]).catch(() => undefined);
      return cardPorId(req.params.id);
    }
  );

  // POST /api/gc/clientes/:id/social/pdf — PDF de apresentação com as artes escolhidas na tela (uma página
  // por imagem anexada). Título e texto vêm da tela, que deixa editar antes; as imagens vêm do banco.
  app.post<{
    Params: { id: string };
    Body: { periodo?: string; itens?: { id: string; titulo?: string; texto?: string }[]; marcar_enviado?: boolean };
  }>('/api/gc/clientes/:id/social/pdf', autenticado, async (req, reply) => {
    const pedidos = (req.body?.itens ?? []).filter((x) => x && typeof x.id === 'string').slice(0, 60);
    if (pedidos.length === 0) return reply.status(400).send({ message: 'Escolha ao menos uma arte' });
    const cliente = await queryOne<{ nome_empresa: string }>('SELECT nome_empresa FROM gc_clientes WHERE id = $1', [req.params.id]);
    if (!cliente) return reply.status(404).send({ message: 'Cliente não encontrado' });
    const linhas = await query<{ id: string; titulo: string; anexos: { type?: string; dataUrl?: string }[] }>(
      `SELECT id, titulo, anexos FROM gc_social_producao WHERE gc_cliente_id = $1 AND id = ANY($2::uuid[])`,
      [req.params.id, pedidos.map((p) => p.id)]
    );
    const porId = new Map(linhas.map((l) => [l.id, l]));
    const itens: ItemPdfSocial[] = [];
    for (const p of pedidos) {
      const l = porId.get(p.id);
      if (!l) continue;
      for (const a of imagensFinais(l.anexos)) {
        if (!/^data:image\//.test(String(a.dataUrl ?? ''))) continue;
        itens.push({
          titulo: String(p.titulo ?? l.titulo).slice(0, 120),
          texto: String(p.texto ?? '').slice(0, 900),
          imagem: String(a.dataUrl),
        });
      }
    }
    if (itens.length === 0) return reply.status(400).send({ message: 'As artes escolhidas não têm arte final anexada' });
    try {
      const pdf = await renderFullHtmlToPdf(
        montarHtmlSocialPdf({ cliente: cliente.nome_empresa, periodo: String(req.body?.periodo ?? '').slice(0, 80), itens }),
        { width: '1280px', height: '720px', esperarRede: true },
      );
      // O PDF vai pro cliente: as artes que ainda estavam em criação/revisão passam pra "Com o cliente".
      if (req.body?.marcar_enviado) {
        const { sub } = req.user as { sub: string };
        await marcarComCliente(req.params.id, linhas.map((l) => l.id), sub);
      }
      return reply
        .header('Content-Type', 'application/pdf')
        .header('Content-Disposition', 'attachment; filename="social-media.pdf"')
        .send(pdf);
    } catch (err) {
      app.log.error({ err }, 'falha ao gerar o PDF do social media');
      return reply.status(500).send({ message: 'Não foi possível gerar o PDF' });
    }
  });

  /** Manda pro cliente aprovar: as artes ainda não aprovadas viram "Com o cliente" (as aprovadas ficam como estão). */
  async function marcarComCliente(clienteId: string, ids: string[], sub: string): Promise<string[]> {
    if (ids.length === 0) return [];
    const movidas = await query<{ id: string; antes: Etapa }>(
      `UPDATE gc_social_producao d SET status = 'com_cliente', ${carimbosDaEtapa('com_cliente').join(', ')}, updated_at = NOW()
       FROM (SELECT id, status AS antes FROM gc_social_producao WHERE gc_cliente_id = $1 AND id = ANY($2::uuid[])
             AND status IN ('para_producao','em_producao','revisao','com_cliente')) x
       WHERE d.id = x.id RETURNING d.id, x.antes`,
      [clienteId, ids]
    );
    const nome = (await queryOne<{ name: string }>('SELECT name FROM profiles WHERE id = $1', [sub]))?.name ?? '';
    for (const m of movidas) {
      await registrarEventoArte(
        m.id, 'etapa', m.antes === 'com_cliente' ? 'Reenviada ao cliente' : `${NOME_ETAPA[m.antes]} → ${NOME_ETAPA.com_cliente}`, { id: sub, nome },
      );
    }
    return movidas.map((m) => m.id);
  }

  // POST /api/gc/clientes/:id/social/enviar-aprovacao — { ids }: manda as artes pro cliente aprovar no portal.
  // Garante o link do portal (cria se não houver) e devolve o token pra a equipe mandar o endereço no WhatsApp.
  app.post<{ Params: { id: string }; Body: { ids?: string[] } }>('/api/gc/clientes/:id/social/enviar-aprovacao', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const ids = (req.body?.ids ?? []).filter((x) => typeof x === 'string').slice(0, 100);
    if (ids.length === 0) return reply.status(400).send({ message: 'Escolha ao menos uma arte' });
    const semArte = await query<{ titulo: string }>(
      `SELECT titulo FROM gc_social_producao WHERE gc_cliente_id = $1 AND id = ANY($2::uuid[])
         AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(anexos) a
                         WHERE COALESCE(a->>'papel', 'final') = 'final' AND a->>'type' LIKE 'image/%')`,
      [req.params.id, ids]
    );
    if (semArte.length) {
      return reply.status(400).send({ message: `Sem arte final anexada: ${semArte.map((x) => `"${x.titulo}"`).join(', ')}` });
    }
    const movidas = await marcarComCliente(req.params.id, ids, sub);
    return { enviadas: movidas.length, token: await tokenDoPortal(req.params.id, sub) };
  });

  /** O token do link do portal do cliente; cria um se ainda não houver (nunca revoga o atual). */
  async function tokenDoPortal(clienteId: string, sub: string): Promise<string> {
    const atual = await queryOne<{ token: string }>('SELECT token FROM gc_links_publicos WHERE gc_cliente_id = $1 AND ativo', [clienteId]);
    if (atual) return atual.token;
    const novo = await queryOne<{ token: string }>(
      'INSERT INTO gc_links_publicos (gc_cliente_id, token) VALUES ($1, $2) RETURNING token',
      [clienteId, crypto.randomBytes(24).toString('base64url')]
    );
    await registrarEvento(clienteId, 'Link do portal gerado', 'Pra aprovação das artes', sub);
    return novo!.token;
  }

  // GET /api/gc/clientes/:id/social/link-aprovacao — o link do portal (aba das artes), sem mexer em nenhuma arte.
  app.get<{ Params: { id: string } }>('/api/gc/clientes/:id/social/link-aprovacao', autenticado, async (req) => {
    const { sub } = req.user as { sub: string };
    return { token: await tokenDoPortal(req.params.id, sub) };
  });

  // PUT /api/gc/clientes/:id/social/config — gestor de tráfego que recebe o aviso e pasta do Drive das artes aprovadas.
  app.put<{ Params: { id: string }; Body: { gestor_trafego_id?: string | null; drive_pasta_artes?: string } }>(
    '/api/gc/clientes/:id/social/config',
    autenticado,
    async (req, reply) => {
      const corpo: Record<string, unknown> = {};
      if (req.body?.gestor_trafego_id !== undefined) {
        // O gestor de tráfego decide quem enxerga o cliente (lib/gcAcesso.ts): só o administrador troca.
        if (!veTodosOsClientes(req.user as UsuarioGc)) {
          return reply.status(403).send({ message: 'Só o administrador pode trocar o gestor de tráfego do cliente.' });
        }
        corpo.gestor_trafego_id = req.body.gestor_trafego_id || null;
      }
      if (req.body?.drive_pasta_artes !== undefined) corpo.drive_pasta_artes = String(req.body.drive_pasta_artes).trim().slice(0, 500);
      const { sets, params } = montarUpdate(['gestor_trafego_id', 'drive_pasta_artes'], corpo);
      if (sets.length) {
        params.push(req.params.id);
        await query(`UPDATE gc_clientes SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
      }
      return queryOne('SELECT gestor_trafego_id, drive_pasta_artes FROM gc_clientes WHERE id = $1', [req.params.id]);
    }
  );

  // POST /api/gc/social/producao/:id/visto-trafego — o gestor de tráfego já viu a arte aprovada (tira o "nova").
  app.post<{ Params: { id: string } }>('/api/gc/social/producao/:id/visto-trafego', autenticado, async (req) => {
    await query('UPDATE gc_social_producao SET visto_trafego_em = COALESCE(visto_trafego_em, NOW()) WHERE id = $1', [req.params.id]);
    return { ok: true };
  });

  // POST /api/gc/social/producao/:id/comentario — anotação da equipe no histórico da arte.
  app.post<{ Params: { id: string }; Body: { texto?: string } }>('/api/gc/social/producao/:id/comentario', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const texto = String(req.body?.texto ?? '').trim();
    if (!texto) return reply.status(400).send({ message: 'Escreva o comentário' });
    const nome = (await queryOne<{ name: string }>('SELECT name FROM profiles WHERE id = $1', [sub]))?.name ?? '';
    await registrarEventoArte(req.params.id, 'comentario', texto, { id: sub, nome });
    return cardPorId(req.params.id);
  });

  // PUT /api/gc/social/producao/:id/anuncios — { ad_ids }: os anúncios da Meta que usam esta arte (pro desempenho).
  app.put<{ Params: { id: string }; Body: { ad_ids?: string[] } }>('/api/gc/social/producao/:id/anuncios', autenticado, async (req, reply) => {
    const ids = [...new Set((req.body?.ad_ids ?? []).map(String).filter((x) => /^\d{3,30}$/.test(x)))].slice(0, 30);
    const r = await queryOne('UPDATE gc_social_producao SET ad_ids = $2, updated_at = NOW() WHERE id = $1 RETURNING id', [req.params.id, ids]);
    if (!r) return reply.status(404).send({ message: 'Demanda não encontrada' });
    return cardPorId(req.params.id);
  });

  // GET /api/gc/clientes/:id/social/anuncios — anúncios da conta nos últimos 90 dias, pra ligar a arte ao anúncio.
  app.get<{ Params: { id: string } }>('/api/gc/clientes/:id/social/anuncios', autenticado, async (req) => {
    return (await anunciosDoCliente(req.params.id, diasAtras(90), diasAtras(0), 60)).map((a) => ({
      id: a.id, nome: a.nome, status: a.status, thumbnail: a.thumbnail, campanha: a.campanha, gasto: a.gasto,
    }));
  });

  // GET /api/gc/clientes/:id/social/desempenho — números de cada arte ligada a anúncios, desde que entrou no tráfego.
  app.get<{ Params: { id: string } }>('/api/gc/clientes/:id/social/desempenho', autenticado, async (req) => {
    return desempenhoDasArtes(req.params.id);
  });

  // ------------------------------------------------------------------ briefing do cliente
  // Dados do cliente (site, Instagram, campos extras) e as perguntas e respostas do briefing.
  const limparLista = <T extends Record<string, string>>(bruto: unknown, campos: (keyof T & string)[], max: number): T[] => {
    if (!Array.isArray(bruto)) return [];
    return bruto
      .slice(0, max)
      .map((x) => Object.fromEntries(campos.map((c) => [c, String((x as Record<string, unknown>)?.[c] ?? '').slice(0, 4000)])) as T)
      .filter((x) => campos.some((c) => x[c].trim() !== ''));
  };

  /** A "versão" do briefing: o instante da última gravação, com os microssegundos (o Date do JS os perderia). */
  const VERSAO_BRIEFING = `to_char(updated_at, 'YYYY-MM-DD"T"HH24:MI:SS.US')`;
  const CAMPOS_BRIEFING = ['site', 'whatsapp_leads', 'instagram', 'instagram_senha', 'facebook', 'facebook_senha', 'crm', 'crm_email', 'crm_senha',
    'pagamento_anuncios', 'pagamento_obs', 'google_ads', 'google_ads_obs', 'analytics', 'analytics_obs', 'tag_manager', 'tag_manager_obs', 'meu_negocio', 'meu_negocio_obs'] as const;

  app.get<{ Params: { id: string } }>('/api/gc/clientes/:id/briefing', autenticado, async (req) => {
    const b = await queryOne<Record<string, unknown>>(
      `SELECT ${CAMPOS_BRIEFING.join(', ')}, extras, perguntas, ${VERSAO_BRIEFING} AS versao FROM gc_briefing WHERE gc_cliente_id = $1`,
      [req.params.id]
    );
    return {
      ...Object.fromEntries(CAMPOS_BRIEFING.map((c) => [c, String(b?.[c] ?? '')])),
      extras: limparLista<{ rotulo: string; valor: string }>(b?.extras, ['rotulo', 'valor'], 40),
      perguntas: limparLista<{ pergunta: string; resposta: string }>(b?.perguntas, ['pergunta', 'resposta'], 200),
      versao: (b?.versao as string | undefined) ?? null,
    };
  });

  app.put<{ Params: { id: string }; Body: Record<string, unknown> }>('/api/gc/clientes/:id/briefing', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const b = req.body ?? {};
    // O cliente também grava neste briefing (pelo link público). Se ele mexeu depois que esta tela foi aberta,
    // salvar por cima apagaria as respostas dele: a tela manda a versão que leu e o servidor recusa se mudou.
    if (typeof b.versao === 'string') {
      const atual = await queryOne<{ versao: string }>(
        `SELECT ${VERSAO_BRIEFING} AS versao FROM gc_briefing WHERE gc_cliente_id = $1`,
        [req.params.id]
      );
      if (atual && atual.versao !== b.versao) {
        return reply.status(409).send({
          message: 'O briefing foi alterado depois que você abriu esta tela (provavelmente pelo cliente, no link). Recarregue pra ver as respostas antes de salvar.',
        });
      }
    }
    const campos = Object.fromEntries(CAMPOS_BRIEFING.map((c) => [c, String(b[c] ?? '').trim().slice(0, 500)]));
    const extras = limparLista<{ rotulo: string; valor: string }>(b.extras, ['rotulo', 'valor'], 40);
    const perguntas = limparLista<{ pergunta: string; resposta: string }>(b.perguntas, ['pergunta', 'resposta'], 200);
    const colunas = CAMPOS_BRIEFING.join(', ');
    const marcadores = CAMPOS_BRIEFING.map((_, i) => `$${i + 2}`).join(',');
    const n = CAMPOS_BRIEFING.length;
    await query(
      `INSERT INTO gc_briefing (gc_cliente_id, ${colunas}, extras, perguntas, atualizado_por)
       VALUES ($1, ${marcadores}, $${n + 2}::jsonb, $${n + 3}::jsonb, $${n + 4})
       ON CONFLICT (gc_cliente_id) DO UPDATE SET
         ${CAMPOS_BRIEFING.map((c) => `${c} = EXCLUDED.${c}`).join(', ')},
         extras = EXCLUDED.extras, perguntas = EXCLUDED.perguntas, atualizado_por = EXCLUDED.atualizado_por, updated_at = NOW()`,
      [req.params.id, ...CAMPOS_BRIEFING.map((c) => campos[c]), JSON.stringify(extras), JSON.stringify(perguntas), sub]
    );
    const depois = await queryOne<{ versao: string }>(
      `SELECT ${VERSAO_BRIEFING} AS versao FROM gc_briefing WHERE gc_cliente_id = $1`,
      [req.params.id]
    );
    return { ...campos, extras, perguntas, versao: depois?.versao ?? null };
  });

  // O link público do briefing (o cliente preenche sozinho — ver routes/gcBriefingPublico.ts).
  app.get<{ Params: { id: string } }>('/api/gc/clientes/:id/briefing/link', autenticado, async (req) => {
    const b = await queryOne<{ link_token: string | null; enviado_em: string | null; link_itens: string[] | null }>(
      'SELECT link_token, enviado_em, link_itens FROM gc_briefing WHERE gc_cliente_id = $1',
      [req.params.id]
    );
    return { token: b?.link_token ?? null, enviado_em: b?.enviado_em ?? null, itens: b?.link_itens ?? null };
  });

  // O que o link pergunta (lista de itens; null = completo). Vale pro mesmo link, sem trocar o endereço.
  app.put<{ Params: { id: string }; Body: { itens?: unknown } }>(
    '/api/gc/clientes/:id/briefing/link/itens',
    autenticado,
    async (req) => {
      const { sub } = req.user as { sub: string };
      const itens = itensDoBriefing(req.body?.itens);
      await query(
        `INSERT INTO gc_briefing (gc_cliente_id, link_itens, atualizado_por) VALUES ($1, $2::jsonb, $3)
         ON CONFLICT (gc_cliente_id) DO UPDATE SET link_itens = EXCLUDED.link_itens`,
        [req.params.id, itens ? JSON.stringify(itens) : null, sub]
      );
      await registrarEvento(
        req.params.id,
        'Perguntas do briefing ajustadas',
        itens ? `O link agora pede só ${itens.length} itens.` : 'O link voltou a pedir o briefing completo.',
        sub
      );
      return { itens };
    }
  );

  // Gera o link (ou devolve o que já existe). { novo: true } troca o token: o link antigo para de funcionar.
  app.post<{ Params: { id: string }; Body: { novo?: boolean; itens?: unknown } }>(
    '/api/gc/clientes/:id/briefing/link',
    autenticado,
    async (req) => {
      const { sub } = req.user as { sub: string };
      const token = crypto.randomBytes(24).toString('base64url');
      // Só mexe nos itens se vieram no corpo (link novo continua pedindo o mesmo que o anterior).
      const trocaItens = req.body !== undefined && req.body !== null && 'itens' in req.body;
      const itens = itensDoBriefing(req.body?.itens);
      const b = await queryOne<{ link_token: string; enviado_em: string | null; link_itens: string[] | null }>(
        `INSERT INTO gc_briefing (gc_cliente_id, link_token, atualizado_por, link_itens) VALUES ($1, $2, $3, $5::jsonb)
         ON CONFLICT (gc_cliente_id) DO UPDATE SET
           link_token = CASE WHEN $4::boolean THEN EXCLUDED.link_token ELSE COALESCE(gc_briefing.link_token, EXCLUDED.link_token) END,
           link_itens = CASE WHEN $6::boolean THEN EXCLUDED.link_itens ELSE gc_briefing.link_itens END
         RETURNING link_token, enviado_em, link_itens`,
        [req.params.id, token, sub, req.body?.novo === true, itens ? JSON.stringify(itens) : null, trocaItens]
      );
      await registrarEvento(req.params.id, 'Link do briefing gerado', 'O cliente pode preencher o briefing pelo link público.', sub);
      return { token: b!.link_token, enviado_em: b!.enviado_em, itens: b!.link_itens ?? null };
    }
  );

  app.delete<{ Params: { id: string } }>('/api/gc/clientes/:id/briefing/link', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    await query('UPDATE gc_briefing SET link_token = NULL WHERE gc_cliente_id = $1', [req.params.id]);
    await registrarEvento(req.params.id, 'Link do briefing revogado', '', sub);
    return reply.status(204).send();
  });

  // ------------------------------------------------------------------ planejamento em texto
  // A aba Planejamento é um texto só, com um checklist ao lado do que precisa estar escrito. O planejamento
  // antigo (ponto A, metas, funil, roteiro) continua guardado nas colunas de sempre, mas não é mais editado.
  const ITENS_DO_PLANO = ['situacao', 'mes1', 'meta6', 'meta12', 'numeros', 'objetivo6', 'objetivo12', 'roteiro', 'resultado'];

  app.get<{ Params: { id: string } }>('/api/gc/clientes/:id/plano-texto', autenticado, async (req) => {
    const p = await queryOne<{ texto_plano: string; checklist_plano: unknown; plano_no_portal: boolean; texto_atualizado_em: string | null; autor: string | null }>(
      `SELECT pl.texto_plano, pl.checklist_plano, pl.plano_no_portal, pl.texto_atualizado_em, pr.name AS autor
       FROM gc_planejamento pl LEFT JOIN profiles pr ON pr.id = pl.atualizado_por
       WHERE pl.gc_cliente_id = $1`,
      [req.params.id]
    );
    const marcados = Array.isArray(p?.checklist_plano) ? (p!.checklist_plano as unknown[]).filter((x) => ITENS_DO_PLANO.includes(String(x))) : [];
    return {
      texto: p?.texto_plano ?? '',
      marcados,
      no_portal: p ? Boolean(p.plano_no_portal) : true,
      atualizado_em: p?.texto_atualizado_em ?? null,
      autor: p?.texto_atualizado_em ? p?.autor ?? null : null,
    };
  });

  app.put<{ Params: { id: string }; Body: { texto?: string; marcados?: unknown; no_portal?: boolean } }>(
    '/api/gc/clientes/:id/plano-texto',
    autenticado,
    async (req) => {
      const { sub } = req.user as { sub: string };
      const texto = String(req.body?.texto ?? '').slice(0, 60000);
      const marcados = Array.isArray(req.body?.marcados)
        ? ITENS_DO_PLANO.filter((k) => (req.body!.marcados as unknown[]).includes(k))
        : [];
      const noPortal = Boolean(req.body?.no_portal);
      const antes = await queryOne<{ texto_plano: string }>('SELECT texto_plano FROM gc_planejamento WHERE gc_cliente_id = $1', [req.params.id]);
      await query(
        `INSERT INTO gc_planejamento (gc_cliente_id, texto_plano, checklist_plano, plano_no_portal, texto_atualizado_em, atualizado_por)
         VALUES ($1, $2, $3::jsonb, $4, NOW(), $5)
         ON CONFLICT (gc_cliente_id) DO UPDATE SET
           texto_plano = EXCLUDED.texto_plano, checklist_plano = EXCLUDED.checklist_plano,
           plano_no_portal = EXCLUDED.plano_no_portal, texto_atualizado_em = NOW(),
           atualizado_por = EXCLUDED.atualizado_por, updated_at = NOW()`,
        [req.params.id, texto, JSON.stringify(marcados), noPortal, sub]
      );
      if ((antes?.texto_plano ?? '') !== texto) {
        await registrarEvento(req.params.id, 'Planejamento atualizado', `${marcados.length} de ${ITENS_DO_PLANO.length} itens do checklist marcados`, sub);
      }
      const autor = await queryOne<{ name: string }>('SELECT name FROM profiles WHERE id = $1', [sub]);
      return { texto, marcados, no_portal: noPortal, atualizado_em: new Date().toISOString(), autor: autor?.name ?? null };
    }
  );

  // ------------------------------------------------------------------ arquivos do cliente (planejamento / informações)
  const AREAS_DE_ARQUIVO = ['planejamento', 'informacoes'];
  const MAX_ARQUIVO_BYTES = 10 * 1024 * 1024;

  app.get<{ Params: { id: string }; Querystring: { area?: string } }>('/api/gc/clientes/:id/arquivos', autenticado, async (req, reply) => {
    const area = String(req.query.area ?? '');
    if (!AREAS_DE_ARQUIVO.includes(area)) return reply.status(400).send({ message: 'área inválida' });
    return query(
      `SELECT a.id, a.area, a.nome, a.tipo, a.tamanho, a.created_at, p.name AS autor
       FROM gc_arquivos a LEFT JOIN profiles p ON p.id = a.autor_id
       WHERE a.gc_cliente_id = $1 AND a.area = $2 ORDER BY a.created_at DESC`,
      [req.params.id, area]
    );
  });

  app.post<{ Params: { id: string }; Body: { area?: string; nome?: string; tipo?: string; dataUrl?: string } }>(
    '/api/gc/clientes/:id/arquivos',
    autenticado,
    async (req, reply) => {
      const { sub } = req.user as { sub: string };
      const area = String(req.body?.area ?? '');
      const dataUrl = String(req.body?.dataUrl ?? '');
      const nome = String(req.body?.nome ?? '').trim().slice(0, 200) || 'arquivo';
      if (!AREAS_DE_ARQUIVO.includes(area)) return reply.status(400).send({ message: 'área inválida' });
      if (!dataUrl.startsWith('data:') || dataUrl.indexOf(',') < 0) return reply.status(400).send({ message: 'arquivo inválido' });
      const base64 = dataUrl.slice(0, dataUrl.indexOf(',')).toLowerCase().includes(';base64');
      const tamanho = base64 ? Math.floor(((dataUrl.length - dataUrl.indexOf(',') - 1) * 3) / 4) : dataUrl.length - dataUrl.indexOf(',') - 1;
      if (tamanho > MAX_ARQUIVO_BYTES) return reply.status(413).send({ message: 'O arquivo passa de 10MB' });
      const cliente = await queryOne('SELECT 1 FROM gc_clientes WHERE id = $1', [req.params.id]);
      if (!cliente) return reply.status(404).send({ message: 'Cliente não encontrado' });
      const tipo = String(req.body?.tipo ?? '').slice(0, 120);
      const criado = await queryOne(
        `INSERT INTO gc_arquivos (gc_cliente_id, area, nome, tipo, tamanho, data_url, autor_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id, area, nome, tipo, tamanho, created_at`,
        [req.params.id, area, nome, tipo, tamanho, dataUrl, sub]
      );
      const autor = await queryOne<{ name: string }>('SELECT name FROM profiles WHERE id = $1', [sub]);
      return reply.status(201).send({ ...(criado as object), autor: autor?.name ?? null });
    }
  );

  app.get<{ Params: { id: string } }>('/api/gc/arquivos/:id', autenticado, async (req, reply) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.id)) return reply.status(404).send({ message: 'Arquivo não encontrado' });
    const a = await queryOne('SELECT id, nome, tipo, data_url AS "dataUrl" FROM gc_arquivos WHERE id = $1', [req.params.id]);
    if (!a) return reply.status(404).send({ message: 'Arquivo não encontrado' });
    return a;
  });

  app.delete<{ Params: { id: string } }>('/api/gc/arquivos/:id', autenticado, async (req, reply) => {
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.id)) return reply.status(404).send({ message: 'Arquivo não encontrado' });
    const apagado = await queryOne('DELETE FROM gc_arquivos WHERE id = $1 RETURNING id', [req.params.id]);
    if (!apagado) return reply.status(404).send({ message: 'Arquivo não encontrado' });
    return reply.status(204).send();
  });

  // ------------------------------------------------------------------ relatórios
  // GET /api/gc/clientes/:id/relatorios — lista sem o snapshot (que é grande e só interessa quando
  // o relatório é aberto).
  app.get<{ Params: { id: string } }>('/api/gc/clientes/:id/relatorios', autenticado, async (req) => {
    return query(
      `SELECT r.id, r.gc_cliente_id, r.periodo_inicio, r.periodo_fim, r.status,
              r.comentario_gestor, r.proximos_passos, r.publicado_em, p.name AS publicado_por_nome
       FROM gc_relatorios r
       LEFT JOIN profiles p ON p.id = r.publicado_por
       WHERE r.gc_cliente_id = $1
       ORDER BY r.periodo_inicio DESC`,
      [req.params.id]
    );
  });

  app.get<{ Params: { id: string } }>('/api/gc/relatorios/:id', autenticado, async (req, reply) => {
    const r = await queryOne('SELECT * FROM gc_relatorios WHERE id = $1', [req.params.id]);
    if (!r) return reply.status(404).send({ message: 'Relatório não encontrado' });
    return r;
  });

  // POST /api/gc/clientes/:id/relatorios — abre (ou atualiza) o rascunho do período. É um por
  // período: pedir de novo o mesmo mês não cria um segundo relatório, atualiza o texto do que já
  // existe. Relatório já publicado não é sobrescrito por aqui — tem que despublicar antes, pra não
  // trocar por baixo do cliente o texto do que ele já leu.
  app.post<{
    Params: { id: string };
    Body: { periodo_inicio?: string; periodo_fim?: string; comentario_gestor?: string; proximos_passos?: string };
  }>('/api/gc/clientes/:id/relatorios', autenticado, async (req, reply) => {
    const { periodo_inicio, periodo_fim, comentario_gestor, proximos_passos } = req.body ?? {};
    if (!periodo_inicio || !periodo_fim) {
      return reply.status(400).send({ message: 'Informe o período do relatório' });
    }
    const existente = await queryOne<{ id: string; status: string }>(
      `SELECT id, status FROM gc_relatorios
       WHERE gc_cliente_id = $1 AND periodo_inicio = $2 AND periodo_fim = $3`,
      [req.params.id, periodo_inicio, periodo_fim]
    );
    if (existente?.status === 'publicado') {
      return reply.status(409).send({
        message: 'Esse período já tem relatório publicado. Despublique antes de editar.',
        id: existente.id,
      });
    }
    const salvo = await queryOne(
      `INSERT INTO gc_relatorios (gc_cliente_id, periodo_inicio, periodo_fim, comentario_gestor, proximos_passos)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (gc_cliente_id, periodo_inicio, periodo_fim)
       DO UPDATE SET comentario_gestor = EXCLUDED.comentario_gestor,
                     proximos_passos = EXCLUDED.proximos_passos,
                     updated_at = NOW()
       RETURNING *`,
      [req.params.id, periodo_inicio, periodo_fim, comentario_gestor ?? '', proximos_passos ?? '']
    );
    return reply.status(201).send(salvo);
  });

  // POST /api/gc/relatorios/:id/publicar — congela o snapshot e deixa o relatório visível no
  // portal. O snapshot vem montado da tela: ele é a foto do que o gestor viu e aprovou, e é
  // auto-descritivo (cada número traz label e unidade) pra o portal e o PDF não precisarem
  // recalcular nada depois.
  app.post<{ Params: { id: string }; Body: { snapshot?: GcSnapshot; confirmar_avisos?: boolean } }>(
    '/api/gc/relatorios/:id/publicar',
    autenticado,
    async (req, reply) => {
      const { sub } = req.user as { sub: string };
      const snapshot = req.body?.snapshot;
      if (!snapshot || !Array.isArray(snapshot.numeros)) {
        return reply.status(400).send({ message: 'snapshot inválido' });
      }
      // Relatório pro cliente sem número ou sem a leitura do gestor é relatório vazio. A tela já
      // desabilita o botão, mas a regra precisa valer AQUI: quem chama a API direto, ou uma tela
      // desatualizada, publicaria uma página em branco pro cliente.
      const alvo = await queryOne<{
        gc_cliente_id: string; periodo_inicio: string; periodo_fim: string; comentario_gestor: string;
      }>(
        'SELECT gc_cliente_id, periodo_inicio, periodo_fim, comentario_gestor FROM gc_relatorios WHERE id = $1',
        [req.params.id]
      );
      if (!alvo) return reply.status(404).send({ message: 'Relatório não encontrado' });
      const lancadas = await queryOne<{ total: string }>(
        `SELECT count(*) AS total FROM gc_metricas
         WHERE gc_cliente_id = $1 AND periodo_inicio >= $2 AND periodo_fim <= $3`,
        [alvo.gc_cliente_id, alvo.periodo_inicio, alvo.periodo_fim]
      );
      const faltando: string[] = [];
      if (Number(lancadas?.total ?? 0) === 0) faltando.push('métricas lançadas no período');
      if (!alvo.comentario_gestor?.trim()) faltando.push('comentário do gestor');
      if (faltando.length > 0) {
        return reply.status(400).send({
          message: `Pra publicar falta: ${faltando.join(' e ')}.`,
          faltando,
        });
      }

      // O relatório é o que o CLIENTE lê: número impossível aqui (cliques acima de impressões) é o
      // pior lugar pra ele aparecer. Só publica com confirmação explícita de quem viu os avisos.
      if (!req.body?.confirmar_avisos) {
        const doPeriodo = await query<{ chave: string; valor: string }>(
          `SELECT chave, valor FROM gc_metricas
           WHERE gc_cliente_id = $1 AND periodo_inicio >= $2 AND periodo_fim <= $3`,
          [alvo.gc_cliente_id, alvo.periodo_inicio, alvo.periodo_fim]
        );
        const numeros: Record<string, number> = {};
        for (const r of doPeriodo) numeros[r.chave] = Number(r.valor);
        const avisos = validarMetricas(numeros);
        if (avisos.length > 0) {
          return reply.status(409).send({
            message: 'Os números deste relatório não batem: ' + avisos.join('; '),
            avisos,
            exige_confirmacao: true,
          });
        }
      }

      const publicado = await queryOne<{ gc_cliente_id: string; periodo_inicio: string }>(
        `UPDATE gc_relatorios
         SET status = 'publicado', publicado_em = NOW(), publicado_por = $2,
             snapshot = $3, updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [req.params.id, sub, JSON.stringify({ ...snapshot, publicado_em: new Date().toISOString() })]
      );
      if (!publicado) return reply.status(404).send({ message: 'Relatório não encontrado' });
      // O item "Publicar o relatório de <mês>" da rotina mensal se conclui sozinho: fazer a mesma
      // coisa duas vezes (publicar e depois marcar o item) é como o item fica aberto e atrasado
      // por esquecimento mesmo com o relatório já entregue.
      await query(
        `UPDATE gc_checklist_itens
         SET concluido = true, concluido_por = $3, concluido_em = NOW(), updated_at = NOW()
         WHERE gc_cliente_id = $1 AND recorrente_chave = 'relatorio' AND NOT concluido
           AND mes_referencia = (SELECT periodo_inicio FROM gc_relatorios WHERE id = $2)`,
        [publicado.gc_cliente_id, req.params.id, sub]
      );
      await registrarEvento(
        publicado.gc_cliente_id,
        `Relatório publicado: ${snapshot.periodo?.rotulo ?? String(publicado.periodo_inicio).slice(0, 7)}`,
        '',
        sub
      );
      return publicado;
    }
  );

  // POST /api/gc/relatorios/:id/despublicar — volta pra rascunho. O snapshot FICA guardado: se o
  // relatório for publicado de novo sem mexer em nada, é a mesma foto.
  app.post<{ Params: { id: string } }>(
    '/api/gc/relatorios/:id/despublicar',
    autenticado,
    async (req, reply) => {
      const r = await queryOne(
        `UPDATE gc_relatorios SET status = 'rascunho', publicado_em = NULL, updated_at = NOW()
         WHERE id = $1 RETURNING *`,
        [req.params.id]
      );
      if (!r) return reply.status(404).send({ message: 'Relatório não encontrado' });
      await sincronizarRotinaAutomatica((r as { gc_cliente_id: string }).gc_cliente_id);
      return r;
    }
  );

  app.delete<{ Params: { id: string } }>('/api/gc/relatorios/:id', autenticado, async (req, reply) => {
    const apagado = await queryOne('DELETE FROM gc_relatorios WHERE id = $1 RETURNING id', [
      req.params.id,
    ]);
    if (!apagado) return reply.status(404).send({ message: 'Relatório não encontrado' });
    return reply.status(204).send();
  });

  // POST /api/gc/relatorios/:id/pdf — PDF do relatório, desenhado a partir do snapshot. Rascunho
  // ainda não tem snapshot gravado, então a tela manda o dela no corpo da chamada pra dar pra
  // conferir o PDF antes de publicar.
  app.post<{ Params: { id: string }; Body: { snapshot?: GcSnapshot } }>(
    '/api/gc/relatorios/:id/pdf',
    autenticado,
    async (req, reply) => {
      const r = await queryOne<{ snapshot: GcSnapshot | null; periodo_inicio: string }>(
        'SELECT snapshot, periodo_inicio FROM gc_relatorios WHERE id = $1',
        [req.params.id]
      );
      if (!r) return reply.status(404).send({ message: 'Relatório não encontrado' });
      const snapshot = r.snapshot ?? req.body?.snapshot;
      if (!snapshot) {
        return reply.status(400).send({ message: 'Relatório sem conteúdo pra gerar o PDF' });
      }
      try {
        const pdf = await renderFullHtmlToPdf(montarHtmlRelatorio(snapshot));
        const nome = `relatorio-${String(r.periodo_inicio).slice(0, 7)}.pdf`;
        return reply
          .header('Content-Type', 'application/pdf')
          .header('Content-Disposition', `attachment; filename="${nome}"`)
          .send(pdf);
      } catch (err) {
        app.log.error({ err }, 'falha ao gerar PDF do relatório do cliente');
        return reply.status(500).send({ message: 'Não foi possível gerar o PDF' });
      }
    }
  );

  // ------------------------------------------------------------------ link do portal
  app.get<{ Params: { id: string } }>('/api/gc/clientes/:id/link', autenticado, async (req) => {
    return (
      (await queryOne(
        `SELECT l.*, (SELECT count(*) FROM gc_acessos_link a WHERE a.link_id = l.id) AS acessos,
                (SELECT max(acessado_em) FROM gc_acessos_link a WHERE a.link_id = l.id) AS ultimo_acesso
         FROM gc_links_publicos l WHERE l.gc_cliente_id = $1 AND l.ativo`,
        [req.params.id]
      )) ?? null
    );
  });

  // POST /api/gc/clientes/:id/link — gera o link do portal, revogando o anterior na mesma
  // transação: o banco tem um índice de um link ativo por cliente, e é ele que garante que não
  // sobrem dois endereços válidos circulando com o cliente.
  app.post<{ Params: { id: string } }>('/api/gc/clientes/:id/link', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const token = crypto.randomBytes(24).toString('base64url');
    const link = await withTransaction(async (client) => {
      await client.query(
        `UPDATE gc_links_publicos SET ativo = false, revogado_em = NOW(), updated_at = NOW()
         WHERE gc_cliente_id = $1 AND ativo`,
        [req.params.id]
      );
      const { rows } = await client.query(
        'INSERT INTO gc_links_publicos (gc_cliente_id, token) VALUES ($1, $2) RETURNING *',
        [req.params.id, token]
      );
      return rows[0];
    });
    await registrarEvento(req.params.id, 'Link do portal gerado', '', sub);
    return reply.status(201).send(link);
  });

  app.delete<{ Params: { id: string } }>('/api/gc/clientes/:id/link', autenticado, async (req, reply) => {
    const { sub } = req.user as { sub: string };
    const revogado = await queryOne(
      `UPDATE gc_links_publicos SET ativo = false, revogado_em = NOW(), updated_at = NOW()
       WHERE gc_cliente_id = $1 AND ativo RETURNING id`,
      [req.params.id]
    );
    if (!revogado) return reply.status(404).send({ message: 'Esse cliente não tem link ativo' });
    await registrarEvento(req.params.id, 'Link do portal revogado', '', sub);
    return reply.status(204).send();
  });
}

/**
 * Portal do cliente — SEM login, só com o token do link.
 *
 * Mostra apenas relatórios PUBLICADOS, e lê os números do snapshot de cada um: o que o cliente viu
 * continua sendo o que ele vê, mesmo que a métrica tenha sido corrigida depois. Nada de jornada
 * interna, custo, margem ou histórico do time passa por aqui.
 */
/**
 * Carrega o que o bloco "Nossa jornada" precisa e entrega à montagem pura (lib/gcPortalJornada.ts),
 * que decide campo por campo o que o cliente pode ler.
 *
 * Aqui só se BUSCA, e só o necessário: a estratégia e as premissas nem entram nestas consultas, e
 * quem decide o que sai é a lista permitida da montagem — não um espalhamento de colunas. O realizado
 * vem só dos meses com relatório PUBLICADO: número lançado e ainda não revisado não pode vazar por
 * aqui antes do relatório.
 *
 * `ignorarToggle` é da prévia "ver como o cliente vê": monta o bloco mesmo com o portal desligado,
 * pelo MESMO caminho — é o que garante que a prévia nunca mostre mais (nem menos) que o portal.
 */
async function jornadaDoPortal(clienteId: string, opcoes: { ignorarToggle?: boolean; mostrarTudo?: boolean } = {}) {
  const planejamento = await queryOne<Record<string, unknown>>(
    `SELECT situacao_atual, leads_mes, investimento_mes, vendas_mes, faturamento_mensal,
            to_char(data_diagnostico, 'YYYY-MM-DD') AS data_diagnostico, curva,
            mes1_investimento, mes1_vendas, mes1_faturamento, cpl_medio, roteiro,
            portal_ativo, portal_mostrar_situacao, portal_mostrar_objetivo
     FROM gc_planejamento WHERE gc_cliente_id = $1`,
    [clienteId]
  );
  if (!planejamento) return null;
  if (!planejamento.portal_ativo && !opcoes.ignorarToggle) return null;
  // O portal mostra o planejamento direto: situação de hoje e onde queremos chegar.
  if (opcoes.mostrarTudo) {
    planejamento.portal_mostrar_situacao = true;
    planejamento.portal_mostrar_objetivo = true;
  }

  const metas = await query<{ horizonte: string; chave_metrica: string; valor_meta: string }>(
    `SELECT DISTINCT ON (horizonte, chave_metrica) horizonte, chave_metrica, valor_meta
     FROM gc_metas
     WHERE gc_cliente_id = $1 AND status = 'ativa' AND horizonte = ANY($2) AND chave_metrica = ANY($3)
     ORDER BY horizonte, chave_metrica, created_at DESC`,
    [clienteId, [...HORIZONTES_PLANEJAMENTO], [...CHAVES_DIGITADAS]]
  );
  const cenarios = planejamento.portal_mostrar_objetivo
    ? await query<Record<string, unknown>>(
        'SELECT horizonte, onde_quer_chegar FROM gc_planejamento_cenarios WHERE gc_cliente_id = $1',
        [clienteId]
      )
    : [];

  const publicados = (
    await query<{ dia: string }>(
      `SELECT to_char(periodo_inicio, 'YYYY-MM-DD') AS dia FROM gc_relatorios
       WHERE gc_cliente_id = $1 AND status = 'publicado'`,
      [clienteId]
    )
  ).map((r) => r.dia);
  const realizado = publicados.length
    ? await query<{ chave: string; mes: string; valor: string }>(
        `SELECT chave, to_char(periodo_inicio, 'YYYY-MM') AS mes, valor
         FROM gc_metricas
         WHERE gc_cliente_id = $1 AND periodo_inicio = ANY($2::date[]) AND chave = ANY($3)`,
        [clienteId, publicados, [...CHAVES_REALIZADO_PUBLICO]]
      )
    : [];

  return montarJornadaPublica({ planejamento, metas, cenarios, realizado }, opcoes);
}

export async function gestaoClientesPublicRoutes(app: FastifyInstance) {
  app.get<{ Params: { token: string } }>('/api/public/cliente/:token', async (req, reply) => {
    const link = await queryOne<{ id: string; gc_cliente_id: string; expira_em: string | null }>(
      'SELECT id, gc_cliente_id, expira_em FROM gc_links_publicos WHERE token = $1 AND ativo',
      [req.params.token]
    );
    if (!link) return reply.status(404).send({ message: 'Link inválido ou revogado' });
    if (link.expira_em && new Date(link.expira_em) < new Date()) {
      return reply.status(410).send({ message: 'Esse link expirou' });
    }

    // Hash do IP, não o IP: serve pra separar visitantes, não pra identificar quem abriu.
    const ipHash = crypto
      .createHash('sha256')
      .update(String(req.ip ?? ''))
      .digest('hex')
      .slice(0, 32);
    await query(
      'INSERT INTO gc_acessos_link (link_id, ip_hash, user_agent) VALUES ($1, $2, $3)',
      [link.id, ipHash, String(req.headers['user-agent'] ?? '').slice(0, 300)]
    );

    const cliente = await queryOne<{ nome_empresa: string; logo_url: string | null; segmento: string }>(
      'SELECT nome_empresa, logo_url, segmento FROM gc_clientes WHERE id = $1',
      [link.gc_cliente_id]
    );
    if (!cliente) return reply.status(404).send({ message: 'Cliente não encontrado' });

    const relatorios = await query(
      `SELECT id, periodo_inicio, periodo_fim, publicado_em, snapshot
       FROM gc_relatorios
       WHERE gc_cliente_id = $1 AND status = 'publicado'
       ORDER BY periodo_inicio DESC`,
      [link.gc_cliente_id]
    );

    // O planejamento do portal agora é o TEXTO da aba Planejamento, e só aparece se a equipe marcou
    // "mostrar no link do cliente". Os campos do planejamento antigo não vão mais pro portal.
    const plano = await queryOne<{ texto_plano: string; plano_no_portal: boolean }>(
      'SELECT texto_plano, plano_no_portal FROM gc_planejamento WHERE gc_cliente_id = $1',
      [link.gc_cliente_id]
    );
    const planejamentoTexto = plano?.plano_no_portal && plano.texto_plano.trim() ? plano.texto_plano : null;
    // O cliente também relê o BRIEFING. Vai só o que é dele (o mesmo que o link público de preenchimento mostra):
    // dados da empresa, contas e as perguntas. Senhas e "outras informações" da equipe nunca saem daqui.
    const b = await queryOne<Record<string, unknown>>(
      `SELECT site, whatsapp_leads, instagram, facebook, crm,
              pagamento_anuncios, pagamento_obs, google_ads, google_ads_obs, meu_negocio, meu_negocio_obs,
              perguntas, enviado_em
       FROM gc_briefing WHERE gc_cliente_id = $1`,
      [link.gc_cliente_id]
    );
    const txt = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    // Vão TODAS as perguntas guardadas, com ou sem resposta: o portal mostra o briefing inteiro.
    const perguntasDoCliente = (Array.isArray(b?.perguntas) ? (b!.perguntas as Record<string, unknown>[]) : [])
      .map((x) => ({ pergunta: txt(x?.pergunta), resposta: txt(x?.resposta) }))
      .filter((x) => x.pergunta);
    const dadosDoBriefing = {
      site: txt(b?.site), whatsapp_leads: txt(b?.whatsapp_leads), instagram: txt(b?.instagram),
      facebook: txt(b?.facebook), crm: txt(b?.crm),
    };
    const contasDoBriefing = [
      { chave: 'pagamento_anuncios', valor: txt(b?.pagamento_anuncios), obs: txt(b?.pagamento_obs) },
      { chave: 'google_ads', valor: txt(b?.google_ads), obs: txt(b?.google_ads_obs) },
      { chave: 'meu_negocio', valor: txt(b?.meu_negocio), obs: txt(b?.meu_negocio_obs) },
    ];
    const briefing = { dados: dadosDoBriefing, contas: contasDoBriefing, perguntas: perguntasDoCliente, enviado_em: b?.enviado_em ?? null };

    // NOTAS E HISTÓRICO: só o que a equipe marcou "compartilhar no portal do cliente". Evento do sistema nunca
    // sai, nem o subtipo da reunião (Retenção etc. é controle interno). Do anexo vai só nome/tipo/tamanho —
    // o arquivo é servido pela rota de anexo logo abaixo.
    const notas = await query<{ id: string; tipo: string; descricao: string; created_at: string; autor: string | null; anexos: unknown }>(
      `SELECT h.id, h.tipo, h.descricao, h.created_at, pr.name AS autor,
              COALESCE((SELECT jsonb_agg(jsonb_build_object('id', a->>'id', 'name', a->>'name', 'type', a->>'type', 'size', a->'size'))
                        FROM jsonb_array_elements(CASE WHEN jsonb_typeof(h.anexos) = 'array' THEN h.anexos ELSE '[]'::jsonb END) a),
                       '[]'::jsonb) AS anexos
       FROM gc_historico h LEFT JOIN profiles pr ON pr.id = h.autor_id
       WHERE h.gc_cliente_id = $1 AND h.no_portal AND h.tipo <> 'evento_sistema'
       ORDER BY h.created_at DESC`,
      [link.gc_cliente_id]
    );
    return { cliente, relatorios, jornada: null, planejamento_texto: planejamentoTexto, briefing, notas };
  });

  // GET /api/public/cliente/:token/nota/:nota/anexo/:anexo — o arquivo de uma nota COMPARTILHADA no portal.
  // A lista de notas leva só nome/tipo/tamanho; o conteúdo sai por aqui, e só se a nota estiver marcada.
  const IMAGENS_NA_TELA = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'];
  app.get<{ Params: { token: string; nota: string; anexo: string } }>(
    '/api/public/cliente/:token/nota/:nota/anexo/:anexo',
    async (req, reply) => {
      const naoAchei = () => reply.status(404).send({ message: 'Arquivo não encontrado' });
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.nota)) return naoAchei();
      const r = await queryOne<{ anexo: { name?: string; dataUrl?: string } | null }>(
        `SELECT (SELECT a FROM jsonb_array_elements(h.anexos) a WHERE a->>'id' = $3 LIMIT 1) AS anexo
         FROM gc_historico h
         JOIN gc_links_publicos l ON l.gc_cliente_id = h.gc_cliente_id AND l.ativo
         WHERE h.id = $1 AND l.token = $2 AND (l.expira_em IS NULL OR l.expira_em > NOW())
           AND h.no_portal AND h.tipo <> 'evento_sistema' AND jsonb_typeof(h.anexos) = 'array'`,
        [req.params.nota, req.params.token, req.params.anexo]
      );
      const dataUrl = String(r?.anexo?.dataUrl ?? '');
      const virgula = dataUrl.indexOf(',');
      if (!dataUrl.startsWith('data:') || virgula < 0) return naoAchei();
      const cabecalho = dataUrl.slice(5, virgula).toLowerCase();
      const tipo = cabecalho.split(';')[0].trim();
      const corpo = cabecalho.includes(';base64')
        ? Buffer.from(dataUrl.slice(virgula + 1), 'base64')
        : Buffer.from(decodeURIComponent(dataUrl.slice(virgula + 1)), 'utf8');
      // Só imagem comum abre na tela. O resto (inclusive SVG e HTML) sempre BAIXA, pra nada rodar no navegador.
      const naTela = IMAGENS_NA_TELA.includes(tipo);
      const nome = String(r?.anexo?.name || 'arquivo').replace(/[^\w.\- ]+/g, '_').slice(0, 120) || 'arquivo';
      return reply
        .header('Content-Type', naTela ? tipo : 'application/octet-stream')
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Disposition', `${naTela ? 'inline' : 'attachment'}; filename="${nome}"`)
        .header('Cache-Control', 'private, max-age=3600')
        .send(corpo);
    }
  );

  // GET /api/public/cliente/:token/relatorio/:id/pdf — o mesmo PDF do painel, pro cliente baixar.
  app.get<{ Params: { token: string; id: string } }>(
    '/api/public/cliente/:token/relatorio/:id/pdf',
    async (req, reply) => {
      const r = await queryOne<{ snapshot: GcSnapshot | null; periodo_inicio: string }>(
        `SELECT r.snapshot, r.periodo_inicio
         FROM gc_relatorios r
         JOIN gc_links_publicos l ON l.gc_cliente_id = r.gc_cliente_id AND l.ativo
         WHERE r.id = $1 AND l.token = $2 AND r.status = 'publicado'`,
        [req.params.id, req.params.token]
      );
      if (!r?.snapshot) return reply.status(404).send({ message: 'Relatório não encontrado' });
      try {
        const pdf = await renderFullHtmlToPdf(montarHtmlRelatorio(r.snapshot));
        return reply
          .header('Content-Type', 'application/pdf')
          .header(
            'Content-Disposition',
            `attachment; filename="relatorio-${String(r.periodo_inicio).slice(0, 7)}.pdf"`
          )
          .send(pdf);
      } catch (err) {
        app.log.error({ err }, 'falha ao gerar PDF do portal do cliente');
        return reply.status(500).send({ message: 'Não foi possível gerar o PDF' });
      }
    }
  );
}
