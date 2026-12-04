import { api, BASE_URL } from '@/services/api'

/**
 * Módulo "Clientes NX Digital" — conversa com /api/gc/* (ver server/src/routes/gestaoClientes.ts).
 *
 * Os tipos daqui usam os nomes das colunas (snake_case) em vez de camelCase como o resto dos
 * serviços: as rotas devolvem as linhas das tabelas `gc_*` cruas, e inventar uma camada de
 * tradução pra oito entidades só pra trocar maiúsculas renderia muito código sem nada em troca.
 * Fora deste módulo nada lê esses tipos.
 *
 * Também não tem cache global nem SSE: as telas buscam ao abrir e refazem a busca depois de
 * salvar. As tabelas gc_* não têm trigger de realtime, e são poucos clientes.
 */

export type GcStatusCliente = 'ativo' | 'pausado' | 'encerrado'

/** Quem a equipe atende primeiro quando o dia não dá pra todos. */
export type GcPrioridade = 'alta' | 'media' | 'baixa'

export const PRIORIDADES: { valor: GcPrioridade; label: string; ajuda: string }[] = [
  { valor: 'alta', label: 'Alta', ajuda: 'conta grande ou momento delicado — olhar todo dia' },
  { valor: 'media', label: 'Média', ajuda: 'acompanhamento normal' },
  { valor: 'baixa', label: 'Baixa', ajuda: 'rodando sozinho, revisar de vez em quando' },
]
export type GcStatusEtapa = 'pendente' | 'em_andamento' | 'concluida'
export type GcTipoServico =
  | 'trafego_meta' | 'trafego_google' | 'central_ia' | 'site' | 'automacao' | 'outro'
export type GcTipoHistorico =
  | 'nota' | 'reuniao' | 'ligacao' | 'reclamacao' | 'ajuste' | 'evento_sistema'

/** Subtipo da reunião — só pra uso interno (métrica de atendimento), nunca aparece no portal do cliente. */
export type GcReuniaoTipo = 'alinhamento' | 'entrega' | 'ia' | 'retencao'

export const TIPOS_REUNIAO: { valor: GcReuniaoTipo; label: string }[] = [
  { valor: 'alinhamento', label: 'Alinhamento' },
  { valor: 'entrega', label: 'Entrega' },
  { valor: 'ia', label: 'IA' },
  { valor: 'retencao', label: 'Retenção' },
]

export const TIPOS_SERVICO: { valor: GcTipoServico; label: string }[] = [
  { valor: 'trafego_meta', label: 'Tráfego — Meta' },
  { valor: 'trafego_google', label: 'Tráfego — Google' },
  { valor: 'central_ia', label: 'Central de IA' },
  { valor: 'site', label: 'Site' },
  { valor: 'automacao', label: 'Automação' },
  { valor: 'outro', label: 'Outro' },
]

export const TIPOS_HISTORICO: { valor: GcTipoHistorico; label: string }[] = [
  { valor: 'nota', label: 'Nota' },
  // É este tipo que marca sozinho o item "Alinhamento mensal" da jornada e da rotina.
  { valor: 'reuniao', label: 'Reunião' },
  { valor: 'ligacao', label: 'Ligação' },
  { valor: 'reclamacao', label: 'Reclamação' },
  { valor: 'ajuste', label: 'Ajuste' },
]

export interface GcServico {
  id: string
  gc_cliente_id: string
  tipo: GcTipoServico
  descricao_plano: string
  investimento_previsto_mensal: string | null
  data_inicio: string | null
  data_renovacao: string | null
  status: 'ativo' | 'pausado' | 'cancelado'
}

export interface GcChecklistItem {
  id: string
  titulo: string
  ordem: number
  concluido: boolean
  concluido_em: string | null
  prazo: string | null
  responsavel_id?: string | null
  /** Item que se marca sozinho (relatório publicado; nota de reunião/alinhamento) — não se marca à mão. */
  automatico?: 'relatorio' | 'alinhamento' | null
}

export interface GcEtapaJornada {
  id: string
  gc_cliente_id: string
  nome: string
  ordem: number
  status: GcStatusEtapa
  responsavel_id: string | null
  responsavel_nome: string | null
  prazo: string | null
  concluida_em: string | null
  /** Concluída ANTES de o cliente entrar no módulo ("cliente já em andamento"): não tem data de conclusão. */
  concluida_antes?: boolean
  itens: GcChecklistItem[]
}

export interface GcEstrategia {
  id: string
  gc_cliente_id: string
  nome: string
  objetivo: string
  status: 'planejada' | 'em_execucao' | 'concluida' | 'pausada'
  data_inicio: string | null
  responsavel_id: string | null
  responsavel_nome: string | null
  itens: GcChecklistItem[]
}

/** Print ou arquivo colado num registro — mesmo formato dos anexos do CRM. */
export interface GcAnexo {
  id: string
  name: string
  type: string
  size: number
  /** data URL (base64). Fica no banco, como o resto dos anexos do projeto. */
  dataUrl: string
}

export interface GcDemandaColuna {
  id: string
  nome: string
  ordem: number
  concluida: boolean
}

export interface GcDemanda {
  id: string
  gc_cliente_id: string
  cliente_nome: string
  cliente_logo: string | null
  coluna_id: string
  ordem: number
  titulo: string
  descricao: string
  prioridade: 'baixa' | 'media' | 'alta'
  prazo: string | null
  responsavel_id: string | null
  responsavel_nome: string | null
  concluida_em: string | null
  created_at: string
  /** Desde quando está na coluna atual (a criação, se nunca saiu dela). */
  coluna_desde: string
}

/** Etapas da arte: pedido → em criação → revisão interna → com o cliente → aprovado → no tráfego. */
/** As 5 etapas do mês de social media de um cliente, na ordem. */
export type GcEtapaSocial = 'reuniao' | 'copy' | 'criativos' | 'aprovacao' | 'agendamento'

export const ETAPAS_SOCIAL: { valor: GcEtapaSocial; label: string; ajuda: string; auto?: string }[] = [
  { valor: 'reuniao', label: 'Reunião', ajuda: 'Agendamento de reunião — Stefane e gestor' },
  { valor: 'copy', label: 'Copy', ajuda: 'Criação de copy — copys e roteiros de vídeo', auto: 'marca sozinha quando o mês tem artes no Social media' },
  { valor: 'criativos', label: 'Criativos', ajuda: 'Criativos finalizados / enviados para aprovação', auto: 'marca sozinha quando todas as artes do mês foram pro cliente' },
  { valor: 'aprovacao', label: 'Aprovação', ajuda: 'Aprovação dos criativos', auto: 'marca sozinha quando o cliente aprova todas as artes do mês' },
  { valor: 'agendamento', label: 'Agendamento', ajuda: 'Agendamento de publicação — reels / story / feed', auto: 'marca sozinha quando todas as artes aprovadas estão agendadas ou publicadas' },
]

export interface GcEtapaSocialEstado {
  /** Feito de um jeito ou de outro (à mão ou pelo Social media). */
  feito: boolean
  manual: boolean
  auto: boolean
  feito_em: string | null
  feito_por_nome: string | null
  data: string | null
  obs: string
}

export interface GcChecklistSocialCliente {
  id: string
  nome_empresa: string
  logo_url: string | null
  segmento: string
  status: GcStatusCliente
  gestor_nome: string | null
  responsavel_nome: string | null
  artes: {
    total: number; para_producao: number; em_producao: number; revisao: number; com_cliente: number
    aprovado: number; trafego: number; aprovadas_sem_agendamento: number; agendadas: number; publicadas: number
  }
  etapas: Record<GcEtapaSocial, GcEtapaSocialEstado>
}

export type GcSocialStatus ='para_producao' | 'em_producao' | 'revisao' | 'com_cliente' | 'aprovado' | 'trafego'

export interface GcSocialResumo {
  id: string
  nome_empresa: string
  logo_url: string | null
  segmento: string
  status: string
  materiais: number
  para_producao: number
  em_producao: number
  em_aprovacao: number
  prontas: number
  ajustes: number
  editores: string[]
}

/** Anexo de um card: 'final' é a arte pronta (vai pro cliente, PDF, tráfego e postagem); sem papel = final. */
export interface GcSocialAnexo {
  /**
   * O arquivo: link da API (o que o servidor manda nas listas, ver comLinks em routes/gestaoClientes.ts) ou
   * data URL (só logo depois de ler o arquivo no navegador). Serve de src e de download dos dois jeitos.
   */
  id: string; name: string; type: string; size: number; dataUrl: string; papel?: 'final' | 'referencia'
  /** Imagem reduzida (~480px) pro quadro e listas; vazio quando não é imagem. */
  miniatura?: string
  /** Vídeo guardado à parte no servidor (dataUrl vem vazio). */
  videoId?: string
  /** Capa do Reels (link ou data URL). */
  capa?: string
}

/** Link relativo da API (/api/...) vira endereço completo; data URL e vazio ficam como estão. */
const naApi = (u: string | undefined) => (u && u.startsWith('/api/') ? `${BASE_URL}${u}` : u ?? '')

function comEnderecoDaApi<T extends { anexos?: GcSocialAnexo[] } | null | undefined>(card: T): T {
  if (!card?.anexos) return card
  return { ...card, anexos: card.anexos.map((a) => ({ ...a, dataUrl: naApi(a.dataUrl), miniatura: naApi(a.miniatura), capa: naApi(a.capa) })) }
}
/** Mesma coisa numa Promise de card (as rotas que devolvem o card atualizado). */
const card = (p: Promise<GcSocialProducao>) => p.then(comEnderecoDaApi)

export interface GcSocialEvento {
  id: string
  tipo: 'ajuste_cliente' | 'aprovado_cliente' | 'checklist_ia' | 'comentario' | 'etapa'
  texto: string
  autor_nome: string
  created_at: string
}

export interface GcSocialRevisaoIa {
  ok: boolean; resumo: string; problemas: { gravidade: 'alta' | 'media' | 'baixa'; texto: string }[]; feito_em: string
}

export interface GcSocialCopy { opcoes: { texto: string; titulo: string; descricao: string }[]; feito_em: string }

export interface GcSocialDesempenho {
  id: string; titulo: string; mes: string; ad_ids: string[]
  gasto: number; impressoes: number; cliques: number; resultados: number; ctr: number | null; custoResultado: number | null
}

export interface GcSocialAnuncio { id: string; nome: string; status: string; thumbnail: string; campanha: string; gasto: number }

export interface GcSocialMaterial {
  id: string
  tipo: 'arquivo' | 'link'
  titulo: string
  url: string
  anexo: { id: string; name: string; type: string; size: number; dataUrl: string } | null
  created_at: string
  autor_nome?: string | null
}

export interface GcSocialProducao {
  id: string
  titulo: string
  descricao: string
  status: GcSocialStatus
  editor_id: string | null
  editor_nome: string | null
  prazo: string | null
  /** Arte final e imagens de referência (ver `papel`). */
  anexos?: GcSocialAnexo[]
  /** Postagem agendada mais recente (não cancelada), se houver. */
  agendamento?: GcSocialAgendamento | null
  /** Mês da arte (YYYY-MM). */
  mes: string
  ajuste_pedido: boolean
  enviado_cliente_em: string | null
  aprovado_em: string | null
  aprovado_por: string
  trafego_em: string | null
  visto_trafego_em: string | null
  revisao_ia: GcSocialRevisaoIa | null
  copy_anuncio: GcSocialCopy | null
  ad_ids: string[]
  drive_link: string
  drive_enviado_em: string | null
  criado_por: string | null
  criado_por_nome: string | null
  eventos: GcSocialEvento[]
  created_at: string
}

export interface GcSocialDoCliente {
  materiais: GcSocialMaterial[]
  producao: GcSocialProducao[]
  gestor_trafego_id: string | null
  drive_pasta_artes: string
  drive_configurado: boolean
}

/** O que o portal do cliente mostra de cada arte. */
export interface GcArtePortal {
  id: string
  titulo: string
  mes: string
  situacao: 'aguardando' | 'ajuste' | 'aprovado'
  aprovado_em: string | null
  aprovado_por: string
  imagens: { id: string; name: string }[]
  comentarios: { tipo: string; texto: string; autor_nome: string; created_at: string }[]
}

export type GcRedeSocial = 'instagram' | 'facebook'

export interface GcSocialAgendamento {
  id: string
  redes: GcRedeSocial[]
  formato: 'feed' | 'reels' | 'story'
  legenda: string
  agendado_para: string
  status: 'agendado' | 'publicando' | 'publicado' | 'erro'
  erro: string | null
  resultado: Partial<Record<GcRedeSocial, { ok: boolean; link?: string; erro?: string }>>
  publicado_em: string | null
}

/** O que o link público do briefing entrega pro cliente. As senhas nunca vêm: só "já tem uma salva". */
export interface GcBriefingPublico {
  cliente: { nome_empresa: string; logo_url: string | null }
  campos: Record<string, string>
  tem_senha: Record<string, boolean>
  perguntas: { pergunta: string; resposta: string }[]
  link_materiais: string
  arquivos: { id: string; titulo: string; tipo: string | null; tamanho: number | null }[]
  enviado_em: string | null
  /** O que a equipe escolheu perguntar neste link (chaves de gcBriefingItens). null = o briefing completo. */
  itens: string[] | null
}

/** O planejamento em texto: o que foi escrito, os itens do checklist já marcados e se vai pro link do cliente. */
export interface GcPlanoTexto {
  texto: string
  marcados: string[]
  no_portal: boolean
  atualizado_em: string | null
  autor: string | null
}

/** Um arquivo anexado ao cliente (planejamento ou informações). O conteúdo só vem ao abrir/baixar. */
export interface GcArquivo {
  id: string
  area: 'planejamento' | 'informacoes'
  nome: string
  tipo: string
  tamanho: number
  created_at: string
  autor: string | null
}

export interface GcBriefingLink {
  token: string | null
  /** Quando o cliente clicou em "Enviar briefing" pela última vez. */
  enviado_em: string | null
  /** Itens que o link pergunta (null = completo). */
  itens: string[] | null
}

export interface GcBriefing {
  /** Instante da última gravação. Vai de volta no salvar pra não passar por cima do que o cliente preencheu. */
  versao?: string | null
  site: string
  /** O WhatsApp que recebe os leads das campanhas. */
  whatsapp_leads: string
  instagram: string
  instagram_senha: string
  facebook: string
  facebook_senha: string
  crm: string
  crm_email: string
  crm_senha: string
  /** Cada item do checklist de entrada: 'sim' | 'nao' | 'nao_sei' | '' — e a observação dele. */
  pagamento_anuncios: string
  pagamento_obs: string
  google_ads: string
  google_ads_obs: string
  analytics: string
  analytics_obs: string
  tag_manager: string
  tag_manager_obs: string
  meu_negocio: string
  meu_negocio_obs: string
  extras: { rotulo: string; valor: string }[]
  perguntas: { pergunta: string; resposta: string }[]
}

export interface GcRegistroHistorico {
  id: string
  gc_cliente_id: string
  tipo: GcTipoHistorico
  /** Só quando tipo = 'reuniao'. */
  reuniao_tipo?: GcReuniaoTipo | null
  titulo: string
  descricao: string
  autor_id: string | null
  autor_nome: string | null
  fixado: boolean
  /** Marcada pra aparecer na aba "Notas e histórico" do portal do cliente. Nasce desligada. */
  no_portal?: boolean
  anexos: GcAnexo[]
  created_at: string
  updated_at?: string
}

/** Linha da lista: o cadastro mais o resumo da jornada, pra tela não precisar abrir cada cliente. */
/** Resumo do saldo das contas de anúncio do cliente (ver server/src/lib/gcSaldo.ts). */
export interface GcResumoSaldo {
  saldo: number | null
  formas: string[]
  detalhe: string
  prePaga: boolean
  bloqueada: boolean
  diasRestantes: number | null
}

export interface GcClienteLista {
  id: string
  nome_empresa: string
  nome_contato: string
  whatsapp_contato: string
  email_contato: string
  cnpj: string | null
  cidade: string
  segmento: string
  logo_url: string | null
  responsavel_id: string | null
  /** Quem não é admin só vê os clientes em que é o gestor de tráfego. */
  gestor_trafego_id: string | null
  gestor_trafego_nome?: string | null
  /** Só na lista: saldo/forma de pagamento das contas de anúncio (null = sem conta ou ainda não lido). */
  saldo_trafego?: GcResumoSaldo | null
  responsavel_nome: string | null
  status: GcStatusCliente
  prioridade: GcPrioridade
  /** Teste/arquivado: aparece nas listas, mas não entra em nenhum total. */
  fora_dos_totais: boolean
  data_inicio: string | null
  observacoes_gerais: string
  /** O que falta acompanhar, escrito pelo gestor (ex.: "falta o cliente colocar saldo"). */
  falta_acompanhar?: string
  /** A estratégia que está sendo usada neste cliente, em texto livre. */
  estrategia_usada?: string
  /** Dia da última reunião com o cliente (YYYY-MM-DD). */
  ultima_reuniao?: string | null
  /** Próxima reunião marcada, com hora (ISO). */
  proxima_reuniao?: string | null
  created_at: string
  /** Primeira etapa que ainda não foi concluída — null quando a jornada toda acabou. */
  etapa_atual: string | null
  etapas_total: string
  etapas_concluidas: string
  etapas_atrasadas: string
  itens_total: string
  itens_concluidos: string
  itens_atrasados: string
  /** Último registro feito por uma PESSOA (evento do sistema não conta como contato). */
  ultimo_contato: string | null
  /** Primeiro dia do período do último relatório publicado. */
  ultimo_relatorio: string | null
  /** Reuniões por subtipo: total e do mês corrente. Subtipo sem reunião não vem. */
  reunioes?: Partial<Record<GcReuniaoTipo, { total: number; mes: number }>>
  /** Última vez que o cliente abriu o portal. Null = nunca abriu (ou nunca teve link). */
  ultimo_acesso_portal: string | null
  /** A renovação mais próxima entre os serviços ativos. */
  proxima_renovacao: string | null
  /** Id do MODELO da etapa atual — é o que coloca o card na coluna certa do Kanban. */
  etapa_atual_modelo_id: string | null
  servicos: Pick<
    GcServico,
    'id' | 'tipo' | 'status' | 'investimento_previsto_mensal' | 'data_renovacao'
  >[]
  metas: GcMeta[]
  /** Números do mês de referência e do anterior, pivotados por chave. */
  metricas_mes: Record<string, string>
  metricas_mes_anterior: Record<string, string>
  /** Como o gestor avaliou o resultado DESTE mês. Null = ninguém deu nota ainda. */
  avaliacao: GcAvaliacao | null
  /** Situação do relatório do mês de referência. Null = nem rascunho existe. */
  relatorio_mes: 'rascunho' | 'publicado' | null
  /** O mês ('YYYY-MM') a que `metricas_mes` se refere. */
  periodo_referencia: string
  /** O primeiro mês ('YYYY-MM') com métrica lançada. Sem ponto A, é de onde a rota projetada parte. */
  primeiro_mes_metricas: string | null
  /** Ponto A do planejamento. Null = o cliente não tem linha de planejamento. */
  planejamento: {
    /** O planejamento em texto já foi escrito? E quantos itens do checklist estão marcados. */
    plano_escrito?: boolean
    plano_marcados?: number
    curva: 'linear' | 'composta'
    data_diagnostico: string | null
    leads: number | null
    investimento: number | null
    vendas: number | null
    /** Calculado no servidor (faturamento ÷ vendas). */
    ticket: number | null
    /** Calculada no servidor (vendas ÷ leads, em %). */
    conversao: number | null
    receita: number | null
    /** O primeiro mês do plano (números) e a premissa de CPL. */
    mes1_investimento: number | null
    mes1_vendas: number | null
    mes1_faturamento: number | null
    cpl_medio: number | null
    /** O ponto A está em branco de propósito, esperando o cliente trazer os números. */
    aguardando_cliente: boolean
    /** 'YYYY-MM-DD': quando lembrar de completar. Vencido, o planejamento passa a pedir atenção. */
    lembrar_em: string | null
  } | null
}

/** Um item da rotina mensal do cliente — nasce sozinho, com prazo, pro mês que fechou. */
export interface GcItemRotina {
  id: string
  titulo: string
  prazo: string | null
  concluido: boolean
  concluido_em: string | null
  recorrente_chave: string
  mes_referencia: string
  atrasado: boolean
}

export interface GcClienteDetalhe {
  cliente: GcClienteLista
  servicos: GcServico[]
  jornada: GcEtapaJornada[]
  estrategias: GcEstrategia[]
  historico: GcRegistroHistorico[]
  /** Rotina mensal dos últimos meses (relatório, alinhamento). */
  rotina: GcItemRotina[]
}

export interface GcModeloEstrategia {
  id: string
  nome: string
  descricao: string
  servico_tipo: string | null
  /** Desativado some dos seletores, mas continua existindo pra quem já recebeu a estratégia. */
  ativo: boolean
  passos: { id: string; titulo: string; ordem: number }[]
}

export interface GcModelos {
  etapas: { id: string; nome: string; ordem: number; itens: { id: string; titulo: string }[] }[]
  estrategias: GcModeloEstrategia[]
}

/**
 * Os avisos de "números não batem" que o servidor devolve (409) quando a tela deixou passar algo —
 * ou null se o erro é outro. É a rede de proteção: a tela confere antes, mas a regra vale no
 * servidor, e quando ele recusa a gente mostra os mesmos avisos em vez de um erro seco.
 */
export function avisosDoErro(err: unknown): string[] | null {
  const e = err as { status?: number; body?: { avisos?: string[] } }
  return e?.status === 409 && Array.isArray(e.body?.avisos) ? e.body!.avisos! : null
}

/** O que mover um cliente de etapa faria — a base da janela de confirmação. */
export interface GcPreviaMover {
  origem?: string
  destino?: string
  sem_mudanca?: boolean
  ok?: boolean
  /** Etapas que ficariam pra trás e seriam concluídas, com quantos itens ainda faltavam. */
  fechar?: { nome: string; itens_abertos: number }[]
  /** Etapas reabertas (voltar no tempo), com quantos itens marcados seriam desmarcados. */
  reabrir?: { nome: string; itens_marcados: number }[]
}

/** Um item de checklist ABERTO, de qualquer cliente que conta nos totais. */
export interface GcPendencia {
  id: string
  titulo: string
  prazo: string | null
  cliente_id: string
  cliente_nome: string
  /** 'rotina' = item da rotina mensal (relatório, alinhamento), que nasce sozinho todo mês. */
  origem: 'jornada' | 'estrategia' | 'rotina' | 'planejamento'
  origem_nome: string
  /** Em cascata: item, depois etapa/estratégia, depois o cliente. */
  responsavel_id: string | null
  responsavel_nome: string | null
  atrasado: boolean
}

/** Campos que a tela de cadastro envia — o servidor ignora qualquer outra chave. */
export type GcClienteEntrada = Partial<{
  nome_empresa: string
  nome_contato: string
  whatsapp_contato: string
  email_contato: string
  cnpj: string
  cidade: string
  segmento: string
  logo_url: string
  responsavel_id: string | null
  /** Quem não é admin só vê os clientes em que é o gestor de tráfego. */
  gestor_trafego_id: string | null
  status: GcStatusCliente
  prioridade: GcPrioridade
  fora_dos_totais: boolean
  data_inicio: string | null
  observacoes_gerais: string
  falta_acompanhar: string
  estrategia_usada: string
  ultima_reuniao: string | null
  proxima_reuniao: string | null
  /** Só no cadastro: as etapas até o Go-live nascem "concluídas antes do módulo". */
  ja_em_andamento: boolean
  /** A ficha de cadastro (lead que fechou) vinculada a este cliente. */
  cliente_externo_id: string | null
}>

/** Lead que já preencheu a ficha de cadastro — pra vincular ao cliente e preencher o cadastro sozinho. */
export interface GcFichaParaVincular {
  id: string
  empresa: string
  contato: string
  whatsapp: string
  email: string
  cnpj: string
  cidade: string
  endereco: string
  enviada_em: string | null
  /** Nome do cliente de tráfego que já usa esta ficha, se houver. */
  vinculado_a: string | null
}

export type GcServicoEntrada = Partial<{
  tipo: GcTipoServico
  descricao_plano: string
  investimento_previsto_mensal: number | string | null
  data_inicio: string | null
  data_renovacao: string | null
  status: 'ativo' | 'pausado' | 'cancelado'
}>

/** Um lançamento de métrica — um valor, de uma chave, num período. */
export interface GcMetrica {
  id: string
  gc_cliente_id: string
  gc_servico_id: string | null
  periodo_inicio: string
  periodo_fim: string
  fonte: 'manual' | 'central' | 'meta_ads' | 'google_ads'
  chave: string
  valor: string
}

/** A nota que uma pessoa dá pro resultado do mês — o julgamento, não o cálculo. */
export type GcNivelAvaliacao = 'otimo' | 'bom' | 'regular' | 'ruim'

export const NIVEIS_AVALIACAO: { valor: GcNivelAvaliacao; label: string; ajuda: string }[] = [
  { valor: 'otimo', label: 'Ótimo', ajuda: 'resultado acima do combinado' },
  { valor: 'bom', label: 'Bom', ajuda: 'dentro do esperado' },
  { valor: 'regular', label: 'Regular', ajuda: 'entregou, mas abaixo do que dava' },
  { valor: 'ruim', label: 'Ruim', ajuda: 'resultado não veio — precisa de ação' },
]

export interface GcAvaliacao {
  nivel: GcNivelAvaliacao
  comentario: string
  atualizado_em: string | null
  autor_nome: string | null
  periodo_inicio: string
}

/** Horizonte da meta: a mesma métrica tem alvo pro mês, pro semestre e pro ano. */
export type GcHorizonte = 'mes' | '6_meses' | '12_meses'

export const HORIZONTES: { valor: GcHorizonte; label: string; curto: string }[] = [
  { valor: 'mes', label: 'Meta do mês', curto: 'mês' },
  { valor: '6_meses', label: 'Meta de 6 meses', curto: '6 meses' },
  { valor: '12_meses', label: 'Meta de 12 meses', curto: '12 meses' },
]

export interface GcMeta {
  id: string
  gc_cliente_id: string
  chave_metrica: string
  horizonte: GcHorizonte
  /** Ponto de partida: onde o cliente estava quando a meta foi combinada. */
  valor_base: string
  data_base: string | null
  valor_meta: string
  prazo: string | null
  status: 'ativa' | 'atingida' | 'expirada'
}

/**
 * A foto de um relatório publicado. É auto-descritiva (cada número traz label e unidade) porque o
 * portal e o PDF leem só ela: relatório publicado não muda, nem que a métrica do mês seja
 * corrigida depois.
 */
/** Uma informação livre do mês ("Adicionar info"): título, valor opcional e observação. */
export interface GcInfoMes {
  id: string
  gc_cliente_id: string
  periodo_inicio: string
  titulo: string
  valor: string
  observacao: string
  /** Marcada pra aparecer no relatório (e portal/PDF) do cliente. */
  no_relatorio: boolean
  autor_nome?: string | null
}

export interface GcSnapshot {
  versao: number
  cliente: { nome_empresa: string; logo_url?: string | null; segmento?: string; cidade?: string; responsavel_nome?: string | null }
  periodo: { inicio: string; fim: string; rotulo: string }
  numeros: {
    chave: string
    label: string
    unidade: 'reais' | 'inteiro' | 'percentual' | 'decimal'
    valor: number | null
    anterior?: number | null
    /** Subir é bom? Em CPL/CAC não — é o que define a cor da variação no portal e no PDF. */
    subirEhBom?: boolean
  }[]
  /** O essencial pro cliente, já escolhido aqui: quanto investiu, quanto vendeu, quanto voltou. */
  resumo?: {
    investimento: number | null
    vendas: number | null
    receita: number | null
    retorno: number | null
  }
  metas?: {
    label: string
    unidade: 'reais' | 'inteiro' | 'percentual' | 'decimal'
    base: number
    meta: number
    atual: number | null
    progresso: number | null
    horizonte?: GcHorizonte
    prazo?: string | null
  }[]
  jornada?: { nome: string; status: string }[]
  estrategias?: { nome: string; status: string; feitos: number; total: number }[]
  /** Informações livres do mês que a equipe marcou pra mostrar ao cliente. */
  infos?: { titulo: string; valor: string; observacao: string }[]
  comentario_gestor?: string
  proximos_passos?: string
  publicado_em?: string
}

export interface GcRelatorio {
  id: string
  gc_cliente_id: string
  periodo_inicio: string
  periodo_fim: string
  status: 'rascunho' | 'publicado'
  comentario_gestor: string
  proximos_passos: string
  publicado_em: string | null
  publicado_por_nome?: string | null
  snapshot?: GcSnapshot | null
}

export interface GcLinkPublico {
  id: string
  gc_cliente_id: string
  token: string
  ativo: boolean
  expira_em: string | null
  created_at: string
  acessos: string
  ultimo_acesso: string | null
}

/**
 * De onde veio um número do ponto A: calculado da média dos meses lançados (com os meses usados) ou
 * informado por alguém. O ponto A é uma foto do diagnóstico, e saber a origem muda o quanto se
 * confia nele.
 */
export interface GcOrigemCampo {
  origem: 'calculado' | 'informado'
  meses?: string[]
}

/** Os três textos do planejamento que têm modelo (estratégia e premissas são um campo só). */
export type GcCampoModelo = 'situacao' | 'objetivo' | 'estrategia'

export interface GcModeloTexto {
  id: string
  campo: GcCampoModelo
  nome: string
  texto: string
  ordem: number
  ativo: boolean
}

/** O planejamento do cliente como a API entrega e recebe. */
export interface GcPlanejamentoApi {
  /** False = ninguém salvou o planejamento ainda (o resto vem vazio, exceto metas já existentes). */
  existe: boolean
  /** A estratégia que está sendo usada neste cliente hoje (texto livre, interno). */
  estrategia_usada: string
  atual: {
    situacao_atual: string
    leads_mes: number | null
    investimento_mes: number | null
    vendas_mes: number | null
    faturamento_mensal: number | null
    /** Calculados no servidor; só leitura. */
    ticket_medio: number | null
    taxa_conversao: number | null
    data_diagnostico: string | null
    aguardando_cliente: boolean
    lembrar_em: string | null
  }
  curva: 'linear' | 'composta'
  /**
   * O primeiro mês do plano: pra quem não investe hoje, "no mês 1 investir X, com meta de X vendas e X de
   * faturamento". Os leads do mês 1 saem de investimento ÷ cpl_medio (a premissa).
   */
  primeiro_mes: { investimento: number | null; vendas: number | null; faturamento: number | null; cpl_medio: number | null }
  /** O funil de cada coluna do plano: CPL (só 6 e 12 meses), taxa de agendamento e de conversão (em %) e ticket médio. */
  funil?: Record<string, { cpl?: number | null; agendamento?: number | null; conversao?: number | null; ticket?: number | null }>
  /** De onde veio cada número do ponto A, por campo. Campo ausente = sem origem registrada. */
  origens: Record<string, GcOrigemCampo>
  portal: GcPortalJornadaOpcoes
  cenarios: Record<
    '6_meses' | '12_meses',
    {
      onde_quer_chegar: string
      /** "Estratégia e premissas". Interna: nunca vai pro portal. */
      estrategia: string
      /** Só as quatro metas digitadas; CPL e ROAS são calculados na tela. */
      metas: Partial<Record<'leads' | 'vendas' | 'receita' | 'investimento', number>>
    }
  >
}

/** As opções do bloco "Nossa jornada" do portal. */
export interface GcPortalJornadaOpcoes {
  ativo: boolean
  mostrar_situacao: boolean
  mostrar_objetivo: boolean
}

/** O que se envia ao salvar: o mesmo formato, com `null` nas metas que a pessoa limpou. */
export interface GcPlanejamentoEntrada {
  estrategia_usada?: string
  atual: Omit<GcPlanejamentoApi['atual'], 'ticket_medio' | 'taxa_conversao'>
  primeiro_mes: GcPlanejamentoApi['primeiro_mes']
  funil?: GcPlanejamentoApi['funil']
  origens: Record<string, GcOrigemCampo>
  cenarios: Record<
    '6_meses' | '12_meses',
    {
      onde_quer_chegar: string
      estrategia: string
      metas: Record<string, number | null>
    }
  >
}

export interface GcMudancaPlanejamento {
  escopo: string
  campo: string
  rotulo: string
  antes: string | number | boolean | null
  depois: string | number | boolean | null
}

export interface GcHistoricoPlanejamento {
  id: string
  alterado_em: string
  autor_nome: string | null
  mudancas: GcMudancaPlanejamento[]
}

/** O bloco "Nossa jornada" do portal. Nunca traz estratégia nem premissas. */
export interface GcJornadaPortal {
  data_diagnostico: string | null
  curva: 'linear' | 'composta'
  /** A situação de hoje, só se a equipe marcou pra mostrar. */
  situacao: string | null
  primeiro_mes: { investimento: number | null; vendas: number | null; faturamento: number | null; cpl_medio: number | null }
  /** O que se trabalha em cada mês. */
  roteiro?: { mes: number; texto: string }[]
  atual: {
    leads: number | null
    investimento: number | null
    vendas: number | null
    ticket: number | null
    conversao: number | null
    receita: number | null
  }
  cenarios: Record<
    '6_meses' | '12_meses',
    {
      metas: Partial<Record<'leads' | 'cpl' | 'vendas' | 'roas' | 'receita' | 'investimento', number>>
      /** "Onde quer chegar", só se a equipe marcou pra mostrar. */
      objetivo: string | null
    }
  >
  /** Realizado por métrica e mês — só de meses com relatório PUBLICADO. */
  realizado: Record<string, Record<string, number>>
}

export const gestaoClientes = {
  /** `todos` traz também os modelos desativados — a tela de gestão precisa vê-los pra reativar. */
  modelos: (todos = false) => api.get<GcModelos>(`/api/gc/modelos${todos ? '?todos=1' : ''}`),

  criarModeloEstrategia: (dados: {
    nome: string; descricao?: string; servico_tipo?: string | null; passos?: string[]
  }) => api.post<GcModeloEstrategia>('/api/gc/modelos/estrategias', dados),
  atualizarModeloEstrategia: (
    id: string,
    dados: Partial<{ nome: string; descricao: string; servico_tipo: string | null; ativo: boolean }>,
  ) => api.patch<GcModeloEstrategia>(`/api/gc/modelos/estrategias/${id}`, dados),
  criarPassoDeModelo: (id: string, titulo: string) =>
    api.post<{ id: string; titulo: string }>(`/api/gc/modelos/estrategias/${id}/passos`, { titulo }),
  ordenarPassosDeModelo: (id: string, ids: string[]) =>
    api.put(`/api/gc/modelos/estrategias/${id}/passos/ordem`, { ids }),
  renomearPassoDeModelo: (id: string, titulo: string) =>
    api.patch(`/api/gc/modelos/passos/${id}`, { titulo }),
  excluirPassoDeModelo: (id: string) => api.delete(`/api/gc/modelos/passos/${id}`),

  pendencias: () => api.get<GcPendencia[]>('/api/gc/pendencias'),

  /**
   * Leva o cliente pra outra etapa. SEM `confirmar` só descreve o que aconteceria (etapas que seriam
   * concluídas ou reabertas); COM `confirmar` executa. Mover mexe em checklist, então a tela mostra
   * a prévia antes. `etapaModeloId` = 'fim' leva pra jornada concluída.
   */
  moverEtapa: (clienteId: string, etapaModeloId: string, confirmar = false) =>
    api.post<GcPreviaMover>(`/api/gc/clientes/${clienteId}/mover-etapa`, {
      etapa_modelo_id: etapaModeloId,
      confirmar,
    }),

  /** Sem período, o servidor usa o mês de hoje em Brasília. */
  listar: (periodo?: string) =>
    api.get<GcClienteLista[]>(`/api/gc/clientes${periodo ? `?periodo=${encodeURIComponent(periodo)}` : ''}`),
  detalhe: (id: string) => api.get<GcClienteDetalhe>(`/api/gc/clientes/${id}`),
  criar: (dados: GcClienteEntrada) => api.post<GcClienteLista>('/api/gc/clientes', dados),
  fichasParaVincular: (busca: string) =>
    api.get<GcFichaParaVincular[]>(`/api/gc/fichas?busca=${encodeURIComponent(busca)}`),
  atualizar: (id: string, dados: GcClienteEntrada) =>
    api.patch<GcClienteLista>(`/api/gc/clientes/${id}`, dados),
  excluir: (id: string) => api.delete(`/api/gc/clientes/${id}`),
  /** Marca as etapas até o Go-live como concluídas antes do módulo (sem data) e abre a seguinte. */
  jaEmAndamento: (clienteId: string) =>
    api.post<{ etapas: number }>(`/api/gc/clientes/${clienteId}/jornada/ja-em-andamento`, {}),

  criarServico: (clienteId: string, dados: GcServicoEntrada) =>
    api.post<GcServico>(`/api/gc/clientes/${clienteId}/servicos`, dados),
  atualizarServico: (id: string, dados: GcServicoEntrada) =>
    api.patch<GcServico>(`/api/gc/servicos/${id}`, dados),
  excluirServico: (id: string) => api.delete(`/api/gc/servicos/${id}`),

  /** Mexer no status da etapa à mão. Concluir fecha os itens que faltavam no checklist dela. */
  atualizarEtapa: (
    id: string,
    dados: Partial<{ status: GcStatusEtapa; responsavel_id: string | null; prazo: string | null }>,
  ) => api.patch<GcEtapaJornada>(`/api/gc/jornada/${id}`, dados),

  criarItem: (dados: {
    gc_cliente_jornada_id?: string
    gc_cliente_estrategia_id?: string
    titulo: string
    prazo?: string | null
    responsavel_id?: string | null
  }) => api.post<GcChecklistItem>('/api/gc/checklist', dados),
  atualizarItem: (
    id: string,
    dados: Partial<{ concluido: boolean; titulo: string; prazo: string | null; responsavel_id: string | null }>,
  ) => api.patch<GcChecklistItem>(`/api/gc/checklist/${id}`, dados),
  excluirItem: (id: string) => api.delete(`/api/gc/checklist/${id}`),

  /** Aplica uma estratégia modelo (os passos dela viram checklist) ou cria uma em branco. */
  criarEstrategia: (
    clienteId: string,
    dados: {
      estrategia_modelo_id?: string
      nome?: string
      objetivo?: string
      responsavel_id?: string | null
      data_inicio?: string | null
    },
  ) => api.post<GcEstrategia>(`/api/gc/clientes/${clienteId}/estrategias`, dados),
  atualizarEstrategia: (
    id: string,
    dados: Partial<{
      nome: string; objetivo: string; status: GcEstrategia['status']
      data_inicio: string | null; responsavel_id: string | null
    }>,
  ) => api.patch<GcEstrategia>(`/api/gc/estrategias/${id}`, dados),
  excluirEstrategia: (id: string) => api.delete(`/api/gc/estrategias/${id}`),

  roteiro: (clienteId: string) => api.get<{ meses: { mes: number; texto: string }[] }>(`/api/gc/clientes/${clienteId}/roteiro`),
  salvarRoteiro: (clienteId: string, meses: { mes: number; texto: string }[]) =>
    api.put<{ meses: { mes: number; texto: string }[] }>(`/api/gc/clientes/${clienteId}/roteiro`, { meses }),
  arquivos: (clienteId: string, area: GcArquivo['area']) =>
    api.get<GcArquivo[]>(`/api/gc/clientes/${clienteId}/arquivos?area=${area}`),
  anexarArquivo: (clienteId: string, dados: { area: GcArquivo['area']; nome: string; tipo: string; dataUrl: string }) =>
    api.post<GcArquivo>(`/api/gc/clientes/${clienteId}/arquivos`, dados),
  conteudoDoArquivo: (id: string) => api.get<{ id: string; nome: string; tipo: string; dataUrl: string }>(`/api/gc/arquivos/${id}`),
  excluirArquivo: (id: string) => api.delete(`/api/gc/arquivos/${id}`),
  planoTexto: (clienteId: string) => api.get<GcPlanoTexto>(`/api/gc/clientes/${clienteId}/plano-texto`),
  salvarPlanoTexto: (clienteId: string, dados: { texto: string; marcados: string[]; no_portal: boolean }) =>
    api.put<GcPlanoTexto>(`/api/gc/clientes/${clienteId}/plano-texto`, dados),
  planejamento: (clienteId: string) =>
    api.get<GcPlanejamentoApi>(`/api/gc/clientes/${clienteId}/planejamento`),
  salvarPlanejamento: (clienteId: string, dados: GcPlanejamentoEntrada) =>
    api.put<GcPlanejamentoApi>(`/api/gc/clientes/${clienteId}/planejamento`, dados),
  /** As opções do bloco "Nossa jornada" do portal (aba Relatórios). Não mexe no planejamento. */
  salvarPortalJornada: (clienteId: string, dados: GcPortalJornadaOpcoes) =>
    api.put<GcPortalJornadaOpcoes>(`/api/gc/clientes/${clienteId}/portal-jornada`, dados),
  historicoPlanejamento: (clienteId: string) =>
    api.get<GcHistoricoPlanejamento[]>(`/api/gc/clientes/${clienteId}/planejamento/historico`),

  /** O bloco "Nossa jornada" como o portal o entregaria — mesmo com o toggle desligado. */
  previaPortal: (clienteId: string) =>
    api.get<{ ligado: boolean; jornada: GcJornadaPortal | null }>(
      `/api/gc/clientes/${clienteId}/planejamento/previa-portal`,
    ),

  /** `todos` traz também os desativados — a janela de gestão precisa vê-los pra reativar. */
  modelosTexto: (todos = false) =>
    api.get<GcModeloTexto[]>(`/api/gc/planejamento/modelos${todos ? '?todos=1' : ''}`),
  criarModeloTexto: (dados: { campo: GcCampoModelo; nome: string; texto: string }) =>
    api.post<GcModeloTexto>('/api/gc/planejamento/modelos', dados),
  atualizarModeloTexto: (id: string, dados: Partial<Pick<GcModeloTexto, 'nome' | 'texto' | 'ativo' | 'ordem'>>) =>
    api.patch<GcModeloTexto>(`/api/gc/planejamento/modelos/${id}`, dados),
  excluirModeloTexto: (id: string) => api.delete(`/api/gc/planejamento/modelos/${id}`),
  ordenarModelosTexto: (campo: GcCampoModelo, ids: string[]) =>
    api.put('/api/gc/planejamento/modelos/ordem', { campo, ids }),

  /** A nota do mês. Sem período, o servidor usa o mês de hoje em Brasília. */
  avaliar: (
    clienteId: string,
    dados: { nivel: GcNivelAvaliacao; comentario?: string; periodo?: string },
  ) => api.put<GcAvaliacao>(`/api/gc/clientes/${clienteId}/avaliacao`, dados),
  limparAvaliacao: (clienteId: string, periodo?: string) =>
    api.delete(
      `/api/gc/clientes/${clienteId}/avaliacao${periodo ? `?periodo=${encodeURIComponent(periodo)}` : ''}`,
    ),
  avaliacoes: (clienteId: string) =>
    api.get<(GcAvaliacao & { id: string; periodo_fim: string })[]>(
      `/api/gc/clientes/${clienteId}/avaliacoes`,
    ),

  metricas: (clienteId: string) => api.get<GcMetrica[]>(`/api/gc/clientes/${clienteId}/metricas`),
  /** Grava no mês o que o Meta tem (aba Tráfego). `atualizado` false = sem conta ou sem gasto no mês. */
  metricasDoTrafego: (clienteId: string, periodo: string) =>
    api.post<{ atualizado: boolean; valores: Record<string, number> }>(`/api/gc/clientes/${clienteId}/metricas/do-trafego`, { periodo }),
  /** Grava o mês inteiro de uma vez. Valor vazio apaga o lançamento (branco ≠ zero). */
  salvarMetricas: (dados: {
    gc_cliente_id: string
    periodo_inicio: string
    periodo_fim: string
    valores: Record<string, number | string | null>
    /** A pessoa viu os avisos de números incoerentes e quer salvar mesmo assim. */
    confirmar_avisos?: boolean
  }) => api.put<GcMetrica[]>('/api/gc/metricas', dados),

  /** Mesma forma da lista: a tela de Tráfego mostra o semáforo do mesmo jeito. */
  /** Grava o mês de vários clientes numa transação só (a grade "Lançar mês"). */
  salvarMetricasEmLote: (dados: {
    periodo: string
    linhas: { gc_cliente_id: string; valores: Record<string, number | null> }[]
    confirmar_avisos?: boolean
  }) =>
    api.put<{ clientes: number; gravados: number; apagados: number }>('/api/gc/metricas/lote', dados),

  trafego: (periodo: string) =>
    api.get<GcClienteLista[]>(`/api/gc/trafego?periodo=${encodeURIComponent(periodo)}`),

  infos: (clienteId: string, periodoInicio?: string) =>
    api.get<GcInfoMes[]>(`/api/gc/clientes/${clienteId}/infos${periodoInicio ? `?periodo=${periodoInicio}` : ''}`),
  criarInfo: (
    clienteId: string,
    dados: { periodo_inicio: string; titulo: string; valor?: string; observacao?: string; no_relatorio?: boolean },
  ) => api.post<GcInfoMes>(`/api/gc/clientes/${clienteId}/infos`, dados),
  atualizarInfo: (id: string, dados: Partial<Pick<GcInfoMes, 'titulo' | 'valor' | 'observacao' | 'no_relatorio'>>) =>
    api.patch<GcInfoMes>(`/api/gc/infos/${id}`, dados),
  excluirInfo: (id: string) => api.delete(`/api/gc/infos/${id}`),

  metas: (clienteId: string) => api.get<GcMeta[]>(`/api/gc/clientes/${clienteId}/metas`),
  criarMeta: (
    clienteId: string,
    dados: {
      chave_metrica: string; horizonte: GcHorizonte; valor_base?: number
      data_base?: string | null; valor_meta: number; prazo?: string | null
    },
  ) => api.post<GcMeta>(`/api/gc/clientes/${clienteId}/metas`, dados),
  atualizarMeta: (id: string, dados: Partial<Omit<GcMeta, 'id' | 'gc_cliente_id'>>) =>
    api.patch<GcMeta>(`/api/gc/metas/${id}`, dados),
  excluirMeta: (id: string) => api.delete(`/api/gc/metas/${id}`),

  relatorios: (clienteId: string) => api.get<GcRelatorio[]>(`/api/gc/clientes/${clienteId}/relatorios`),
  relatorio: (id: string) => api.get<GcRelatorio>(`/api/gc/relatorios/${id}`),
  /** Abre ou atualiza o rascunho do período — um relatório por período, por cliente. */
  salvarRelatorio: (
    clienteId: string,
    dados: { periodo_inicio: string; periodo_fim: string; comentario_gestor: string; proximos_passos: string },
  ) => api.post<GcRelatorio>(`/api/gc/clientes/${clienteId}/relatorios`, dados),
  publicarRelatorio: (id: string, snapshot: GcSnapshot, confirmarAvisos = false) =>
    api.post<GcRelatorio>(`/api/gc/relatorios/${id}/publicar`, {
      snapshot,
      confirmar_avisos: confirmarAvisos,
    }),
  despublicarRelatorio: (id: string) => api.post<GcRelatorio>(`/api/gc/relatorios/${id}/despublicar`),
  excluirRelatorio: (id: string) => api.delete(`/api/gc/relatorios/${id}`),
  /** PDF do relatório. Rascunho ainda não tem snapshot gravado, então manda o da tela. */
  pdfDoRelatorio: (id: string, snapshot?: GcSnapshot) =>
    api.postForBlob(`/api/gc/relatorios/${id}/pdf`, { snapshot }),

  linkDoCliente: (clienteId: string) => api.get<GcLinkPublico | null>(`/api/gc/clientes/${clienteId}/link`),
  gerarLink: (clienteId: string) => api.post<GcLinkPublico>(`/api/gc/clientes/${clienteId}/link`),
  revogarLink: (clienteId: string) => api.delete(`/api/gc/clientes/${clienteId}/link`),

  /** Portal do cliente (sem login) — só relatórios publicados. */
  portal: (token: string) =>
    api.get<{
      cliente: { nome_empresa: string; logo_url: string | null; segmento: string }
      relatorios: (Pick<GcRelatorio, 'id' | 'periodo_inicio' | 'periodo_fim' | 'publicado_em'> & {
        snapshot: GcSnapshot
      })[]
      /** Não é mais enviado (o planejamento antigo saiu do portal). */
      jornada: GcJornadaPortal | null
      /** O texto da aba Planejamento, só quando a equipe marcou "mostrar no link do cliente". */
      planejamento_texto?: string | null
      /** O briefing do cliente (sem senhas): todas as perguntas guardadas, respondidas ou não. */
      briefing?: {
        dados: { site: string; whatsapp_leads: string; instagram: string; facebook: string; crm: string }
        contas: { chave: string; valor: string; obs: string }[]
        perguntas: { pergunta: string; resposta: string }[]
        enviado_em: string | null
      } | null
      /** As notas que a equipe marcou "compartilhar no portal do cliente". Do anexo vem só a ficha; o arquivo tem rota própria. */
      notas?: {
        id: string
        tipo: string
        descricao: string
        created_at: string
        autor: string | null
        anexos: { id: string; name: string; type: string; size: number }[]
      }[]
    }>(`/api/public/cliente/${encodeURIComponent(token)}`),

  registrar: (
    clienteId: string,
    dados: {
      tipo?: GcTipoHistorico; reuniao_tipo?: GcReuniaoTipo; titulo?: string; descricao: string; fixado?: boolean; no_portal?: boolean; anexos?: GcAnexo[]
    },
  ) => api.post<GcRegistroHistorico>(`/api/gc/clientes/${clienteId}/historico`, dados),
  atualizarRegistro: (id: string, dados: Partial<{ tipo: GcTipoHistorico; reuniao_tipo: GcReuniaoTipo | null; titulo: string; descricao: string; fixado: boolean; no_portal: boolean; anexos: GcAnexo[] }>) =>
    api.patch<GcRegistroHistorico>(`/api/gc/historico/${id}`, dados),
  excluirRegistro: (id: string) => api.delete(`/api/gc/historico/${id}`),

  // Briefing do cliente
  briefing: (clienteId: string) => api.get<GcBriefing>(`/api/gc/clientes/${clienteId}/briefing`),
  salvarBriefing: (clienteId: string, dados: GcBriefing) => api.put<GcBriefing>(`/api/gc/clientes/${clienteId}/briefing`, dados),

  briefingLink: (clienteId: string) => api.get<GcBriefingLink>(`/api/gc/clientes/${clienteId}/briefing/link`),
  /** `itens` só vai se for passado (undefined = não mexe no que o link já pede). */
  gerarBriefingLink: (clienteId: string, novo = false, itens?: string[] | null) =>
    api.post<GcBriefingLink>(`/api/gc/clientes/${clienteId}/briefing/link`, itens === undefined ? { novo } : { novo, itens }),
  salvarItensDoBriefing: (clienteId: string, itens: string[] | null) =>
    api.put<{ itens: string[] | null }>(`/api/gc/clientes/${clienteId}/briefing/link/itens`, { itens }),
  revogarBriefingLink: (clienteId: string) => api.delete(`/api/gc/clientes/${clienteId}/briefing/link`),

  // Briefing público (sem login): o cliente preenche pelo link
  briefingPublico: (token: string) => api.get<GcBriefingPublico>(`/api/public/briefing-nx/${encodeURIComponent(token)}`),
  salvarBriefingPublico: (
    token: string,
    dados: { campos?: Record<string, string>; perguntas?: { pergunta: string; resposta: string }[]; link_materiais?: string },
  ) => api.put<{ ok: boolean }>(`/api/public/briefing-nx/${encodeURIComponent(token)}`, dados),
  enviarBriefingPublico: (token: string) =>
    api.post<{ ok: boolean }>(`/api/public/briefing-nx/${encodeURIComponent(token)}/enviar`, {}),
  enviarArquivoBriefing: (token: string, anexo: { id: string; name: string; type: string; size: number; dataUrl: string }) =>
    api.post<GcBriefingPublico['arquivos'][number]>(`/api/public/briefing-nx/${encodeURIComponent(token)}/arquivo`, { anexo }),
  enviarLogoBriefing: (token: string, anexo: { id: string; name: string; type: string; size: number; dataUrl: string }) =>
    api.post<{ ok: boolean; logo_url: string }>(`/api/public/briefing-nx/${encodeURIComponent(token)}/arquivo`, { anexo, logo: true }),
  excluirArquivoBriefing: (token: string, id: string) =>
    api.delete(`/api/public/briefing-nx/${encodeURIComponent(token)}/arquivo/${id}`),

  // Demandas social (checklist do mês)
  checklistSocial: (mes: string, clienteId?: string) =>
    api.get<GcChecklistSocialCliente[]>(
      `/api/gc/social/checklist?mes=${mes}${clienteId ? `&cliente_id=${clienteId}` : ''}`,
    ),
  salvarEtapaSocial: (clienteId: string, mes: string, etapa: GcEtapaSocial, dados: { feito?: boolean; data?: string | null; obs?: string }) =>
    api.put<GcChecklistSocialCliente>(`/api/gc/social/checklist/${clienteId}/${mes}/${etapa}`, dados),

  // Social media
  socialResumo: () => api.get<GcSocialResumo[]>('/api/gc/social/resumo'),
  social: (clienteId: string) =>
    api.get<GcSocialDoCliente>(`/api/gc/clientes/${clienteId}/social`).then((d) => ({
      ...d,
      producao: d.producao.map(comEnderecoDaApi),
      materiais: d.materiais.map((m) => (m.anexo ? { ...m, anexo: { ...m.anexo, dataUrl: naApi(m.anexo.dataUrl) } } : m)),
    })),
  configSocial: (clienteId: string, dados: { gestor_trafego_id?: string | null; drive_pasta_artes?: string }) =>
    api.put<{ gestor_trafego_id: string | null; drive_pasta_artes: string }>(`/api/gc/clientes/${clienteId}/social/config`, dados),
  /** Manda as artes pro cliente aprovar no portal. Devolve o token do link do portal. */
  enviarParaAprovacao: (clienteId: string, ids: string[]) =>
    api.post<{ enviadas: number; token: string }>(`/api/gc/clientes/${clienteId}/social/enviar-aprovacao`, { ids }),
  linkDeAprovacao: (clienteId: string) => api.get<{ token: string }>(`/api/gc/clientes/${clienteId}/social/link-aprovacao`),
  vistoNoTrafego: (id: string) => api.post(`/api/gc/social/producao/${id}/visto-trafego`, {}),
  comentarNaArte: (id: string, texto: string) => card(api.post<GcSocialProducao>(`/api/gc/social/producao/${id}/comentario`, { texto })),
  ligarAnuncios: (id: string, adIds: string[]) => card(api.put<GcSocialProducao>(`/api/gc/social/producao/${id}/anuncios`, { ad_ids: adIds })),
  anunciosParaArte: (clienteId: string) => api.get<GcSocialAnuncio[]>(`/api/gc/clientes/${clienteId}/social/anuncios`),
  desempenhoDasArtes: (clienteId: string) => api.get<GcSocialDesempenho[]>(`/api/gc/clientes/${clienteId}/social/desempenho`),
  papelDoAnexo: (id: string, anexoId: string, papel: 'final' | 'referencia') =>
    card(api.patch<GcSocialProducao>(`/api/gc/social/producao/${id}/anexos/${anexoId}`, { papel })),
  enviarArteProDrive: (id: string) => api.post<{ link: string; enviados: number }>(`/api/gc/social/producao/${id}/drive`, {}),
  // IA do fluxo das artes
  iaPedidoDaArte: (clienteId: string, ideia: string) =>
    api.post<{ titulo: string; descricao: string }>(`/api/gc/clientes/${clienteId}/social/ia/pedido`, { ideia }),
  iaRevisarArte: (id: string) => api.post<GcSocialRevisaoIa>(`/api/gc/social/producao/${id}/ia/revisao`, {}),
  iaCopyDaArte: (id: string) => api.post<GcSocialCopy>(`/api/gc/social/producao/${id}/ia/copy`, {}),
  iaLegenda: (id: string, instrucao = '') => api.post<{ legenda: string }>(`/api/gc/social/producao/${id}/ia/legenda`, { instrucao }),
  iaChecklistDoAjuste: (id: string) => api.post<{ checklist: string }>(`/api/gc/social/producao/${id}/ia/checklist`, {}),
  iaAprendizados: (clienteId: string) => api.post<{ texto: string }>(`/api/gc/clientes/${clienteId}/social/ia/aprendizados`, {}),
  // Portal do cliente: aprovação das artes (sem login, pelo token)
  artesDoPortal: (token: string) => api.get<{ artes: GcArtePortal[] }>(`/api/public/cliente/${encodeURIComponent(token)}/artes`),
  aprovarArtePortal: (token: string, id: string, nome: string) =>
    api.post(`/api/public/cliente/${encodeURIComponent(token)}/artes/${id}/aprovar`, { nome }),
  ajusteArtePortal: (token: string, id: string, nome: string, comentario: string) =>
    api.post(`/api/public/cliente/${encodeURIComponent(token)}/artes/${id}/ajuste`, { nome, comentario }),
  criarSocialMaterial: (clienteId: string, dados: { tipo: 'arquivo' | 'link'; titulo?: string; url?: string; anexo?: GcSocialMaterial['anexo'] }) =>
    api.post<GcSocialMaterial>(`/api/gc/clientes/${clienteId}/social/materiais`, dados),
  excluirSocialMaterial: (id: string) => api.delete(`/api/gc/social/materiais/${id}`),
  criarSocialProducao: (clienteId: string, dados: {
    titulo: string; descricao?: string; status?: GcSocialStatus; editor_id?: string | null; prazo?: string | null; mes?: string
    /** Post avulso: só pra publicar, fora do quadro de produção. */
    avulso?: boolean
  }) => card(api.post<GcSocialProducao>(`/api/gc/clientes/${clienteId}/social/producao`, dados)),
  postsAvulsos: (clienteId: string) => api.get<GcSocialProducao[]>(`/api/gc/clientes/${clienteId}/social/avulsos`).then((l) => l.map(comEnderecoDaApi)),
  atualizarSocialProducao: (id: string, dados: Partial<{
    titulo: string; descricao: string; status: GcSocialStatus; editor_id: string | null; prazo: string | null; mes: string
  }>) => card(api.patch<GcSocialProducao>(`/api/gc/social/producao/${id}`, dados)),
  excluirSocialProducao: (id: string) => api.delete(`/api/gc/social/producao/${id}`),
  /** Agenda (ou reagenda) a postagem do card. base_url é o endereço da API, de onde a Meta baixa a mídia. */
  agendarPostagem: (id: string, dados: { redes: GcRedeSocial[]; formato: string; legenda: string; agendado_para: string }) =>
    card(api.post<GcSocialProducao>(`/api/gc/social/producao/${id}/agendar`, {
      ...dados,
      base_url: (import.meta.env.VITE_API_URL as string | undefined) || window.location.origin,
    })),
  cancelarAgendamento: (id: string) => card(api.delete<GcSocialProducao>(`/api/gc/social/agendamentos/${id}`)),
  /** PDF de apresentação das artes (capa + uma página por imagem). */
  pdfDoSocial: (clienteId: string, dados: { periodo: string; itens: { id: string; titulo: string; texto: string }[]; marcar_enviado?: boolean }) =>
    api.postForBlob(`/api/gc/clientes/${clienteId}/social/pdf`, dados),
  anexarNaProducao: (id: string, anexo: { name: string; type: string; size: number; dataUrl: string; papel?: 'final' | 'referencia' }) =>
    card(api.post<GcSocialProducao>(`/api/gc/social/producao/${id}/anexos`, anexo)),
  /** Vídeo (Reels) até 100MB: vai cru, não em base64. */
  anexarVideo: (id: string, arquivo: File, papel: 'final' | 'referencia' = 'final') =>
    card(api.postRaw<GcSocialProducao>(
      `/api/gc/social/producao/${id}/video?nome=${encodeURIComponent(arquivo.name)}&papel=${papel}`,
      arquivo,
      arquivo.type || 'video/mp4',
    )),
  baixarVideo: (videoId: string) => api.getBlob(`/api/gc/social/video/${videoId}`),
  definirCapaDoAnexo: (id: string, anexoId: string, dataUrl: string) =>
    card(api.post<GcSocialProducao>(`/api/gc/social/producao/${id}/anexos/${anexoId}/capa`, { dataUrl })),
  removerAnexoDaProducao: (id: string, anexoId: string) =>
    card(api.delete<GcSocialProducao>(`/api/gc/social/producao/${id}/anexos/${anexoId}`)),

  // Kanban de demandas
  demandasColunas: () => api.get<GcDemandaColuna[]>('/api/gc/demandas/colunas'),
  criarDemandaColuna: (nome: string) => api.post<GcDemandaColuna>('/api/gc/demandas/colunas', { nome }),
  atualizarDemandaColuna: (id: string, dados: Partial<{ nome: string; concluida: boolean }>) =>
    api.patch<GcDemandaColuna>(`/api/gc/demandas/colunas/${id}`, dados),
  ordenarDemandasColunas: (ids: string[]) => api.put<GcDemandaColuna[]>('/api/gc/demandas/colunas/ordem', { ids }),
  excluirDemandaColuna: (id: string, moverPara?: string) =>
    api.delete(`/api/gc/demandas/colunas/${id}${moverPara ? `?mover_para=${moverPara}` : ''}`),
  demandas: (clienteId?: string) =>
    api.get<GcDemanda[]>(`/api/gc/demandas${clienteId ? `?cliente_id=${clienteId}` : ''}`),
  criarDemanda: (dados: {
    gc_cliente_id: string; titulo: string; descricao?: string; coluna_id?: string
    prioridade?: string; prazo?: string | null; responsavel_id?: string | null
  }) => api.post<GcDemanda>('/api/gc/demandas', dados),
  atualizarDemanda: (id: string, dados: Partial<{
    titulo: string; descricao: string; prioridade: string; prazo: string | null; responsavel_id: string | null
  }>) => api.patch<GcDemanda>(`/api/gc/demandas/${id}`, dados),
  moverDemanda: (id: string, colunaId: string, posicao?: number) =>
    api.post<GcDemanda>(`/api/gc/demandas/${id}/mover`, { coluna_id: colunaId, posicao }),
  excluirDemanda: (id: string) => api.delete(`/api/gc/demandas/${id}`),
}

/** Quanto do checklist do cliente está feito, de 0 a 100. Cliente sem item nenhum dá 0. */
export function progressoDoCliente(c: Pick<GcClienteLista, 'itens_total' | 'itens_concluidos'>): number {
  const total = Number(c.itens_total ?? 0)
  if (!total) return 0
  return Math.round((Number(c.itens_concluidos ?? 0) / total) * 100)
}
