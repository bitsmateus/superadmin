import { toast } from 'sonner'
import { api, onSseEvent } from '@/services/api'
import type { LeadBoard, LeadBoardPage, LeadRow } from '@/types/leadBoard'
import { leadPagesService } from '@/services/leadPages'
import { PAGINA_CRM_TUBARAO, saoAbasJuntas } from '@/lib/abasJuntas'
import { ehQuadroDeFollowUpAgendado } from '@/lib/followUpAgendado'
import { agendamentoLevaPraReuniao, quadroDeReuniaoAgendada } from '@/lib/agendamentoLevaPraReuniao'
import { abaComRegraDeStatus, campoOk, ehSdrDaIa, exigenciasDoStatus, leadCobraMotivo, mesmoStatus, motivoValido, ofereceAgendadoPelaIa, statusExigeMotivo, type CampoDoPopup } from '@/lib/regraDoStatus'

function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  const bytes = new Uint8Array(16)
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes)
  } else {
    for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256)
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

// ---------- Snake ↔ camel ----------

type BoardRow = {
  id: string; name: string; color: string; page: LeadBoardPage; position: number
  created_at: string; is_vendas?: boolean; is_contrato?: boolean
}
function rowToBoard(r: BoardRow): LeadBoard {
  return {
    id: r.id, name: r.name, color: r.color, page: r.page, position: r.position,
    createdAt: r.created_at, isVendas: r.is_vendas ?? false, isContrato: r.is_contrato ?? false,
  }
}
function boardToRow(patch: Partial<LeadBoard>): Record<string, unknown> {
  const row: Record<string, unknown> = {}
  if ('isContrato' in patch) row.is_contrato = patch.isContrato
  if ('name' in patch) row.name = patch.name
  if ('color' in patch) row.color = patch.color
  if ('page' in patch) row.page = patch.page
  if ('position' in patch) row.position = patch.position
  return row
}

type LeadRowRow = {
  prioridade?: string | null; site_empresa?: string | null
  id: string; board_id: string; nome: string; tipo: string; categoria?: string; etiqueta?: string; followup?: string; disparo?: string; origem?: string; agendado_por?: string; nicho?: string; motivo_desqualificacao?: string; contato_de?: string; empresa: string; telefone: string
  dia_contato: string; ligacao: string; status: string; agendamento: string; retornar: string; retornado: boolean
  responsavel: string
  sdr: string; numero: string; dor_cliente: string; numero_atendentes: string; valor_mrr: string
  valor_implementacao: string; fidelidade?: string; notes_count: number; position: number; created_at: string; updated_at: string
  deleted_at: string | null
  delete_reason?: string | null
  fechamento?: string; venda_origem_id?: string | null; venda_revertida?: boolean
  mrr_pendente?: boolean; impl_pendente?: boolean
  observacoes?: string
  veio_do_funil?: boolean
  contrato_assinado?: boolean
  espelho_origem_id?: string | null
  copia_ia_origem_id?: string | null
  espelho_origens_extras?: string[] | null
  entrou_coluna_em?: string | null
  ticket_nx?: string
  closer?: string
  last_note_preview?: string
  last_note_at?: string | null
  meta_lead_id?: string | null
  boas_vindas_enviada_em?: string | null
  boas_vindas_erro?: string | null
  tubarao?: boolean | null
  ia_ativa?: boolean | null
  ia_status?: string | null
  ia_atualizado_em?: string | null
}
function rowToLead(r: LeadRowRow): LeadRow {
  return {
    id: r.id, boardId: r.board_id, nome: r.nome, tipo: r.tipo, categoria: r.categoria ?? '', etiqueta: r.etiqueta ?? '', followup: r.followup ?? '', disparo: r.disparo ?? '', origem: r.origem ?? '', agendadoPor: r.agendado_por ?? '', nicho: r.nicho ?? '', motivoDesqualificacao: r.motivo_desqualificacao ?? '', contatoDe: r.contato_de ?? '', empresa: r.empresa,
    telefone: r.telefone, diaContato: r.dia_contato, ligacao: r.ligacao, status: r.status,
    agendamento: r.agendamento ?? '', retornar: r.retornar,
    retornado: r.retornado ?? false,
    responsavel: r.responsavel, sdr: r.sdr, numero: r.numero,
    dorCliente: r.dor_cliente, numeroAtendentes: r.numero_atendentes, prioridade: r.prioridade ?? '', siteEmpresa: r.site_empresa ?? '',
    valorMrr: r.valor_mrr, valorImplementacao: r.valor_implementacao, fidelidade: r.fidelidade ?? '', notesCount: r.notes_count ?? 0,
    fechamento: r.fechamento ?? '',
    vendaOrigemId: r.venda_origem_id ?? null,
    metaLeadId: r.meta_lead_id ?? null,
    boasVindasEnviadaEm: r.boas_vindas_enviada_em ?? null,
    boasVindasErro: r.boas_vindas_erro ?? null,
    vendaRevertida: r.venda_revertida ?? false,
    position: r.position, createdAt: r.created_at, updatedAt: r.updated_at, deletedAt: r.deleted_at ?? null,
    deleteReason: r.delete_reason ?? null,
    mrrPendente: r.mrr_pendente ?? true,
    implPendente: r.impl_pendente ?? true,
    observacoes: r.observacoes ?? '',
    veioDoFunil: r.veio_do_funil ?? false,
    contratoAssinado: r.contrato_assinado ?? false,
    espelhoOrigemId: r.espelho_origem_id ?? null,
    copiaIaOrigemId: r.copia_ia_origem_id ?? null,
    espelhoOrigensExtras: r.espelho_origens_extras ?? [],
    entrouColunaEm: r.entrou_coluna_em ?? null,
    ticketNx: r.ticket_nx ?? '',
    closer: r.closer ?? '',
    lastNotePreview: r.last_note_preview ?? '',
    lastNoteAt: r.last_note_at ?? null,
    tubarao: r.tubarao ?? false,
    iaAtiva: r.ia_ativa ?? false,
    iaStatus: r.ia_status ?? '',
    iaAtualizadoEm: r.ia_atualizado_em ?? null,
  }
}
function leadToRow(patch: Partial<LeadRow>): Record<string, unknown> {
  const row: Record<string, unknown> = {}
  if ('nome' in patch) row.nome = patch.nome
  if ('tipo' in patch) row.tipo = patch.tipo
  if ('categoria' in patch) row.categoria = patch.categoria
  if ('etiqueta' in patch) row.etiqueta = patch.etiqueta
  // Tubarão é marca manual pela ficha. iaAtiva/iaStatus NÃO entram aqui: quem grava é o n8n, o app só lê.
  if ('tubarao' in patch) row.tubarao = patch.tubarao
  if ('followup' in patch) row.followup = patch.followup
  if ('disparo' in patch) row.disparo = patch.disparo
  if ('origem' in patch) row.origem = patch.origem
  if ('agendadoPor' in patch) row.agendado_por = patch.agendadoPor
  if ('nicho' in patch) row.nicho = patch.nicho
  if ('motivoDesqualificacao' in patch) row.motivo_desqualificacao = patch.motivoDesqualificacao
  if ('contatoDe' in patch) row.contato_de = patch.contatoDe
  if ('empresa' in patch) row.empresa = patch.empresa
  if ('telefone' in patch) row.telefone = patch.telefone
  if ('diaContato' in patch) row.dia_contato = patch.diaContato
  if ('ligacao' in patch) row.ligacao = patch.ligacao
  if ('status' in patch) row.status = patch.status
  if ('fechamento' in patch) row.fechamento = patch.fechamento
  if ('vendaRevertida' in patch) row.venda_revertida = patch.vendaRevertida
  if ('agendamento' in patch) row.agendamento = patch.agendamento
  if ('retornar' in patch) row.retornar = patch.retornar
  if ('retornado' in patch) row.retornado = patch.retornado
  if ('responsavel' in patch) row.responsavel = patch.responsavel
  if ('sdr' in patch) row.sdr = patch.sdr
  if ('numero' in patch) row.numero = patch.numero
  if ('dorCliente' in patch) row.dor_cliente = patch.dorCliente
  if ('numeroAtendentes' in patch) row.numero_atendentes = patch.numeroAtendentes
  if ('valorMrr' in patch) row.valor_mrr = patch.valorMrr
  if ('valorImplementacao' in patch) row.valor_implementacao = patch.valorImplementacao
  if ('fidelidade' in patch) row.fidelidade = patch.fidelidade
  if ('mrrPendente' in patch) row.mrr_pendente = patch.mrrPendente
  if ('implPendente' in patch) row.impl_pendente = patch.implPendente
  if ('observacoes' in patch) row.observacoes = patch.observacoes
  if ('ticketNx' in patch) row.ticket_nx = patch.ticketNx
  if ('veioDoFunil' in patch) row.veio_do_funil = patch.veioDoFunil
  if ('contratoAssinado' in patch) row.contrato_assinado = patch.contratoAssinado
  if ('closer' in patch) row.closer = patch.closer
  if ('boardId' in patch) row.board_id = patch.boardId
  if ('position' in patch) row.position = patch.position
  if ('createdAt' in patch) row.created_at = patch.createdAt
  return row
}

// ---------- Cache ----------

let boards: LeadBoard[] = []
let rows: LeadRow[] = []

const subs = new Set<() => void>()
function notify() { for (const fn of subs) fn() }

let booted = false
let bootingPromise: Promise<void> | null = null
let unsubSse: (() => void) | null = null

export function isLeadBoardsBooted(): boolean { return booted }

export async function bootLeadBoards(): Promise<void> {
  if (bootingPromise) return bootingPromise
  bootingPromise = (async () => {
    try {
      const [boardsRes, rowsRes] = await Promise.allSettled([
        api.get<BoardRow[]>('/api/lead-boards'),
        api.get<LeadRowRow[]>('/api/lead-rows'),
      ])
      if (boardsRes.status === 'fulfilled') {
        boards = boardsRes.value.map(rowToBoard).sort((a, b) => a.position - b.position)
      }
      if (rowsRes.status === 'fulfilled') rows = rowsRes.value.map(rowToLead)

      subscribeRealtime()
      booted = true
      notify()
    } catch (err) {
      console.error('[leadBoards] boot crash', err)
    }
  })()
  return bootingPromise
}

export async function teardownLeadBoards(): Promise<void> {
  unsubSse?.(); unsubSse = null
  boards = []; rows = []
  booted = false; bootingPromise = null
  notify()
}

async function reloadBoards() {
  try {
    const fresh = await api.get<BoardRow[]>('/api/lead-boards')
    boards = fresh.map(rowToBoard).sort((a, b) => a.position - b.position)
    notify()
  } catch { /* silent — próxima mudança real corrige o cache */ }
}

async function reloadRows() {
  try {
    const fresh = await api.get<LeadRowRow[]>('/api/lead-rows')
    rows = fresh.map(rowToLead)
    notify()
  } catch { /* silent — próxima mudança real corrige o cache */ }
}

function subscribeRealtime() {
  if (unsubSse) return
  unsubSse = onSseEvent((table, type, data) => {
    if (table === 'lead_boards') {
      if (type === 'DELETE') {
        const id = (data as { id?: string }).id
        if (id) boards = boards.filter((b) => b.id !== id)
        notify()
        return
      }
      // Payload grande demais chega truncado só com {id} — recarrega a lista
      // inteira em vez de gravar um quadro incompleto no cache.
      const row = data as Partial<BoardRow>
      if (typeof row.name !== 'string') { void reloadBoards(); return }
      const next = rowToBoard(row as BoardRow)
      const idx = boards.findIndex((b) => b.id === next.id)
      if (idx === -1) boards = [...boards, next]
      else { const copy = boards.slice(); copy[idx] = next; boards = copy }
      boards = boards.slice().sort((a, b) => a.position - b.position)
      notify()
    } else if (table === 'lead_rows') {
      if (type === 'DELETE') {
        const id = (data as { id?: string }).id
        if (id) rows = rows.filter((r) => r.id !== id)
        notify()
        return
      }
      const row = data as Partial<LeadRowRow>
      if (typeof row.nome !== 'string') { void reloadRows(); return }
      // Exclusão é soft delete (UPDATE com deleted_at preenchido) — some do cache dos
      // ativos igual a um DELETE de verdade; restaurar (deleted_at volta a null) recai
      // no ramo de baixo e a linha volta a aparecer normal.
      if (row.deleted_at) {
        rows = rows.filter((r) => r.id !== row.id)
        notify()
        return
      }
      const next = rowToLead(row as LeadRowRow)
      const idx = rows.findIndex((r) => r.id === next.id)
      if (idx === -1) rows = [...rows, next]
      else { const copy = rows.slice(); copy[idx] = next; rows = copy }
      notify()
    }
  })
}

// ---------- Public API ----------

/** Monta a linha local (otimista) e dispara o POST — devolve os dois, pra `createRow` (dispara e
 * esquece) e `createRowAwaited` (importação, que precisa saber quando o lead JÁ EXISTE no banco
 * antes de criar anotações que referenciam esse id) reusarem a mesma lógica. */
function buildAndPostRow(boardId: string, initial?: Partial<LeadRow>): { row: LeadRow; promise: Promise<void> } {
  const boardRows = rows.filter((r) => r.boardId === boardId)
  const position = boardRows.length ? Math.max(...boardRows.map((r) => r.position)) + 1 : 0
  const now = new Date().toISOString()
  const row: LeadRow = {
    id: uuid(), boardId, nome: '', tipo: '', categoria: '', etiqueta: '', followup: '', disparo: '', origem: '', agendadoPor: '', nicho: '', motivoDesqualificacao: '', contatoDe: '', empresa: '', telefone: '', diaContato: '', ligacao: '0',
    status: '', agendamento: '', retornar: '', retornado: false, responsavel: '', sdr: '', numero: '',
    dorCliente: '', numeroAtendentes: '', prioridade: '', siteEmpresa: '', valorMrr: '', valorImplementacao: '', fidelidade: '', notesCount: 0,
    fechamento: '', vendaOrigemId: null, vendaRevertida: false, espelhoOrigemId: null, copiaIaOrigemId: null, espelhoOrigensExtras: [], entrouColunaEm: now, ticketNx: '', closer: '',
    lastNotePreview: '', lastNoteAt: null,
    position, createdAt: now, updatedAt: now, deletedAt: null, deleteReason: null,
    mrrPendente: true, implPendente: true, observacoes: '', veioDoFunil: false,
    contratoAssinado: false, tubarao: false, iaAtiva: false, iaStatus: '', iaAtualizadoEm: null, ...initial,
  }
  rows = [...rows, row]
  notify()

  const promise = api.post('/api/lead-rows', { id: row.id, board_id: boardId, position, ...leadToRow(row) })
    .then(() => undefined)
    .catch((err) => {
      rows = rows.filter((r) => r.id !== row.id)
      notify()
      throw err
    })

  return { row, promise }
}

// ---------- Regra do status ----------
// Mudar o lead pra certos status exige campos preenchidos (ver exigenciasDoStatus e a regra do motivo). Quem pede é
// o popup montado no Layout (PopupDadosDoStatus). Sem ele registrado, a mudança segue e o servidor recusa se faltar.
export type PedidoDeDadoDoStatus = {
  nome: string
  status: string
  /** Os campos que faltam (na ordem em que aparecem no popup). */
  campos: CampoDoPopup[]
  /** O que o lead já tem, pra vir preenchido. */
  valores: Partial<Record<CampoDoPopup, string>>
  /** Mostra a opção "Foi a IA Luiza que agendou" (Reunião agendada no CRM de um SDR). */
  oferecerIa?: boolean
  /** Marcando a IA, a lead ganha cópia no CRM IA LUIZA (não no CRM ARTHUR: lá a Luiza é uma aba da mesma tela). */
  copiaNaIa?: boolean
  /** A lead já está marcada como agendada pela IA (vem com a opção ligada). */
  iaJaMarcada?: boolean
}
/** O que o popup devolve: os campos preenchidos (e o SDR, se a opção da IA mudou), ou null se cancelou. */
export type RespostaDoPedido = Partial<Record<CampoDoPopup, string>> & { sdr?: string }
let pedirDadoDoStatus: ((p: PedidoDeDadoDoStatus) => Promise<RespostaDoPedido | null>) | null = null
/** Leads com o popup de "Reunião agendada" aberto por terem preenchido o Agendamento (não abre de novo a cada clique). */
const agendandoAgora = new Set<string>()
export function registrarPedidoDeDadoDoStatus(fn: (p: PedidoDeDadoDoStatus) => Promise<RespostaDoPedido | null>): () => void {
  pedirDadoDoStatus = fn
  return () => { if (pedirDadoDoStatus === fn) pedirDadoDoStatus = null }
}

type LeadParaRegra = Pick<LeadRow, 'boardId' | 'status' | 'createdAt' | 'metaLeadId' | CampoDoPopup>

/** Os campos que faltam pra essa mudança de status, ou null se pode seguir. */
function exigenciaDaMudanca(atual: LeadParaRegra | null, patch: Partial<LeadRow>): { status: string; campos: CampoDoPopup[]; oferecerIa: boolean; copiaNaIa?: boolean } | null {
  const quadroDestino = boards.find((b) => b.id === (patch.boardId ?? atual?.boardId))
  if (!quadroDestino) return null
  // O status novo: o que veio no patch ou, ao trocar de quadro, o nome do quadro (o servidor alinha o status a ele).
  const statusNovo = typeof patch.status === 'string' ? patch.status : patch.boardId ? quadroDestino.name : null
  if (!statusNovo) return null
  if (atual && mesmoStatus(atual.status, statusNovo)) return null
  const final = (c: CampoDoPopup) => (c in patch ? (patch[c] as string | undefined) : atual?.[c]) ?? ''
  // Origem vazia ("não informado") não passa de "Primeiro contato", em qualquer aba do Comercial (lead do anúncio já é
  // Meta). Mesma regra do servidor (faltaDadoDoStatus).
  const pedeOrigem = !(atual?.metaLeadId ?? patch.metaLeadId) && !final('origem').trim() && depoisDoPrimeiroContato(quadroDestino)
  const comOrigem = (campos: CampoDoPopup[]) => (pedeOrigem && !campos.includes('origem') ? [...campos, 'origem' as CampoDoPopup] : campos)
  const soOrigem = pedeOrigem ? { status: statusNovo, campos: ['origem'] as CampoDoPopup[], oferecerIa: false } : null
  // Lead que entrou de outubro/2026 pra frente (anúncio ou manual) indo pra Disparo em massa / Perdidos /
  // Desqualificado: precisa do motivo (em qualquer aba). Os mais antigos não são cobrados.
  if (atual && leadCobraMotivo(atual.createdAt) && statusExigeMotivo(statusNovo)) {
    return motivoValido(final('motivoDesqualificacao'))
      ? soOrigem
      : { status: statusNovo, campos: comOrigem(['motivoDesqualificacao']), oferecerIa: false }
  }
  const aba = leadPagesService.getAll().find((p) => p.id === quadroDestino.page)
  if (!abaComRegraDeStatus(aba?.name ?? '', quadroDestino.page)) return soOrigem
  const regra = exigenciasDoStatus(statusNovo)
  if (!regra) return soOrigem
  const campos: CampoDoPopup[] = comOrigem([
    // "sempre": pergunta a não ser que a própria mudança já traga o dado.
    ...regra.sempre.filter((c) => !campoOk(c, patch[c] as string | undefined)),
    // "seFaltar": só se o lead não tem. Origem de lead do anúncio já é Meta.
    ...regra.seFaltar.filter((c) => !(c === 'origem' && atual?.metaLeadId) && !campoOk(c, final(c))),
  ])
  return campos.length
    ? {
        status: statusNovo, campos, oferecerIa: ofereceAgendadoPelaIa(statusNovo, aba?.name ?? '', quadroDestino.page),
        // CRM TUBARAO (o antigo crm-outbound e o novo): a lead da IA fica só lá, sem cópia no CRM IA LUIZA.
        copiaNaIa: !saoAbasJuntas(quadroDestino.page, 'crm-ia-luiza') && quadroDestino.page !== 'crm-outbound'
          && quadroDestino.page !== PAGINA_CRM_TUBARAO,
      }
    : null
}

/** O quadro fica depois de "Primeiro contato" na aba dele (ordem dos quadros)? Só no Comercial, fora Vendas/Contrato. */
function depoisDoPrimeiroContato(quadro: LeadBoard): boolean {
  if (quadro.isVendas || quadro.isContrato) return false
  // "Leads Frios" é um Primeiro contato à parte: entra nele sem pedir a origem.
  if (/^leadsfrio|^leadfrio/.test(normalizaNomeDoQuadro(quadro.name))) return false
  if (leadPagesService.getAll().find((p) => p.id === quadro.page)?.section !== 'comercial') return false
  const primeiro = boards
    .filter((b) => b.page === quadro.page && /^primeirocontato/.test(normalizaNomeDoQuadro(b.name)))
    .sort((a, b) => a.position - b.position)[0]
  return !!primeiro && quadro.position > primeiro.position
}

function normalizaNomeDoQuadro(s: string): string {
  return (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
}

function valoresDoLead(l: Partial<LeadRow> | null): Partial<Record<CampoDoPopup, string>> {
  if (!l) return {}
  return {
    agendamento: l.agendamento ?? '', agendadoPor: l.agendadoPor ?? '', retornar: l.retornar ?? '', origem: l.origem ?? '',
    valorMrr: l.valorMrr ?? '', valorImplementacao: l.valorImplementacao ?? '', fidelidade: l.fidelidade ?? '', motivoDesqualificacao: l.motivoDesqualificacao ?? '',
  }
}

export const leadBoardsService = {
  subscribe(fn: () => void): () => void { subs.add(fn); return () => { subs.delete(fn) } },

  getBoards(): LeadBoard[] { return boards },

  /** Recarrega os quadros na hora (sem esperar o SSE) — usado depois de mutações em lote no
   * back (ex.: duplicar uma aba inteira) pra garantir que o cache já chega atualizado. */
  reloadBoards,
  /** Recarrega as linhas na hora (sem esperar o SSE) — rede de segurança pra telas que dependem
   * de uma linha criada pelo BACKEND (ex.: venda sincronizada automaticamente ao marcar
   * "Vendido" num CRM), onde não existe otimismo local de "acabei de criar isso aqui". */
  reloadRows,
  getRows(): LeadRow[] { return rows },
  getRowsByBoard(boardId: string): LeadRow[] {
    return rows.filter((r) => r.boardId === boardId).sort((a, b) => a.position - b.position)
  },

  createBoard(name: string, color = '#4F8EF7', page: LeadBoardPage = 'novos_leads'): LeadBoard {
    const pageBoards = boards.filter((b) => b.page === page)
    const position = pageBoards.length ? Math.max(...pageBoards.map((b) => b.position)) + 1 : 0
    const board: LeadBoard = {
      id: uuid(), name, color, page, position, createdAt: new Date().toISOString(), isVendas: false,
      isContrato: false,
    }
    boards = [...boards, board].sort((a, b) => a.position - b.position)
    notify()

    void (async () => {
      try {
        await api.post('/api/lead-boards', { id: board.id, name: board.name, color: board.color, page: board.page, position: board.position })
      } catch (err) {
        boards = boards.filter((b) => b.id !== board.id)
        notify()
        toast.error('Falha ao criar quadro: ' + (err as Error).message)
      }
    })()

    return board
  },

  /** Elege este quadro como o que recebe as vendas (tira a marca de qualquer outro). */
  async setVendasBoard(id: string): Promise<void> {
    await api.post(`/api/lead-boards/${id}/set-vendas`, {})
    boards = boards.map((b) => ({ ...b, isVendas: b.id === id }))
    notify()
  },

  updateBoard(id: string, patch: Partial<LeadBoard>): void {
    const idx = boards.findIndex((b) => b.id === id)
    if (idx === -1) return
    const prev = boards[idx]
    const next = { ...prev, ...patch }
    const copy = boards.slice(); copy[idx] = next
    boards = copy.sort((a, b) => a.position - b.position)
    notify()

    void (async () => {
      try {
        await api.patch(`/api/lead-boards/${id}`, boardToRow(patch))
      } catch (err) {
        const rollback = boards.slice()
        const ridx = rollback.findIndex((b) => b.id === id)
        if (ridx !== -1) rollback[ridx] = prev
        boards = rollback
        notify()
        toast.error('Falha ao salvar quadro: ' + (err as Error).message)
      }
    })()
  },

  async deleteBoard(id: string): Promise<void> {
    const prevBoards = boards
    const prevRows = rows
    boards = boards.filter((b) => b.id !== id)
    rows = rows.filter((r) => r.boardId !== id)
    notify()

    try {
      await api.delete(`/api/lead-boards/${id}`)
    } catch (err) {
      boards = prevBoards
      rows = prevRows
      notify()
      toast.error('Falha ao excluir quadro: ' + (err as Error).message)
    }
  },

  /** Igual createRow, mas se o lead já nasce em "Reunião agendada"/"Proposta enviada" num CRM do Arthur/Luis,
   * pede antes a data e o horário (sem confirmar, não cria). */
  async createRowComRegra(boardId: string, initial: Partial<LeadRow>): Promise<LeadRow | null> {
    const exig = exigenciaDaMudanca(null, { ...initial, boardId })
    if (exig && pedirDadoDoStatus) {
      const resposta = await pedirDadoDoStatus({
        nome: initial.nome || 'Lead novo', status: exig.status, campos: exig.campos, valores: valoresDoLead(initial),
        oferecerIa: exig.oferecerIa, copiaNaIa: exig.copiaNaIa, iaJaMarcada: ehSdrDaIa(initial.sdr),
      })
      if (!resposta) return null
      return leadBoardsService.createRow(boardId, { ...initial, ...resposta })
    }
    return leadBoardsService.createRow(boardId, initial)
  },

  createRow(boardId: string, initial?: Partial<LeadRow>): LeadRow {
    const { row, promise } = buildAndPostRow(boardId, initial)
    promise.catch((err) => toast.error('Falha ao criar lead: ' + (err as Error).message))
    return row
  },

  /** Igual `createRow`, mas só resolve depois que o lead JÁ EXISTE no banco — usado na
   * importação de planilha, que precisa criar anotações vinculadas a esse id logo em seguida
   * (criar a anotação antes do lead existir no servidor derrubaria a foreign key). */
  async createRowAwaited(boardId: string, initial?: Partial<LeadRow>): Promise<LeadRow> {
    const { row, promise } = buildAndPostRow(boardId, initial)
    await promise
    return row
  },

  /** Ajuste local do contador de anotações — sem chamada à API (o trigger do banco já persiste). */
  bumpNotesCount(rowId: string, delta: number): void {
    const idx = rows.findIndex((r) => r.id === rowId)
    if (idx === -1) return
    const copy = rows.slice()
    copy[idx] = { ...copy[idx], notesCount: Math.max(0, copy[idx].notesCount + delta) }
    rows = copy
    notify()
  },

  updateRow(id: string, patchOriginal: Partial<LeadRow>): void {
    const idx = rows.findIndex((r) => r.id === id)
    if (idx === -1) return
    const prev = rows[idx]
    // Entrando no "Follow-up Agendado": a data nova ainda não foi retornada (desmarca o "retornado" de um retorno antigo).
    const destino = patchOriginal.boardId && patchOriginal.boardId !== prev.boardId ? boards.find((b) => b.id === patchOriginal.boardId) : undefined
    let patch: Partial<LeadRow> = destino && ehQuadroDeFollowUpAgendado(destino.name) && prev.retornado && !('retornado' in patchOriginal)
      ? { ...patchOriginal, retornado: false } : patchOriginal
    // Preencheu o Agendamento (ficha ou lista) de um lead que ainda não chegou na reunião: vai junto pro quadro
    // "Reunião agendada" da aba — o servidor acerta o Status pelo quadro. O popup abre UMA vez, com a data escolhida
    // pra conferir o horário (o calendário salva a cada clique: dia, depois hora) e o que faltar (Agendado por…).
    let agendamentoSugerido: string | undefined
    if ('agendamento' in patch && !('status' in patch) && !('boardId' in patch) && agendamentoLevaPraReuniao(prev, patch.agendamento)) {
      const page = boards.find((b) => b.id === prev.boardId)?.page
      const reuniao = page ? quadroDeReuniaoAgendada(boards, page) : undefined
      if (reuniao && reuniao.id !== prev.boardId && pedirDadoDoStatus) {
        if (agendandoAgora.has(id)) return
        agendamentoSugerido = patch.agendamento
        const { agendamento: _, ...resto } = patch
        patch = { ...resto, boardId: reuniao.id }
      }
    }
    // Entrando em "Reunião agendada"/"Proposta enviada" (CRM do Arthur/Luis): antes pede a data e o horário no
    // popup. Sem confirmar, o lead fica onde estava. Se o próprio patch já traz o dado, segue direto.
    const exig = exigenciaDaMudanca(prev, patch)
    // Sem popup nessa aba: a data escolhida vai direto junto com a troca de quadro.
    if (agendamentoSugerido && !exig) patch = { ...patch, agendamento: agendamentoSugerido }
    if (exig && pedirDadoDoStatus) {
      if (agendamentoSugerido) agendandoAgora.add(id)
      void pedirDadoDoStatus({
        nome: prev.nome || prev.empresa || 'Lead sem nome', status: exig.status, campos: exig.campos,
        // Só o que o patch traz de fato por cima do lead (o resto vem preenchido com o que ele já tem).
        valores: {
          ...valoresDoLead(prev),
          ...Object.fromEntries(Object.entries(valoresDoLead(patch as Partial<LeadRow>)).filter(([k, v]) => v && k in patch)),
          ...(agendamentoSugerido ? { agendamento: agendamentoSugerido } : {}),
        },
        oferecerIa: exig.oferecerIa, copiaNaIa: exig.copiaNaIa, iaJaMarcada: ehSdrDaIa(patch.sdr ?? prev.sdr),
      }).then((resposta) => {
        agendandoAgora.delete(id)
        // O popup pode não ter pedido a data (só a origem, por ex.): a escolhida no calendário vai junto.
        if (resposta) leadBoardsService.updateRow(id, { ...patch, ...(agendamentoSugerido ? { agendamento: agendamentoSugerido } : {}), ...resposta })
      })
      return
    }
    const agora = new Date().toISOString()
    // Trocou de quadro: o banco grava a entrada na coluna nova agora — o card já vai pro fim do "Disparo em massa".
    const trocouDeQuadro = !!patch.boardId && patch.boardId !== prev.boardId
    const next = { ...prev, ...patch, ...(trocouDeQuadro ? { entrouColunaEm: agora } : {}), updatedAt: agora }
    const copy = rows.slice(); copy[idx] = next; rows = copy
    notify()

    void (async () => {
      try {
        const salvo = await api.patch<LeadRowRow>(`/api/lead-rows/${id}`, leadToRow(patch))
        // O servidor acerta o Status junto quando a lead troca de quadro (Grupo e Status são a
        // mesma informação, ver statusDoQuadro no back). Como a atualização aqui é otimista e não
        // relê a linha, sem isso a etiqueta só aparecia certa depois de recarregar a página.
        if (!('status' in patch) && salvo?.status !== undefined) {
          const atual = rows.findIndex((r) => r.id === id)
          if (atual !== -1 && rows[atual].status !== salvo.status) {
            const sincronizado = rows.slice()
            sincronizado[atual] = { ...sincronizado[atual], status: salvo.status }
            rows = sincronizado
            notify()
          }
        }
      } catch (err) {
        const rollback = rows.slice()
        const ridx = rollback.findIndex((r) => r.id === id)
        if (ridx !== -1) rollback[ridx] = prev
        rows = rollback
        notify()
        toast.error('Falha ao salvar: ' + (err as Error).message)
      }
    })()
  },

  /**
   * Grava a ordem manual de um quadro: `ids` na ordem final, renumerados 0, 1, 2… no servidor.
   *
   * Aplica na hora na tela e salva depois (uma requisição só). Se o servidor recusar, recarrega —
   * é melhor a lista voltar pro que está salvo do que ficar numa ordem que não existe no banco.
   */
  reorderRows(boardId: string, ids: string[]): void {
    const posicaoNova = new Map(ids.map((id, i) => [id, i]))
    const copy = rows.map((r) => {
      const pos = posicaoNova.get(r.id)
      return pos === undefined || r.position === pos ? r : { ...r, position: pos }
    })
    rows = copy
    notify()

    void api.post('/api/lead-rows/reorder', { boardId, ids }).catch((err) => {
      toast.error('Falha ao salvar a ordem: ' + (err as Error).message)
      void reloadRows()
    })
  },

  /** Soft delete — o back só marca deleted_at, a linha continua no banco pra dar pra
   * restaurar depois pela Lixeira (ver getTrash/restoreRow). `reason` fica salvo em
   * delete_reason (só a aba Vendas pede motivo hoje). */
  async deleteRow(id: string, reason?: string): Promise<void> {
    const prev = rows
    rows = rows.filter((r) => r.id !== id)
    notify()

    try {
      await api.delete(`/api/lead-rows/${id}`, reason !== undefined ? { reason } : undefined)
    } catch (err) {
      rows = prev
      notify()
      toast.error('Falha ao remover lead: ' + (err as Error).message)
    }
  },

  /** Busca os leads excluídos (Lixeira) — não fica em cache, é sob demanda toda vez que abre. */
  async getTrash(): Promise<LeadRow[]> {
    const fresh = await api.get<LeadRowRow[]>('/api/lead-rows?trash=1')
    return fresh.map(rowToLead)
  },

  /** Tira da Lixeira — a linha volta a aparecer no quadro (o cache de ativos se atualiza
   * sozinho pelo realtime, já que restaurar também é um UPDATE de lead_rows). */
  async restoreRow(id: string): Promise<void> {
    await api.post(`/api/lead-rows/${id}/restore`, {})
  },
}
