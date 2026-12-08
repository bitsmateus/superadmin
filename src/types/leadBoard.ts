/**
 * Tipos do quadro de leads (Comercial > Novos Leads, estilo Monday).
 *
 * Convenção: snake_case dentro do banco, camelCase do lado do app.
 * O service mapeia um pro outro.
 */

/** Aba do Comercial onde o quadro aparece — id de uma lead_page (gerenciável por admin). */
export type LeadBoardPage = string

/** Qual menu lateral mostra a aba — 'comercial' (padrão) ou 'demandas' (pipes por cliente, menu
 * próprio). Mesma estrutura de quadros/kanban por trás dos dois, só o lugar no menu muda. */
export type LeadPageSection = 'comercial' | 'demandas'

/** Aba do Comercial (Novos Leads, CRM NX Luis, CRM NX Arthur, e as que um admin criar/duplicar
 * depois). Admin pode duplicar (só a estrutura de quadros, sem leads) e arquivar/restaurar. */
export interface LeadPage {
  id: string
  name: string
  position: number
  archivedAt: string | null
  /** Aba marcada como bloco de notas — renderiza NotasView (uma nota por dia, com formatação
   * básica) em vez do quadro genérico de captação de leads. */
  isNotas: boolean
  section: LeadPageSection
  /** Pessoa vinculada à aba (Demandas): nome||email, igual ao responsável dos eventos da agenda. */
  responsavel: string
  /** Aba de Demandas que aparece como sub-aba do Pipeline do Suporte (/pipeline/crm/:id), fora do menu Demandas. */
  noPipeline: boolean
}

export interface LeadBoard {
  id: string
  name: string
  color: string
  page: LeadBoardPage
  position: number
  createdAt: string
  /** Quadro que recebe as oportunidades quando um lead vira "Vendido". Só um no sistema. */
  isVendas: boolean
  /** Quadro que renderiza a ContratoView (geração de contrato a partir do CNPJ) em vez do quadro
   * genérico. Sem exclusividade — pode ter mais de um no sistema. */
  isContrato: boolean
}

export interface LeadRow {
  id: string
  boardId: string
  nome: string
  tipo: string
  /** Categoria da demanda do suporte (SUPORTE / CONFIGURAÇÃO NOVA / CONFIGURAÇÃO NOVO CLIENTE). Vazia fora do CRM do suporte e nos cards antigos. */
  categoria: string
  /** Etiqueta colorida do card (urgente/médio/baixo...), por aba — separada do Tipo. */
  etiqueta: string
  /** Cadência do quadro "Follow-up Propostas" (D1, D3, D5…) — só nos CRMs normais do Arthur e do Luis. */
  followup: string
  /** Cadência do quadro "Disparo em massa" (D7, D14, D30…) — mesmos CRMs. */
  disparo: string
  /** De onde o lead veio (meta, bio, site, indicacao, outros). Vazio = não informado; lead com anúncio ligado é Meta. */
  origem: string
  /** Nicho REAL do lead (resposta do formulário do Meta ou marcado à mão) — aba Tráfego compara com o mirado. */
  nicho: string
  /** Motivo (lista fechada) de o lead ter sido desqualificado — vazio = lead válido. */
  motivoDesqualificacao: string
  /** Quadro Leads Frios (CRM do Luis): 'dono' (dono da empresa) ou 'comercial' (número comercial dela). Vazio = não informado. */
  contatoDe: string
  empresa: string
  telefone: string
  diaContato: string
  ligacao: string
  status: string
  /** Dia em que o SDR agendou a reunião com o lead. */
  agendamento: string
  /** Por onde a reunião foi agendada (WhatsApp Business SDR, WhatsApp Comercial, Ligação, Social Selling, Outbound). */
  agendadoPor: string
  retornar: string
  retornado: boolean
  responsavel: string
  sdr: string
  numero: string
  dorCliente: string
  numeroAtendentes: string
  /** Resposta do formulário do Meta a "Quando você quer colocar isso pra rodar?", como veio. Vazio = sem resposta. */
  prioridade: string
  /** Instagram ou site da empresa (formulário do Meta). */
  siteEmpresa: string
  valorMrr: string
  valorImplementacao: string
  /** Fidelidade do contrato fechado (texto livre). Obrigatória pra marcar como Vendido. */
  fidelidade: string
  /** Data de fechamento da venda (yyyy-mm-dd). Só preenchida em oportunidades. */
  fechamento: string
  /** Lead que gerou esta oportunidade. null = venda lançada à mão pelo botão "Registrar venda". */
  vendaOrigemId: string | null
  /** Venda desfeita (o lead saiu de "Vendido"). Fica no quadro, mas fora dos totais. */
  vendaRevertida: boolean
  notesCount: number
  /** Prévia (texto puro, sem HTML) da última Atualização desse lead — pro card do Kanban mostrar
   * sem precisar abrir o histórico. Vazia = nenhuma nota ainda. */
  lastNotePreview: string
  lastNoteAt: string | null
  position: number
  createdAt: string
  updatedAt: string
  /** Preenchido quando o lead está na Lixeira (soft delete) — null = ativo. */
  deletedAt: string | null
  /** Motivo informado ao excluir uma venda (aba Vendas) — null pra lead comum. */
  deleteReason: string | null
  /** Marca manual (ninguém calcula, só a pessoa liga/desliga) de pagamento pendente — usada só
   * na aba Vendas, pro fundo amarelo do valor. Default true: nasce pendente até confirmar. */
  mrrPendente: boolean
  implPendente: boolean
  /** Comentário livre pro controle manual — só aparece/edita na aba Vendas (ex.: "paga metade
   * metade", condição especial negociada). Não é uma coluna do quadro Monday-style. */
  observacoes: string
  /** Marca manual (só a pessoa liga/desliga, na aba Vendas) se essa venda veio do funil (SDR
   * agendou/trabalhou o lead) ou foi avulsa de verdade (indicação, cliente antigo voltando, etc).
   * venda_origem_id sozinho não dá conta disso: na prática quase toda venda é registrada à mão
   * pelo botão "Registrar venda" mesmo vindo do funil, então o vínculo automático fica vazio. */
  veioDoFunil: boolean
  /** Id do lead no Meta Ads — só existe em lead que chegou pelo formulário do anúncio. */
  metaLeadId?: string | null
  /** Quando o template de boas-vindas (WhatsApp) saiu pro lead do tráfego; null = não enviado. */
  boasVindasEnviadaEm?: string | null
  /** Motivo da falha do último envio de boas-vindas, se houve. */
  boasVindasErro?: string | null
  /** Marca manual (só a pessoa liga/desliga, na aba Vendas) se o contrato dessa venda já foi
   * assinado ou ainda está pendente — mesmo padrão de veioDoFunil, sem data nem checklist. */
  contratoAssinado: boolean
  /** Espelho CRM ARTHUR -> CRM LUIS CLOSER: nas cópias, o id da lead original do Arthur; null em
   * lead comum. Serve pras métricas não contarem a mesma lead duas vezes. */
  espelhoOrigemId: string | null
  /** Lead que a IA Luiza agendou no CRM de outro SDR: na cópia dela no CRM IA LUIZA, o id da lead original; null
   * em lead comum. Os painéis gerais deixam a cópia de fora, pra não contar a mesma lead duas vezes. */
  copiaIaOrigemId: string | null
  /** Card do closer com mais de uma origem (a mesma lead no CRM ARTHUR e no CRM IA LUIZA): as outras origens, além
   * do espelhoOrigemId. As Atualizações delas aparecem no card também. */
  espelhoOrigensExtras: string[]
  /** Quando o card entrou no quadro (coluna) em que está agora — o banco grava a cada troca. null nos antigos, de
   * antes de existir o campo. Ordena a coluna "Disparo em massa" (ver compararPorEntradaNaColuna). */
  entrouColunaEm: string | null
  /** Número do ticket na NX (atendimento que gerou o card). */
  ticketNx: string
  /** Quem FECHOU a venda (só a aba Vendas usa). Diferente do SDR = a venda também gera a comissão
   * de fechamento pra essa pessoa; vazio ou igual ao SDR = só a comissão de SDR. */
  closer: string
  /** Lead "de Tubarão" (DDD 48 ou Tipo começando com "tubarao"). Antes dava pra saber pelo card estar na aba CRM
   * TUBARAO; com a junção dela dentro do CRM LUIS ATUALIZADO, é esta marca que diz. */
  tubarao: boolean
  /** A IA Luiza está com a lead agora (atendendo ou mandando mensagem). Quem liga e desliga é o n8n, pela API de
   * integração: o app só mostra. */
  iaAtiva: boolean
  /** O que a Luiza está fazendo, em uma linha ("atendendo", "cadência 3º dia", "parada: atendente no ticket"). */
  iaStatus: string
  /** Quando o iaAtiva/iaStatus mudou pela última vez. null = a Luiza nunca mexeu nesta lead. */
  iaAtualizadoEm: string | null
}

/**
 * Campos de texto do lead — os que viram coluna editável na tabela do quadro.
 *
 * Fora da lista ficam os que não são string ou não se editam ali: id/boardId/position/datas,
 * `retornado` (booleano) e os de controle da venda (`vendaOrigemId`, `vendaRevertida`), que o
 * sistema preenche sozinho quando o lead vira "Vendido". `fechamento` fica DENTRO porque é uma
 * data que o time ajusta à mão na aba Vendas.
 */
export type LeadRowField = Exclude<
  keyof LeadRow,
  | 'id' | 'boardId' | 'position' | 'createdAt' | 'updatedAt' | 'notesCount' | 'retornado'
  | 'lastNotePreview' | 'lastNoteAt'
  | 'deletedAt' | 'deleteReason' | 'vendaOrigemId' | 'vendaRevertida' | 'mrrPendente' | 'implPendente'
  | 'observacoes' | 'veioDoFunil' | 'contratoAssinado' | 'espelhoOrigemId' | 'copiaIaOrigemId' | 'espelhoOrigensExtras' | 'entrouColunaEm' | 'closer' | 'metaLeadId'
  | 'boasVindasEnviadaEm' | 'boasVindasErro'
  // Marca booleana (Tubarão) e o que a Luiza está fazendo: não são colunas de texto do quadro — não entram na
  // importação nem na exportação CSV, e `iaAtiva`/`iaStatus`/`iaAtualizadoEm` só o n8n escreve.
  | 'tubarao' | 'iaAtiva' | 'iaStatus' | 'iaAtualizadoEm'
>

/** Arquivo anexado a uma atualização (imagem/PDF), guardado como data URL. */
export interface LeadNoteAttachment {
  id: string
  name: string
  type: string
  size: number
  dataUrl: string
}

/** Anotação/atualização do bloco lateral de um lead (estilo "Updates" do Monday). */
export interface LeadNote {
  id: string
  leadRowId: string
  authorId: string | null
  authorName: string
  content: string
  attachments: LeadNoteAttachment[]
  createdAt: string
}

/** Tipo de evento gravado automaticamente na linha do tempo do lead. */
export type LeadEventType =
  | 'created' | 'status' | 'dia_contato' | 'sdr' | 'board' | 'retornado' | 'template_sent' | 'template_failed'
  | 'tipo' | 'ligacao' | 'followup' | 'disparo' | 'reuniao' | 'retorno'
  // Campos editados (de -> para) e exclusão/restauração do card — ver server/src/lib/linhaDoTempo.ts.
  | 'agendamento' | 'retornar' | 'valor_mrr' | 'valor_implementacao' | 'fidelidade' | 'numero_atendentes' | 'origem' | 'nicho'
  | 'motivo_desqualificacao' | 'agendado_por' | 'nome' | 'empresa' | 'telefone' | 'dor_cliente' | 'closer'
  | 'excluido' | 'restaurado'

/** Entrada da linha do tempo automática — gravada pelo backend a cada mudança relevante. */
export interface LeadEvent {
  id: string
  leadRowId: string
  type: LeadEventType
  fromValue: string | null
  toValue: string | null
  actorName: string
  createdAt: string
}

/** Campos que usam etiqueta colorida selecionável (estilo Monday) em vez de texto livre. */
export type LeadLabelField = 'tipo' | 'diaContato' | 'status' | 'sdr' | 'ligacao' | 'etiqueta' | 'followup' | 'disparo'

export interface LeadLabel {
  id: string
  field: LeadLabelField
  name: string
  color: string
  position: number
  /** Aba dona da etiqueta — null só pra "sdr", que continua global. */
  pageId: string | null
  createdAt: string
}
