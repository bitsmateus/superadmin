import { Pool, PoolClient } from 'pg';
import { DEFAULT_CONTRACT_HTML } from './data/contractTemplateSeed.js';
import { criarEstruturaGestaoClientes } from './db/gestaoClientes.js';
import { CONVERSAO_ORIGEM } from './lib/integracaoCards.js';
import { ROTINAS_INICIAIS } from './lib/rotina.js';
import { CANAL_DA_LUIZA } from './lib/resumoAgendamentos.js';
import { AVISO_DESDE, chaveDoAviso, SQL_AGENDADAS_DESDE, SQL_EM_REUNIAO_AGENDADA } from './lib/avisoAgendamento.js';

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 5000,
});

pool.on('error', (err) => {
  console.error('Unexpected error on idle pg client', err);
});

/** Nome de coluna seguro pra ir direto no SQL (UPDATE ... SET <coluna> = $n): só minúsculas, números e "_".
 * As rotas de PATCH montam o SET com as chaves do corpo do pedido; sem isto, uma chave inventada virava SQL. */
export function ehNomeDeColuna(chave: string): boolean {
  return /^[a-z_][a-z0-9_]{0,62}$/.test(chave);
}

export async function query<T = Record<string, unknown>>(
  sql: string,
  params?: unknown[]
): Promise<T[]> {
  const { rows } = await pool.query(sql, params);
  return rows as T[];
}

export async function queryOne<T = Record<string, unknown>>(
  sql: string,
  params?: unknown[]
): Promise<T | null> {
  const rows = await query<T>(sql, params);
  return rows[0] ?? null;
}

/**
 * Roda uma query numa transação curta com `app.actor` definido (SET LOCAL via set_config) — é de lá
 * que o trigger de lead_board_history lê "quem moveu". Fora disso o trigger grava 'Sistema'.
 */
export async function queryAsActor<T = Record<string, unknown>>(
  actor: string,
  sql: string,
  params?: unknown[]
): Promise<T[]> {
  return withTransaction(async (client) => {
    await client.query(`SELECT set_config('app.actor', $1, true)`, [actor]);
    const { rows } = await client.query(sql, params);
    return rows as T[];
  });
}

export async function withTransaction<T>(
  fn: (client: PoolClient) => Promise<T>
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// LISTEN/NOTIFY listener for SSE realtime
let listenerClient: PoolClient | null = null;
type NotifyHandler = (table: string, type: string, data: Record<string, unknown>) => void;
const handlers: NotifyHandler[] = [];

export function onDbChange(handler: NotifyHandler) {
  handlers.push(handler);
}

/**
 * Libera um slug "bonito" (ex.: 'vendas', 'crm-luis') travado por uma aba sobra de teste — quando
 * uma aba nova nasce com o mesmo nome de outra que já existia, `uniquePageId` evita a colisão
 * acrescentando "-2". Se a original ficar vazia (sem quadro nenhum, então nunca teve uso real),
 * apaga ela e renomeia a "-2" pro slug limpo. Não mexe em nada se a original tiver quadro — nesse
 * caso não dá pra saber se é sobra de teste ou uma aba de verdade, então não arrisca apagar.
 * Efetivamente roda uma vez só por par: depois que renomeia, `staleId` não existe mais.
 */
async function freeUpSlug(cleanId: string, staleWithSuffixId: string) {
  // DO $$ ... $$ não aceita parâmetro de query ($1/$2) — os dois ids aqui são sempre literais
  // fixos escritos no próprio código-fonte (nunca vêm de request), então interpolar é seguro.
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM lead_pages WHERE id = '${cleanId}')
       AND EXISTS (SELECT 1 FROM lead_pages WHERE id = '${staleWithSuffixId}')
       AND NOT EXISTS (SELECT 1 FROM lead_boards WHERE page = '${cleanId}') THEN
      DELETE FROM lead_pages WHERE id = '${cleanId}';
    END IF;
  END $$`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM lead_pages WHERE id = '${staleWithSuffixId}')
       AND NOT EXISTS (SELECT 1 FROM lead_pages WHERE id = '${cleanId}') THEN
      ALTER TABLE lead_boards DROP CONSTRAINT IF EXISTS lead_boards_page_fkey;
      ALTER TABLE user_page_access DROP CONSTRAINT IF EXISTS user_page_access_page_id_fkey;
      UPDATE lead_pages SET id = '${cleanId}' WHERE id = '${staleWithSuffixId}';
      UPDATE lead_boards SET page = '${cleanId}' WHERE page = '${staleWithSuffixId}';
      UPDATE user_page_access SET page_id = '${cleanId}' WHERE page_id = '${staleWithSuffixId}';
      ALTER TABLE lead_boards ADD CONSTRAINT lead_boards_page_fkey FOREIGN KEY (page) REFERENCES lead_pages(id);
      ALTER TABLE user_page_access ADD CONSTRAINT user_page_access_page_id_fkey FOREIGN KEY (page_id) REFERENCES lead_pages(id) ON DELETE CASCADE;
    END IF;
  END $$`);
}

/** Idempotent schema migrations — safe to run on every startup. */
export async function runMigrations() {
  // Módulo "Clientes NX Digital": cadastro próprio, ilhado do resto (ver db/gestaoClientes.ts).
  await criarEstruturaGestaoClientes(pool);
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS servers JSONB`);
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS tenant_api_token TEXT`);
  // Token da Meta (Graph) do WhatsApp oficial do cliente: a NX parou de devolvê-lo (Z-PRO v4), e sem ele não
  // dá pra listar os templates aprovados. Colado à mão no cadastro (ver lib/wabaAccess.ts).
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS meta_token TEXT`);
  // Arquivos anexados às "Mensagens registradas" do cliente (CRM › Visão geral). Ficam fora de clients.notes
  // de propósito: a lista de clientes é carregada inteira por todo mundo, e base64 ali deixaria tudo pesado.
  // A nota guarda só id/nome/tipo/tamanho/descrição; o conteúdo vem por GET /api/client-note-files/:id.
  await pool.query(`CREATE TABLE IF NOT EXISTS client_note_files (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    type TEXT NOT NULL DEFAULT '',
    size INTEGER NOT NULL DEFAULT 0,
    data_url TEXT NOT NULL,
    created_by UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS client_note_files_client_idx ON client_note_files (client_id)`);
  // Espaço de Suporte: tarefas/pendências/reuniões/anotações.
  await pool.query(`ALTER TABLE reminders ADD COLUMN IF NOT EXISTS kind TEXT`);
  await pool.query(`ALTER TABLE reminders ADD COLUMN IF NOT EXISTS status TEXT`);
  await pool.query(`ALTER TABLE reminders ADD COLUMN IF NOT EXISTS priority TEXT`);
  // due_at passa a ser opcional (backlog / anotação sem data).
  await pool.query(`ALTER TABLE reminders ALTER COLUMN due_at DROP NOT NULL`);
  // Grupo do WhatsApp para alertas do suporte (apiId/token/groupId/baseUrl).
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS support_group JSONB`);
  // Conexão do grupo LEADS no WhatsApp (apiId/token/groupId/baseUrl) — a mesma que avisa "Novo lead"; usada pelo
  // resumo de agendamentos das 19h (jobs/leadsDailyReport.ts).
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS leads_group JSONB`);
  // Token da API do Autentique — usado pela checagem "assinou lá, marca aqui" (jobs/autentiqueSync.ts).
  // Fica aqui junto dos outros segredos (chave do Asaas, SMTP) pra poder ser trocado sem redeploy;
  // a rota GET /api/settings mascara esse campo, nunca manda pro front.
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS autentique_api_token TEXT`);

  // Ficha de cadastro (formulário público) + número pessoal do cliente.
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS ficha_cadastro JSONB`);
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS briefing_number TEXT`);
  // Progresso da config de API Oficial e de IA (checklist com estado).
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS config_progress JSONB`);
  // Canais permitidos e menus liberados escolhidos pro tenant do cliente (aplicados no NX ou à mão pelo suporte).
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS liberacoes_tenant JSONB`);
  // Fluxo do chatbot gerado a partir do briefing (spec revisável + JSON final).
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS chatbot_flow_spec JSONB`);
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS chatbot_flow_json JSONB`);
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS chatbot_flow_warnings JSONB`);
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS chatbot_flow_generated_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS chatbot_flow_published_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS tenant_queues JSONB`);
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS n8n_flow JSONB`);
  // Arquivamento (soft-delete): card sai do pipeline mas pode ser restaurado
  // ou excluído permanentemente na tela de Arquivados.
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ`);
  // Responsáveis separados: comercial e de entrega (selecionados da equipe).
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS responsavel_comercial TEXT`);
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS responsavel_entrega TEXT`);
  // Notificação de canais POR TENANT: liga/desliga + número que recebe o aviso
  // (default = telefone do cliente da Visão Geral).
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS channel_notify_enabled BOOLEAN DEFAULT FALSE`);
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS channel_notify_number TEXT`);
  await pool.query(`CREATE INDEX IF NOT EXISTS clients_archived_at_idx ON clients(archived_at)`);
  // Nova etapa "Entregas Recentes" (delivered) entre delivery e active.
  // ALTER TYPE ... ADD VALUE não roda dentro de transação — pool.query roda solto.
  await pool.query(
    `ALTER TYPE pipeline_stage ADD VALUE IF NOT EXISTS 'delivered' AFTER 'delivery'`
  );
  // Etapas "Iniciar Configuração" (setup_start) e "Pronto para Entrega"
  // (setup_done), em volta de "setup".
  await pool.query(
    `ALTER TYPE pipeline_stage ADD VALUE IF NOT EXISTS 'setup_start' BEFORE 'setup'`
  );
  await pool.query(
    `ALTER TYPE pipeline_stage ADD VALUE IF NOT EXISTS 'setup_done' AFTER 'setup'`
  );
  // Credenciais da Evolution API (baseUrl + apiKey) para criar instâncias.
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS evolution JSONB`);
  // Servidores UAZAPI ([{url, token}]) para reconciliar status real dos canais.
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS uazapi JSONB`);
  // SLA (dias) por etapa do pipeline — configurável nas Configurações.
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS sla_by_stage JSONB`);
  // Fila de configuração: prioridade manual (menor = passa na frente) e o
  // momento em que a config começou de fato ("fazendo agora" x "aguardando vez").
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS queue_priority INT`);
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS setup_started_at TIMESTAMPTZ`);
  // Área de atuação do usuário no funil: comercial, entrega ou ambos.
  // Filtra quem aparece como responsável comercial x de entrega.
  await pool.query(`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS area TEXT`);
  // Trava opcional de acesso (só relevante pro papel 'suporte'/"Usuário"): restringe à área e,
  // dentro dela, a abas específicas do Comercial (ver user_page_access). Default = sem restrição
  // — preserva o comportamento de quem já está cadastrado.
  await pool.query(`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS restrict_access BOOLEAN NOT NULL DEFAULT false`);
  // Preferência de tema (claro/escuro) da PESSOA, não do navegador — fica salva na conta e volta
  // igual em qualquer dispositivo que ela logar. NULL = nunca escolheu ainda (usa o padrão local).
  await pool.query(`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS theme TEXT`);
  // Ordem do menu lateral por pessoa (arrastando os itens) — ver profiles.sidebar_order no schema.
  await pool.query(`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS sidebar_order JSONB`);
  // Itens do menu que essa pessoa fixou (aparecem num grupo "Fixados" no topo) — array de chaves
  // (mesma chave usada em sidebar_order: pageId ou o "to" da rota).
  await pool.query(`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS pinned_menu JSONB`);
  // Tela inicial da pessoa: { atalhos: [caminho x3], acessoRapido: [caminho...] } (ver src/pages/InicioPage.tsx).
  await pool.query(`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS home_prefs JSONB`);
  await pool.query(`ALTER TABLE profiles DROP CONSTRAINT IF EXISTS profiles_theme_check`);
  await pool.query(`ALTER TABLE profiles ADD CONSTRAINT profiles_theme_check CHECK (theme IS NULL OR theme IN ('light', 'dark'))`);
  // Roteiro da sessão de ativação (checklist do que é feito com o cliente).
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS session_checklist JSONB`);
  // Quantas configurações simultâneas cada responsável de entrega pode ter.
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS setup_wip_limit INT`);
  // Config de aviso por canal (liga/desliga + número que recebe). O aviso NUNCA
  // vai pro cliente — só pro alert_number configurado. last_status/last_alert_at
  // controlam o "1x por queda".
  await pool.query(`CREATE TABLE IF NOT EXISTS channel_alerts (
    channel_key TEXT PRIMARY KEY,
    alerts_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    alert_number TEXT,
    last_status TEXT,
    last_alert_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  // Desde quando o canal está no last_status atual (para "há quanto tempo
  // desconectado"). Atualizado pelo job a cada transição.
  await pool.query(`ALTER TABLE channel_alerts ADD COLUMN IF NOT EXISTS status_since TIMESTAMPTZ`);
  // Histórico de transições de status dos canais (quedas/retornos), para os
  // relatórios. Registrado pelo job a cada 3 min ao detectar mudança.
  await pool.query(`CREATE TABLE IF NOT EXISTS channel_events (
    id BIGSERIAL PRIMARY KEY,
    channel_key TEXT NOT NULL,
    channel_name TEXT,
    channel_number TEXT,
    client_id UUID,
    client_name TEXT,
    status TEXT NOT NULL,
    changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS channel_events_changed_idx ON channel_events (changed_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS channel_events_key_idx ON channel_events (channel_key)`);
  // Vínculo manual de instância avulsa (UAZAPI/Evolution sem tenant na NX) a um
  // cliente. Só vínculo local — não mexe em NX/provedor.
  await pool.query(`CREATE TABLE IF NOT EXISTS channel_assignments (
    provider TEXT NOT NULL,
    instance_key TEXT NOT NULL,
    client_id UUID NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (provider, instance_key)
  )`);
  // Avulsos arquivados (escondidos da lista principal, sem excluir no provedor).
  // Útil para canais quebrados que não dá pra apagar na UAZAPI/Evolution.
  await pool.query(`CREATE TABLE IF NOT EXISTS archived_orphans (
    provider TEXT NOT NULL,
    instance_key TEXT NOT NULL,
    archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (provider, instance_key)
  )`);
  // Identidade estável p/ manter arquivado mesmo se o token da UAZAPI girar
  // (instâncias quebradas regeneram token a cada /instance/all).
  await pool.query(`ALTER TABLE archived_orphans ADD COLUMN IF NOT EXISTS name TEXT`);
  await pool.query(`ALTER TABLE archived_orphans ADD COLUMN IF NOT EXISTS number TEXT`);
  // Índice email -> tenant + nível, alimentado pelo job de sincronização
  // (varre listUsers de cada tenant). Usado pelo agente de suporte para
  // identificar de qual cliente é um funcionário a partir do e-mail, mesmo que
  // o número de WhatsApp dele não esteja cadastrado.
  await pool.query(`CREATE TABLE IF NOT EXISTS tenant_users (
    client_id UUID NOT NULL,
    email TEXT NOT NULL,
    name TEXT,
    role TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (client_id, email)
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS tenant_users_email_idx ON tenant_users (email)`);

  // ── Histórico de etapas (stage_history) ──────────────────────────────────
  // Já existe no schema.sql, mas garantimos aqui de forma idempotente para
  // ambientes que não rodaram o schema completo. A GRAVAÇÃO é feita por trigger
  // no banco (record_stage_change) — o app NÃO insere (evita duplicar).
  await pool.query(`CREATE TABLE IF NOT EXISTS stage_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    from_stage pipeline_stage,
    to_stage pipeline_stage NOT NULL,
    at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS stage_history_client_idx ON stage_history(client_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS stage_history_at_idx ON stage_history(at DESC)`);
  // Trigger que registra a transição em toda mudança de stage (e na criação).
  await pool.query(`CREATE OR REPLACE FUNCTION record_stage_change() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO stage_history (client_id, from_stage, to_stage, at) VALUES (NEW.id, NULL, NEW.stage, COALESCE(NEW.created_at, NOW()));
    RETURN NEW;
  END IF;
  IF NEW.stage IS DISTINCT FROM OLD.stage THEN
    INSERT INTO stage_history (client_id, from_stage, to_stage, at) VALUES (NEW.id, OLD.stage, NEW.stage, NOW());
  END IF;
  RETURN NEW;
END; $$`);
  await pool.query(`DROP TRIGGER IF EXISTS clients_record_stage_history ON clients`);
  await pool.query(`CREATE TRIGGER clients_record_stage_history AFTER INSERT OR UPDATE OF stage ON clients
    FOR EACH ROW EXECUTE FUNCTION record_stage_change()`);
  // Trigger de realtime (LISTEN/NOTIFY) — só cria se a função já existir.
  await pool.query(`DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
    DROP TRIGGER IF EXISTS notify_stage_history ON stage_history;
    CREATE TRIGGER notify_stage_history AFTER INSERT ON stage_history
      FOR EACH ROW EXECUTE FUNCTION notify_db_change();
  END IF;
END $$`);
  // Backfill conservador: para clientes SEM nenhum histórico (criados antes do
  // trigger existir), cria a linha de entrada a partir de created_at. Não
  // fabrica transições intermediárias — só garante que o cliente apareça.
  await pool.query(`INSERT INTO stage_history (client_id, from_stage, to_stage, at)
    SELECT c.id, NULL, c.stage, c.created_at
    FROM clients c
    WHERE NOT EXISTS (SELECT 1 FROM stage_history sh WHERE sh.client_id = c.id)`);

  // ── Comercial > Novos Leads / CRM NX Luis / CRM NX Arthur (quadros estilo Monday) ──
  await pool.query(`CREATE TABLE IF NOT EXISTS lead_boards (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#4F8EF7',
    position INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  // Aba onde o quadro aparece — permite "mover" um lead pra outra tela (CRM de
  // um SDR especifico) so trocando o board_id pra um quadro daquela page.
  await pool.query(`ALTER TABLE lead_boards ADD COLUMN IF NOT EXISTS page TEXT NOT NULL DEFAULT 'novos_leads'`);
  // Abas do Comercial viram gerenciáveis (admin cria/duplica/arquiva) — "page" deixa de ser um
  // enum fixo de 3 valores e passa a referenciar lead_pages. As 3 abas de sempre viram linhas
  // normais nessa tabela, com o mesmo id que já usavam como valor de "page" (zero backfill).
  await pool.query(`CREATE TABLE IF NOT EXISTS lead_pages (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    position INT NOT NULL DEFAULT 0,
    archived_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`INSERT INTO lead_pages (id, name, position) VALUES
    ('novos_leads', 'Novos Leads', 0),
    ('crm_luis', 'CRM NX Luis', 1),
    ('crm_arthur', 'CRM NX Arthur', 2)
    ON CONFLICT (id) DO NOTHING`);
  await pool.query(`ALTER TABLE lead_boards DROP CONSTRAINT IF EXISTS lead_boards_page_check`);
  await pool.query(`ALTER TABLE lead_boards DROP CONSTRAINT IF EXISTS lead_boards_page_fkey`);
  await pool.query(`ALTER TABLE lead_boards ADD CONSTRAINT lead_boards_page_fkey FOREIGN KEY (page) REFERENCES lead_pages(id)`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_lead_pages ON lead_pages;
      CREATE TRIGGER notify_lead_pages AFTER INSERT OR UPDATE OR DELETE ON lead_pages
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);
  // Legado: allowlist por QUADRO — substituída por user_page_access (allowlist por ABA inteira,
  // logo abaixo). Mantida só porque já existe em bancos antigos; nada no app lê/escreve mais aqui.
  await pool.query(`CREATE TABLE IF NOT EXISTS user_board_access (
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    board_id UUID NOT NULL REFERENCES lead_boards(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, board_id)
  )`);
  // Allowlist de ABAS do Comercial (lead_pages) pra usuários com profiles.restrict_access = true.
  // Sem linhas pra um user_id = sem restrição de aba (vê todas as abas ativas). Todos os quadros
  // de uma aba liberada ficam visíveis — a granularidade é por aba inteira, não por quadro.
  await pool.query(`CREATE TABLE IF NOT EXISTS user_page_access (
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    page_id TEXT NOT NULL REFERENCES lead_pages(id) ON DELETE CASCADE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, page_id)
  )`);
  // Allowlist de itens de menu pra usuários com profiles.restrict_access = true. Sem linhas pra
  // um user_id = ainda não configurado (não corta por página — só por quadro, se houver).
  await pool.query(`CREATE TABLE IF NOT EXISTS user_menu_access (
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    menu_key TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, menu_key)
  )`);
  // Notifica em tempo real quem teve a própria allowlist alterada (ver watchOwnAccessChanges no
  // front) — sem isso, a pessoa restrita continua vendo aba/quadro que acabou de perder acesso
  // até recarregar a aba por conta própria, já que essas duas tabelas não tocam em lead_pages/
  // lead_boards (que já tem SSE próprio).
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_user_page_access ON user_page_access;
      CREATE TRIGGER notify_user_page_access AFTER INSERT OR UPDATE OR DELETE ON user_page_access
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
      DROP TRIGGER IF EXISTS notify_user_menu_access ON user_menu_access;
      CREATE TRIGGER notify_user_menu_access AFTER INSERT OR UPDATE OR DELETE ON user_menu_access
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);
  // Quem já tinha permissão granular por sub-aba do Comercial (comercial_novos_leads etc.)
  // ganha a chave única "comercial" — a granularidade agora é só por quadro (user_board_access),
  // não mais por página, senão essas pessoas perderiam acesso do nada nessa migração.
  await pool.query(`INSERT INTO user_menu_access (user_id, menu_key)
    SELECT DISTINCT user_id, 'comercial' FROM user_menu_access
    WHERE menu_key IN ('comercial_novos_leads', 'comercial_crm_luis', 'comercial_crm_arthur')
    ON CONFLICT (user_id, menu_key) DO NOTHING`);
  // NX DIGITAL: a chave única 'nxdigital' virou uma chave POR aba (Clientes, Tráfego, Estratégias).
  // Quem tinha a antiga ganha as três, pra não perder nada nem ganhar nada na troca. Idempotente.
  await pool.query(`INSERT INTO user_menu_access (user_id, menu_key)
    SELECT m.user_id, k FROM user_menu_access m,
      unnest(ARRAY['nxdigital_clientes','nxdigital_trafego','nxdigital_estrategias']) AS k
    WHERE m.menu_key = 'nxdigital'
    ON CONFLICT (user_id, menu_key) DO NOTHING`);
  await pool.query(`DELETE FROM user_menu_access WHERE menu_key = 'nxdigital'`);
  // Demandas (kanban) é uma aba nova do NX DIGITAL: quem já tem Clientes ganha ela. Uma vez só.
  await pool.query(`CREATE TABLE IF NOT EXISTS menu_access_migracoes (nome TEXT PRIMARY KEY, feita_em TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  const demandasFeita = await pool.query(`SELECT 1 FROM menu_access_migracoes WHERE nome = 'nxdigital_demandas'`);
  if (demandasFeita.rowCount === 0) {
    await pool.query(`INSERT INTO user_menu_access (user_id, menu_key)
      SELECT user_id, 'nxdigital_demandas' FROM user_menu_access WHERE menu_key = 'nxdigital_clientes'
      ON CONFLICT (user_id, menu_key) DO NOTHING`);
    await pool.query(`INSERT INTO menu_access_migracoes (nome) VALUES ('nxdigital_demandas')`);
  }
  // Social media: aba nova do NX DIGITAL. Quem já tem Clientes ganha ela. Uma vez só.
  const socialFeita = await pool.query(`SELECT 1 FROM menu_access_migracoes WHERE nome = 'nxdigital_socialmedia'`);
  if (socialFeita.rowCount === 0) {
    await pool.query(`INSERT INTO user_menu_access (user_id, menu_key)
      SELECT user_id, 'nxdigital_socialmedia' FROM user_menu_access WHERE menu_key = 'nxdigital_clientes'
      ON CONFLICT (user_id, menu_key) DO NOTHING`);
    await pool.query(`INSERT INTO menu_access_migracoes (nome) VALUES ('nxdigital_socialmedia')`);
  }
  // Demandas social (checklist do mês por cliente): aba nova do NX DIGITAL. Quem já tem Social media ganha ela. Uma vez só.
  const demandasSocialFeita = await pool.query(`SELECT 1 FROM menu_access_migracoes WHERE nome = 'nxdigital_demandas_social'`);
  if (demandasSocialFeita.rowCount === 0) {
    await pool.query(`INSERT INTO user_menu_access (user_id, menu_key)
      SELECT user_id, 'nxdigital_demandas_social' FROM user_menu_access WHERE menu_key = 'nxdigital_socialmedia'
      ON CONFLICT (user_id, menu_key) DO NOTHING`);
    await pool.query(`INSERT INTO menu_access_migracoes (nome) VALUES ('nxdigital_demandas_social')`);
  }
  // Tráfego voltou a ser aba do NX DIGITAL (painel da carteira). Quem já tem Clientes ganha ela. Uma vez só.
  const trafegoNxFeita = await pool.query(`SELECT 1 FROM menu_access_migracoes WHERE nome = 'nxdigital_trafego_painel'`);
  if (trafegoNxFeita.rowCount === 0) {
    await pool.query(`INSERT INTO user_menu_access (user_id, menu_key)
      SELECT user_id, 'nxdigital_trafego' FROM user_menu_access WHERE menu_key = 'nxdigital_clientes'
      ON CONFLICT (user_id, menu_key) DO NOTHING`);
    await pool.query(`INSERT INTO menu_access_migracoes (nome) VALUES ('nxdigital_trafego_painel')`);
  }
  // Agenda passou a ter marca própria. Uma vez só (marcador abaixo): quem já era restrito e NÃO é
  // do NX DIGITAL mantém a agenda que já via; o time do NX DIGITAL não ganha a agenda do suporte.
  await pool.query(`CREATE TABLE IF NOT EXISTS menu_access_migracoes (nome TEXT PRIMARY KEY, feita_em TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  const feita = await pool.query(`SELECT 1 FROM menu_access_migracoes WHERE nome = 'agenda_com_marca'`);
  if (feita.rowCount === 0) {
    await pool.query(`INSERT INTO user_menu_access (user_id, menu_key)
      SELECT p.id, 'agenda' FROM profiles p
      WHERE p.restrict_access = true
        AND NOT EXISTS (SELECT 1 FROM user_menu_access m WHERE m.user_id = p.id AND m.menu_key LIKE 'nxdigital%')
      ON CONFLICT (user_id, menu_key) DO NOTHING`);
    await pool.query(`INSERT INTO menu_access_migracoes (nome) VALUES ('agenda_com_marca')`);
  }
  await pool.query(`CREATE TABLE IF NOT EXISTS lead_rows (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    board_id UUID NOT NULL REFERENCES lead_boards(id) ON DELETE CASCADE,
    nome TEXT NOT NULL DEFAULT '',
    tipo TEXT NOT NULL DEFAULT '',
    empresa TEXT NOT NULL DEFAULT '',
    telefone TEXT NOT NULL DEFAULT '',
    dia_contato TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '',
    retornar TEXT NOT NULL DEFAULT '',
    ligacao TEXT NOT NULL DEFAULT '',
    responsavel TEXT NOT NULL DEFAULT '',
    numero TEXT NOT NULL DEFAULT '',
    position INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS lead_rows_board_idx ON lead_rows(board_id)`);
  // Colunas extras adicionadas depois: dor do cliente, atendentes, valores.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS dor_cliente TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS numero_atendentes TEXT NOT NULL DEFAULT ''`);
  // Respostas do formulário do Meta: prazo ("quando quer colocar pra rodar?", como o cliente respondeu) e Instagram/site da empresa.
  // Nulas quando o lead não respondeu; os leads antigos ficam como estão.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS prioridade TEXT`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS site_empresa TEXT`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS notes_count INT NOT NULL DEFAULT 0`);
  // Espelho CRM ARTHUR -> CRM LUIS CLOSER (ver syncEspelhoReuniaoAgendada em leadBoards.ts): a
  // cópia no CRM do closer guarda aqui o id da lead original do Arthur. Índice único = no máximo
  // uma cópia por lead, mesmo se o gatilho rodar duas vezes.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS espelho_origem_id UUID`);
  // Quem FECHOU a venda (aba Vendas): diferente do SDR = sai também a comissão de fechamento pra
  // essa pessoa; igual ao SDR ou vazio = só a de SDR. Ver sincronizarComissaoCloser.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS closer TEXT NOT NULL DEFAULT ''`);
  // No máximo uma cópia ATIVA por lead (pedido de 27/11): a cópia arquivada na consolidação dos CRMs fica no banco,
  // ligada à lead, e quando a lead reagenda nasce uma nova no CRM do closer (ver syncEspelhoReuniaoAgendada). A da
  // lixeira comum continua sendo restaurada (não nasce outra). Troca o índice antigo (uma por lead, contando a lixeira).
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS lead_rows_espelho_origem_ativo_idx
    ON lead_rows(espelho_origem_id) WHERE espelho_origem_id IS NOT NULL AND deleted_at IS NULL`);
  await pool.query(`DROP INDEX IF EXISTS lead_rows_espelho_origem_idx`);
  // Lead de outro CRM que a IA Luiza agendou (SDR = "IA Luiza"): a cópia no CRM IA LUIZA guarda aqui o id da
  // original (ver syncCopiaDaIa em leadBoards.ts). No máximo uma cópia por lead.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS copia_ia_origem_id UUID`);
  // E-mail e ticket da NX do lead (preenchidos pela automação da Luiza, editáveis na ficha).
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS ticket_nx TEXT NOT NULL DEFAULT ''`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS lead_rows_copia_ia_origem_idx
    ON lead_rows(copia_ia_origem_id) WHERE copia_ia_origem_id IS NOT NULL`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS sdr TEXT NOT NULL DEFAULT ''`);
  // Marca se o retorno agendado já foi feito — usado pra colorir a coluna Retornar (amarelo = pendente, vermelho = atrasado).
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS retornado BOOLEAN NOT NULL DEFAULT false`);
  // Dia em que o SDR agendou a reunião com o lead — coluna livre, sem lógica de atraso/cor.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS agendamento TEXT NOT NULL DEFAULT ''`);
  // "Valor Previsto"/"Valor Fechado" viraram "Valor MRR"/"Valor de Implementação"
  // — rename preserva os dados ja digitados (nao e um drop+recreate). So renomeia
  // se o destino ainda nao existir (evita colisao em boots repetidos).
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'lead_rows' AND column_name = 'valor_previsto')
       AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'lead_rows' AND column_name = 'valor_mrr') THEN
      ALTER TABLE lead_rows RENAME COLUMN valor_previsto TO valor_mrr;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'lead_rows' AND column_name = 'valor_fechado')
       AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'lead_rows' AND column_name = 'valor_implementacao') THEN
      ALTER TABLE lead_rows RENAME COLUMN valor_fechado TO valor_implementacao;
    END IF;
  END $$`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS valor_mrr TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS valor_implementacao TEXT NOT NULL DEFAULT ''`);
  // Categoria da demanda do suporte (SUPORTE / CONFIGURAÇÃO NOVA / CONFIGURAÇÃO NOVO CLIENTE), escolhida na "Nova demanda" antes do Tipo.
  // Vazia nos cards antigos e nos demais CRMs.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS categoria TEXT NOT NULL DEFAULT ''`);
  // Fidelidade do contrato fechado (texto livre: "12 meses", "Sem fidelidade"…). Obrigatória pra marcar como Vendido.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS fidelidade TEXT NOT NULL DEFAULT ''`);
  // Exclusão de lead é sempre "soft delete" — marca deleted_at em vez de apagar a linha,
  // pra dar pra restaurar depois pela Lixeira na tela de Lista.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ`);
  await pool.query(`CREATE INDEX IF NOT EXISTS lead_rows_deleted_at_idx ON lead_rows(deleted_at) WHERE deleted_at IS NOT NULL`);
  // Motivo informado ao excluir uma venda (aba Vendas) — só usado ali; pra lead comum fica vazio.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS delete_reason TEXT`);
  // Marca manual (só a pessoa liga/desliga, nada calcula isso) de pagamento pendente — usada só
  // na aba Vendas. Default true: toda venda nasce "pendente" até alguém confirmar o pagamento.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS mrr_pendente BOOLEAN NOT NULL DEFAULT true`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS impl_pendente BOOLEAN NOT NULL DEFAULT true`);
  // Limpa colunas "valor_previsto"/"valor_fechado" que sobraram vazias/duplicadas
  // de boots anteriores (enquanto o bug acima existia) — só remove se a coluna
  // nova ja existir, entao os dados reais ja estao em valor_mrr/valor_implementacao.
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'lead_rows' AND column_name = 'valor_mrr')
       AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'lead_rows' AND column_name = 'valor_previsto') THEN
      ALTER TABLE lead_rows DROP COLUMN valor_previsto;
    END IF;
    IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'lead_rows' AND column_name = 'valor_implementacao')
       AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'lead_rows' AND column_name = 'valor_fechado') THEN
      ALTER TABLE lead_rows DROP COLUMN valor_fechado;
    END IF;
  END $$`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'touch_updated_at') THEN
      DROP TRIGGER IF EXISTS lead_rows_touch_updated_at ON lead_rows;
      CREATE TRIGGER lead_rows_touch_updated_at BEFORE UPDATE ON lead_rows
        FOR EACH ROW EXECUTE FUNCTION touch_updated_at();
    END IF;
  END $$`);
  // ── Histórico de coluna + campos de automação (réguas de WhatsApp via n8n) ──────────────────
  // entrou_coluna_em: quando o card entrou na coluna ATUAL. Cards antigos ficam NULL (sem backfill
  // de propósito — não dá pra saber); só passa a valer a partir da próxima troca.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS entrou_coluna_em TIMESTAMPTZ`);
  // Régua automática (n8n): separada das colunas 'followup'/'disparo' (cadência manual do time).
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS regua TEXT NOT NULL DEFAULT ''
    CHECK (regua IN ('', 'disparo', 'proposta'))`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS regua_etapa TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS regua_ultimo_envio_em TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS regua_status TEXT NOT NULL DEFAULT ''
    CHECK (regua_status IN ('', 'ativa', 'respondeu', 'encerrada', 'optout'))`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS optout BOOLEAN NOT NULL DEFAULT false`);
  // Uma linha por entrada/troca de coluna. Os NOMES das colunas ficam gravados junto (renomear ou
  // apagar um quadro não pode apagar o histórico). from_board_* NULL = entrada (card criado).
  await pool.query(`CREATE TABLE IF NOT EXISTS lead_board_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lead_row_id UUID NOT NULL REFERENCES lead_rows(id) ON DELETE CASCADE,
    from_board_id UUID,
    from_board_name TEXT,
    to_board_id UUID NOT NULL,
    to_board_name TEXT NOT NULL DEFAULT '',
    moved_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    moved_by TEXT NOT NULL DEFAULT 'Sistema'
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS lead_board_history_lead_idx ON lead_board_history(lead_row_id, moved_at DESC)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS lead_board_history_to_idx ON lead_board_history(to_board_id, moved_at DESC)`);
  // Trigger no banco (e não na rota) porque a coluna muda por vários caminhos: tela, importação,
  // espelho do closer, API de integração. 'app.actor' vem de queryAsActor; sem ele, 'Sistema'.
  await pool.query(`CREATE OR REPLACE FUNCTION lead_rows_set_entrou_coluna() RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.entrou_coluna_em := COALESCE(NEW.entrou_coluna_em, NOW());
  ELSIF NEW.board_id IS DISTINCT FROM OLD.board_id THEN
    NEW.entrou_coluna_em := NOW();
  END IF;
  RETURN NEW;
END; $$`);
  await pool.query(`CREATE OR REPLACE FUNCTION lead_rows_record_board_history() RETURNS TRIGGER LANGUAGE plpgsql AS $$
DECLARE
  ator TEXT := COALESCE(NULLIF(current_setting('app.actor', true), ''), 'Sistema');
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO lead_board_history (lead_row_id, from_board_id, from_board_name, to_board_id, to_board_name, moved_at, moved_by)
    VALUES (NEW.id, NULL, NULL, NEW.board_id, COALESCE((SELECT name FROM lead_boards WHERE id = NEW.board_id), ''), NOW(), ator);
  ELSIF NEW.board_id IS DISTINCT FROM OLD.board_id THEN
    INSERT INTO lead_board_history (lead_row_id, from_board_id, from_board_name, to_board_id, to_board_name, moved_at, moved_by)
    VALUES (NEW.id, OLD.board_id, (SELECT name FROM lead_boards WHERE id = OLD.board_id), NEW.board_id,
            COALESCE((SELECT name FROM lead_boards WHERE id = NEW.board_id), ''), NOW(), ator);
  END IF;
  RETURN NEW;
END; $$`);
  await pool.query(`DROP TRIGGER IF EXISTS lead_rows_entrou_coluna ON lead_rows`);
  await pool.query(`CREATE TRIGGER lead_rows_entrou_coluna BEFORE INSERT OR UPDATE OF board_id ON lead_rows
    FOR EACH ROW EXECUTE FUNCTION lead_rows_set_entrou_coluna()`);
  await pool.query(`DROP TRIGGER IF EXISTS lead_rows_board_history ON lead_rows`);
  await pool.query(`CREATE TRIGGER lead_rows_board_history AFTER INSERT OR UPDATE OF board_id ON lead_rows
    FOR EACH ROW EXECUTE FUNCTION lead_rows_record_board_history()`);

  // Bloco de anotações/atualizações por lead (painel lateral, estilo Monday).
  await pool.query(`CREATE TABLE IF NOT EXISTS lead_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lead_row_id UUID NOT NULL REFERENCES lead_rows(id) ON DELETE CASCADE,
    author_id UUID,
    author_name TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`ALTER TABLE lead_notes ADD COLUMN IF NOT EXISTS attachments JSONB NOT NULL DEFAULT '[]'`);
  await pool.query(`CREATE INDEX IF NOT EXISTS lead_notes_lead_row_idx ON lead_notes(lead_row_id)`);
  await pool.query(`CREATE OR REPLACE FUNCTION increment_lead_notes_count() RETURNS TRIGGER LANGUAGE plpgsql AS $$
    BEGIN
      UPDATE lead_rows SET notes_count = notes_count + 1 WHERE id = NEW.lead_row_id;
      RETURN NEW;
    END; $$`);
  await pool.query(`DROP TRIGGER IF EXISTS lead_notes_count_trigger ON lead_notes`);
  await pool.query(`CREATE TRIGGER lead_notes_count_trigger AFTER INSERT ON lead_notes
    FOR EACH ROW EXECUTE FUNCTION increment_lead_notes_count()`);
  await pool.query(`CREATE OR REPLACE FUNCTION decrement_lead_notes_count() RETURNS TRIGGER LANGUAGE plpgsql AS $$
    BEGIN
      UPDATE lead_rows SET notes_count = GREATEST(notes_count - 1, 0) WHERE id = OLD.lead_row_id;
      RETURN OLD;
    END; $$`);
  await pool.query(`DROP TRIGGER IF EXISTS lead_notes_decrement_trigger ON lead_notes`);
  await pool.query(`CREATE TRIGGER lead_notes_decrement_trigger AFTER DELETE ON lead_notes
    FOR EACH ROW EXECUTE FUNCTION decrement_lead_notes_count()`);
  // Linha do tempo automática de um lead (chegada, mudança de status/dia de contato/SDR/quadro,
  // marcado como retornado) — gravada pelo backend a cada PATCH relevante em lead_rows, ver
  // leadBoardRoutes.ts. Só INSERT (sem UPDATE/DELETE) porque é um log imutável.
  await pool.query(`CREATE TABLE IF NOT EXISTS lead_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lead_row_id UUID NOT NULL REFERENCES lead_rows(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    from_value TEXT,
    to_value TEXT,
    actor_name TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS lead_events_lead_row_idx ON lead_events(lead_row_id)`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_lead_boards ON lead_boards;
      CREATE TRIGGER notify_lead_boards AFTER INSERT OR UPDATE OR DELETE ON lead_boards
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
      DROP TRIGGER IF EXISTS notify_lead_rows ON lead_rows;
      CREATE TRIGGER notify_lead_rows AFTER INSERT OR UPDATE OR DELETE ON lead_rows
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
      DROP TRIGGER IF EXISTS notify_lead_notes ON lead_notes;
      CREATE TRIGGER notify_lead_notes AFTER INSERT OR UPDATE OR DELETE ON lead_notes
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
      DROP TRIGGER IF EXISTS notify_lead_events ON lead_events;
      CREATE TRIGGER notify_lead_events AFTER INSERT ON lead_events
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);
  await pool.query(`INSERT INTO lead_boards (name, color, position)
    SELECT 'Leads Novos', '#4F8EF7', 0
    WHERE NOT EXISTS (SELECT 1 FROM lead_boards)`);
  // Quadros do funil comercial (SDR) — cada um com nome/cor próprios, mesmas
  // colunas de lead_rows. Idempotente: só cria os que ainda não existem (por nome).
  await pool.query(`WITH next_pos AS (
      SELECT COALESCE(MAX(position), -1) AS base FROM lead_boards
    ),
    seed(name, color, ord) AS (
      VALUES
        ('Primeiro contato',              '#4F8EF7', 1),
        ('Reunião agendada',              '#8B5CF6', 2),
        ('Reunião não comparecida',       '#F97316', 3),
        ('Proposta enviada',              '#FBBF24', 4),
        ('Followup Propostas',            '#06B6D4', 5),
        ('Vendido',                       '#34D399', 6),
        ('Disparo em massa após 7 dias',  '#EC4899', 7),
        ('Desqualificados',               '#9CA3AF', 8),
        ('Perdidos',                      '#F87171', 9)
    )
    INSERT INTO lead_boards (name, color, position)
    SELECT s.name, s.color, next_pos.base + s.ord
    FROM seed s, next_pos
    WHERE NOT EXISTS (SELECT 1 FROM lead_boards lb WHERE lb.name = s.name)`);

  // Etiquetas coloridas (estilo Monday) para as colunas "Dia de contato" e
  // "Status" — editáveis pelo usuário via "Editar etiquetas".
  await pool.query(`CREATE TABLE IF NOT EXISTS lead_labels (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    field TEXT NOT NULL CHECK (field IN ('dia_contato', 'status')),
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#9CA3AF',
    position INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS lead_labels_field_idx ON lead_labels(field)`);
  // "Tipo", "SDR" e "Ligação" também viraram etiqueta colorida — amplia o CHECK pra bancos já existentes.
  await pool.query(`ALTER TABLE lead_labels DROP CONSTRAINT IF EXISTS lead_labels_field_check`);
  await pool.query(`ALTER TABLE lead_labels ADD CONSTRAINT lead_labels_field_check CHECK (field IN ('tipo', 'dia_contato', 'status', 'sdr', 'ligacao', 'etiqueta', 'followup', 'disparo'))`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS etiqueta TEXT NOT NULL DEFAULT ''`);
  // Cadência de retorno: duas colunas que só aparecem nos quadros "Follow-up Propostas" e "Disparo em massa" dos
  // CRMs normais do Arthur e do Luis (a tela decide onde mostrar). Guardam a etiqueta D1, D3… escolhida.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS followup TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS disparo TEXT NOT NULL DEFAULT ''`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_lead_labels ON lead_labels;
      CREATE TRIGGER notify_lead_labels AFTER INSERT OR UPDATE OR DELETE ON lead_labels
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);
  // "sdr" continua global de propósito (não é etiqueta "de aba" — é a lista de SDRs de verdade,
  // usada pra travar/rotear leads entre as abas de cada um — ver sdrLockForPageName). As demais
  // (tipo/dia_contato/ligacao/status) viraram por aba logo abaixo — não semeia mais aqui.
  await pool.query(`INSERT INTO lead_labels (field, name, color, position)
    SELECT * FROM (VALUES
      ('sdr', 'Luis',                       '#4F8EF7', 1),
      ('sdr', 'Arthur',                     '#8B5CF6', 2)
    ) AS v(field, name, color, position)
    WHERE NOT EXISTS (SELECT 1 FROM lead_labels ll WHERE ll.field = v.field AND ll.name = v.name)`);

  // Etiquetas por aba — cada CRM (Novos Leads, CRM Luis, CRM Arthur, e qualquer aba criada
  // depois) tem seu PRÓPRIO conjunto de tipo/dia de contato/ligação/status: uma etiqueta criada
  // numa aba não aparece nas outras. "sdr" fica de fora (page_id sempre NULL, ver acima).
  await pool.query(`ALTER TABLE lead_labels ADD COLUMN IF NOT EXISTS page_id TEXT REFERENCES lead_pages(id) ON DELETE CASCADE`);
  await pool.query(`CREATE INDEX IF NOT EXISTS lead_labels_page_field_idx ON lead_labels(page_id, field)`);
  // Backfill de uma vez só: até aqui todo mundo usava as MESMAS etiquetas em toda aba — copia o
  // conjunto que já existia (page_id NULL) pra cada aba ativa, aí some o global, pra não sumir
  // nada de quem já estava usando. Roda de graça depois da primeira vez: sem linha NULL sobrando
  // pra copiar/apagar, o INSERT/DELETE não bate em nada.
  await pool.query(`INSERT INTO lead_labels (field, name, color, position, page_id)
    SELECT ll.field, ll.name, ll.color, ll.position, lp.id
    FROM lead_labels ll
    CROSS JOIN lead_pages lp
    WHERE ll.page_id IS NULL AND ll.field <> 'sdr'
    ON CONFLICT DO NOTHING`);
  await pool.query(`DELETE FROM lead_labels
    WHERE page_id IS NULL AND field <> 'sdr' AND EXISTS (SELECT 1 FROM lead_pages)`);
  // Etiqueta repetida (mesmo campo, mesma aba, mesmo nome): fica só a mais antiga, e daqui pra frente o banco não deixa criar
  // outra igual (duas gravações ao mesmo tempo — espelho do closer, clique duplo — chegavam a criar a mesma etiqueta duas vezes).
  // As leads guardam o NOME da etiqueta, então apagar a repetida não muda nenhuma lead.
  try {
    await pool.query(`DELETE FROM lead_labels a USING lead_labels b
      WHERE a.field = b.field AND a.page_id IS NOT DISTINCT FROM b.page_id AND a.name = b.name
        AND (a.created_at, a.id::text) > (b.created_at, b.id::text)`);
    await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS lead_labels_unica_idx ON lead_labels (field, COALESCE(page_id, ''), name)`);
  } catch (err) {
    console.error('[etiquetas] não consegui garantir etiqueta única (não bloqueia o resto):', err);
  }

  await pool.query(`ALTER TABLE lead_pages ADD COLUMN IF NOT EXISTS archived_at TIMESTAMPTZ`);
  // Perfil Usuário (suporte) é sempre restrito: só vê as telas e abas que o admin marcar em Permissões.
  await pool.query(`UPDATE profiles SET restrict_access = true WHERE role = 'suporte' AND NOT restrict_access`);
  // Etiquetas de cadência das abas CRM do Arthur e do Luis (não o Closer): semeia só se a aba ainda não tem
  // nenhuma daquele campo — assim quem renomear/apagar uma etiqueta não a vê voltar a cada reinício.
  await pool.query(`INSERT INTO lead_labels (field, name, color, position, page_id)
    SELECT v.field, v.name, v.color, v.position, lp.id
    FROM lead_pages lp
    CROSS JOIN (VALUES
      ('followup', 'D1',  '#22C55E', 0), ('followup', 'D3',  '#84CC16', 1), ('followup', 'D5',  '#EAB308', 2),
      ('followup', 'D7',  '#F97316', 3), ('followup', 'D14', '#EF4444', 4), ('followup', 'D21', '#8B5CF6', 5),
      ('disparo',  'D7',  '#22C55E', 0), ('disparo',  'D14', '#84CC16', 1), ('disparo',  'D30', '#EAB308', 2),
      ('disparo',  'D45', '#F97316', 3), ('disparo',  'D60', '#EF4444', 4), ('disparo',  'D90', '#8B5CF6', 5),
      ('disparo',  'ENCERRADO', '#000000', 6)
    ) AS v(field, name, color, position)
    WHERE lp.archived_at IS NULL
      AND lp.name ~* '(arthur|lu[ií]s|luiza)' AND lp.name !~* 'closer'
      AND NOT EXISTS (SELECT 1 FROM lead_labels ll WHERE ll.field = v.field AND ll.page_id = lp.id)`);

  // Lead novo já nasce com Lig. = '0' (ver leadBoardsService.createRow) — isso só vale a partir
  // de agora, então preenche com '0' quem ficou pra trás com o campo em branco. Efetivamente
  // roda uma vez só: depois disso não sobra nenhuma linha com ligacao = '' pra essa query pegar.
  await pool.query(`UPDATE lead_rows SET ligacao = '0' WHERE ligacao = ''`);

  // ── Colunas do quadro do Suporte ───────────────────────────────────────────
  // As etapas do Kanban deixam de ser fixas no código: o time cria, renomeia,
  // reordena e apaga colunas pela própria tela. `key` é o valor gravado em
  // reminders.status, por isso é imutável depois de criada (renomear muda só
  // o `name`) — assim nenhuma tarefa existente fica órfã.
  await pool.query(`CREATE TABLE IF NOT EXISTS support_columns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    key TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#9CA3AF',
    position INT NOT NULL DEFAULT 0,
    is_done BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_support_columns ON support_columns;
      CREATE TRIGGER notify_support_columns AFTER INSERT OR UPDATE OR DELETE ON support_columns
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);
  // Semeia as 4 etapas que já existiam hard-coded, com as mesmas keys que as
  // tarefas antigas gravaram em reminders.status.
  await pool.query(`INSERT INTO support_columns (key, name, color, position, is_done)
    SELECT * FROM (VALUES
      ('todo',    'A Fazer',            '#9CA3AF', 1, FALSE),
      ('doing',   'Fazendo',            '#4F8EF7', 2, FALSE),
      ('waiting', 'Aguardando técnico', '#F59E0B', 3, FALSE),
      ('done',    'Feito',              '#10B981', 4, TRUE)
    ) AS v(key, name, color, position, is_done)
    WHERE NOT EXISTS (SELECT 1 FROM support_columns sc WHERE sc.key = v.key)`);

  // ── Registro de vendas (aba Vendas do Comercial) ──────────────────────────
  // Quando um lead vira "Vendido" num CRM, ele CONTINUA no CRM do SDR e uma oportunidade é criada
  // no quadro de vendas. A oportunidade é uma FOTO do momento (copia nome/empresa/SDR/valores):
  // corrigir o lead depois não mexe no que já foi fechado, senão relatório de mês passado mudaria
  // sozinho. `venda_origem_id` liga a oportunidade ao lead que a gerou — é o que evita criar duas
  // quando o status vai e volta. `venda_revertida` marca a venda desfeita sem apagar o histórico.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS fechamento TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS venda_origem_id UUID`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS venda_revertida BOOLEAN NOT NULL DEFAULT false`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS lead_rows_venda_origem_uniq
    ON lead_rows(venda_origem_id) WHERE venda_origem_id IS NOT NULL`);

  // Qual quadro recebe as vendas. Fica no quadro (e não numa config solta) pra sobreviver a
  // renomear a aba, e porque é o quadro que de fato guarda as linhas.
  await pool.query(`ALTER TABLE lead_boards ADD COLUMN IF NOT EXISTS is_vendas BOOLEAN NOT NULL DEFAULT false`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS lead_boards_is_vendas_uniq
    ON lead_boards((is_vendas)) WHERE is_vendas`);

  // Itens fixos do menu Suporte — admin pode arquivar (some do menu, fica salvo pra
  // restaurar) e renomear. As URLs continuam fixas, só a visibilidade é gerenciável.
  await pool.query(`CREATE TABLE IF NOT EXISTS support_pages (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    position INT NOT NULL DEFAULT 0,
    archived_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  // "Duplicar" cria uma segunda entrada no menu com nome próprio, mas apontando pra MESMA
  // tela/rota do original (ex.: "Pipeline" e "Pipeline (cópia)" os dois abrem /pipeline) — as
  // telas do Suporte não são um container genérico como o Comercial, então duplicar não cria
  // dados independentes, só um atalho nomeado. source_key = id pro item original; numa cópia,
  // aponta pro id do item de origem (mesmo se a origem já for uma cópia).
  await pool.query(`ALTER TABLE support_pages ADD COLUMN IF NOT EXISTS source_key TEXT`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_support_pages ON support_pages;
      CREATE TRIGGER notify_support_pages AFTER INSERT OR UPDATE OR DELETE ON support_pages
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);
  await pool.query(`INSERT INTO support_pages (id, name, position)
    SELECT * FROM (VALUES
      ('tarefas',       'Suporte (Tarefas)',   1),
      ('pipeline',      'Pipeline',             2),
      ('clientes',      'Clientes',             3),
      ('canais',        'Canais',               4),
      ('tenants',       'Tenants',              5),
      ('configuracoes', 'Configurações',        6),
      ('arquivados',    'Clientes arquivados',  7),
      ('tickets',       'Tickets',              8),
      ('templates',     'Templates',            9)
    ) AS v(id, name, position)
    WHERE NOT EXISTS (SELECT 1 FROM support_pages sp WHERE sp.id = v.id)`);
  await pool.query(`UPDATE support_pages SET source_key = id WHERE source_key IS NULL`);
  await pool.query(`ALTER TABLE support_pages ALTER COLUMN source_key SET NOT NULL`);
  // Item novo adicionado depois da constraint acima já existir — precisa vir com source_key.
  await pool.query(`INSERT INTO support_pages (id, name, position, source_key)
    SELECT 'followups', 'Follow-ups', 4, 'followups'
    WHERE NOT EXISTS (SELECT 1 FROM support_pages WHERE id = 'followups')`);
  // Uma cópia abre a mesma TELA do original, mas com a própria visão salva (filtros/modo de
  // exibição escolhidos na hora de duplicar) — é o que a diferencia de um atalho repetido.
  // NULL/{} = abre a tela com os filtros padrão dela, igual ao item de origem.
  await pool.query(`ALTER TABLE support_pages ADD COLUMN IF NOT EXISTS view_config JSONB`);

  // ── Cópia do Suporte como subpágina de verdade ────────────────────────────
  // Etapas ("quadros") de uma CÓPIA. O item de origem continua usando as etapas fixas do código
  // (PIPELINE_STAGES): elas alimentam funil, tempo por etapa, clientes travados e o Dashboard,
  // e torná-las variáveis quebraria esses relatórios. Só a cópia tem etapas próprias.
  await pool.query(`CREATE TABLE IF NOT EXISTS support_page_stages (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    page_id TEXT NOT NULL REFERENCES support_pages(id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#9CA3AF',
    position INT NOT NULL DEFAULT 0,
    is_done BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (page_id, key)
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS support_page_stages_page_idx ON support_page_stages(page_id, position)`);

  // Quais clientes aparecem numa cópia, e em que etapa DELA. O cliente continua existindo uma vez
  // só em `clients` — isto aqui é associação, não duplicata: editar o cliente pela cópia edita o
  // mesmo registro, e tirar da cópia não apaga ninguém. `stage_key` é a etapa dentro da cópia,
  // separada de clients.stage (que segue sendo a verdade do Pipeline original e dos relatórios).
  await pool.query(`CREATE TABLE IF NOT EXISTS support_page_clients (
    page_id TEXT NOT NULL REFERENCES support_pages(id) ON DELETE CASCADE,
    client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    stage_key TEXT NOT NULL,
    position INT NOT NULL DEFAULT 0,
    added_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (page_id, client_id)
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS support_page_clients_page_idx ON support_page_clients(page_id, stage_key, position)`);

  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_support_page_stages ON support_page_stages;
      CREATE TRIGGER notify_support_page_stages AFTER INSERT OR UPDATE OR DELETE ON support_page_stages
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
      DROP TRIGGER IF EXISTS notify_support_page_clients ON support_page_clients;
      CREATE TRIGGER notify_support_page_clients AFTER INSERT OR UPDATE OR DELETE ON support_page_clients
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);

  // Abas que nasceram com "-2" no link porque já existia uma sobra de teste vazia no slug limpo
  // (ver freeUpSlug) — libera o nome bonito assim que a sobra some.
  await freeUpSlug('vendas', 'vendas-2');
  await freeUpSlug('crm-luis', 'crm-luis-2');

  // "Registrar venda" (tela de Vendas) gravava o valor digitado cru, sem passar pelo mesmo
  // formatador do resto do app (CurrencyField) — "249" ficava salvo como "249" em vez de
  // "R$ 249,00", e como parseBRLCents só sabe ler centavos a partir de uma vírgula, isso exibia
  // R$ 2,49 na tela. Corrige o campo já formatado (não mexe mais nele daqui pra frente); reformata
  // só o que ainda está cru (só dígitos, sem vírgula) — o que já está certo não bate no WHERE.
  await pool.query(`UPDATE lead_rows SET valor_mrr = valor_mrr || ',00' WHERE valor_mrr ~ '^[0-9]+$'`);
  await pool.query(`UPDATE lead_rows SET valor_implementacao = valor_implementacao || ',00' WHERE valor_implementacao ~ '^[0-9]+$'`);

  // Lead criado direto numa aba travada num SDR (CRM Luis/Arthur) sem o campo sdr preenchido —
  // acontecia porque a coluna SDR nem aparece lá pra escolher manualmente (antes desse boot, o
  // front também não preenchia sozinho na criação). Casa pelo NOME da aba, igual sdrLockForPageName
  // no front, pra funcionar mesmo se a aba for renomeada. Roda em todo boot de propósito — também
  // corrige lead importado via CSV sem SDR, não é só um backfill de uma vez.
  await pool.query(`UPDATE lead_rows lr SET sdr = 'Luis'
    FROM lead_boards lb JOIN lead_pages lp ON lp.id = lb.page
    WHERE lr.board_id = lb.id AND lower(lp.name) LIKE '%luis%'
      AND (lr.sdr IS NULL OR lr.sdr = '') AND lr.deleted_at IS NULL`);
  await pool.query(`UPDATE lead_rows lr SET sdr = 'Arthur'
    FROM lead_boards lb JOIN lead_pages lp ON lp.id = lb.page
    WHERE lr.board_id = lb.id AND lower(lp.name) LIKE '%arthur%'
      AND (lr.sdr IS NULL OR lr.sdr = '') AND lr.deleted_at IS NULL`);

  // Aba "Vendas" sobe pro topo da lista do Comercial (logo abaixo de "Dashboard Comercial", que é
  // um item fixo fora dessa tabela) — posição bem negativa garante que fica antes de qualquer
  // outra aba, mesmo se a ordem delas mudar no futuro.
  await pool.query(`UPDATE lead_pages SET position = -1 WHERE lower(name) LIKE '%venda%' AND position <> -1`);

  // Observações da venda (aba Vendas) — comentário livre pro controle manual (ex.: "paga metade
  // metade", condição especial negociada). Só aparece/edita na tela de Vendas, não é uma coluna
  // do quadro Monday-style.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS observacoes TEXT NOT NULL DEFAULT ''`);

  // Painel do Mês (Dashboard Comercial > Painel do Mês) — um registro por mês (id = 'YYYY-MM')
  // só com os poucos campos manuais (investimento em tráfego, leads gerados, permanência média).
  // Todo o resto do painel (funil, MRR, ROI) é calculado ao vivo em cima de lead_rows/lead_boards,
  // sem precisar de snapshot.
  await pool.query(`CREATE TABLE IF NOT EXISTS commercial_months (
    id TEXT PRIMARY KEY,
    investimento_trafego TEXT NOT NULL DEFAULT '0,00',
    leads_gerados INT NOT NULL DEFAULT 0,
    permanencia_media NUMERIC(10,2) NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  // Leads qualificados (MQL) — manual, o CRM não tem esse marco.
  await pool.query(`ALTER TABLE commercial_months ADD COLUMN IF NOT EXISTS leads_mql INT NOT NULL DEFAULT 0`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_commercial_months ON commercial_months;
      CREATE TRIGGER notify_commercial_months AFTER INSERT OR UPDATE OR DELETE ON commercial_months
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);

  // Aba Contrato (Dashboard Comercial) — quadro marcado com is_contrato renderiza a ContratoView
  // (geração de contrato a partir do CNPJ) em vez do quadro Monday-style genérico. Sem
  // exclusividade tipo is_vendas: pode ter mais de um quadro de contrato no sistema.
  await pool.query(`ALTER TABLE lead_boards ADD COLUMN IF NOT EXISTS is_contrato BOOLEAN NOT NULL DEFAULT false`);

  // Modelo(s) padrão de contrato — texto em HTML com placeholders "<<...>>" (guardados como
  // entidades HTML, &lt;&lt;...&gt;&gt;, pra ficar válido dentro do próprio HTML). O formulário da
  // aba Contrato detecta cada placeholder no texto do modelo e vira um campo pra preencher.
  await pool.query(`CREATE TABLE IF NOT EXISTS contract_templates (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    conteudo TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(
    `INSERT INTO contract_templates (name, conteudo)
     SELECT 'Contrato Padrão NX', $1
     WHERE NOT EXISTS (SELECT 1 FROM contract_templates)`,
    [DEFAULT_CONTRACT_HTML]
  );
  // Quem já tinha o modelo padrão semeado antes (tabela de serviços fixa, vigência/reajuste/multa
  // como números soltos no texto) ganha os placeholders novos — só troca se o texto original
  // exato ainda estiver lá (strpos, não LIKE, pra não tropeçar no "%" literal de "30%"); se a
  // pessoa já editou esse trecho pelo "Editar modelo padrão", fica como está.
  const OLD_SERVICES_TABLE = `<table style="width:100%;border-collapse:collapse;margin:0 0 14pt;">
  <thead><tr><th style="border:1px solid #999;padding:6pt;background:#f1f1f1;">Serviços</th><th style="border:1px solid #999;padding:6pt;background:#f1f1f1;">Pacote</th></tr></thead>
  <tbody>
    <tr><td style="border:1px solid #999;padding:6pt;text-align:center;">01</td><td style="border:1px solid #999;padding:6pt;">PLATAFORMA NX</td></tr>
    <tr><td style="border:1px solid #999;padding:6pt;text-align:center;">02</td><td style="border:1px solid #999;padding:6pt;">API</td></tr>
    <tr><td style="border:1px solid #999;padding:6pt;text-align:center;">03</td><td style="border:1px solid #999;padding:6pt;">SUPORTE DEDICADO</td></tr>
  </tbody>
</table>`;
  const CONTRACT_TEXT_MIGRATIONS: [string, string][] = [
    [OLD_SERVICES_TABLE, '&lt;&lt;Tabela de Serviços&gt;&gt;'],
    [
      'sendo o prazo de 12 meses a partir da data de início',
      'sendo o prazo de &lt;&lt;Reajuste (meses)&gt;&gt; meses a partir da data de início',
    ],
    [
      'multa equivalente à 30% de uma mensalidade',
      'multa equivalente à &lt;&lt;Multa Rescisória (%)&gt;&gt;% de uma mensalidade',
    ],
    [
      'multa equivalente 30% da remuneração',
      'multa equivalente &lt;&lt;Multa Rescisória (%)&gt;&gt;% da remuneração',
    ],
    [
      'vigência pelo prazo de 12 meses, com renovação',
      'vigência pelo prazo de &lt;&lt;Vigência (meses)&gt;&gt; meses, com renovação',
    ],
    [
      'o primeiro vencimento em <strong>&lt;&lt;DATA&gt;&gt;</strong> de 2026',
      'o primeiro vencimento em <strong>&lt;&lt;Data do Primeiro Vencimento&gt;&gt;</strong> de 2026',
    ],
  ];
  // Isolado do resto do boot: se alguma dessas trocas falhar por qualquer motivo, não pode
  // impedir as migrações seguintes (criação da tabela contracts etc.) de rodar.
  try {
    for (const [oldText, newText] of CONTRACT_TEXT_MIGRATIONS) {
      await pool.query(
        `UPDATE contract_templates SET conteudo = replace(conteudo, $1, $2) WHERE strpos(conteudo, $1) > 0`,
        [oldText, newText]
      );
    }
  } catch (err) {
    console.error('Migração de texto do contrato padrão falhou (não bloqueia o resto):', err);
  }

  // Um contrato gerado = um cliente. "campos" guarda o valor que a pessoa preencheu pra cada
  // placeholder do modelo (inclui campos.CNPJ, usado pra disparar a busca automática); "conteudo"
  // é o texto final já com os placeholders substituídos — independente do modelo dali pra frente,
  // editar o modelo depois não muda contratos já gerados.
  await pool.query(`CREATE TABLE IF NOT EXISTS contracts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    board_id UUID NOT NULL REFERENCES lead_boards(id) ON DELETE CASCADE,
    template_id UUID REFERENCES contract_templates(id) ON DELETE SET NULL,
    campos JSONB NOT NULL DEFAULT '{}',
    conteudo TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS contracts_board_id_idx ON contracts(board_id)`);

  // Status manual (ninguém calcula sozinho — a pessoa marca quando o cliente devolve assinado,
  // mesmo espírito do mrr_pendente/impl_pendente em Vendas). "venda_lead_id" liga o contrato à
  // linha de origem no quadro de Vendas (quando criado a partir da fila "Pendente de contrato") —
  // é o que permite calcular quais vendas ainda não têm contrato nenhum.
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'pendente'`);
  await pool.query(`DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'contracts_status_check') THEN
      ALTER TABLE contracts ADD CONSTRAINT contracts_status_check CHECK (status IN ('pendente', 'assinado'));
    END IF;
  END $$`);
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS venda_lead_id UUID REFERENCES lead_rows(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS contracts_venda_lead_id_idx ON contracts(venda_lead_id)`);
  // Lead do CRM ligada à ficha de cadastro ANTES de existir contrato (tela Boas-vindas). Quando o contrato é gerado, o vínculo
  // vai pra contracts.venda_lead_id.
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS crm_lead_id UUID REFERENCES lead_rows(id) ON DELETE SET NULL`);

  // "Pendente de contrato" passou a ser alimentada pela ficha de cadastro pública (app/ficha →
  // tabela clients, clients.ficha_cadastro) em vez de vendas registradas manualmente no CRM —
  // client_id liga o contrato ao cliente que preencheu a ficha. signed_at é a data em que o
  // contrato foi marcado como assinado (null = nunca assinado ou desmarcado depois), usada pro
  // filtro por mês da aba "Contratos assinados".
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS client_id UUID REFERENCES clients(id) ON DELETE SET NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS contracts_client_id_idx ON contracts(client_id)`);
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS signed_at TIMESTAMPTZ`);

  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_contract_templates ON contract_templates;
      CREATE TRIGGER notify_contract_templates AFTER INSERT OR UPDATE OR DELETE ON contract_templates
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
      DROP TRIGGER IF EXISTS notify_contracts ON contracts;
      CREATE TRIGGER notify_contracts AFTER INSERT OR UPDATE OR DELETE ON contracts
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);

  // Marca se uma linha da aba Vendas veio do funil (SDR agendou/trabalhou o lead) ou foi avulsa de
  // verdade (indicação, cliente antigo voltando, etc). O vínculo automático venda_origem_id não dá
  // conta disso sozinho: na prática quase toda venda é registrada à mão pelo botão "Registrar
  // venda" mesmo quando veio do funil, então o vínculo fica vazio mesmo sendo uma venda do funil —
  // esse campo é a fonte da verdade, marcada manualmente por quem registra/revisa a venda.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS veio_do_funil BOOLEAN NOT NULL DEFAULT false`);

  // Marca manual (toggle) se o contrato da venda já foi assinado — só usada na aba Vendas, mesmo
  // padrão de veio_do_funil (sem checklist, sem data associada, só liga/desliga).
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS contrato_assinado BOOLEAN NOT NULL DEFAULT false`);

  // origem_venda/tipo_venda_suporte: sobras de uma automação de comissão removida (Gestão Interna
  // voltou a ser 100% manual) — colunas paradas, sem uso pelo app.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS origem_venda TEXT`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS tipo_venda_suporte TEXT`);

  // Integração com Autentique: o contrato é gerado aqui mas enviado pra assinatura lá fora (a
  // pessoa sobe o PDF manualmente no Autentique, não tem criação via API). Esse campo guarda o ID
  // do documento no Autentique, colado à mão depois de subir — é o que liga o webhook de "documento
  // assinado" de volta a este contrato específico (ver server/src/routes/webhooks.ts).
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS autentique_document_id TEXT`);
  await pool.query(`CREATE INDEX IF NOT EXISTS contracts_autentique_document_id_idx ON contracts(autentique_document_id) WHERE autentique_document_id IS NOT NULL`);
  // Envio pelo próprio sistema (lib/autentique.ts): link do cliente, se a NX já assinou e quando foi enviado.
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS autentique_link_cliente TEXT`);
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS autentique_nx_assinou BOOLEAN NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS autentique_enviado_em TIMESTAMPTZ`);

  // Contrato gerado por fora e só anexado aqui — data URL em base64, mesmo padrão dos anexos de
  // Atualizações do lead (ver lead_notes). Substitui a geração automática por template como fluxo
  // principal da aba Contrato.
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS pdf_data TEXT`);
  await pool.query(`ALTER TABLE contracts ADD COLUMN IF NOT EXISTS pdf_filename TEXT`);
  // Aviso "assinou o contrato" no grupo SUPORTE GERAL (lib/avisoContratoAssinado.ts): um por contrato. Na primeira
  // subida, os que já estão assinados entram como avisados, pra desmarcar e marcar de novo não avisar coisa velha —
  // menos o último da Seguir Transportes (Danilo), que o dono pediu pra sair no grupo na estreia do aviso
  // (avisarAssinadosSemAviso, logo depois da subida).
  {
    const { rows: [{ existia }] } = await pool.query<{ existia: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns
                      WHERE table_name = 'contracts' AND column_name = 'aviso_assinatura_em') AS existia`);
    if (!existia) {
      await pool.query(`ALTER TABLE contracts ADD COLUMN aviso_assinatura_em TIMESTAMPTZ`);
      await pool.query(
        `UPDATE contracts SET aviso_assinatura_em = COALESCE(signed_at, NOW())
         WHERE status = 'assinado' AND id IS DISTINCT FROM (
           SELECT ct.id FROM contracts ct
           LEFT JOIN clients c ON c.id = ct.client_id
           LEFT JOIN lead_rows l ON l.id = ct.venda_lead_id
           WHERE ct.status = 'assinado' AND concat_ws(' ', c.company, c.name, l.empresa, l.nome) ILIKE '%seguir%'
           ORDER BY ct.signed_at DESC NULLS LAST LIMIT 1)`
      );
    }
  }

  // "Deslogar" alguém de Equipe: como o JWT é stateless (sem sessão guardada), não dá pra apagar
  // um token específico — em vez disso, guarda A PARTIR DE QUANDO todo token dessa pessoa vira
  // inválido. app.authenticate compara com o "iat" (data de emissão) do token a cada requisição;
  // token emitido ANTES dessa marca é recusado, mesmo dentro do prazo normal de expiração (7 dias).
  await pool.query(`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS session_invalidated_at TIMESTAMPTZ`);

  // Aba marcada is_notas vira um bloco de notas simples (sem quadros/kanban/métricas/SDR/filtro) —
  // uma nota por dia, com formatação básica (negrito etc.), pra alguém anotar o que precisa fazer.
  await pool.query(`ALTER TABLE lead_pages ADD COLUMN IF NOT EXISTS is_notas BOOLEAN NOT NULL DEFAULT false`);
  // Aba de Demandas que mora dentro do Pipeline do Suporte (sub-aba ao lado de Pipeline/Tarefas) e sai do menu
  // Demandas. Continua sendo de Demandas pra tudo o mais (acesso, regras, relatórios). Na primeira subida, os CRMs
  // do Jean e do João vão pra lá.
  {
    const { rows: [{ existia }] } = await pool.query<{ existia: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM information_schema.columns
                      WHERE table_name = 'lead_pages' AND column_name = 'no_pipeline') AS existia`);
    if (!existia) {
      await pool.query(`ALTER TABLE lead_pages ADD COLUMN no_pipeline BOOLEAN NOT NULL DEFAULT false`);
      await pool.query(
        `UPDATE lead_pages SET no_pipeline = true
         WHERE section = 'demandas' AND lower(translate(trim(name), 'ãÃ', 'aA')) IN ('jean', 'joao')`
      );
    }
  }
  await pool.query(`CREATE TABLE IF NOT EXISTS page_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    page_id TEXT NOT NULL REFERENCES lead_pages(id) ON DELETE CASCADE,
    note_date DATE NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (page_id, note_date)
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS page_notes_page_id_idx ON page_notes(page_id)`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_page_notes ON page_notes;
      CREATE TRIGGER notify_page_notes AFTER INSERT OR UPDATE OR DELETE ON page_notes
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);

  // Webhook de leads do Meta Ads (via n8n) — ver server/src/routes/webhooks.ts. meta_lead_id é o
  // id do lead lá no Meta, usado só pra deduplicar reenvios do n8n (índice único parcial: várias
  // linhas com NULL continuam permitidas, só não pode repetir um id do Meta já processado).
  // origem_campanha/qualificacao guardam campos já tratados do formulário pra aparecerem na UI;
  // lead_raw guarda o payload bruto inteiro (histórico/auditoria caso precise investigar depois).
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS meta_lead_id TEXT`);
  // Template de boas-vindas enviado por WhatsApp assim que o lead do tráfego cai (ver
  // lib/leadWelcome.ts). enviada_em também serve de trava: só quem consegue gravar ele envia.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS boas_vindas_enviada_em TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS boas_vindas_erro TEXT`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS lead_rows_meta_lead_id_uniq
    ON lead_rows(meta_lead_id) WHERE meta_lead_id IS NOT NULL`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS origem_campanha TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS qualificacao JSONB NOT NULL DEFAULT '{}'`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS lead_raw JSONB`);

  // Inteligência de Tráfego: IDs do Meta em colunas próprias (antes só existiam dentro de
  // lead_raw) pra cruzar com o gasto por anúncio sem consultar JSON em todo relatório.
  // nicho / motivo_desqualificacao são preenchidos depois (nome da campanha, aba Tráfego, SDR).
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS meta_campaign_id TEXT`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS meta_adset_id TEXT`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS meta_ad_id TEXT`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS nicho TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS motivo_desqualificacao TEXT NOT NULL DEFAULT ''`);
  // Quadro Leads Frios (CRM do Luis): o contato é o DONO da empresa ou o número COMERCIAL dela. Vazio = não informado.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS contato_de TEXT NOT NULL DEFAULT ''`);
  // De onde o lead veio: meta (anúncio), bio, site, indicacao, outros. Quem chegou pelo anúncio já é marcado meta.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS origem TEXT NOT NULL DEFAULT ''`);
  // Por onde a reunião foi agendada (WhatsApp Business SDR, WhatsApp Comercial, Ligação, Social Selling, Outbound).
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS agendado_por TEXT NOT NULL DEFAULT ''`);
  await pool.query(`UPDATE lead_rows SET origem = 'meta' WHERE origem = '' AND (meta_lead_id IS NOT NULL OR meta_campaign_id IS NOT NULL OR meta_ad_id IS NOT NULL)`);
  // Nicho REAL do lead: a resposta da pergunta de segmento do formulário do Meta (cai em qualificacao).
  // Idempotente: só toca em lead ainda sem nicho cuja qualificação tem uma chave de segmento.
  await pool.query(`UPDATE lead_rows lr SET nicho = sub.v FROM (
      SELECT id, (SELECT left(btrim(replace(e.value, '_', ' ')), 80) FROM jsonb_each_text(qualificacao) e
                  WHERE e.key ~* '(segment|nicho|ramo|atividade)' AND btrim(e.value) <> '' LIMIT 1) AS v
      FROM lead_rows WHERE nicho = '' AND qualificacao IS NOT NULL AND qualificacao <> '{}'::jsonb) sub
    WHERE lr.id = sub.id AND sub.v IS NOT NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS lead_rows_meta_campaign_idx ON lead_rows(meta_campaign_id) WHERE meta_campaign_id IS NOT NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS lead_rows_meta_adset_idx ON lead_rows(meta_adset_id) WHERE meta_adset_id IS NOT NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS lead_rows_meta_ad_idx ON lead_rows(meta_ad_id) WHERE meta_ad_id IS NOT NULL`);
  // Backfill dos leads antigos a partir do lead_raw. Idempotente: só toca em linha ainda sem ad_id.
  await pool.query(`UPDATE lead_rows SET
      meta_campaign_id = NULLIF(lead_raw->>'campaign_id', ''),
      meta_adset_id = NULLIF(lead_raw->>'adset_id', ''),
      meta_ad_id = NULLIF(lead_raw->>'ad_id', '')
    WHERE lead_raw IS NOT NULL AND meta_ad_id IS NULL AND meta_campaign_id IS NULL
      AND (lead_raw->>'ad_id' <> '' OR lead_raw->>'campaign_id' <> '')`);

  // Gasto do Meta por anúncio por dia (preenchido pelo metaInsightsSync, fase 1B) + catálogo.
  await pool.query(`CREATE TABLE IF NOT EXISTS meta_campaigns (
    campaign_id TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    objective TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '',
    daily_budget NUMERIC(14,2),
    nicho TEXT NOT NULL DEFAULT '',
    papel TEXT NOT NULL DEFAULT '',
    synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS meta_adsets (
    adset_id TEXT PRIMARY KEY,
    campaign_id TEXT,
    name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '',
    daily_budget NUMERIC(14,2),
    optimization_goal TEXT NOT NULL DEFAULT '',
    targeting JSONB,
    nicho TEXT NOT NULL DEFAULT '',
    synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS meta_ads (
    ad_id TEXT PRIMARY KEY,
    adset_id TEXT,
    campaign_id TEXT,
    name TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '',
    formato TEXT NOT NULL DEFAULT '',
    thumbnail_url TEXT NOT NULL DEFAULT '',
    titulo TEXT NOT NULL DEFAULT '',
    texto TEXT NOT NULL DEFAULT '',
    preview_url TEXT NOT NULL DEFAULT '',
    first_day DATE,
    last_day DATE,
    synced_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS meta_ad_insights_daily (
    dia DATE NOT NULL,
    ad_id TEXT NOT NULL,
    adset_id TEXT,
    campaign_id TEXT,
    spend NUMERIC(14,2) NOT NULL DEFAULT 0,
    impressions BIGINT NOT NULL DEFAULT 0,
    reach BIGINT NOT NULL DEFAULT 0,
    frequency NUMERIC(8,3) NOT NULL DEFAULT 0,
    link_clicks BIGINT NOT NULL DEFAULT 0,
    ctr NUMERIC(8,4) NOT NULL DEFAULT 0,
    cpm NUMERIC(14,4) NOT NULL DEFAULT 0,
    meta_leads INT NOT NULL DEFAULT 0,
    video_3s BIGINT NOT NULL DEFAULT 0,
    video_p25 BIGINT NOT NULL DEFAULT 0,
    video_p50 BIGINT NOT NULL DEFAULT 0,
    video_p75 BIGINT NOT NULL DEFAULT 0,
    video_p100 BIGINT NOT NULL DEFAULT 0,
    synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (dia, ad_id)
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS meta_insights_campaign_idx ON meta_ad_insights_daily(campaign_id, dia)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS meta_insights_adset_idx ON meta_ad_insights_daily(adset_id, dia)`);

  await pool.query(`CREATE TABLE IF NOT EXISTS traffic_alerts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    rule TEXT NOT NULL,
    level TEXT NOT NULL CHECK (level IN ('critico','atencao','oportunidade')),
    entity_type TEXT NOT NULL DEFAULT '',
    entity_id TEXT NOT NULL DEFAULT '',
    message TEXT NOT NULL DEFAULT '',
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    resolved_at TIMESTAMPTZ
  )`);
  // Um alerta aberto por regra+entidade: a regra não repete todo dia, fica aberto até resolver.
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS traffic_alerts_open_uniq
    ON traffic_alerts(rule, entity_type, entity_id) WHERE resolved_at IS NULL`);
  // Garante um envio por dia de cada relatório de tráfego (mesmo se o servidor reiniciar na janela).
  await pool.query(`CREATE TABLE IF NOT EXISTS traffic_report_log (
    dia DATE NOT NULL,
    kind TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (dia, kind)
  )`);
  // Registro de toda ação aplicada no Meta pelo painel (pausar/ativar/orçamento): quem, quando, antes e depois.
  await pool.query(`CREATE TABLE IF NOT EXISTS traffic_actions_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    user_id UUID,
    user_name TEXT NOT NULL DEFAULT '',
    tipo TEXT NOT NULL,
    nivel TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    entity_name TEXT NOT NULL DEFAULT '',
    antes JSONB,
    depois JSONB,
    ok BOOLEAN NOT NULL DEFAULT false,
    erro TEXT,
    sugestao_dia DATE,
    sugestao_id TEXT
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS traffic_ai_reviews (
    dia DATE PRIMARY KEY,
    texto TEXT NOT NULL DEFAULT '',
    sugestoes JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
  )`);

  // Assinaturas de Web Push (PWA) — um dispositivo assina automaticamente ao logar (ver
  // usePushSubscription no front), sem botão de opt-in. Quem de fato recebe cada notificação é
  // decidido na hora do envio (ex.: só quem tem acesso ao quadro do lead), não aqui — por isso
  // guarda a assinatura de QUALQUER usuário logado, mesmo sem acesso ao Comercial ainda.
  // endpoint é único por navegador/dispositivo: reassinar do mesmo aparelho faz UPSERT (troca de
  // usuário no mesmo device, ex. computador compartilhado, atualiza o dono da assinatura).
  await pool.query(`CREATE TABLE IF NOT EXISTS push_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS push_subscriptions_user_idx ON push_subscriptions(user_id)`);

  // Atualizações/anexos e linha do tempo pras tarefas do Suporte (mesmo padrão de lead_notes/
  // lead_events do Comercial) — antes disso a tarefa só tinha um campo "notes" de texto único, sem
  // autor nem data por entrada.
  await pool.query(`CREATE TABLE IF NOT EXISTS reminder_notes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reminder_id UUID NOT NULL REFERENCES reminders(id) ON DELETE CASCADE,
    author_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
    author_name TEXT NOT NULL,
    content TEXT NOT NULL DEFAULT '',
    attachments JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS reminder_notes_reminder_id_idx ON reminder_notes(reminder_id)`);

  await pool.query(`CREATE TABLE IF NOT EXISTS reminder_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    reminder_id UUID NOT NULL REFERENCES reminders(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    from_value TEXT,
    to_value TEXT,
    actor_name TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS reminder_events_reminder_id_idx ON reminder_events(reminder_id)`);

  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_reminder_notes ON reminder_notes;
      CREATE TRIGGER notify_reminder_notes AFTER INSERT OR UPDATE OR DELETE ON reminder_notes
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
      DROP TRIGGER IF EXISTS notify_reminder_events ON reminder_events;
      CREATE TRIGGER notify_reminder_events AFTER INSERT ON reminder_events
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);

  // Modelo editável do Briefing público: overrides de rótulo pros campos já existentes
  // + perguntas de texto livre novas adicionadas pelo admin — ambos renderizados
  // dinamicamente em BriefingPublicPage (editor em BriefingTemplateModal).
  await pool.query(`CREATE TABLE IF NOT EXISTS briefing_field_overrides (
    field_key TEXT PRIMARY KEY,
    label TEXT,
    placeholder TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  await pool.query(`CREATE TABLE IF NOT EXISTS briefing_custom_questions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    field_key TEXT NOT NULL UNIQUE,
    label TEXT NOT NULL,
    placeholder TEXT,
    type TEXT NOT NULL DEFAULT 'text' CHECK (type IN ('text', 'textarea')),
    position INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_briefing_field_overrides ON briefing_field_overrides;
      CREATE TRIGGER notify_briefing_field_overrides AFTER INSERT OR UPDATE OR DELETE ON briefing_field_overrides
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
      DROP TRIGGER IF EXISTS notify_briefing_custom_questions ON briefing_custom_questions;
      CREATE TRIGGER notify_briefing_custom_questions AFTER INSERT OR UPDATE OR DELETE ON briefing_custom_questions
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);

  // SMTP próprio (Configurações > E-mail) — usado pro envio automático do e-mail de acessos ao
  // clicar em "Baixar acessos" (ver server/src/lib/mailer.ts). Senha mascarada no GET/merge no PUT,
  // mesmo padrão do bloco `evolution` acima.
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS smtp JSONB`);

  // Comissões (aba "Gestão Interna", em Financeiro) — feature isolada, tabelas próprias, não
  // mexe em lead_rows/clients/contracts. Registro manual por enquanto (cardápio de tipos +
  // lançamento individual por venda/entrega) — automação puxando de outras telas fica pra depois.
  // Ver comentário completo em schema.sql. As tabelas commission_rates/commission_payments de uma
  // versão anterior (sem uso real ainda) ficam paradas no banco, sem migração de dados.
  await pool.query(`CREATE TABLE IF NOT EXISTS commission_types (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    role TEXT NOT NULL CHECK (role IN ('sdr', 'suporte')),
    label TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('fixed', 'percent')),
    rate_cents INT,
    rate_percent NUMERIC(5,2),
    position INT NOT NULL DEFAULT 0,
    archived BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (role, label)
  )`);
  await pool.query(`INSERT INTO commission_types (role, label, kind, rate_cents, position) VALUES
    ('sdr', 'Venda sistema', 'fixed', 10000, 0),
    ('sdr', 'Venda tráfego', 'fixed', 15000, 1),
    ('suporte', 'Entrega API comum', 'fixed', 800, 0),
    ('suporte', 'Entrega API oficial', 'fixed', 1400, 1),
    ('suporte', 'Entrega IA Básica', 'fixed', 2500, 2),
    ('suporte', 'Entrega IA Avançada', 'fixed', 4500, 3)
  ON CONFLICT (role, label) DO NOTHING`);
  await pool.query(`INSERT INTO commission_types (role, label, kind, rate_percent, position) VALUES
    ('suporte', 'Venda IA Avançada', 'percent', 10.00, 4),
    ('suporte', 'Venda IA Básica', 'percent', 10.00, 5),
    ('suporte', 'Venda API Oficial', 'percent', 10.00, 6),
    ('suporte', 'Indicação externa da base (1ª mensalidade)', 'percent', 100.00, 7)
  ON CONFLICT (role, label) DO NOTHING`);
  await pool.query(`CREATE TABLE IF NOT EXISTS commission_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome TEXT NOT NULL DEFAULT '',
    person TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('sdr', 'suporte')),
    type_id UUID REFERENCES commission_types(id) ON DELETE SET NULL,
    type_label TEXT NOT NULL,
    reference TEXT NOT NULL DEFAULT '',
    base_value_cents INT,
    amount_cents INT NOT NULL,
    month TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'pago')),
    contrato_assinado BOOLEAN NOT NULL DEFAULT false,
    source_type TEXT,
    source_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS commission_entries_month_idx ON commission_entries(month)`);
  // Nome do cliente/venda (mesmo nome da aba Vendas) — separado de "reference" (campo livre à parte).
  await pool.query(`ALTER TABLE commission_entries ADD COLUMN IF NOT EXISTS nome TEXT NOT NULL DEFAULT ''`);
  // Mesmo padrão de contrato_assinado na aba Vendas — cópia independente, não sincroniza sozinha.
  await pool.query(`ALTER TABLE commission_entries ADD COLUMN IF NOT EXISTS contrato_assinado BOOLEAN NOT NULL DEFAULT false`);
  // source_type/source_id: sobras de uma automação de comissão removida — todo lançamento hoje é
  // manual. Colunas paradas, sem uso pelo app.
  await pool.query(`ALTER TABLE commission_entries ADD COLUMN IF NOT EXISTS source_type TEXT`);
  await pool.query(`ALTER TABLE commission_entries ADD COLUMN IF NOT EXISTS source_id TEXT`);
  // Liga o lançamento à linha da venda (lead_rows do quadro is_vendas): é o que faz o nome
  // corrigido e o "Contrato assinado" da aba Vendas chegarem sozinhos na Comissão SDR, em vez de
  // ser o mesmo trabalho feito duas vezes. NULL = lançamento criado à mão em "Registrar comissão".
  await pool.query(`ALTER TABLE commission_entries ADD COLUMN IF NOT EXISTS venda_lead_id UUID`);
  await pool.query(`CREATE INDEX IF NOT EXISTS commission_entries_venda_lead_idx
    ON commission_entries(venda_lead_id) WHERE venda_lead_id IS NOT NULL`);
  // Comissão de entrega do suporte (lib/comissaoSuporte.ts): o card do CRM do Jean/João que entrou em ENTREGAS
  // REALIZADAS. Um lançamento por card.
  await pool.query(`ALTER TABLE commission_entries ADD COLUMN IF NOT EXISTS lead_row_id UUID`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS commission_entries_lead_row_uidx
    ON commission_entries(lead_row_id) WHERE lead_row_id IS NOT NULL`);
  // Comissão das entregas do Pipeline (lib/comissaoPipeline.ts): o cliente que foi pra Entregas Recentes. Um por cliente.
  await pool.query(`ALTER TABLE commission_entries ADD COLUMN IF NOT EXISTS client_id UUID`);
  await pool.query(`CREATE UNIQUE INDEX IF NOT EXISTS commission_entries_client_uidx
    ON commission_entries(client_id) WHERE client_id IS NOT NULL`);
  await pool.query(`DO $$ BEGIN
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint WHERE conname = 'commission_entries_source_type_source_id_type_id_key'
    ) THEN
      ALTER TABLE commission_entries ADD CONSTRAINT commission_entries_source_type_source_id_type_id_key
        UNIQUE (source_type, source_id, type_id);
    END IF;
  END $$`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_commission_types ON commission_types;
      CREATE TRIGGER notify_commission_types AFTER INSERT OR UPDATE OR DELETE ON commission_types
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
      DROP TRIGGER IF EXISTS notify_commission_entries ON commission_entries;
      CREATE TRIGGER notify_commission_entries AFTER INSERT OR UPDATE OR DELETE ON commission_entries
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);

  // Link público de criação de template do WhatsApp (Meta) — o cliente preenche depois da
  // entrega (botão "Copiar link de template" na aba Entrega, ver DeliveryTab.tsx), mesmo padrão
  // do link de briefing (token público, sem login). Ao enviar, o backend resolve os números
  // WABA do tenant (server/src/lib/wabaAccess.ts) e cria o template em cada um dos escolhidos,
  // direto na Meta (metaGraph.ts) — a tabela aqui só guarda o pedido e o resultado por número
  // (`targets`), o template em si mora na Meta. Um tenant pode ter mais de um número conectado,
  // por isso o resultado é uma lista, não um external_id/status único.
  await pool.query(`CREATE TABLE IF NOT EXISTS template_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    token TEXT UNIQUE NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending',
    purpose TEXT NOT NULL DEFAULT '',
    template_name TEXT,
    body TEXT,
    variables JSONB NOT NULL DEFAULT '[]',
    buttons JSONB NOT NULL DEFAULT '[]',
    category TEXT,
    language TEXT NOT NULL DEFAULT 'pt_BR',
    -- Um item por número selecionado: { wabaId, label, status: 'submitted'|'failed',
    -- externalId?, metaStatus?, errorMessage? }.
    targets JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    submitted_at TIMESTAMPTZ
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS template_requests_client_idx ON template_requests(client_id)`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_template_requests ON template_requests;
      CREATE TRIGGER notify_template_requests AFTER INSERT OR UPDATE OR DELETE ON template_requests
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);

  // Cabeçalho/rodapé (opcionais) do template do WhatsApp — a Meta trata como componentes
  // HEADER/FOOTER separados do corpo (ver createTemplate em metaGraph.ts).
  await pool.query(`ALTER TABLE template_requests ADD COLUMN IF NOT EXISTS header TEXT`);
  await pool.query(`ALTER TABLE template_requests ADD COLUMN IF NOT EXISTS footer TEXT`);

  // Link fixo por cliente pra criar template — igual ao mass_campaign_token: não expira nem se
  // consome com o uso, o cliente volta nele toda vez que quiser criar um modelo novo. Antes o
  // token vivia em template_requests (uma linha por tentativa), e virava um link novo a cada
  // envio — cada submit agora só INSERE uma linha de histórico em template_requests, sem mexer
  // no token do cliente.
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS template_portal_token TEXT UNIQUE`);

  // Cancelamentos de cliente (tela "Clientes Geral") — ver comentário em schema.sql.
  await pool.query(`CREATE TABLE IF NOT EXISTS client_cancellations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    canceled_at DATE NOT NULL DEFAULT CURRENT_DATE,
    motivo TEXT NOT NULL DEFAULT '',
    observacao TEXT NOT NULL DEFAULT '',
    mrr_cents INT NOT NULL DEFAULT 0,
    reactivated_at TIMESTAMPTZ,
    created_by UUID REFERENCES profiles(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS client_cancellations_client_idx ON client_cancellations(client_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS client_cancellations_data_idx ON client_cancellations(canceled_at)`);
  await pool.query(`ALTER TABLE client_cancellations ADD COLUMN IF NOT EXISTS multa_cents INT NOT NULL DEFAULT 0`);
  await pool.query(`ALTER TABLE client_cancellations ADD COLUMN IF NOT EXISTS asaas_removido BOOLEAN NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS asaas_last_sync_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS asaas_sync_since DATE`);
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS relatorio_token TEXT`);
  // Empresa do grupo que atende o cliente (Clientes Geral) — ver schema.sql.
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS unidade TEXT`);
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS cnpj TEXT`);
  // Painel do Mês: custos fora do tráfego (CAC editável) e metas — ver schema.sql.
  await pool.query(`ALTER TABLE commercial_months ADD COLUMN IF NOT EXISTS custos_extras TEXT NOT NULL DEFAULT '0,00'`);
  await pool.query(`ALTER TABLE commercial_months ADD COLUMN IF NOT EXISTS meta_vendas INT NOT NULL DEFAULT 0`);
  await pool.query(`ALTER TABLE commercial_months ADD COLUMN IF NOT EXISTS meta_mrr TEXT NOT NULL DEFAULT '0,00'`);
  await pool.query(`ALTER TABLE commercial_months ADD COLUMN IF NOT EXISTS meta_impl TEXT NOT NULL DEFAULT '0,00'`);
  await pool.query(`ALTER TABLE commercial_months ADD COLUMN IF NOT EXISTS meta_leads INT NOT NULL DEFAULT 0`);
  await pool.query(`ALTER TABLE commercial_months ADD COLUMN IF NOT EXISTS meta_agendamentos INT NOT NULL DEFAULT 0`);
  // Quem já tinha ficha preenchida ganha o CNPJ na coluna nova (antes só existia dentro do JSON).
  await pool.query(
    `UPDATE clients SET cnpj = regexp_replace(ficha_cadastro->>'cnpj', '\D', '', 'g')
     WHERE cnpj IS NULL AND COALESCE(ficha_cadastro->>'cnpj', '') <> ''`
  );

  // A aba Contas a Pagar (Financeiro) foi removida em 08/11/2026 a pedido do dono, com os dados: grupos, contas
  // (boletos e comprovantes) e o catálogo de contas fixas saem do banco de vez.
  await pool.query(`DROP TABLE IF EXISTS payables_entries, payables_groups, payables_fixed_catalog CASCADE`);

  // Disparo em massa (portal "Laundry" e futuros clientes que precisem do mesmo self-service) —
  // link fixo por cliente (clients.mass_campaign_token, não expira/consome como o de template),
  // o cliente importa a planilha, mapeia colunas pra variáveis de um template JÁ aprovado na Meta
  // e dispara pra todos, espaçado. Motor simples de propósito (ver server/src/jobs/massCampaignDispatch.ts):
  // um job varre recipients "queued" com scheduled_for vencido, nada de fila externa — sobrevive a
  // reinício do servidor sem perder nem duplicar envio, só sem a robustez de multi-canal/fallback.
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS mass_campaign_token TEXT UNIQUE`);
  await pool.query(`CREATE TABLE IF NOT EXISTS mass_campaigns (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    template_name TEXT NOT NULL,
    template_language TEXT NOT NULL DEFAULT 'pt_BR',
    -- [{position, source:'column'|'fixed', column?, value?}] — como cada {{n}} do template é preenchido.
    variable_mapping JSONB NOT NULL DEFAULT '[]',
    delay_seconds INT NOT NULL DEFAULT 20,
    status TEXT NOT NULL DEFAULT 'draft', -- draft|running|paused|done
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS mass_campaigns_client_idx ON mass_campaigns(client_id)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS mass_campaign_recipients (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    campaign_id UUID NOT NULL REFERENCES mass_campaigns(id) ON DELETE CASCADE,
    row_data JSONB NOT NULL DEFAULT '{}',
    phone TEXT NOT NULL,
    template_params JSONB NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'queued', -- queued|sent|failed|skipped
    error_message TEXT,
    scheduled_for TIMESTAMPTZ,
    sent_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS mass_campaign_recipients_campaign_idx ON mass_campaign_recipients(campaign_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS mass_campaign_recipients_dispatch_idx
    ON mass_campaign_recipients(status, scheduled_for) WHERE status = 'queued'`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_mass_campaigns ON mass_campaigns;
      CREATE TRIGGER notify_mass_campaigns AFTER INSERT OR UPDATE OR DELETE ON mass_campaigns
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
      DROP TRIGGER IF EXISTS notify_mass_campaign_recipients ON mass_campaign_recipients;
      CREATE TRIGGER notify_mass_campaign_recipients AFTER INSERT OR UPDATE OR DELETE ON mass_campaign_recipients
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);

  // Lista de contatos persistente por cliente — desacoplada de campanha (antes cada campanha
  // exigia reimportar a planilha do zero). Reimportar uma planilha faz upsert por (client_id,
  // phone): quem já existe tem o row_data mesclado (colunas novas atualizam, colunas antigas que
  // não vieram nessa planilha continuam valendo); quem não existe é criado.
  await pool.query(`CREATE TABLE IF NOT EXISTS mass_campaign_contacts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    phone TEXT NOT NULL,
    row_data JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (client_id, phone)
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS mass_campaign_contacts_client_idx ON mass_campaign_contacts(client_id)`);
  // Etiquetas — atribuídas na importação (todo mundo daquele arquivo recebe a mesma) ou na mão por
  // contato; um contato pode acumular várias ao longo de importações diferentes. Usadas pra
  // filtrar quem entra numa campanha nova sem precisar selecionar um por um.
  await pool.query(`ALTER TABLE mass_campaign_contacts ADD COLUMN IF NOT EXISTS tags TEXT[] NOT NULL DEFAULT '{}'`);
  await pool.query(`CREATE INDEX IF NOT EXISTS mass_campaign_contacts_tags_idx ON mass_campaign_contacts USING GIN (tags)`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_mass_campaign_contacts ON mass_campaign_contacts;
      CREATE TRIGGER notify_mass_campaign_contacts AFTER INSERT OR UPDATE OR DELETE ON mass_campaign_contacts
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);

  // Layouts salvos do gerador de cartazes do Mercado Nunes (/mercadonunes) — compartilhado entre
  // todo mundo que usa a página (não é por cliente/tenant, é uma ferramenta única pra esse
  // mercado), por isso não fica só no localStorage do navegador de quem salvou.
  await pool.query(`CREATE TABLE IF NOT EXISTS mercadonunes_layouts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome TEXT NOT NULL,
    patch JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  // Pasta pra organizar layouts (ex.: "Bebidas") — o layout guarda só o nome (texto), null/vazio =
  // sem pasta, continua na lista simples de sempre.
  await pool.query(`ALTER TABLE mercadonunes_layouts ADD COLUMN IF NOT EXISTS pasta TEXT`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_mercadonunes_layouts ON mercadonunes_layouts;
      CREATE TRIGGER notify_mercadonunes_layouts AFTER INSERT OR UPDATE OR DELETE ON mercadonunes_layouts
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);
  // Plaquinhas em massa (/mercadonunes/plaquinhas): uma linha por produto do relatório de promoção do ERP.
  // `dados` guarda só os campos do cartaz (o resto vem do padrão da tela); produto_id é a chave pra
  // "fica sempre um só" quando o mesmo produto aparece em outro relatório. Imprimir não apaga nada.
  await pool.query(`CREATE TABLE IF NOT EXISTS mn_plaquinhas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    produto_id TEXT UNIQUE,
    ean TEXT NOT NULL DEFAULT '',
    grupo TEXT NOT NULL DEFAULT '',
    nome_original TEXT NOT NULL DEFAULT '',
    inicio TEXT NOT NULL DEFAULT '',
    fim TEXT NOT NULL DEFAULT '',
    dados JSONB NOT NULL DEFAULT '{}',
    na_fila BOOLEAN NOT NULL DEFAULT false,
    impressa_em TIMESTAMPTZ,
    impressoes INT NOT NULL DEFAULT 0,
    origem TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  // Cadastro das pastas em si — criadas explicitamente (não só "inferidas" de layouts que já usam
  // o nome), pra aparecerem no seletor mesmo antes de qualquer layout ser movido pra dentro delas.
  await pool.query(`CREATE TABLE IF NOT EXISTS mercadonunes_pastas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome TEXT NOT NULL UNIQUE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  // Backfill: pasta que já é usada em algum layout salvo (de antes desse cadastro existir) entra
  // automaticamente no cadastro, pra não "sumir" do seletor.
  await pool.query(`INSERT INTO mercadonunes_pastas (nome)
    SELECT DISTINCT pasta FROM mercadonunes_layouts WHERE pasta IS NOT NULL AND pasta <> ''
    ON CONFLICT (nome) DO NOTHING`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_mercadonunes_pastas ON mercadonunes_pastas;
      CREATE TRIGGER notify_mercadonunes_pastas AFTER INSERT OR UPDATE OR DELETE ON mercadonunes_pastas
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);

  // ── Açougue do Mercado Nunes (/mercadonunes/acougue) ──────────────────────────────
  // Login PRÓPRIO dessa ferramenta (e-mail + senha só dela) — nada a ver com `profiles`, que é o
  // painel interno: quem trabalha no açougue não precisa (nem deve) ter conta no TenantHub.
  await pool.query(`CREATE TABLE IF NOT EXISTS mn_acougue_usuarios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL UNIQUE,
    nome TEXT,
    senha_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  // Uma "base" = uma compra que vira vários cortes (boi desossado, boi campo, sem costela, suíno…).
  // Os cortes ficam em JSONB porque são uma lista curta editada sempre inteira pela tela.
  await pool.query(`CREATE TABLE IF NOT EXISTS mn_acougue_bases (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome TEXT NOT NULL,
    unidade TEXT NOT NULL DEFAULT 'kg',
    custo NUMERIC NOT NULL DEFAULT 0,
    peso_peca NUMERIC,
    margem NUMERIC NOT NULL DEFAULT 0,
    arredondamento TEXT NOT NULL DEFAULT 'nenhum',
    cortes JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  // Cada "aplicar" guarda a tabela inteira como ficou — dá pra olhar o que era o preço mês passado.
  await pool.query(`CREATE TABLE IF NOT EXISTS mn_acougue_historico (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    base_id UUID REFERENCES mn_acougue_bases(id) ON DELETE CASCADE,
    base_nome TEXT NOT NULL,
    custo_kg NUMERIC NOT NULL,
    margem NUMERIC NOT NULL,
    usuario TEXT,
    cortes JSONB NOT NULL DEFAULT '[]',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  // ── Tabloide do Mercado Nunes (/mercadonunes/tabloide) ─────────────────────────────
  // Catálogo de produtos com foto: cada produto ganha foto uma vez e é reaproveitado em todo
  // tabloide. A foto fica no banco (BYTEA, WebP recortado ~30 KB) — nada de volume de disco pra
  // sumir em deploy. `original` guarda a foto como chegou, pra dar pra refazer o recorte.
  await pool.query(`CREATE TABLE IF NOT EXISTS mn_produtos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome TEXT NOT NULL,
    detalhe TEXT NOT NULL DEFAULT '',
    marca TEXT NOT NULL DEFAULT '',
    ean TEXT UNIQUE,
    busca TEXT NOT NULL DEFAULT '',
    foto BYTEA,
    foto_original BYTEA,
    fundo_removido BOOLEAN NOT NULL DEFAULT false,
    foto_versao INT NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS mn_produtos_busca_idx ON mn_produtos (busca)`);
  // Tabloides montados (histórico): o conteúdo inteiro em JSONB (lista, modelo, formato…), pra
  // duplicar o da semana passada e só trocar os preços.
  await pool.query(`CREATE TABLE IF NOT EXISTS mn_tabloides (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    titulo TEXT NOT NULL DEFAULT '',
    dados JSONB NOT NULL DEFAULT '{}',
    criado_por TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  // Tabloides criados pela importação do PDF de promoções ficam numa pasta (nome da importação), separados dos outros.
  await pool.query(`ALTER TABLE mn_tabloides ADD COLUMN IF NOT EXISTS pasta TEXT NOT NULL DEFAULT ''`);
  // Linha única: dados fixos do rodapé e qual cliente do painel NX é o Mercado Nunes (pra publicar
  // no Instagram dele pelo Social media). gc_cliente_id vazio = acha sozinho pelo nome.
  await pool.query(`CREATE TABLE IF NOT EXISTS mn_tabloide_config (
    id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
    endereco TEXT NOT NULL DEFAULT '',
    whatsapp TEXT NOT NULL DEFAULT '',
    aviso TEXT NOT NULL DEFAULT 'Ofertas válidas enquanto durarem os estoques. Imagens meramente ilustrativas.',
    gc_cliente_id UUID,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`INSERT INTO mn_tabloide_config (id) VALUES (true) ON CONFLICT DO NOTHING`);
  // Segunda loja no rodapé. Na primeira vez que a coluna é criada, já grava as duas lojas do Nunes.
  const temLoja2 = await pool.query(
    `SELECT 1 FROM information_schema.columns WHERE table_name = 'mn_tabloide_config' AND column_name = 'endereco2'`,
  );
  if (!temLoja2.rowCount) {
    await pool.query(`ALTER TABLE mn_tabloide_config
      ADD COLUMN IF NOT EXISTS endereco2 TEXT NOT NULL DEFAULT '',
      ADD COLUMN IF NOT EXISTS whatsapp2 TEXT NOT NULL DEFAULT ''`);
    await pool.query(`UPDATE mn_tabloide_config SET
      endereco = 'R. Miguel Inácio Faraco, 373 - Vila Moema, Tubarão - SC', whatsapp = '(48) 3660-0425',
      endereco2 = 'Av. Pedro Zapelini, 1870 - Centro, Tubarão - SC', whatsapp2 = '(48) 3622-2168',
      updated_at = NOW() WHERE id = true`);
  }
  // Layouts (templates) do tabloide: o conteúdo inteiro salvo com um nome, pra começar o próximo dele.
  // Fotos de fundo que o mercado subiu, pra reusar em outros tabloides.
  await pool.query(`CREATE TABLE IF NOT EXISTS mn_tabloide_fundos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    imagem TEXT NOT NULL,
    miniatura TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`ALTER TABLE mn_tabloide_fundos ADD COLUMN IF NOT EXISTS nome TEXT NOT NULL DEFAULT ''`);
  // Músicas de fundo dos vídeos do tabloide, enviadas pelo mercado (mp3).
  await pool.query(`CREATE TABLE IF NOT EXISTS mn_videos_musicas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome TEXT NOT NULL DEFAULT '',
    audio BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  // Mascotes do Nunes (PNG sem fundo que o mercado sobe), pra pôr na plaquinha e no tabloide.
  await pool.query(`CREATE TABLE IF NOT EXISTS mn_mascotes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome TEXT NOT NULL DEFAULT '',
    imagem BYTEA NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS mn_tabloide_layouts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome TEXT NOT NULL UNIQUE,
    dados JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  // ── Enge Services (/engeenvio) — avisos de garantia por e-mail ─────────────────────
  // Mesma ideia do açougue: login PRÓPRIO, separado de `profiles`. A Enge cadastra os
  // empreendimentos que administra, as garantias de cada um e agenda em que dia cada aviso sai
  // pro síndico. O e-mail é o aviso que vale juridicamente, então cada envio fica registrado
  // (quando saiu, pra quem, o texto exato) e o síndico pode confirmar "estou ciente" por um link.
  await pool.query(`CREATE TABLE IF NOT EXISTS ee_usuarios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    email TEXT NOT NULL UNIQUE,
    nome TEXT,
    senha_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  // Linha única: SMTP da Enge (os avisos saem do e-mail dela), modelo do e-mail e o endereço
  // do painel (pro link "estou ciente" — o job não tem requisição de onde tirar a origem).
  await pool.query(`CREATE TABLE IF NOT EXISTS ee_config (
    id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
    smtp JSONB,
    copia_oculta TEXT,
    assunto TEXT,
    corpo TEXT,
    app_url TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`INSERT INTO ee_config (id) VALUES (true) ON CONFLICT DO NOTHING`);
  await pool.query(`CREATE TABLE IF NOT EXISTS ee_empreendimentos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome TEXT NOT NULL,
    cidade TEXT,
    entrega DATE,
    sindico TEXT,
    emails TEXT,
    telefone TEXT,
    construtora TEXT,
    observacoes TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS ee_garantias (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    empreendimento_id UUID NOT NULL REFERENCES ee_empreendimentos(id) ON DELETE CASCADE,
    item TEXT NOT NULL,
    prazo TEXT,
    vencimento DATE NOT NULL,
    chamado_em DATE,
    chamado_protocolo TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS ee_garantias_emp_idx ON ee_garantias (empreendimento_id)`);
  // Cada aviso agendado. `enviar_em` é escolhido na tela (dia + hora). Depois de enviado, assunto,
  // corpo e destinatários ficam gravados como saíram — é o comprovante, não muda se o modelo mudar.
  await pool.query(`CREATE TABLE IF NOT EXISTS ee_envios (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    garantia_id UUID NOT NULL REFERENCES ee_garantias(id) ON DELETE CASCADE,
    enviar_em TIMESTAMPTZ NOT NULL,
    status TEXT NOT NULL DEFAULT 'agendado' CHECK (status IN ('agendado','enviado','erro','cancelado')),
    destinatarios TEXT,
    assunto TEXT,
    corpo TEXT,
    enviado_em TIMESTAMPTZ,
    erro TEXT,
    token TEXT NOT NULL UNIQUE, -- gerado no código (crypto.randomBytes), vai no link "estou ciente"
    ciente_em TIMESTAMPTZ,
    ciente_nome TEXT,
    ciente_ip TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS ee_envios_garantia_idx ON ee_envios (garantia_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS ee_envios_fila_idx ON ee_envios (enviar_em) WHERE status = 'agendado'`);
  // WhatsApp pela NX (Z-PRO) como reforço do e-mail. Conexão (apiId/token/baseUrl + texto livre ou
  // template aprovado) na config; cada aviso escolhe os canais e guarda o resultado de cada um
  // separado — o e-mail pode sair e o WhatsApp falhar (ou o contrário), e o reenvio só refaz o que faltou.
  await pool.query(`ALTER TABLE ee_config ADD COLUMN IF NOT EXISTS nx JSONB`);
  await pool.query(`ALTER TABLE ee_config ADD COLUMN IF NOT EXISTS whatsapp_texto TEXT`);
  await pool.query(`ALTER TABLE ee_envios ADD COLUMN IF NOT EXISTS canal_email BOOLEAN NOT NULL DEFAULT true`);
  await pool.query(`ALTER TABLE ee_envios ADD COLUMN IF NOT EXISTS canal_whatsapp BOOLEAN NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE ee_envios ADD COLUMN IF NOT EXISTS whatsapp_para TEXT`);
  await pool.query(`ALTER TABLE ee_envios ADD COLUMN IF NOT EXISTS whatsapp_texto TEXT`);
  await pool.query(`ALTER TABLE ee_envios ADD COLUMN IF NOT EXISTS whatsapp_enviado_em TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE ee_envios ADD COLUMN IF NOT EXISTS whatsapp_erro TEXT`);
  // Modelos de mensagem (um texto de e-mail + um de WhatsApp cada) e réguas de envio (sequência de
  // etapas: quando, qual modelo, por quais canais, se repete). A régua só GERA os avisos ao montar
  // o empreendimento — mudar a régua depois não mexe nos avisos já agendados. Os modelos padrão
  // são semeados pela rota na primeira vez (ver garantirPadroes em routes/engeEnvio.ts).
  await pool.query(`CREATE TABLE IF NOT EXISTS ee_modelos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome TEXT NOT NULL,
    assunto TEXT NOT NULL DEFAULT '',
    corpo TEXT NOT NULL DEFAULT '',
    whatsapp_texto TEXT NOT NULL DEFAULT '',
    whatsapp_template TEXT,
    whatsapp_idioma TEXT,
    whatsapp_parametros JSONB NOT NULL DEFAULT '[]',
    padrao BOOLEAN NOT NULL DEFAULT false,
    ordem INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS ee_reguas (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    nome TEXT NOT NULL,
    etapas JSONB NOT NULL DEFAULT '[]',
    padrao BOOLEAN NOT NULL DEFAULT false,
    ordem INTEGER NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  // Semente dos padrões só uma vez: sem isso, apagar todos os modelos/réguas fazia eles voltarem.
  await pool.query(`ALTER TABLE ee_config ADD COLUMN IF NOT EXISTS padroes_criados BOOLEAN NOT NULL DEFAULT false`);
  // Aviso sem modelo (ou cujo modelo foi apagado) usa o modelo padrão.
  await pool.query(`ALTER TABLE ee_envios ADD COLUMN IF NOT EXISTS modelo_id UUID REFERENCES ee_modelos(id) ON DELETE SET NULL`);

  // ── Pulso de satisfação + Risco de Churn ───────────────────────────────────────────
  // "Pulso": pergunta curta (sim/não) mandada de fora pelo WhatsApp de tempos em tempos — o n8n é
  // quem manda de fato (ver server/src/routes/pulses.ts); aqui só decidimos quem recebe e
  // registramos a resposta. Alimenta o painel de Risco de Churn junto com payment_status (Asaas),
  // canais (NX Monitor) e tickets.
  await pool.query(`CREATE TABLE IF NOT EXISTS client_pulses (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    phone TEXT,
    question TEXT NOT NULL,
    sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    status TEXT NOT NULL DEFAULT 'aguardando' CHECK (status IN ('aguardando','respondido','sem_resposta')),
    response TEXT CHECK (response IS NULL OR response IN ('sim','nao')),
    responded_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS client_pulses_client_idx ON client_pulses(client_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS client_pulses_status_idx ON client_pulses(status)`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_client_pulses ON client_pulses;
      CREATE TRIGGER notify_client_pulses AFTER INSERT OR UPDATE OR DELETE ON client_pulses
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);

  // Recorrai: segunda fonte de payment_status (além do Asaas), só pra quem não é cobrado por lá —
  // ver server/src/jobs/recorraiSync.ts. Reaproveita o enum payment_status (pending/paid/overdue) já
  // usado pelo Asaas, num campo espelho separado, pro Risco de Churn considerar os dois sem duplicar
  // a coluna principal (que continua sendo só do Asaas).
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS recorrai_customer_id TEXT`);
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS recorrai_payment_status payment_status`);
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS recorrai_synced_at TIMESTAMPTZ`);

  // Registro manual de risco de churn (painel Risco de Churn) — alguém do time marca "isso é risco"
  // mesmo sem nenhum sinal automático (pulso/pagamento/canal/ticket) ter acendido. resolved_at NULL
  // = flag ativa; só uma ativa por cliente por vez (a rota resolve a anterior antes de criar outra).
  await pool.query(`CREATE TABLE IF NOT EXISTS client_churn_flags (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    client_id UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
    severity TEXT NOT NULL DEFAULT 'atencao' CHECK (severity IN ('atencao','alto','critico')),
    reason TEXT NOT NULL DEFAULT '',
    created_by TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    resolved_at TIMESTAMPTZ,
    resolved_by TEXT
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS client_churn_flags_client_idx ON client_churn_flags(client_id)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS client_churn_flags_active_idx ON client_churn_flags(client_id) WHERE resolved_at IS NULL`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_client_churn_flags ON client_churn_flags;
      CREATE TRIGGER notify_client_churn_flags AFTER INSERT OR UPDATE OR DELETE ON client_churn_flags
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);

  // Preview da última Atualização de cada lead, pra mostrar no card do Kanban sem precisar
  // buscar lead_notes por linha ao montar o quadro — ver sincronizarContagemNotas em leadBoards.ts.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS last_note_preview TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS last_note_at TIMESTAMPTZ`);

  // Agenda (Google Calendar): id do evento criado/atualizado automaticamente quando a reunião é
  // agendada por aqui — guardado pra reagendar (PATCH) em vez de duplicar, e pra cancelar (DELETE)
  // se a data for limpa. Ver server/src/lib/calendarSync.ts.
  await pool.query(`ALTER TABLE reminders ADD COLUMN IF NOT EXISTS calendar_event_id TEXT`);
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS delivery_calendar_event_id TEXT`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS calendar_event_id TEXT`);

  // Menu "Demandas": mesma estrutura de lead_pages/lead_boards do Comercial, só num menu lateral
  // separado — section discrimina qual dos dois mostra a aba (ver leadPages.ts/Sidebar.tsx).
  await pool.query(`ALTER TABLE lead_pages ADD COLUMN IF NOT EXISTS section TEXT NOT NULL DEFAULT 'comercial'`);
  // Pessoa dona da aba de Demandas (nome||email, o mesmo valor de `responsavel` dos eventos da
  // agenda) — o cabeçalho mostra os compromissos dela e a IA organiza as demandas em cima deles.
  await pool.query(`ALTER TABLE lead_pages ADD COLUMN IF NOT EXISTS responsavel TEXT NOT NULL DEFAULT ''`);
  // Último plano da IA (Organizar demandas) de cada aba — gerado todo dia às 08h ou à mão.
  await pool.query(`CREATE TABLE IF NOT EXISTS lead_page_plans (
  page_id TEXT PRIMARY KEY REFERENCES lead_pages(id) ON DELETE CASCADE,
  dia DATE NOT NULL,
  origem TEXT NOT NULL DEFAULT 'auto',
  plano JSONB NOT NULL,
  gerado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
)`);

  // Resultado da reunião (popup obrigatório depois do horário do Agendamento — ver routes/reunioes.ts). Uma linha por
  // reunião: a lead ORIGINAL (a cópia do closer/da IA conta como a mesma) + o horário que estava marcado. Remarcar
  // muda o horário, então o novo vira outra reunião e é cobrado de novo. Base da taxa de comparecimento.
  await pool.query(`CREATE TABLE IF NOT EXISTS reuniao_resultados (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lead_row_id UUID NOT NULL REFERENCES lead_rows(id) ON DELETE CASCADE,
    card_id UUID REFERENCES lead_rows(id) ON DELETE SET NULL,
    agendamento TEXT NOT NULL,
    resultado TEXT NOT NULL CHECK (resultado IN ('compareceu', 'nao_compareceu', 'remarcada')),
    proxima_etapa TEXT,
    motivo TEXT,
    resumo TEXT NOT NULL DEFAULT '',
    agendamento_novo TEXT,
    user_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
    user_name TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (lead_row_id, agendamento)
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS reuniao_resultados_created_idx ON reuniao_resultados(created_at)`);
  // "Estou em reunião" no popup de resultado (pedido de 13/11): adia aquela reunião por 1h, UMA vez só por reunião
  // (lead original + horário). A chave primária é o que garante a vez única.
  await pool.query(`CREATE TABLE IF NOT EXISTS reuniao_adiamentos (
    familia UUID NOT NULL,
    agendamento TEXT NOT NULL,
    user_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
    user_name TEXT NOT NULL DEFAULT '',
    adiado_ate TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (familia, agendamento)
  )`);
  // Origem: os códigos antigos da automação (lp_teste, bio_instagram, anuncio_meta, formulario_*, …) viram as opções
  // da ficha (meta, bio, site, indicacao, outros), pela mesma tabela que a API usa agora (CONVERSAO_ORIGEM).
  // Idempotente: o que já está no formato novo não muda.
  {
    const antigos = Object.entries(CONVERSAO_ORIGEM).filter(([codigo, novo]) => codigo !== novo);
    const r = await pool.query(
      `UPDATE lead_rows lr SET origem = m.novo
       FROM unnest($1::text[], $2::text[]) AS m(codigo, novo)
       WHERE lower(trim(lr.origem)) = m.codigo AND lr.origem <> m.novo`,
      [antigos.map(([c]) => c), antigos.map(([, n]) => n)]
    );
    if (r.rowCount) console.log(`[db] origem: ${r.rowCount} card(s) convertidos dos códigos antigos pras opções da ficha`);
  }
  // Aviso pro n8n (N8N_WEBHOOK_REUNIAO): quando chegou, quantas tentativas e o último erro. NULL em webhook_enviado_em =
  // ainda não chegou e o job de reenvio tenta de novo (jobs/reuniaoWebhook.ts).
  await pool.query(`ALTER TABLE reuniao_resultados ADD COLUMN IF NOT EXISTS webhook_enviado_em TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE reuniao_resultados ADD COLUMN IF NOT EXISTS webhook_tentativas INT NOT NULL DEFAULT 0`);
  await pool.query(`ALTER TABLE reuniao_resultados ADD COLUMN IF NOT EXISTS webhook_erro TEXT`);

  // Avisos da Luiza pro CRM ARTHUR (toast na tela + push no celular, ver routes/leadAvisos.ts e jobs/leadAvisosPush.ts):
  // card novo no CRM IA LUIZA, card que vai pra "Qualificado" e card que vai pra "Reunião agendada". O gatilho fica no
  // banco, então vale pra tudo que mexe no card (API do n8n, tela, espelho). Cópias de outros CRMs não avisam.
  // Cada pessoa marca o seu "lido" (lead_avisos_lidos).
  await pool.query(`CREATE TABLE IF NOT EXISTS lead_avisos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    lead_row_id UUID NOT NULL REFERENCES lead_rows(id) ON DELETE CASCADE,
    tipo TEXT NOT NULL CHECK (tipo IN ('novo', 'qualificado', 'reuniao_agendada')),
    coluna TEXT NOT NULL DEFAULT '',
    push_enviado_em TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS lead_avisos_created_idx ON lead_avisos(created_at)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS lead_avisos_lidos (
    aviso_id UUID NOT NULL REFERENCES lead_avisos(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    lido_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (aviso_id, user_id)
  )`);
  // O X do dono do CRM ARTHUR conclui o aviso pra todo mundo (resolvido_em); o X de qualquer outro só esconde pra ele.
  await pool.query(`ALTER TABLE lead_avisos ADD COLUMN IF NOT EXISTS resolvido_em TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE lead_avisos ADD COLUMN IF NOT EXISTS resolvido_por TEXT`);
  await pool.query(`CREATE OR REPLACE FUNCTION registrar_aviso_luiza() RETURNS TRIGGER LANGUAGE plpgsql AS $$
  DECLARE
    pagina_nova TEXT; quadro_novo TEXT; pagina_antiga TEXT; tipo_aviso TEXT;
  BEGIN
    IF NEW.deleted_at IS NOT NULL OR NEW.copia_ia_origem_id IS NOT NULL OR NEW.espelho_origem_id IS NOT NULL THEN
      RETURN NEW;
    END IF;
    SELECT page, name INTO pagina_nova, quadro_novo FROM lead_boards WHERE id = NEW.board_id;
    IF pagina_nova IS DISTINCT FROM 'crm-ia-luiza' THEN RETURN NEW; END IF;
    IF TG_OP = 'INSERT' THEN
      tipo_aviso := 'novo';
    ELSE
      IF NEW.board_id IS NOT DISTINCT FROM OLD.board_id THEN RETURN NEW; END IF;
      SELECT page INTO pagina_antiga FROM lead_boards WHERE id = OLD.board_id;
      IF lower(quadro_novo) LIKE '%agendada%' THEN tipo_aviso := 'reuniao_agendada';
      -- "Desqualificado" também tem "qualificad": só o que COMEÇA com "qualificad".
      ELSIF lower(quadro_novo) LIKE 'qualificad%' THEN tipo_aviso := 'qualificado';
      ELSIF pagina_antiga IS DISTINCT FROM 'crm-ia-luiza' THEN tipo_aviso := 'novo';
      ELSE RETURN NEW;
      END IF;
    END IF;
    INSERT INTO lead_avisos (lead_row_id, tipo, coluna) VALUES (NEW.id, tipo_aviso, COALESCE(quadro_novo, ''));
    RETURN NEW;
  END $$`);
  await pool.query(`DROP TRIGGER IF EXISTS lead_rows_aviso_luiza ON lead_rows`);
  await pool.query(`CREATE TRIGGER lead_rows_aviso_luiza AFTER INSERT OR UPDATE OF board_id ON lead_rows
    FOR EACH ROW EXECUTE FUNCTION registrar_aviso_luiza()`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_lead_avisos ON lead_avisos;
      CREATE TRIGGER notify_lead_avisos AFTER INSERT OR UPDATE OF resolvido_em ON lead_avisos FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);

  // Notificações do comercial (sininho + popup), por pessoa — ver lib/notificacoes.ts e routes/notificacoes.ts. Cada
  // destinatário tem o seu lida/não lida (lida_em) e o seu "fechou o popup" (popup_fechado_em, que NÃO marca como lida).
  await pool.query(`CREATE TABLE IF NOT EXISTS notificacoes (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tipo TEXT NOT NULL,
    titulo TEXT NOT NULL DEFAULT '',
    mensagem TEXT NOT NULL DEFAULT '',
    nome TEXT NOT NULL DEFAULT '',
    telefone TEXT NOT NULL DEFAULT '',
    ticket_nx TEXT NOT NULL DEFAULT '',
    card_id UUID REFERENCES lead_rows(id) ON DELETE SET NULL,
    quadro TEXT NOT NULL DEFAULT '',
    ultima_mensagem_lead TEXT NOT NULL DEFAULT '',
    resposta_luiza TEXT NOT NULL DEFAULT '',
    reuniao_em TIMESTAMPTZ,
    link_reuniao TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS notificacoes_card_idx ON notificacoes(card_id, tipo, created_at)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS notificacao_destinatarios (
    notificacao_id UUID NOT NULL REFERENCES notificacoes(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    lida_em TIMESTAMPTZ,
    popup_fechado_em TIMESTAMPTZ,
    PRIMARY KEY (notificacao_id, user_id)
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS notificacao_destinatarios_user_idx ON notificacao_destinatarios(user_id, lida_em)`);
  await pool.query(`DO $$ BEGIN
    IF EXISTS (SELECT 1 FROM pg_proc WHERE proname = 'notify_db_change') THEN
      DROP TRIGGER IF EXISTS notify_notificacao_destinatarios ON notificacao_destinatarios;
      CREATE TRIGGER notify_notificacao_destinatarios AFTER INSERT OR UPDATE ON notificacao_destinatarios
        FOR EACH ROW EXECUTE FUNCTION notify_db_change();
    END IF;
  END $$`);

  // Cópias do CRM do closer que nasceram incompletas (sem origem, sem o anúncio do Meta, sem nicho/motivo/agendado
  // por/ticket): completa SÓ o que está vazio na cópia com o que tem na original — nada preenchido nela é trocado.
  {
    const r = await pool.query(`UPDATE lead_rows c SET
        origem = CASE WHEN c.origem = '' THEN COALESCE(NULLIF(o.origem, ''), CASE WHEN o.meta_lead_id IS NOT NULL
          OR o.meta_campaign_id IS NOT NULL OR o.meta_ad_id IS NOT NULL THEN 'meta' ELSE '' END) ELSE c.origem END,
        nicho = CASE WHEN c.nicho = '' THEN o.nicho ELSE c.nicho END,
        motivo_desqualificacao = CASE WHEN c.motivo_desqualificacao = '' THEN o.motivo_desqualificacao ELSE c.motivo_desqualificacao END,
        agendado_por = CASE WHEN c.agendado_por = '' THEN o.agendado_por ELSE c.agendado_por END,
        ticket_nx = CASE WHEN c.ticket_nx = '' THEN o.ticket_nx ELSE c.ticket_nx END,
        origem_campanha = CASE WHEN c.origem_campanha = '' THEN o.origem_campanha ELSE c.origem_campanha END,
        qualificacao = CASE WHEN c.qualificacao = '{}'::jsonb THEN o.qualificacao ELSE c.qualificacao END,
        lead_raw = COALESCE(c.lead_raw, o.lead_raw),
        meta_campaign_id = COALESCE(c.meta_campaign_id, o.meta_campaign_id),
        meta_adset_id = COALESCE(c.meta_adset_id, o.meta_adset_id),
        meta_ad_id = COALESCE(c.meta_ad_id, o.meta_ad_id)
      FROM lead_rows o
      WHERE c.espelho_origem_id = o.id AND (
        (c.origem = '' AND (o.origem <> '' OR o.meta_lead_id IS NOT NULL OR o.meta_campaign_id IS NOT NULL OR o.meta_ad_id IS NOT NULL))
        OR (c.nicho = '' AND o.nicho <> '') OR (c.motivo_desqualificacao = '' AND o.motivo_desqualificacao <> '')
        OR (c.agendado_por = '' AND o.agendado_por <> '') OR (c.ticket_nx = '' AND o.ticket_nx <> '')
        OR (c.meta_campaign_id IS NULL AND o.meta_campaign_id IS NOT NULL) OR (c.meta_ad_id IS NULL AND o.meta_ad_id IS NOT NULL)
        OR (c.lead_raw IS NULL AND o.lead_raw IS NOT NULL))`);
    if (r.rowCount) console.log(`[db] espelho do closer: ${r.rowCount} cópia(s) completada(s) com os dados da lead original`);
  }

  // Um card por lead no CRM LUIS CLOSER: quando outra origem da mesma lead (ex.: o card do CRM ARTHUR e o do CRM IA
  // LUIZA) chega em "Reunião agendada" e o closer já tem um card aberto com o mesmo telefone, ela não ganha cópia
  // própria: entra aqui, no card que já existe (ver syncEspelhoReuniaoAgendada). espelho_origem_id continua sendo a
  // origem principal (dona das Atualizações que o closer escreve); estas são as outras.
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS espelho_origens_extras UUID[] NOT NULL DEFAULT '{}'`);
  await pool.query(`CREATE INDEX IF NOT EXISTS lead_rows_espelho_extras_idx ON lead_rows USING GIN (espelho_origens_extras)`);

  // Reunião agendada pela IA Luiza é sempre pelo WhatsApp Comercial: as que ficaram com o "Agendado por" vazio (o n8n
  // não preenche) ganham esse canal. Idempotente: o que já tem canal não muda.
  {
    const r = await pool.query(
      `UPDATE lead_rows SET agendado_por = $1
       WHERE agendado_por = '' AND sdr ~* 'luiza' AND agendamento <> '' AND deleted_at IS NULL AND venda_origem_id IS NULL`,
      [CANAL_DA_LUIZA]
    );
    if (r.rowCount) console.log(`[db] agendado por: ${r.rowCount} reunião(ões) da IA Luiza marcadas como ${CANAL_DA_LUIZA}`);
  }

  // Tarefa do Jean/João vira card no CRM dele (routes/tickets.ts, criarCardDaTarefa): o card criado fica ligado à tarefa,
  // pra não nascer de novo a cada edição.
  await pool.query(`ALTER TABLE reminders ADD COLUMN IF NOT EXISTS crm_card_id UUID REFERENCES lead_rows(id) ON DELETE SET NULL`);
  // Cliente do Pipeline do Jean/João vira card no CRM dele (jobs/clientesNoCrm.ts): o card fica ligado ao cliente.
  await pool.query(`ALTER TABLE clients ADD COLUMN IF NOT EXISTS crm_card_id UUID REFERENCES lead_rows(id) ON DELETE SET NULL`);

  // CRM do Jean e do João (abas de Demandas dentro do Pipeline): os quadros e as opções de Tipo que o suporte usa.
  // Uma vez só (traffic_report_log). Aba com um quadro só (ex.: "JEAN") tem ele renomeado pra "Demandas pendentes",
  // com os cards dentro; os outros quadros entram depois. Nada é apagado.
  {
    const { rows: reservou } = await pool.query(
      `INSERT INTO traffic_report_log (dia, kind) VALUES ('2026-11-10'::date, 'crm_suporte_quadros') ON CONFLICT DO NOTHING RETURNING dia`);
    if (reservou.length) {
      const QUADROS: [string, string][] = [
        ['Demandas pendentes', '#F59E0B'], ['Fazendo', '#3B82F6'], ['Finalizado', '#22C55E'], ['Vendas do mês', '#A855F7'],
      ];
      const TIPOS: [string, string][] = [
        ['API OFICIAL', '#16A34A'], ['API COMUM', '#2563EB'], ['IA BÁSICA', '#9333EA'], ['IA AVANÇADA', '#DB2777'],
        ['API COMUM + IA BÁSICA', '#0891B2'], ['API COMUM + IA AVANÇADA', '#7C3AED'],
        ['API OFICIAL + IA BÁSICA', '#059669'], ['API OFICIAL + IA AVANÇADA', '#C026D3'],
      ];
      const { rows: abas } = await pool.query<{ id: string }>(
        `SELECT id FROM lead_pages WHERE no_pipeline AND section = 'demandas' AND archived_at IS NULL`);
      for (const { id: page } of abas) {
        const { rows: quadros } = await pool.query<{ id: string; name: string }>(
          'SELECT id, name FROM lead_boards WHERE page = $1 ORDER BY position, created_at', [page]);
        const nomes = new Set(quadros.map((q) => q.name.trim().toLowerCase()));
        if (quadros.length === 1 && !QUADROS.some(([n]) => nomes.has(n.toLowerCase()))) {
          await pool.query('UPDATE lead_boards SET name = $2, color = $3, position = 0 WHERE id = $1', [quadros[0].id, QUADROS[0][0], QUADROS[0][1]]);
          await pool.query(`UPDATE lead_rows SET status = $2 WHERE board_id = $1`, [quadros[0].id, QUADROS[0][0]]);
          nomes.clear();
          nomes.add(QUADROS[0][0].toLowerCase());
        }
        for (const [i, [nome, cor]] of QUADROS.entries()) {
          if (!nomes.has(nome.toLowerCase())) {
            await pool.query('INSERT INTO lead_boards (name, page, position, color) VALUES ($1,$2,$3,$4)', [nome, page, i, cor]);
          }
          await pool.query(
            `INSERT INTO lead_labels (field, name, color, position, page_id) SELECT 'status', $1, $2, $3, $4
             WHERE NOT EXISTS (SELECT 1 FROM lead_labels WHERE field = 'status' AND page_id = $4 AND lower(name) = lower($1))`,
            [nome, cor, i, page]);
        }
        for (const [i, [nome, cor]] of TIPOS.entries()) {
          await pool.query(
            `INSERT INTO lead_labels (field, name, color, position, page_id) SELECT 'tipo', $1, $2, $3, $4
             WHERE NOT EXISTS (SELECT 1 FROM lead_labels WHERE field = 'tipo' AND page_id = $4 AND lower(name) = lower($1))`,
            [nome, cor, 100 + i, page]);
        }
      }
    }
  }

  // Tipo "SUPORTE COMUM" nas abas do CRM do suporte (pedido de 23/11): atendimento do dia a dia, que não conta como entrega nem gera
  // comissão (ver lib/comissaoSuporte.ts). Uma vez só: quem apagar ou renomear depois não o vê voltar. Fica no começo da lista.
  {
    const { rows: reservou } = await pool.query(
      `INSERT INTO traffic_report_log (dia, kind) VALUES ('2026-11-23'::date, 'crm_suporte_tipo_suporte_comum') ON CONFLICT DO NOTHING RETURNING dia`);
    if (reservou.length) {
      await pool.query(
        `INSERT INTO lead_labels (field, name, color, position, page_id)
         SELECT 'tipo', 'SUPORTE COMUM', '#64748B', 99, lp.id FROM lead_pages lp
         WHERE lp.no_pipeline AND lp.section = 'demandas' AND lp.archived_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM lead_labels l WHERE l.field = 'tipo' AND l.page_id = lp.id AND lower(l.name) = 'suporte comum')`);
    }
  }

  // O tipo "SUPORTE COMUM" (23/11, mais cedo) passou a se chamar só "SUPORTE": a Nova demanda agora pergunta primeiro a categoria
  // (SUPORTE, CONFIGURAÇÃO NOVA, CONFIGURAÇÃO NOVO CLIENTE) e os 8 tipos de sempre só valem pras configurações. Uma vez só.
  {
    const { rows: reservou } = await pool.query(
      `INSERT INTO traffic_report_log (dia, kind) VALUES ('2026-11-23'::date, 'crm_suporte_tipo_suporte') ON CONFLICT DO NOTHING RETURNING dia`);
    if (reservou.length) {
      // Renomeia onde o "SUPORTE COMUM" já existe (etiqueta e cards), sem duplicar se a aba já tiver "SUPORTE".
      await pool.query(
        `UPDATE lead_labels l SET name = 'SUPORTE' WHERE l.field = 'tipo' AND lower(l.name) = 'suporte comum'
           AND NOT EXISTS (SELECT 1 FROM lead_labels o WHERE o.field = 'tipo' AND o.page_id IS NOT DISTINCT FROM l.page_id AND lower(o.name) = 'suporte')`);
      await pool.query(
        `UPDATE lead_rows SET tipo = 'SUPORTE', categoria = CASE WHEN categoria = '' THEN 'SUPORTE' ELSE categoria END WHERE lower(tipo) = 'suporte comum'`);
      // Aba do suporte que ainda não tinha nenhum dos dois: ganha o "SUPORTE" no começo da lista.
      await pool.query(
        `INSERT INTO lead_labels (field, name, color, position, page_id)
         SELECT 'tipo', 'SUPORTE', '#64748B', 99, lp.id FROM lead_pages lp
         WHERE lp.no_pipeline AND lp.section = 'demandas' AND lp.archived_at IS NULL
           AND NOT EXISTS (SELECT 1 FROM lead_labels l WHERE l.field = 'tipo' AND l.page_id = lp.id AND lower(l.name) IN ('suporte', 'suporte comum'))`);
    }
  }

  // A aba CRM TUBARAO (id crm-outbound, criada em 11/11 e renomeada em 13/11) NÃO é mais criada aqui: ela vai ser
  // juntada dentro do CRM LUIS ATUALIZADO, e o lead de Tubarão passa a ser a marca `tubarao` no card. O bootstrap que
  // criava a aba saiu de propósito — se ele ficasse, a aba voltaria no deploy seguinte ao arquivamento dela. Enquanto a
  // junção não for executada, a aba continua existindo no banco e funcionando como sempre.

  // Rogerio Paim (pedido de 11/11): estava em Follow-up Propostas desde antes da régua do n8n, então a régua nunca pegou
  // ele, e a caixinha "mandar pro Follow-up" do popup não mexe em quem já está lá. Uma vez só: o card principal (o que a
  // régua lê; cópia do closer/IA fica de fora) fica como se tivesse acabado de entrar no Follow-up, com a régua zerada —
  // o n8n recomeça do D1 no dia útil seguinte. Só esse card; nada muda pros outros.
  {
    const { rows: reservou } = await pool.query(
      `INSERT INTO traffic_report_log (dia, kind) VALUES ('2026-11-11'::date, 'rogerio_paim_follow') ON CONFLICT DO NOTHING RETURNING dia`);
    if (reservou.length) {
      const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
      const { rows: achados } = await pool.query<{ raiz: string }>(
        `SELECT DISTINCT COALESCE(espelho_origem_id, copia_ia_origem_id, id) AS raiz FROM lead_rows
         WHERE deleted_at IS NULL AND venda_origem_id IS NULL
           AND translate(lower(concat_ws(' ', nome, empresa)), 'áàâãéêíóôõúç', 'aaaaeeiooouc') LIKE '%rogerio%paim%'`);
      if (achados.length !== 1) {
        console.warn(`[rogerio-paim] ${achados.length} lead(s) com esse nome — nada alterado`);
      } else {
        const raiz = achados[0].raiz;
        const { rows: [card] } = await pool.query<{ board_id: string; page: string; quadro: string; optout: boolean }>(
          `SELECT r.board_id, lb.page, lb.name AS quadro, r.optout FROM lead_rows r JOIN lead_boards lb ON lb.id = r.board_id
           WHERE r.id = $1 AND r.deleted_at IS NULL`, [raiz]);
        if (!card) {
          console.warn('[rogerio-paim] card principal não encontrado (excluído?) — nada alterado');
        } else {
          let quadro = card.quadro;
          if (!semAcento(card.quadro).startsWith('follow')) {
            // O principal não está no Follow-up (só a cópia do closer estava): vai pro Follow-up da aba dele.
            const { rows: quadros } = await pool.query<{ id: string; name: string }>(
              'SELECT id, name FROM lead_boards WHERE page = $1 ORDER BY position', [card.page]);
            const follow = quadros.find((q) => semAcento(q.name).startsWith('follow'));
            if (follow) {
              const { rows: etiquetas } = await pool.query<{ name: string }>(
                `SELECT name FROM lead_labels WHERE field = 'status' AND page_id = $1`, [card.page]);
              const status = etiquetas.find((l) => semAcento(l.name) === semAcento(follow.name))?.name;
              await pool.query(
                `UPDATE lead_rows SET board_id = $2, status = COALESCE($3, status) WHERE id = $1`, [raiz, follow.id, status ?? null]);
              quadro = follow.name;
            }
          }
          if (!semAcento(quadro).startsWith('follow')) {
            console.warn(`[rogerio-paim] aba do card principal não tem quadro de Follow-up (está em "${card.quadro}") — nada alterado`);
          } else {
            await pool.query(
              `UPDATE lead_rows SET entrou_coluna_em = NOW(), regua = '', regua_etapa = '', regua_status = '',
                 regua_ultimo_envio_em = NULL, followup = '' WHERE id = $1`, [raiz]);
            await pool.query(
              `INSERT INTO lead_notes (lead_row_id, author_id, author_name, content, attachments) VALUES ($1, NULL, 'Sistema', $2, '[]')`,
              [raiz, '<p>Cadência de follow-up de proposta reiniciada: a régua automática recomeça do D1 no próximo dia útil.</p>']);
            console.log(`[rogerio-paim] cadência reiniciada no card ${raiz} ("${quadro}")${card.optout ? ' — ATENÇÃO: card com opt-out, a régua não envia' : ''}`);
          }
        }
      }
    }
  }

  // "Agendou ✅" no grupo LEADS (jobs/avisoAgendamento.ts): um aviso por lead e horário. Na primeira subida, as
  // reuniões que já estão agendadas entram como avisadas, pra mexer nelas depois não mandar aviso de agendamento velho —
  // menos as marcadas desde AVISO_DESDE, que saem uma vez logo depois da subida (avisarAgendamentosDaEstreia).
  {
    const { rows: [{ existia }] } = await pool.query<{ existia: boolean }>(
      `SELECT to_regclass('agendamento_avisos') IS NOT NULL AS existia`);
    await pool.query(`CREATE TABLE IF NOT EXISTS agendamento_avisos (
      chave TEXT NOT NULL,
      agendamento TEXT NOT NULL,
      enviado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      PRIMARY KEY (chave, agendamento)
    )`);
    // O resumo das 19h conta pelos avisos que saíram no dia (o mesmo "Agendou ✅" que o grupo vê): guarda a lead e
    // quem agendou no envio. Os avisos antigos acham a lead pela chave (telefone ou id).
    await pool.query(`ALTER TABLE agendamento_avisos ADD COLUMN IF NOT EXISTS lead_row_id UUID`);
    await pool.query(`ALTER TABLE agendamento_avisos ADD COLUMN IF NOT EXISTS quem TEXT`);
    if (!existia) {
      const { rows } = await pool.query<{
        id: string; telefone: string; espelho_origem_id: string | null; copia_ia_origem_id: string | null; agendamento: string;
      }>(
        `SELECT r.id, r.telefone, r.espelho_origem_id, r.copia_ia_origem_id, r.agendamento
         FROM lead_rows r JOIN lead_boards lb ON lb.id = r.board_id
         WHERE r.deleted_at IS NULL AND NOT lb.is_vendas AND ${SQL_EM_REUNIAO_AGENDADA}`);
      const { rows: estreia } = await pool.query<{
        id: string; telefone: string; espelho_origem_id: string | null; copia_ia_origem_id: string | null;
      }>(SQL_AGENDADAS_DESDE, [AVISO_DESDE]);
      const vaoSair = new Set(estreia.map(chaveDoAviso));
      const velhas = rows.filter((r) => !vaoSair.has(chaveDoAviso(r)));
      await pool.query(
        `INSERT INTO agendamento_avisos (chave, agendamento)
         SELECT * FROM unnest($1::text[], $2::text[]) ON CONFLICT DO NOTHING`,
        [velhas.map(chaveDoAviso), velhas.map((r) => (r.agendamento ?? '').slice(0, 16))]
      );
    }
  }

  // Suspensão de usuário: suspenso não entra nem recebe aviso, e nada do que referencia ele é apagado. "Remover" na
  // Equipe também só marca (removed_at): a linha fica, com lembretes e tarefas.
  await pool.query(`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS suspended_at TIMESTAMPTZ`);
  await pool.query(`ALTER TABLE profiles ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ`);
  // Consolidação dos CRMs: a execução grava a linha; a partir daí o closer passa a ser o CRM unificado
  // (ver lib/crmConsolidado.ts). Vazia = tudo como antes.
  await pool.query(`CREATE TABLE IF NOT EXISTS crm_consolidacao (
    id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
    executada_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    por TEXT NOT NULL DEFAULT ''
  )`);
  // O resultado da execução (contagens, conferência, nomes das tabelas de backup), pra tela mostrar depois.
  await pool.query(`ALTER TABLE crm_consolidacao ADD COLUMN IF NOT EXISTS resultado JSONB`);

  // Rotina do dia (checklist do botão "Rotina" no CRM do SDR e do closer, ver routes/rotina.ts e lib/rotina.ts). A
  // rotina é da aba (crm-arthur, crm-luis-closer): quem marca é o dono da aba, pelo nome (a mesma regra do sininho).
  // Bloco removido fica com removido_em, pra não perder as marcações antigas. Uma marcação por bloco por dia; só
  // "feito" conta (parcial/nao_deu ficaram da primeira versão).
  await pool.query(`CREATE TABLE IF NOT EXISTS rotina_blocos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    pagina TEXT NOT NULL,
    inicio TEXT NOT NULL,
    fim TEXT NOT NULL,
    titulo TEXT NOT NULL,
    itens TEXT[] NOT NULL DEFAULT '{}',
    tipo TEXT NOT NULL DEFAULT 'tarefa' CHECK (tipo IN ('tarefa', 'ligacao', 'reuniao', 'crm')),
    removido_em TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS rotina_blocos_pagina_idx ON rotina_blocos(pagina, inicio)`);
  await pool.query(`CREATE TABLE IF NOT EXISTS rotina_marcacoes (
    bloco_id UUID NOT NULL REFERENCES rotina_blocos(id) ON DELETE CASCADE,
    data DATE NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('feito', 'parcial', 'nao_deu')),
    motivo TEXT NOT NULL DEFAULT '',
    user_id UUID REFERENCES profiles(id) ON DELETE SET NULL,
    user_name TEXT NOT NULL DEFAULT '',
    marcado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (bloco_id, data)
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS rotina_folgas (
    pagina TEXT NOT NULL,
    data DATE NOT NULL,
    criado_por TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (pagina, data)
  )`);
  // O push do início do bloco saiu (a rotina virou só o checklist do botão "Rotina"): a tabela dele vai embora.
  await pool.query(`DROP TABLE IF EXISTS rotina_avisos`);
  // A rotina de partida (a que o admin mandou): só na primeira vez de cada aba — depois quem manda é a tela de edição.
  for (const [pagina, blocos] of Object.entries(ROTINAS_INICIAIS)) {
    const r = await pool.query(
      `INSERT INTO rotina_blocos (pagina, inicio, fim, titulo, itens, tipo)
       SELECT $1, b.inicio, b.fim, b.titulo, ARRAY(SELECT jsonb_array_elements_text(b.itens)), b.tipo
       FROM jsonb_to_recordset($2::jsonb) AS b(inicio TEXT, fim TEXT, titulo TEXT, itens JSONB, tipo TEXT)
       WHERE NOT EXISTS (SELECT 1 FROM rotina_blocos WHERE pagina = $1)`,
      [pagina, JSON.stringify(blocos)]
    );
    if (r.rowCount) console.log(`[db] rotina: ${r.rowCount} bloco(s) iniciais em ${pagina}`);
  }

  // Comunicados (menu "Comunicados"): disparo por template da API Oficial pro número de cada cliente, com o
  // link das novidades do site de ajuda. Ver server/src/lib/comunicados.ts. (A tabela comunicado_posts, do
  // changelog que morava aqui, ficou sem uso quando as novidades passaram pro site de ajuda.)
  // A base de contatos é montada na hora a partir de clients (notificador de Canais + telefone da Visão
  // Geral). Aqui só fica o que não dá pra tirar de lá: o contato avulso (manual) e a marca de fora do disparo.
  await pool.query(`CREATE TABLE IF NOT EXISTS comunicado_contatos (
    numero TEXT PRIMARY KEY,
    nome TEXT NOT NULL DEFAULT '',
    manual BOOLEAN NOT NULL DEFAULT false,
    incluido BOOLEAN NOT NULL DEFAULT true,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS comunicado_disparos (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    template TEXT NOT NULL,
    parametros JSONB NOT NULL DEFAULT '{}',
    status TEXT NOT NULL DEFAULT 'enviando',
    criado_por TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    finished_at TIMESTAMPTZ
  )`);
  await pool.query(`CREATE TABLE IF NOT EXISTS comunicado_disparo_itens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    disparo_id UUID NOT NULL REFERENCES comunicado_disparos(id) ON DELETE CASCADE,
    numero TEXT NOT NULL,
    nome TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pendente',
    detalhe TEXT,
    enviado_em TIMESTAMPTZ
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS comunicado_disparo_itens_disparo_idx ON comunicado_disparo_itens(disparo_id)`);
  // Um card de lembrete por semana (a segunda-feira da semana é a chave) — o job de quarta não repete.
  await pool.query(`CREATE TABLE IF NOT EXISTS comunicado_lembretes (
    semana DATE PRIMARY KEY,
    lead_row_id UUID,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);

  // ── Monitor de Atendimento (jobs/monitorAtendimento.ts) ─────────────────────────────────────────────
  // Config em settings (prazos, horário, grupo, IA...). Uma linha por ticket do atendimento da NX que o
  // monitor já viu aberto: a situação calculada, o relógio e o que já foi avisado. Ticket que some da lista
  // de abertos/pendentes ganha closed_at (fica para o ranking).
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS atendimento_monitor JSONB`);
  // Quando saiu o último resumo de carga por atendente (no máx. 1 a cada N horas, sobrevive a reinício).
  await pool.query(`ALTER TABLE settings ADD COLUMN IF NOT EXISTS atendimento_carga_em TIMESTAMPTZ`);
  await pool.query(`CREATE TABLE IF NOT EXISTS atd_tickets (
    ticket_id BIGINT PRIMARY KEY,
    status TEXT NOT NULL,
    user_id BIGINT,
    user_name TEXT,
    queue_id BIGINT,
    queue_name TEXT,
    is_group BOOLEAN NOT NULL DEFAULT false,
    contato_nome TEXT,
    contato_numero TEXT,
    client_id UUID,
    last_message_at TIMESTAMPTZ,
    nx_created_at TIMESTAMPTZ,
    pendente_desde TIMESTAMPTZ,
    ultima_de TEXT,
    espera_desde TIMESTAMPTZ,
    ultima_atendente_at TIMESTAMPTZ,
    ultima_atendente_msg_id TEXT,
    ultimo_texto_atendente TEXT,
    ultima_cliente_at TIMESTAMPTZ,
    ultimo_texto_cliente TEXT,
    ultima_at TIMESTAMPTZ,
    cliente_encerrou BOOLEAN NOT NULL DEFAULT false,
    primeira_resposta_min INT,
    classe_ia TEXT,
    classe_ia_msg_id TEXT,
    situacao TEXT NOT NULL DEFAULT 'ok',
    situacao_desde TIMESTAMPTZ,
    decorrido_min INT NOT NULL DEFAULT 0,
    prazo_min INT NOT NULL DEFAULT 0,
    nivel INT NOT NULL DEFAULT 0,
    aberto_longo BOOLEAN NOT NULL DEFAULT false,
    alerta_chave TEXT,
    alerta_nivel INT NOT NULL DEFAULT 0,
    alerta_em TIMESTAMPTZ,
    aberto_longo_avisado BOOLEAN NOT NULL DEFAULT false,
    followup_em TIMESTAMPTZ,
    ignorado BOOLEAN NOT NULL DEFAULT false,
    erro TEXT,
    first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    synced_at TIMESTAMPTZ,
    closed_at TIMESTAMPTZ,
    closed_by TEXT,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS atd_tickets_abertos_idx ON atd_tickets(situacao) WHERE closed_at IS NULL`);
  await pool.query(`CREATE INDEX IF NOT EXISTS atd_tickets_closed_idx ON atd_tickets(closed_at)`);
  // Histórico de cada alerta/ação (para o ranking, o resumo e a auditoria do que o monitor fez).
  await pool.query(`CREATE TABLE IF NOT EXISTS atd_eventos (
    id BIGSERIAL PRIMARY KEY,
    ticket_id BIGINT NOT NULL,
    tipo TEXT NOT NULL,
    situacao TEXT,
    nivel INT,
    user_id BIGINT,
    user_name TEXT,
    detalhe TEXT,
    autor TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`);
  await pool.query(`CREATE INDEX IF NOT EXISTS atd_eventos_data_idx ON atd_eventos(created_at)`);
  await pool.query(`CREATE INDEX IF NOT EXISTS atd_eventos_ticket_idx ON atd_eventos(ticket_id)`);
  // Uma linha por dia em que o resumo saiu (não repete se o servidor reiniciar).
  await pool.query(`CREATE TABLE IF NOT EXISTS atd_resumos (
    dia DATE PRIMARY KEY,
    enviado_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    texto TEXT
  )`);

  // Quadro "Follow-up Agendado" no CRM do Luis (aba unificada crm-arthur), logo acima de "Reunião agendada": o lead que
  // pediu "me retorna tal data" fica aqui com a data no Retornar (ver src/lib/followUpAgendado.ts). Uma vez só: se
  // depois renomearem ou apagarem o quadro, o boot não recria. Sem a aba ou sem "Reunião agendada", não faz nada.
  await pool.query(`CREATE TABLE IF NOT EXISTS menu_access_migracoes (nome TEXT PRIMARY KEY, feita_em TIMESTAMPTZ NOT NULL DEFAULT NOW())`);
  if (!(await pool.query(`SELECT 1 FROM menu_access_migracoes WHERE nome = 'quadro_followup_agendado'`)).rowCount) {
    const norm = (col: string) => `regexp_replace(translate(lower(${col}), 'áàâãéêíóôõúç', 'aaaaeeiooouc'), '[^a-z0-9]', '', 'g')`;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [reuniao] } = await client.query<{ position: number }>(
        `SELECT lb.position FROM lead_boards lb JOIN lead_pages lp ON lp.id = lb.page
         WHERE lb.page = 'crm-arthur' AND lp.archived_at IS NULL AND ${norm('lb.name')} = 'reuniaoagendada'
         ORDER BY lb.position LIMIT 1`);
      if (reuniao) {
        const { rowCount: jaTem } = await client.query(
          `SELECT 1 FROM lead_boards WHERE page = 'crm-arthur' AND ${norm('name')} LIKE 'followupagendado%'`);
        if (!jaTem) {
          await client.query(`UPDATE lead_boards SET position = position + 1 WHERE page = 'crm-arthur' AND position >= $1`, [reuniao.position]);
          await client.query(`INSERT INTO lead_boards (name, color, page, position) VALUES ('Follow-up Agendado', '#0EA5E9', 'crm-arthur', $1)`, [reuniao.position]);
        }
        // A etiqueta de Status de mesmo nome (Grupo e Status são a mesma informação, ver statusDoQuadro): sem ela o card
        // entra no quadro com o Status antigo. Fica antes de "Reunião agendada" na lista de status da aba.
        const { rowCount: jaTemEtiqueta } = await client.query(
          `SELECT 1 FROM lead_labels WHERE field = 'status' AND page_id = 'crm-arthur' AND ${norm('name')} LIKE 'followupagendado%'`);
        if (!jaTemEtiqueta) {
          const { rows: [etiquetaReuniao] } = await client.query<{ position: number }>(
            `SELECT position FROM lead_labels WHERE field = 'status' AND page_id = 'crm-arthur' AND ${norm('name')} = 'reuniaoagendada'
             ORDER BY position LIMIT 1`);
          const pos = etiquetaReuniao?.position
            ?? (await client.query<{ p: number }>(`SELECT COALESCE(MAX(position) + 1, 0) AS p FROM lead_labels WHERE field = 'status' AND page_id = 'crm-arthur'`)).rows[0].p;
          if (etiquetaReuniao) {
            await client.query(`UPDATE lead_labels SET position = position + 1 WHERE field = 'status' AND page_id = 'crm-arthur' AND position >= $1`, [pos]);
          }
          await client.query(
            `INSERT INTO lead_labels (field, name, color, position, page_id) VALUES ('status', 'Follow-up Agendado', '#0EA5E9', $1, 'crm-arthur')`, [pos]);
        }
        await client.query(`INSERT INTO menu_access_migracoes (nome) VALUES ('quadro_followup_agendado') ON CONFLICT DO NOTHING`);
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      console.warn('[db] quadro Follow-up Agendado não criado:', (e as Error).message);
    } finally {
      client.release();
    }
  }

  // Quadro "Leads Frios" no CRM do Luis (crm-arthur), logo abaixo de "Primeiro contato": um Primeiro contato à parte pros
  // leads frios (entra sem pedir a origem, ver depoisDoPrimeiroContato). Uma vez só, como o de cima.
  if (!(await pool.query(`SELECT 1 FROM menu_access_migracoes WHERE nome = 'quadro_leads_frios'`)).rowCount) {
    const norm = (col: string) => `regexp_replace(translate(lower(${col}), 'áàâãéêíóôõúç', 'aaaaeeiooouc'), '[^a-z0-9]', '', 'g')`;
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: [primeiro] } = await client.query<{ position: number }>(
        `SELECT lb.position FROM lead_boards lb JOIN lead_pages lp ON lp.id = lb.page
         WHERE lb.page = 'crm-arthur' AND lp.archived_at IS NULL AND ${norm('lb.name')} LIKE 'primeirocontato%'
         ORDER BY lb.position LIMIT 1`);
      if (primeiro) {
        const { rowCount: jaTem } = await client.query(
          `SELECT 1 FROM lead_boards WHERE page = 'crm-arthur' AND ${norm('name')} ~ '^leads?frios?'`);
        if (!jaTem) {
          await client.query(`UPDATE lead_boards SET position = position + 1 WHERE page = 'crm-arthur' AND position > $1`, [primeiro.position]);
          await client.query(`INSERT INTO lead_boards (name, color, page, position) VALUES ('Leads Frios', '#64748B', 'crm-arthur', $1)`, [primeiro.position + 1]);
        }
        // Etiqueta de Status de mesmo nome (Grupo e Status andam juntos), logo depois da de "Primeiro contato".
        const { rowCount: jaTemEtiqueta } = await client.query(
          `SELECT 1 FROM lead_labels WHERE field = 'status' AND page_id = 'crm-arthur' AND ${norm('name')} ~ '^leads?frios?'`);
        if (!jaTemEtiqueta) {
          const { rows: [etiquetaPrimeiro] } = await client.query<{ position: number }>(
            `SELECT position FROM lead_labels WHERE field = 'status' AND page_id = 'crm-arthur' AND ${norm('name')} LIKE 'primeirocontato%'
             ORDER BY position LIMIT 1`);
          let pos: number;
          if (etiquetaPrimeiro) {
            pos = etiquetaPrimeiro.position + 1;
            await client.query(`UPDATE lead_labels SET position = position + 1 WHERE field = 'status' AND page_id = 'crm-arthur' AND position >= $1`, [pos]);
          } else {
            pos = (await client.query<{ p: number }>(`SELECT COALESCE(MAX(position) + 1, 0) AS p FROM lead_labels WHERE field = 'status' AND page_id = 'crm-arthur'`)).rows[0].p;
          }
          await client.query(
            `INSERT INTO lead_labels (field, name, color, position, page_id) VALUES ('status', 'Leads Frios', '#64748B', $1, 'crm-arthur')`, [pos]);
        }
        await client.query(`INSERT INTO menu_access_migracoes (nome) VALUES ('quadro_leads_frios') ON CONFLICT DO NOTHING`);
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      console.warn('[db] quadro Leads Frios não criado:', (e as Error).message);
    } finally {
      client.release();
    }
  }

  // CRM TUBARAO novo (pedido de 10/12): terceira aba da tela do CRM LUIS (ver lib/abasJuntas.ts), com os mesmos
  // quadros e etiquetas do CRM LUIS (crm-arthur) e SEM nenhum lead — igual ao "Duplicar" das abas. Roda depois do
  // Follow-up Agendado e do Leads Frios, pra cópia já nascer com eles. Só na primeira vez: se a aba já existe (mesmo
  // arquivada ou com quadros mexidos), não toca em nada. O quadro de Vendas (is_vendas) é único no sistema e fica de
  // fora; "sdr" é etiqueta global. O id não é o `crm-outbound` (o CRM TUBARAO antigo, já juntado no CRM LUIS).
  // Nada muda no CRM LUIS nem nos acessos: quem vê o CRM LUIS passa a ver a aba nova por estar na mesma tela.
  {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const { rows: luis } = await client.query<{ responsavel: string }>(`SELECT responsavel FROM lead_pages WHERE id = 'crm-arthur'`);
      if (luis.length) {
        const { rows: criou } = await client.query(
          `INSERT INTO lead_pages (id, name, position, section, responsavel)
           SELECT 'crm-tubarao-novo', 'CRM TUBARAO', COALESCE(MAX(position), -1) + 1, 'comercial', $1 FROM lead_pages
           ON CONFLICT (id) DO NOTHING RETURNING id`, [luis[0].responsavel ?? '']);
        if (criou.length) {
          const quadros = await client.query(
            `INSERT INTO lead_boards (name, color, page, position, is_contrato)
             SELECT name, color, 'crm-tubarao-novo', position, is_contrato FROM lead_boards
             WHERE page = 'crm-arthur' AND is_vendas = false ORDER BY position`);
          const etiquetas = await client.query(
            `INSERT INTO lead_labels (field, name, color, position, page_id)
             SELECT field, name, color, position, 'crm-tubarao-novo' FROM lead_labels
             WHERE page_id = 'crm-arthur' AND field != 'sdr'`);
          console.log(`[crm-tubarao-novo] aba CRM TUBARAO criada: ${quadros.rowCount} quadro(s) e ${etiquetas.rowCount} etiqueta(s) do CRM LUIS, sem leads`);
        }
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK').catch(() => {});
      console.warn('[db] CRM TUBARAO novo não criado:', (e as Error).message);
    } finally {
      client.release();
    }
  }

  console.log('[db] migrations applied');
}

export async function startRealtimeListener() {
  listenerClient = await pool.connect();
  listenerClient.on('notification', (msg) => {
    if (!msg.payload) return;
    try {
      const payload = JSON.parse(msg.payload) as {
        table: string;
        type: string;
        data: Record<string, unknown>;
      };
      handlers.forEach((h) => h(payload.table, payload.type, payload.data));
    } catch {
      // ignore malformed payloads
    }
  });
  await listenerClient.query('LISTEN db_changes');
  console.log('PostgreSQL LISTEN started on channel db_changes');
}

/**
 * Colunas que a API de integração LÊ em toda resposta (ver SELECT_CARD em routes/integracao.ts), então elas não
 * podem morar no meio do runMigrations: uma falha de outro módulo antes delas deixaria a API respondendo 500 em
 * tudo — e a Luiza pararia. Mesmo motivo que tirou o Demo Studio de lá. Roda no boot, em try próprio.
 *
 *  - tubarao: lead "de Tubarão" (DDD 48 ou Tipo começando com "tubarao") deixa de ser reconhecida por morar na aba
 *    CRM TUBARAO e passa a ser uma marca no card, pra viver no CRM LUIS ATUALIZADO junto das outras. O índice é
 *    parcial porque só os marcados interessam (60 de ~3.400).
 *  - ia_ativa/ia_status/ia_atualizado_em: o que a Luiza está fazendo com a lead AGORA, pra tela mostrar sem abrir o
 *    histórico. Quem grava é o n8n; o app só lê. Nenhuma regra de atendimento mora aqui — quando a Luiza para
 *    (atendente no ticket, lead em fila, Luis trabalhando o card) é o n8n que decide e manda `ia_ativa: false`.
 *  - crm_tubarao_juncao: a execução da junção grava a linha, e é ela que liga o atalho da API (`quadro=crm-outbound`
 *    vale como CRM LUIS ATUALIZADO + tubarao=true — ver lib/juncaoTubarao.ts). Vazia = o CRM TUBARAO continua
 *    existindo como aba e a Luiza segue lendo e gravando nele, como sempre.
 */
export async function garantirCamposDoCardDaIntegracao() {
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS tubarao BOOLEAN NOT NULL DEFAULT false`);
  await pool.query(`CREATE INDEX IF NOT EXISTS lead_rows_tubarao_idx ON lead_rows (tubarao) WHERE tubarao`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS ia_ativa BOOLEAN NOT NULL DEFAULT false`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS ia_status TEXT NOT NULL DEFAULT ''`);
  await pool.query(`ALTER TABLE lead_rows ADD COLUMN IF NOT EXISTS ia_atualizado_em TIMESTAMPTZ`);
  await pool.query(`CREATE TABLE IF NOT EXISTS crm_tubarao_juncao (
    id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
    executada_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    por TEXT NOT NULL DEFAULT '',
    resultado JSONB
  )`);
}
