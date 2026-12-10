import * as React from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import {
  compararPorEntradaNaColuna, ehColunaDeDisparo, ehSdrDaIa, mesmoStatus, origemMostraSelo, quadroDoStatus, rotuloDaOrigem,
} from '@/lib/regraDoStatus'
import {
  Archive,
  ArrowRightLeft,
  ArrowUpDown,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  Filter,
  GripVertical,
  KanbanSquare,
  LayoutDashboard,
  ListTodo,
  Loader2,
  MessageCircle,
  MoreHorizontal,
  Pencil,
  Plus,
  Rows3,
  Columns3,
  ScrollText,
  Search,
  StickyNote,
  Tag,
  Trash2,
  Upload,
  Phone,
  UserRound,
  X,
} from 'lucide-react'
import { TopBar } from '@/components/layout/TopBar'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Select } from '@/components/ui/Select'
import { EmptyState } from '@/components/ui/EmptyState'
import { LeadDetailModal } from '@/components/comercial/LeadDetailModal'
import { PageActivityLogModal } from '@/components/comercial/PageActivityLogModal'
import { DemandaTopo } from '@/components/comercial/DemandaTopo'
import { SinoDeNotificacoes } from '@/components/notificacoes/SinoDeNotificacoes'
import { BotaoRotina } from '@/components/comercial/RotinaBotao'
import { LeadKanbanBoard } from '@/components/comercial/LeadKanbanBoard'
import { LeadDashboardView } from '@/components/comercial/LeadDashboardView'
import { DashboardDoSuporte } from '@/components/comercial/DashboardDoSuporte'
import { CloserMetricsGrid } from '@/components/comercial/CloserMetricsGrid'
import { isLeadTubarao, PAGINA_TUBARAO } from '@/lib/leadTubarao'
import { PAGINA_CRM_TUBARAO } from '@/lib/abasJuntas'
import { desdeQuando, MARCAS, passaNaMarca, rotuloDaMarca, type MarcaDoLead } from '@/lib/marcaDoLead'
import { CONTATOS_DE, ehLeadsFriosDoLuis, limiteDeDiasDoContato, limiteDeDiasDoTipo } from '@/lib/diasDeContato'
import { useCrmConsolidado, PAGINA_UNIFICADA } from '@/hooks/useCrmConsolidado'
import { formatarResposta, ordemDaPrioridade, passaNaPrioridade, prioridadeExibida, textoSeguroNoCsv, OPCOES_DE_PRIORIDADE, SEM_PRIORIDADE } from '@/lib/respostaMeta'
import { LeadTrashModal } from '@/components/comercial/LeadTrashModal'
import { LeadTodayPanel } from '@/components/comercial/LeadTodayPanel'
import { NovaDemandaModal } from '@/components/comercial/NovaDemandaModal'
import { ehQuadroDeEntrega, entregaComComissao, mesDeHojeEmBrasilia, mesQueEntrou, vendasDoMesPorUltimo } from '@/lib/crmDoSuporte'
import { FAIXAS, ROTULO_DA_FAIXA, contarPorFaixa, ehQuadroDeFollowUpAgendado, faixaDoRetorno, type Faixa } from '@/lib/followUpAgendado'
import { todayKey } from '@/lib/leadDates'
import { addMonthsToId, monthLabelPt } from '@/hooks/useMonthFilter'
import { TelefoneOuGrupo } from '@/components/comercial/TelefoneOuGrupo'
import { LigacoesPainel, PAGINAS_COM_LIGACOES } from '@/components/comercial/LigacoesPainel'
import { TelefoneAcoes } from '@/components/comercial/TelefoneAcoes'
import { LeadLabelCell } from '@/components/comercial/LeadLabelCell'
import { EditableField } from '@/components/comercial/EditableField'
import { CurrencyField } from '@/components/comercial/CurrencyField'
import { RetornarField } from '@/components/comercial/RetornarField'
import { AgendamentoField } from '@/components/comercial/AgendamentoField'
import { LeadFiltersModal, matchesLeadFilters, type FilterRule } from '@/components/comercial/LeadFiltersModal'
import { useOutsideClose } from '@/hooks/useOutsideClose'
import { cn, formatDateTimeShort } from '@/lib/utils'
import { formatBRLCents, parseBRLCents } from '@/lib/currency'
import { useAllLeadRows, useLeadBoards, useLeadBoardsBooted, useLeadRows } from '@/hooks/useLeadBoards'
import { useLeadLabels } from '@/hooks/useLeadLabels'
import { useSdrSuspenso } from '@/hooks/useSdrSuspenso'
import { chaveDoNomeDoQuadro } from '@/lib/sdrEQuadro'
import { useLeadPages } from '@/hooks/useLeadPages'
import { leadNotesService } from '@/services/leadNotes'
import { db } from '@/services/db'
import { useAuth } from '@/hooks/useAuth'
import { leadBoardsService } from '@/services/leadBoards'
import { leadLabelsService } from '@/services/leadLabels'
import { leadPagesService } from '@/services/leadPages'
import { canManageUsers } from '@/services/supabase'
import type { LeadBoard, LeadBoardPage, LeadLabelField, LeadPage, LeadPageSection, LeadRow, LeadRowField } from '@/types/leadBoard'

// A lib de leitura de .xlsx é pesada (~400KB) — carrega só quando alguém abre o import,
// não no bundle inicial da tela de Lista/Kanban/Dashboard.
const LeadImportModal = React.lazy(() =>
  import('@/components/comercial/LeadImportModal').then((m) => ({ default: m.LeadImportModal })),
)
interface ColumnDef {
  key: LeadRowField | 'createdAt'
  label: string
  type?: 'text' | 'date' | 'datetime-local'
  width: number
  readOnly?: boolean
  tag?: boolean
  currency?: boolean
  align?: 'center'
  /** Pendência obrigatória pro SDR preencher — vazio fica marcado em vermelho. */
  required?: boolean
  /** Largura travada — ninguém arrasta pra redimensionar, ignora qualquer preferência salva. */
  widthLocked?: boolean
}

/** Largura de exibição de uma coluna: travada usa sempre o padrão fixo; senão, a preferência
 * salva do usuário (se existir) manda mais que o padrão do código. */
function columnWidth(col: ColumnDef, columnWidths: Record<string, number>): number {
  return col.widthLocked ? col.width : (columnWidths[col.key] ?? col.width)
}

const CHECKBOX_COL_WIDTH = 58

/** Quantas linhas entram no DOM de cada vez (ver "CARREGA POR PARTES" em BoardGroup). */
const LOTE_DE_LINHAS = 150

/**
 * As etiquetas que ficam ao lado do nome (TUBARÃO, origem, status da IA, SDR): 10px, menores que o nome (que fica
 * no tamanho de sempre, 14px — pedido de 30/11), na mesma linha e alinhadas no meio dele.
 */
const SELO_DO_NOME = 'rounded px-1.5 py-px text-[10px] font-semibold leading-4'

const COLUMNS: ColumnDef[] = [
  // 300px: o nome inteiro mais uma etiqueta cabem na mesma linha sem cortar nada (ver migraLarguraDoNomeUmaVez).
  { key: 'nome', label: 'Nome', width: 300 },
  { key: 'empresa', label: 'Empresa', width: 170, align: 'center' },
  { key: 'telefone', label: 'Telefone', width: 140, required: true },
  { key: 'tipo', label: 'Tipo', width: 108, tag: true },
  { key: 'diaContato', label: 'Dia de contato', width: 140, tag: true, required: true },
  { key: 'ligacao', label: 'Lig.', width: 46, tag: true, widthLocked: true },
  { key: 'status', label: 'Status', width: 170, tag: true, required: true },
  { key: 'followup', label: 'Follow-up', width: 120, tag: true },
  { key: 'disparo', label: 'Disparo', width: 120, tag: true },
  { key: 'agendamento', label: 'Agendamento', type: 'date', width: 150, align: 'center' },
  { key: 'retornar', label: 'Retornar', type: 'datetime-local', width: 190 },
  { key: 'sdr', label: 'SDR', width: 100, tag: true },
  { key: 'dorCliente', label: 'Dor do cliente', width: 200, align: 'center' },
  { key: 'numeroAtendentes', label: 'Número de atendentes', width: 170, align: 'center' },
  // Só em Novos Leads (ver columnsForSdrLock): respostas do formulário do Meta, só leitura.
  { key: 'prioridade', label: 'Prioridade', width: 170, align: 'center', readOnly: true },
  { key: 'siteEmpresa', label: 'Instagram/site', width: 200, align: 'center', readOnly: true },
  { key: 'valorMrr', label: 'Valor MRR', width: 140, currency: true, align: 'center' },
  { key: 'valorImplementacao', label: 'Valor de Implementação', width: 170, currency: true, align: 'center' },
  { key: 'fechamento', label: 'Fechamento', type: 'date', width: 140, align: 'center' },
  { key: 'createdAt', label: 'Log de criação', width: 160, readOnly: true, align: 'center' },
]

/** Colunas do quadro de vendas — só o que interessa numa venda fechada. As do dia a dia do SDR
 * (Dia de contato, Lig., Retornar, Dor do cliente…) não fazem sentido depois do negócio fechado. */
const VENDAS_COLUMN_KEYS = new Set<string>([
  'nome', 'empresa', 'telefone', 'sdr', 'valorMrr', 'valorImplementacao', 'fechamento',
])

const GRID_BORDER = 'border-r border-line'
const MIN_COL_WIDTH = 80


/** Abas que pertencem a um SDR específico (ex.: "CRM LUIS", "CRM NX Arthur") travam nele — o
 * Dashboard só mostra as métricas daquele SDR e a coluna SDR some da tabela (não faz sentido
 * escolher entre os dois ali dentro). Casa pelo NOME da aba, não pelo id — o id fixo das 3 abas
 * de sempre não muda com uma renomeação, mas uma aba nova/duplicada pode ter qualquer nome, e é
 * o nome que a pessoa realmente lê pra saber de quem é aquela aba. A visão combinada dos dois só
 * existe no Dashboard Comercial (visão do admin). */
function sdrLockForPageName(pageName: string, sdrLabels: { name: string }[]): string | undefined {
  const lower = pageName.toLowerCase()
  return sdrLabels.find((l) => lower.includes(l.name.toLowerCase()))?.name
}

/** Aba "CRM Ian e Mateus" não usa esses campos — pedido direto do usuário pra tirar da tabela. */
const IAN_MATEUS_HIDDEN_COLUMN_KEYS = new Set<string>([
  'tipo', 'diaContato', 'ligacao', 'sdr', 'dorCliente', 'numeroAtendentes', 'valorMrr', 'valorImplementacao',
])

/** CRM do time do suporte (Jean, João: aba de Demandas dentro do Pipeline, lead_pages.no_pipeline): só o que eles
 * usam. Sem Lig., SDR, Dor do cliente, Retornar, nº de atendentes e valores; o Agendamento vira "Finalizar até". */
const CRM_SUPORTE_COLUMN_KEYS = new Set<string>(['nome', 'empresa', 'telefone', 'tipo', 'status', 'agendamento'])

/** true pra aba do Ian OU do Mateus (ex.: "CRM Ian", "CRM Mateus") — casa pelo nome, como
 * sdrLockForPageName já faz, pra sobreviver a uma renomeação de id. Usa \b (palavra inteira) pra
 * não confundir "ian" com um pedaço de outra palavra qualquer (ex.: "diante"). */
function isIanMateusPage(pageName: string): boolean {
  return /\bian\b/i.test(pageName) || /\bmateus\b/i.test(pageName)
}

/** Abas sem "Marcar como bloco de notas" no menu Página (pedido de 12/11): CRM IAN, CRM MATEUS, Novos Leads, CRM ARTHUR,
 * CRM LUIS CLOSER e o CRM TUBARAO (crm-outbound, mesmas regras do CRM ARTHUR — 16/11). */
function semBlocoDeNotas(pageId: string, pageName: string): boolean {
  return isIanMateusPage(pageName) || isIanMateusPage(pageId) || pageId === 'novos_leads' || pageId === 'crm-arthur'
    || pageId === 'crm-luis-closer' || pageId === 'crm-outbound' || pageId === PAGINA_CRM_TUBARAO
}

/** Colunas visíveis numa aba — a coluna SDR só faz sentido em Novos Leads (várias pessoas
 * cadastrando ali); numa aba travada num SDR só, a coluna vira redundante e some da tabela.
 * O quadro de vendas tem um conjunto próprio: lá o que importa é quem, quanto e quando. */
function columnsForSdrLock(
  sdrLock: string | undefined,
  isVendas = false,
  hideIanMateusCols = false,
  boardName = '',
  crmArthurLuis = false,
  crmDoSuporte = false,
  novosLeads = false,
): ColumnDef[] {
  if (isVendas) return COLUMNS.filter((c) => VENDAS_COLUMN_KEYS.has(c.key))
  if (crmDoSuporte) {
    return COLUMNS.filter((c) => CRM_SUPORTE_COLUMN_KEYS.has(c.key))
      .map((c) => (c.key === 'agendamento' ? { ...c, label: 'Finalizar até' } : c))
  }
  // Cadência (D1, D3… / D7, D14…): uma coluna ao lado do Status, só em "Follow-up Propostas" e em "Disparo em
  // massa" e só nos CRMs normais do Arthur e do Luis. Nos demais quadros e abas ela nem existe.
  const nomeQuadro = boardName.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
  const mostraFollowup = crmArthurLuis && nomeQuadro.includes('followup') && nomeQuadro.includes('proposta')
  const mostraDisparo = crmArthurLuis && nomeQuadro.startsWith('disparoemmassa')
  // "Fechamento" só existe no contexto de venda — fora dele seria uma coluna vazia em todo lead.
  const base = COLUMNS.filter(
    (c) => c.key !== 'fechamento' && (c.key !== 'followup' || mostraFollowup) && (c.key !== 'disparo' || mostraDisparo)
      && (novosLeads || (c.key !== 'prioridade' && c.key !== 'siteEmpresa')),
  )
  const withoutSdr = sdrLock ? base.filter((c) => c.key !== 'sdr') : base
  const visible = hideIanMateusCols ? withoutSdr.filter((c) => !IAN_MATEUS_HIDDEN_COLUMN_KEYS.has(c.key)) : withoutSdr
  // Agendamento só é obrigatório dentro do quadro "Reunião agendada" — nos outros quadros o
  // lead ainda nem chegou nessa etapa, então não faz sentido cobrar a data aqui.
  if (boardName.trim().toLowerCase() !== 'reunião agendada') return visible
  return visible.map((c) => (c.key === 'agendamento' ? { ...c, required: true } : c))
}

function columnWidthsStorageKey(page: LeadBoardPage) {
  return `leadColumnWidths:${page}`
}

const LIGACAO_WIDTH_MIGRATION_KEY = 'leadColumnWidths:ligacaoNarrowMigration'
const NOME_WIDTH_MIGRATION_KEY = 'leadColumnWidths:nomeLargoMigration'

// A coluna Lig. ficou bem mais estreita (28px) — sem isso, quem já tinha redimensionado ela
// manualmente (ou herdou o valor antigo, mais largo) nunca veria a mudança, porque a
// preferência salva sempre ganha do padrão novo do código. Roda só uma vez por navegador.
function migrateLigacaoWidthOnce() {
  try {
    if (window.localStorage.getItem(LIGACAO_WIDTH_MIGRATION_KEY)) return
    // As 3 abas de sempre — os ids nunca mudaram nessa migração de estrutura, só passaram a
    // vir de lead_pages em vez de um enum fixo no código.
    for (const p of ['novos_leads', 'crm_luis', 'crm_arthur']) {
      const key = columnWidthsStorageKey(p)
      const raw = window.localStorage.getItem(key)
      if (!raw) continue
      const parsed = JSON.parse(raw)
      if ('ligacao' in parsed) {
        delete parsed.ligacao
        window.localStorage.setItem(key, JSON.stringify(parsed))
      }
    }
    window.localStorage.setItem(LIGACAO_WIDTH_MIGRATION_KEY, '1')
  } catch { /* ignore */ }
}

/**
 * A coluna Nome passou de 180 pra 300px (nome + etiquetas na mesma linha). Mesma história da Lig.: a largura
 * salva no navegador ganha do padrão novo, então quem já tinha redimensionado nunca veria a mudança. Apaga a
 * preferência de TODAS as abas, uma vez só — depois disso quem quiser estreitar de novo, estreita.
 */
function migraLarguraDoNomeUmaVez() {
  try {
    if (window.localStorage.getItem(NOME_WIDTH_MIGRATION_KEY)) return
    // Lista as chaves antes de escrever: mexer no localStorage no meio de um for por índice pula itens.
    const chaves = Object.keys(window.localStorage).filter((k) => k.startsWith('leadColumnWidths:'))
    for (const chave of chaves) {
      const bruto = window.localStorage.getItem(chave)
      if (!bruto) continue
      const salvo = JSON.parse(bruto)
      if (salvo && typeof salvo === 'object' && 'nome' in salvo) {
        delete salvo.nome
        window.localStorage.setItem(chave, JSON.stringify(salvo))
      }
    }
    window.localStorage.setItem(NOME_WIDTH_MIGRATION_KEY, '1')
  } catch { /* ignore */ }
}

function loadColumnWidths(page: LeadBoardPage): Record<string, number> {
  migrateLigacaoWidthOnce()
  migraLarguraDoNomeUmaVez()
  try {
    const raw = window.localStorage.getItem(columnWidthsStorageKey(page))
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

function matchesSearch(row: LeadRow, term: string): boolean {
  if (!term) return true
  const haystack = `${row.nome} ${row.empresa} ${row.telefone} ${row.status} ${row.responsavel}`.toLowerCase()
  return haystack.includes(term.toLowerCase())
}

/** Compara duas linhas por UMA coluna qualquer — valor em R$ ordena pelo número (não pelo texto
 * "R$ 1.234,56"), o resto ordena como texto (mas "numeric" no localeCompare já lê "Lead 10" depois
 * de "Lead 2" certinho, em vez de ordem alfabética pura). */
type ChaveDeOrdem = LeadRowField | 'createdAt' | 'position' | 'entrouColuna'

function compareRowsByColumn(a: LeadRow, b: LeadRow, key: ChaveDeOrdem): number {
  if (key === 'position') return a.position - b.position
  // Prioridade ordena na ordem das respostas do formulário (O quanto antes → Só estou pesquisando), com "Sem ID" por último.
  if (key === 'prioridade') return ordemDaPrioridade(a.prioridade) - ordemDaPrioridade(b.prioridade) || a.prioridade.localeCompare(b.prioridade, 'pt-BR')
  if (key === 'entrouColuna') return compararPorEntradaNaColuna(a, b)
  if (key === 'valorMrr' || key === 'valorImplementacao') {
    return parseBRLCents(a[key]) - parseBRLCents(b[key])
  }
  return String(a[key] ?? '').localeCompare(String(b[key] ?? ''), 'pt-BR', { numeric: true, sensitivity: 'base' })
}

function ToolbarButton({
  icon,
  children,
  onClick,
  className,
  title,
}: {
  icon?: React.ReactNode
  children?: React.ReactNode
  onClick?: () => void
  className?: string
  title?: string
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      className={cn(
        'inline-flex h-9 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-foreground/50',
        'transition-colors hover:bg-elevate/[0.08] hover:text-foreground',
        className,
      )}
    >
      {icon}
      {children}
    </button>
  )
}

/** Duplicar (só a estrutura de quadros, sem leads) e arquivar a aba do Comercial — admin only.
 * Arquivar não apaga nada: quadros e leads continuam intactos no banco até alguém restaurar. */
function PageActionsMenu({ pageId, pageName, boards }: { pageId: string; pageName: string; boards: LeadBoard[] }) {
  const navigate = useNavigate()
  const pages = useLeadPages()
  const currentPage = pages.find((p) => p.id === pageId)
  const isNotas = currentPage?.isNotas ?? false
  const currentSection = currentPage?.section ?? 'comercial'
  const noPipeline = currentPage?.noPipeline ?? false
  const [open, setOpen] = React.useState(false)
  const [busy, setBusy] = React.useState(false)
  const [duplicateOpen, setDuplicateOpen] = React.useState(false)
  const [duplicateName, setDuplicateName] = React.useState('')
  const [duplicateBoardIds, setDuplicateBoardIds] = React.useState<Set<string>>(new Set())
  const [duplicateSection, setDuplicateSection] = React.useState<LeadPageSection>('comercial')
  const [renameOpen, setRenameOpen] = React.useState(false)
  const [renameValue, setRenameValue] = React.useState('')
  const ref = React.useRef<HTMLDivElement>(null)
  useOutsideClose(ref, open, () => setOpen(false))

  const openDuplicate = () => {
    setDuplicateName(`${pageName} (cópia)`)
    setDuplicateBoardIds(new Set(boards.map((b) => b.id)))
    setDuplicateSection(currentSection)
    setDuplicateOpen(true)
    setOpen(false)
  }

  const toggleDuplicateBoard = (id: string) => {
    setDuplicateBoardIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const confirmDuplicate = async () => {
    const name = duplicateName.trim()
    if (!name) return
    setBusy(true)
    try {
      const created = await leadPagesService.duplicate(pageId, name, Array.from(duplicateBoardIds), duplicateSection)
      // Os quadros novos entram por SSE, mas recarrega na hora pra não esperar — senão a aba
      // abre "vazia" por um instante até o realtime alcançar.
      await leadBoardsService.reloadBoards()
      toast.success(`"${created.name}" criada — mesma estrutura de quadros, sem os leads.`)
      setDuplicateOpen(false)
      navigate(`/${duplicateSection}/${created.id}`)
    } catch (err) {
      toast.error('Falha ao duplicar: ' + (err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const confirmRename = async () => {
    const name = renameValue.trim()
    if (!name) return
    if (name !== pageName) await leadPagesService.rename(pageId, name)
    setRenameOpen(false)
  }

  const archive = async () => {
    if (!window.confirm(`Arquivar "${pageName}"? Os quadros e leads continuam salvos — dá pra restaurar depois.`)) return
    setBusy(true)
    try {
      await leadPagesService.archive(pageId)
      toast.success(`"${pageName}" arquivada.`)
      setOpen(false)
      navigate(noPipeline ? '/pipeline' : currentSection === 'demandas' ? '/demandas' : '/comercial')
    } catch (err) {
      toast.error('Falha ao arquivar: ' + (err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // Aba de Demandas: mora no menu Demandas ou dentro do Pipeline do Suporte (sub-aba ao lado de Tarefas).
  const togglePipeline = async () => {
    setBusy(true)
    try {
      await leadPagesService.setNoPipeline(pageId, !noPipeline)
      toast.success(noPipeline ? `"${pageName}" voltou pro menu Demandas.` : `"${pageName}" agora fica dentro do Pipeline.`)
      setOpen(false)
      navigate(noPipeline ? `/demandas/${pageId}` : `/pipeline/crm/${pageId}`)
    } finally {
      setBusy(false)
    }
  }

  const toggleNotas = async () => {
    if (!isNotas && boards.length > 0) {
      if (!window.confirm(`"${pageName}" tem ${boards.length} quadro(s) — eles continuam salvos, mas ficam inacessíveis por aqui enquanto a aba for um bloco de notas. Continuar?`)) return
    }
    setBusy(true)
    try {
      await leadPagesService.setIsNotas(pageId, !isNotas)
      toast.success(isNotas ? `"${pageName}" voltou a ser um quadro normal.` : `"${pageName}" virou um bloco de notas.`)
      setOpen(false)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div ref={ref} className="relative">
      <ToolbarButton icon={<MoreHorizontal className="h-3.5 w-3.5" />} onClick={() => setOpen((o) => !o)} title="Gerenciar esta aba">
        Página
      </ToolbarButton>
      {open && (
        <div className="absolute left-0 top-full z-20 mt-1 w-52 rounded-lg border border-line bg-card p-1.5 shadow-xl">
          <button
            type="button"
            onClick={() => { setRenameValue(pageName); setRenameOpen(true); setOpen(false) }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground/70 hover:bg-elevate/[0.04]"
          >
            <Pencil className="h-3.5 w-3.5" />
            Renomear aba
          </button>
          <button
            type="button"
            onClick={openDuplicate}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground/70 hover:bg-elevate/[0.04]"
          >
            <Copy className="h-3.5 w-3.5" />
            Duplicar aba
          </button>
          {/* CRM do Jean/João (dentro do Pipeline): sem bloco de notas e sem voltar pro menu Demandas. CRM IAN/MATEUS,
              Novos Leads e CRM ARTHUR também sem bloco de notas; CRM IAN/MATEUS sem "Mover pra dentro do Pipeline". */}
          {!noPipeline && !semBlocoDeNotas(pageId, pageName) && (
          <button
            type="button"
            onClick={toggleNotas}
            disabled={busy}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground/70 hover:bg-elevate/[0.04] disabled:opacity-50"
          >
            <StickyNote className="h-3.5 w-3.5" />
            {isNotas ? 'Voltar a ser quadro normal' : 'Marcar como bloco de notas'}
          </button>
          )}
          {currentSection === 'demandas' && !noPipeline && !isIanMateusPage(pageName) && !isIanMateusPage(pageId) && (
            <button
              type="button"
              onClick={togglePipeline}
              disabled={busy}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground/70 hover:bg-elevate/[0.04] disabled:opacity-50"
            >
              <Columns3 className="h-3.5 w-3.5" />
              {noPipeline ? 'Voltar pro menu Demandas' : 'Mover pra dentro do Pipeline'}
            </button>
          )}
          <button
            type="button"
            onClick={archive}
            disabled={busy}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground/70 hover:bg-danger/10 hover:text-danger disabled:opacity-50"
          >
            <Archive className="h-3.5 w-3.5" />
            Arquivar aba
          </button>
        </div>
      )}

      <Modal open={renameOpen} onClose={() => setRenameOpen(false)} title="Renomear aba" size="sm">
        <Input
          label="Nome da aba"
          value={renameValue}
          onChange={(e) => setRenameValue(e.target.value)}
          autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter') void confirmRename() }}
        />
        <div className="mt-4 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setRenameOpen(false)}>Cancelar</Button>
          <Button onClick={() => void confirmRename()} disabled={!renameValue.trim()}>Salvar</Button>
        </div>
      </Modal>

      <Modal open={duplicateOpen} onClose={() => setDuplicateOpen(false)} title="Duplicar aba" size="sm">
        <Input
          label="Nome da nova aba"
          value={duplicateName}
          onChange={(e) => setDuplicateName(e.target.value)}
          autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter') void confirmDuplicate() }}
        />
        <div className="mt-3">
          <Select
            label="Menu de destino"
            value={duplicateSection}
            onChange={(e) => setDuplicateSection(e.target.value as LeadPageSection)}
            options={[
              { value: 'comercial', label: 'Comercial' },
              { value: 'demandas', label: 'Demandas' },
            ]}
          />
        </div>
        {boards.length > 0 && (
          <div className="mt-3">
            <div className="mb-1.5 flex items-center justify-between">
              <label className="text-xs font-medium text-foreground/70">Quadros a duplicar</label>
              <button
                type="button"
                onClick={() => setDuplicateBoardIds(
                  duplicateBoardIds.size === boards.length ? new Set() : new Set(boards.map((b) => b.id)),
                )}
                className="text-[11px] font-medium text-accent hover:underline"
              >
                {duplicateBoardIds.size === boards.length ? 'Desmarcar todos' : 'Marcar todos'}
              </button>
            </div>
            <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-line p-2">
              {boards.map((b) => (
                <label key={b.id} className="flex items-center gap-2 rounded-md px-1.5 py-1 text-xs hover:bg-elevate/[0.03]">
                  <input
                    type="checkbox"
                    checked={duplicateBoardIds.has(b.id)}
                    onChange={() => toggleDuplicateBoard(b.id)}
                    className="h-3.5 w-3.5 rounded border-line"
                  />
                  <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: b.color }} />
                  <span className="truncate text-foreground/80">{b.name}</span>
                </label>
              ))}
            </div>
          </div>
        )}
        <p className="mt-2 text-xs text-foreground/45">Copia a estrutura dos quadros marcados (nome/cor) e as etiquetas de Status/Tipo/Dia de contato/Ligação — sem trazer os leads.</p>
        <div className="mt-5 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setDuplicateOpen(false)} disabled={busy}>Cancelar</Button>
          <Button onClick={confirmDuplicate} disabled={!duplicateName.trim()} loading={busy}>Duplicar</Button>
        </div>
      </Modal>
    </div>
  )
}

/** Novos Leads: filtro só da Prioridade (a aba não tem o botão "Filtro" geral). */
function PrioridadeFilterButton({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const [open, setOpen] = React.useState(false)
  const ref = React.useRef<HTMLDivElement>(null)
  useOutsideClose(ref, open, () => setOpen(false))

  return (
    <div ref={ref} className="relative">
      <ToolbarButton
        icon={<Filter className="h-3.5 w-3.5" />}
        onClick={() => setOpen((o) => !o)}
        className={value ? 'text-accent' : undefined}
      >
        {value ? `Prioridade: ${value}` : 'Prioridade'}
      </ToolbarButton>
      {open && (
        <div className="absolute left-0 top-full z-20 mt-1 w-52 rounded-lg border border-line bg-card p-1.5 shadow-xl">
          {[null, ...OPCOES_DE_PRIORIDADE, SEM_PRIORIDADE].map((opcao) => (
            <button
              key={opcao ?? 'todas'}
              type="button"
              onClick={() => { onChange(opcao); setOpen(false) }}
              className={cn(
                'flex w-full items-center rounded-md px-2 py-1.5 text-left text-xs',
                value === opcao ? 'bg-accent/10 font-medium text-accent' : 'text-foreground/70 hover:bg-elevate/[0.04]',
              )}
            >
              {opcao ?? 'Todas'}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/**
 * Filtro rápido por marca do lead: Só Tubarão / Sem Tubarão / Com a Luiza. Separado do "Filtro" grande porque são
 * as duas perguntas que o time faz o tempo todo, e três cliques pra isso não se paga.
 */
export function MarcaFilterButton({ value, onChange }: { value: MarcaDoLead | null; onChange: (v: MarcaDoLead | null) => void }) {
  const [open, setOpen] = React.useState(false)
  const ref = React.useRef<HTMLDivElement>(null)
  useOutsideClose(ref, open, () => setOpen(false))

  return (
    <div ref={ref} className="relative">
      <ToolbarButton
        icon={<Tag className="h-3.5 w-3.5" />}
        onClick={() => setOpen((o) => !o)}
        className={value ? 'text-accent' : undefined}
      >
        {value ? rotuloDaMarca(value) : 'Marca'}
      </ToolbarButton>
      {open && (
        <div className="absolute left-0 top-full z-20 mt-1 w-44 rounded-lg border border-line bg-card p-1.5 shadow-xl">
          <button
            type="button"
            onClick={() => { onChange(null); setOpen(false) }}
            className={cn(
              'flex w-full items-center rounded-md px-2 py-1.5 text-left text-xs',
              !value ? 'bg-accent/10 font-medium text-accent' : 'text-foreground/70 hover:bg-elevate/[0.04]',
            )}
          >
            Todos
          </button>
          {MARCAS.map((m) => (
            <button
              key={m.valor}
              type="button"
              onClick={() => { onChange(m.valor); setOpen(false) }}
              className={cn(
                'flex w-full items-center rounded-md px-2 py-1.5 text-left text-xs',
                value === m.valor ? 'bg-accent/10 font-medium text-accent' : 'text-foreground/70 hover:bg-elevate/[0.04]',
              )}
            >
              <span
                className={cn('mr-2 h-2.5 w-2.5 shrink-0 rounded-sm',
                  m.valor === 'ia-ativa' ? 'bg-violet-500' : m.valor === 'tubarao' ? 'bg-cyan-500' : 'bg-foreground/20')}
              />
              {m.rotulo}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function SdrFilterButton({ value, onChange, rotulo = 'SDR' }: { value: string | null; onChange: (v: string | null) => void; rotulo?: string }) {
  const labels = useLeadLabels('sdr')
  const [open, setOpen] = React.useState(false)
  const ref = React.useRef<HTMLDivElement>(null)
  useOutsideClose(ref, open, () => setOpen(false))

  React.useEffect(() => { void leadLabelsService.ensureLoaded() }, [])

  const current = labels.find((l) => l.name === value)

  return (
    <div ref={ref} className="relative">
      <ToolbarButton
        icon={<UserRound className="h-3.5 w-3.5" style={current ? { color: current.color } : undefined} />}
        onClick={() => setOpen((o) => !o)}
        className={value ? 'text-accent' : undefined}
      >
        {value ? `${rotulo}: ${value}` : rotulo}
      </ToolbarButton>
      {open && (
        <div className="absolute left-0 top-full z-20 mt-1 w-48 rounded-lg border border-line bg-card p-1.5 shadow-xl">
          <button
            type="button"
            onClick={() => { onChange(null); setOpen(false) }}
            className={cn(
              'flex w-full items-center rounded-md px-2 py-1.5 text-left text-xs',
              !value ? 'bg-accent/10 font-medium text-accent' : 'text-foreground/70 hover:bg-elevate/[0.04]',
            )}
          >
            Todos
          </button>
          {labels.length === 0 && (
            <p className="px-2 py-1.5 text-xs text-foreground/40">Nenhum SDR cadastrado.</p>
          )}
          {labels.map((l) => (
            <button
              key={l.id}
              type="button"
              onClick={() => { onChange(l.name); setOpen(false) }}
              className={cn(
                'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs',
                l.name === value ? 'bg-accent/10 font-medium text-accent' : 'text-foreground/70 hover:bg-elevate/[0.04]',
              )}
            >
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: l.color }} />
              {l.name}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function csvEscape(value: string): string {
  const s = value ?? ''
  return /[",;\n\t]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
}

function exportLeadsCsv(rows: LeadRow[], novosLeads: boolean) {
  const cols: { label: string; get: (r: LeadRow) => string }[] = [
    // Prioridade e Instagram/site são só leitura na tela, mas saem na exportação de Novos Leads (onde as colunas existem).
    ...COLUMNS.filter((c) => !c.readOnly || (novosLeads && (c.key === 'prioridade' || c.key === 'siteEmpresa'))).map((c) => ({
      label: c.label,
      get: (r: LeadRow) =>
        c.key === 'prioridade' ? prioridadeExibida(r.prioridade)
          : c.key === 'siteEmpresa' ? textoSeguroNoCsv(r.siteEmpresa)
            : r[c.key as LeadRowField] ?? '',
    })),
    { label: 'Log de criação', get: (r: LeadRow) => formatDateTimeShort(r.createdAt) },
  ]
  const lines = [
    cols.map((c) => csvEscape(c.label)).join(';'),
    ...rows.map((r) => cols.map((c) => csvEscape(c.get(r))).join(';')),
  ]
  const csv = '﻿' + lines.join('\r\n')
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = `leads-${new Date().toISOString().slice(0, 10)}.csv`
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

function BulkActionButton({
  icon,
  label,
  onClick,
  danger,
}: {
  icon: React.ReactNode
  label: string
  onClick: () => void
  danger?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'flex flex-col items-center gap-0.5 rounded-lg px-1.5 py-1 text-[10px] font-medium transition-colors sm:px-2.5',
        danger ? 'text-foreground/50 hover:bg-danger/10 hover:text-danger' : 'text-foreground/50 hover:bg-elevate/[0.08] hover:text-foreground',
      )}
    >
      {icon}
      {label}
    </button>
  )
}

function MoveSubmenu({
  allBoards,
  allPages,
  onMove,
  currentPageId,
  sdrLock,
  selectedRows,
}: {
  allBoards: LeadBoard[]
  allPages: LeadPage[]
  onMove: (boardId: string) => void
  currentPageId: string
  sdrLock: string | undefined
  selectedRows: LeadRow[]
}) {
  const [aba, setAba] = React.useState<LeadBoardPage | null>(null)
  // Novos Leads (pedido de 13/11): lead "de Tubarão" (isLeadTubarao: Tipo começando com "tubarao" ou DDD 48) só vai
  // pro CRM TUBARAO. Seleção misturada (Tubarão + outros) não move: pede pra separar.
  const deTubarao = currentPageId === 'novos_leads' ? selectedRows.filter((r) => isLeadTubarao(r)).length : 0
  const soTubarao = deTubarao > 0 && deTubarao === selectedRows.length
  const misturado = deTubarao > 0 && deTubarao < selectedRows.length

  // Nunca lista aba arquivada como destino — uma cópia arquivada pode ter um quadro de mesmo nome
  // da aba viva (ex.: "Proposta enviada"), e sem esse filtro dava pra mover um lead pra lá sem
  // querer e ele sumir da tela do SDR (mesmo bug do auto-move por status, aqui pelo Mover manual).
  const livePages = allPages.filter((p) => !p.archivedAt)
  // Aba travada num SDR só (CRM Luis/Arthur): só pode mover pra dentro da própria aba ou pra
  // Novos Leads — nunca pra outro SDR, Vendas ou Contrato. Sem trava (ex.: Novos Leads), continua
  // podendo mover pra qualquer aba, como sempre foi.
  // Do CRM ARTHUR e do CRM IA LUIZA também dá pra mandar a lead pro CRM TUBARAO (id crm-outbound, a terceira aba da
  // mesma tela — pedido de 13/11).
  const destinosExtras = currentPageId === 'crm-arthur' || currentPageId === 'crm-ia-luiza' ? ['crm-outbound'] : []
  // Lead do CRM TUBARAO fica no CRM TUBARAO: dali o Mover só troca de coluna dentro dele.
  const movablePages = soTubarao || currentPageId === PAGINA_TUBARAO
    ? livePages.filter((p) => p.id === PAGINA_TUBARAO)
    : sdrLock
      ? livePages.filter((p) => p.id === currentPageId || p.name.trim().toLowerCase() === 'novos leads' || destinosExtras.includes(p.id))
      : livePages

  if (misturado) {
    return (
      <p className="px-2 py-1.5 text-xs leading-snug text-foreground/60">
        {deTubarao} da seleção {deTubarao === 1 ? 'é lead' : 'são leads'} de Tubarão, que só {deTubarao === 1 ? 'vai' : 'vão'} pro CRM
        TUBARAO. Mova separado: primeiro os de Tubarão, depois os outros.
      </p>
    )
  }

  if (!aba) {
    return (
      <>
        {soTubarao && (
          <p className="px-2 pb-1 pt-0.5 text-[11px] text-foreground/45">Lead de Tubarão: só vai pro CRM TUBARAO.</p>
        )}
        {movablePages.map((p) => (
          <button
            key={p.id}
            type="button"
            onClick={() => setAba(p.id)}
            className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-foreground/70 hover:bg-elevate/[0.04]"
          >
            {soTubarao ? 'Transferir pro CRM Tubarão' : p.name}
            <ChevronRight className="h-3.5 w-3.5 text-foreground/30" />
          </button>
        ))}
      </>
    )
  }

  const abaLabel = allPages.find((p) => p.id === aba)?.name ?? aba
  const boardsForAba = allBoards.filter((b) => b.page === aba).sort((a, b) => a.position - b.position)
  return (
    <>
      <button
        type="button"
        onClick={() => setAba(null)}
        className="mb-1 flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-foreground/40 hover:bg-elevate/[0.04] hover:text-foreground/70"
      >
        <ChevronLeft className="h-3 w-3" /> {abaLabel}
      </button>
      {boardsForAba.length === 0 ? (
        <p className="px-2 py-1.5 text-xs text-foreground/40">Nenhum quadro nessa aba ainda.</p>
      ) : (
        boardsForAba.map((b) => (
          <button
            key={b.id}
            type="button"
            onClick={() => onMove(b.id)}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground/70 hover:bg-elevate/[0.04]"
          >
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: b.color }} />
            <span className="truncate">{b.name}</span>
          </button>
        ))
      )}
    </>
  )
}

/** O que decide pra onde vai o lead quando alguém marca o SDR numa aba sem dono (ex.: Novos Leads). */
interface RegrasDoSdr {
  allBoards: LeadBoard[]
  allPages: LeadPage[]
  /** Quadros do CRM de cada SDR (Luis -> CRM LUIS ATUALIZADO, IA Luiza -> CRM IA LUIZA…). */
  sdrPageBoards: Map<string, LeadBoard[]>
  quadrosTubarao: LeadBoard[]
  consolidado: boolean
}

/**
 * Marca o SDR nos leads e leva cada um pro CRM daquele SDR — a MESMA regra pra coluna SDR da linha e pro "Editar" em
 * massa (pedido de 27/11):
 *  - lead de Tubarão (em Novos Leads) vai pro CRM TUBARAO; os outros, pro CRM do SDR marcado;
 *  - cai no quadro de mesmo nome (sem diferenciar maiúscula/acento); sem quadro igual, no PRIMEIRO quadro do CRM, e isso
 *    fica escrito nas Atualizações do lead;
 *  - SDR sem CRM: o SDR fica marcado e o lead fica onde está, com aviso na tela. Nunca fica parado em silêncio.
 * No CRM TUBARAO e no CRM unificado o SDR só fica marcado (o card não sai de lá), como antes.
 */
function marcarSdrNosLeads(rows: LeadRow[], sdr: string, r: RegrasDoSdr) {
  let semCrm = 0
  let noPrimeiro = 0
  for (const row of rows) {
    const board = r.allBoards.find((b) => b.id === row.boardId)
    if (!sdr || !board || board.page === PAGINA_TUBARAO || (r.consolidado && board.page === PAGINA_UNIFICADA)) {
      leadBoardsService.updateRow(row.id, { sdr })
      continue
    }
    const paraTubarao = board.page === 'novos_leads' && isLeadTubarao(row) && r.quadrosTubarao.length > 0
    const candidatos = (paraTubarao ? r.quadrosTubarao : r.sdrPageBoards.get(sdr) ?? [])
      .filter((b) => !b.isVendas && !b.isContrato)
      .sort((a, b) => a.position - b.position)
    if (!candidatos.length) {
      leadBoardsService.updateRow(row.id, { sdr })
      semCrm++
      continue
    }
    const igual = candidatos.find((b) => chaveDoNomeDoQuadro(b.name) === chaveDoNomeDoQuadro(board.name))
    const destino = igual ?? candidatos[0]
    if (destino.id === row.boardId) {
      leadBoardsService.updateRow(row.id, { sdr })
      continue
    }
    leadBoardsService.updateRow(row.id, { sdr, boardId: destino.id })
    if (!igual) {
      noPrimeiro++
      const crm = r.allPages.find((p) => p.id === destino.page)?.name ?? destino.page
      void leadNotesService.addNote(
        row.id,
        `<p>SDR ${sdr} marcado. O ${crm} não tem o quadro "${board.name}", então o lead foi para o primeiro quadro de lá: "${destino.name}".</p>`,
        db.getCurrentUser() || 'Sistema',
      )
    }
  }
  if (noPrimeiro) {
    toast.info(`${noPrimeiro === 1 ? 'O lead foi' : `${noPrimeiro} leads foram`} para o primeiro quadro do CRM de ${sdr} (não havia quadro com o mesmo nome). Ficou anotado nas Atualizações.`)
  }
  if (semCrm) {
    toast.warning(`${sdr} não tem CRM próprio: ${semCrm === 1 ? 'o lead ficou' : `${semCrm} leads ficaram`} onde ${semCrm === 1 ? 'estava' : 'estavam'}, só com o SDR marcado.`)
  }
}

const BULK_EDIT_FIELDS: { key: LeadLabelField; label: string }[] = [
  { key: 'tipo', label: 'Tipo' },
  { key: 'diaContato', label: 'Dia de contato' },
  { key: 'status', label: 'Status' },
  { key: 'sdr', label: 'SDR' },
]

function BulkEditSubmenu({ onApply, pageId }: { onApply: (field: LeadLabelField, value: string) => void; pageId: string }) {
  const [field, setField] = React.useState<LeadLabelField | null>(null)
  const todas = useLeadLabels(field ?? 'status', pageId)
  // SDR suspenso não é opção pra escolher (os leads antigos continuam com o nome dele).
  const sdrSuspenso = useSdrSuspenso()
  const labels = field === 'sdr' ? todas.filter((l) => !sdrSuspenso(l.name)) : todas

  if (!field) {
    return (
      <>
        {BULK_EDIT_FIELDS.map((f) => (
          <button
            key={f.key}
            type="button"
            onClick={() => setField(f.key)}
            className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-foreground/70 hover:bg-elevate/[0.04]"
          >
            {f.label}
            <ChevronRight className="h-3.5 w-3.5 text-foreground/30" />
          </button>
        ))}
      </>
    )
  }

  const title = BULK_EDIT_FIELDS.find((f) => f.key === field)?.label ?? ''
  return (
    <>
      <button
        type="button"
        onClick={() => setField(null)}
        className="mb-1 flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-foreground/40 hover:bg-elevate/[0.04] hover:text-foreground/70"
      >
        <ChevronLeft className="h-3 w-3" /> {title}
      </button>
      {labels.length === 0 ? (
        <p className="px-2 py-1.5 text-xs text-foreground/40">Nenhuma etiqueta cadastrada.</p>
      ) : (
        labels.map((l) => (
          <button
            key={l.id}
            type="button"
            onClick={() => onApply(field, l.name)}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground/70 hover:bg-elevate/[0.04]"
          >
            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: l.color }} />
            <span className="truncate">{l.name}</span>
          </button>
        ))
      )}
    </>
  )
}

function BulkActionBar({
  selectedIds,
  allRows,
  allBoards,
  allPages,
  onClear,
  pageId,
  sdrLock,
  sdrPageBoards,
  quadrosTubarao,
  consolidado,
}: {
  selectedIds: Set<string>
  allRows: LeadRow[]
  allBoards: LeadBoard[]
  allPages: LeadPage[]
  onClear: () => void
  sdrLock: string | undefined
  pageId: string
  sdrPageBoards: Map<string, LeadBoard[]>
  quadrosTubarao: LeadBoard[]
  consolidado: boolean
}) {
  const [moveOpen, setMoveOpen] = React.useState(false)
  const moveRef = React.useRef<HTMLDivElement>(null)
  useOutsideClose(moveRef, moveOpen, () => setMoveOpen(false))
  const [editOpen, setEditOpen] = React.useState(false)
  const editRef = React.useRef<HTMLDivElement>(null)
  useOutsideClose(editRef, editOpen, () => setEditOpen(false))

  if (selectedIds.size === 0) return null

  const selectedRows = allRows.filter((r) => selectedIds.has(r.id))

  const duplicate = () => {
    for (const r of selectedRows) {
      leadBoardsService.createRow(r.boardId, {
        nome: r.nome, empresa: r.empresa, telefone: r.telefone, tipo: r.tipo,
        diaContato: r.diaContato, ligacao: r.ligacao, status: r.status, sdr: r.sdr,
        agendamento: r.agendamento, retornar: r.retornar,
        responsavel: r.responsavel, numero: r.numero, dorCliente: r.dorCliente,
        numeroAtendentes: r.numeroAtendentes, valorMrr: r.valorMrr,
        valorImplementacao: r.valorImplementacao,
      })
    }
    onClear()
  }

  const bulkDelete = () => {
    if (!window.confirm(`Excluir ${selectedRows.length} lead(s) selecionado(s)?`)) return
    for (const r of selectedRows) void leadBoardsService.deleteRow(r.id)
    onClear()
  }

  const moveTo = (boardId: string) => {
    for (const r of selectedRows) leadBoardsService.updateRow(r.id, { boardId })
    setMoveOpen(false)
    onClear()
  }

  const applyBulkEdit = (field: LeadLabelField, value: string) => {
    // SDR em massa move igual à coluna SDR da linha (só onde a coluna existe: aba sem dono, ex.: Novos Leads).
    if (field === 'sdr' && !sdrLock) marcarSdrNosLeads(selectedRows, value, { allBoards, allPages, sdrPageBoards, quadrosTubarao, consolidado })
    else for (const r of selectedRows) leadBoardsService.updateRow(r.id, { [field]: value })
    setEditOpen(false)
    onClear()
  }

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-16 z-40 flex justify-center px-4">
      <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-line bg-card px-2 py-1.5 shadow-xl">
        <span className="mr-1 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent text-xs font-semibold text-white">
          {selectedRows.length}
        </span>
        <span className="mr-1.5 hidden whitespace-nowrap text-xs font-medium text-foreground/70 sm:inline">
          {selectedRows.length === 1 ? 'Nome selecionado' : 'Nomes selecionados'}
        </span>
        <div className="mx-1 h-6 w-px bg-line" />
        <BulkActionButton icon={<Copy className="h-4 w-4" />} label="Duplicar" onClick={duplicate} />
        <BulkActionButton icon={<Download className="h-4 w-4" />} label="Exportar" onClick={() => exportLeadsCsv(selectedRows, pageId === 'novos_leads')} />
        <div className="relative" ref={editRef}>
          <BulkActionButton icon={<Pencil className="h-4 w-4" />} label="Editar" onClick={() => setEditOpen((o) => !o)} />
          {editOpen && (
            <div className="absolute bottom-full left-1/2 mb-2 w-56 -translate-x-1/2 rounded-lg border border-line bg-card p-1.5 shadow-xl">
              <BulkEditSubmenu onApply={applyBulkEdit} pageId={pageId} />
            </div>
          )}
        </div>
        <div className="relative" ref={moveRef}>
          <BulkActionButton icon={<ArrowRightLeft className="h-4 w-4" />} label="Mover" onClick={() => setMoveOpen((o) => !o)} />
          {moveOpen && (
            <div className="absolute bottom-full left-1/2 mb-2 w-56 -translate-x-1/2 rounded-lg border border-line bg-card p-1.5 shadow-xl">
              <MoveSubmenu allBoards={allBoards} allPages={allPages} onMove={moveTo} currentPageId={pageId} sdrLock={sdrLock} selectedRows={selectedRows} />
            </div>
          )}
        </div>
        <BulkActionButton icon={<Trash2 className="h-4 w-4" />} label="Excluir" onClick={bulkDelete} danger />
        <div className="mx-1 h-6 w-px bg-line" />
        <button
          type="button"
          onClick={onClear}
          title="Limpar seleção"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-full text-foreground/40 hover:bg-elevate/[0.08] hover:text-foreground/70"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}

function BoardNameEditor({ board }: { board: LeadBoard }) {
  const [value, setValue] = React.useState(board.name)
  React.useEffect(() => setValue(board.name), [board.name])
  return (
    <input
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => {
        const trimmed = value.trim()
        if (trimmed && trimmed !== board.name) leadBoardsService.updateBoard(board.id, { name: trimmed })
        else setValue(board.name)
      }}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur() }}
      className="min-w-0 flex-1 truncate bg-transparent text-sm font-semibold uppercase tracking-wide outline-none focus:underline"
      style={{ color: board.color }}
    />
  )
}

interface BoardGroupProps {
  board: LeadBoard
  allBoards: LeadBoard[]
  search: string
  sdrFilter: string | null
  marcaFilter: MarcaDoLead | null
  prioridadeFilter: string | null
  filterRules: FilterRule[]
  focusRowId: string | null
  onFocused: () => void
  onCreateRow: (boardId: string) => void
  onOpenLead: (rowId: string) => void
  registerScrollEl: (boardId: string, el: HTMLDivElement | null) => void
  onTableScroll: (left: number, source: HTMLDivElement) => void
  selectedIds: Set<string>
  onToggleRow: (id: string) => void
  onToggleAll: (ids: string[], select: boolean) => void
  draggingIds: string[] | null
  isDragOver: boolean
  onRowDragStart: (ids: string[]) => void
  onRowDragEnd: () => void
  onBoardDragOver: (boardId: string) => void
  onBoardDragLeave: () => void
  onBoardDrop: (boardId: string) => void
  columnWidths: Record<string, number>
  onResizeColumn: (key: string, width: number) => void
  sdrLock: string | undefined
  sdrPageBoards: Map<string, LeadBoard[]>
  /** Quadros do CRM TUBARAO (pra onde a coluna SDR de Novos Leads manda lead de Tubarão). */
  quadrosTubarao: LeadBoard[]
  hideIanMateusCols: boolean
  /** Aba CRM do Arthur ou do Luis (não o Closer): é onde existem as colunas de cadência. */
  crmArthurLuis: boolean
  crmDoSuporte: boolean
}

/**
 * Seletor de mês do quadro de ENTREGAS do CRM do suporte: "‹ Dez/2026 ›" + "Todos os meses", e quantas entregas do mês
 * geram comissão (as mesmas que aparecem na Comissão Suporte em Vendas). Tipo SUPORTE e card que entrou antes de
 * 01/11/2026 ficam no quadro mas não contam.
 */
function MesDasEntregas({ mes, onChange, comComissao, semComissao }: {
  mes: string | null; onChange: (m: string | null) => void; comComissao: number; semComissao: number
}) {
  const hoje = mesDeHojeEmBrasilia()
  const atual = mes ?? hoje
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <div className={cn('flex items-center rounded-lg border bg-surface', mes ? 'border-accent/40' : 'border-line opacity-60')}>
        <button type="button" onClick={() => onChange(addMonthsToId(atual, -1))} className="toque-44 rounded-l-lg p-1 text-foreground/55 hover:bg-elevate/[0.05]" aria-label="Mês anterior">
          <ChevronLeft className="h-3.5 w-3.5" />
        </button>
        <button type="button" onClick={() => onChange(atual)} className="min-w-[5.5rem] px-1.5 text-center text-xs font-semibold text-foreground">
          {monthLabelPt(atual)}
        </button>
        <button type="button" onClick={() => onChange(addMonthsToId(atual, 1))} className="toque-44 rounded-r-lg p-1 text-foreground/55 hover:bg-elevate/[0.05]" aria-label="Próximo mês">
          <ChevronRight className="h-3.5 w-3.5" />
        </button>
      </div>
      <button
        type="button"
        onClick={() => onChange(mes ? null : hoje)}
        className={cn('h-7 rounded-lg border px-2 text-[11px] transition-colors', !mes ? 'border-accent bg-accent/10 font-medium text-accent' : 'border-line text-foreground/55 hover:text-foreground')}
      >
        {mes ? 'Todos os meses' : 'Ver por mês'}
      </button>
      {mes && (
        <span className="text-[11px] text-foreground/55" title="As mesmas que aparecem na Comissão Suporte (Vendas) deste mês">
          <strong className="text-foreground">{comComissao}</strong> {comComissao === 1 ? 'entrega' : 'entregas'} com comissão
          {semComissao > 0 && <span className="text-foreground/40"> · {semComissao} sem (SUPORTE ou antes de 01/11)</span>}
        </span>
      )}
    </div>
  )
}

/**
 * Quadro "Follow-up Agendado" (CRM do Luis): a semana do "Retornar" em botões — Atrasados, Hoje, Esta semana, Próxima
 * semana, Mais pra frente, Sem data — com quantos tem em cada. Clicar filtra o quadro; clicar de novo volta pra todos.
 */
const COR_DA_FAIXA: Record<Faixa, string> = {
  atrasados: 'border-danger/40 bg-danger/10 text-danger',
  hoje: 'border-sky-500/40 bg-sky-500/10 text-sky-500',
  esta_semana: 'border-accent/40 bg-accent/10 text-accent',
  proxima_semana: 'border-line bg-elevate/[0.05] text-foreground/70',
  depois: 'border-line bg-elevate/[0.05] text-foreground/70',
  sem_data: 'border-warning/40 bg-warning/10 text-warning',
}
function SemanaDoFollowUp({ faixa, onChange, contagem }: {
  faixa: Faixa | null; onChange: (f: Faixa | null) => void; contagem: Record<Faixa, number>
}) {
  return (
    <div className="flex flex-wrap items-center gap-1" role="group" aria-label="Retomar quando">
      {FAIXAS.filter((f) => contagem[f] > 0 || f === 'hoje' || f === 'esta_semana').map((f) => (
        <button
          key={f}
          type="button"
          onClick={() => onChange(faixa === f ? null : f)}
          aria-pressed={faixa === f}
          className={cn(
            'h-6 rounded-full border px-2 text-[11px] font-medium transition-opacity',
            COR_DA_FAIXA[f],
            faixa && faixa !== f ? 'opacity-45 hover:opacity-80' : '',
            faixa === f ? 'ring-1 ring-current' : '',
          )}
        >
          {ROTULO_DA_FAIXA[f]} <span className="font-bold">{contagem[f]}</span>
        </button>
      ))}
    </div>
  )
}

function BoardGroup({
  board, allBoards, search, sdrFilter, marcaFilter, prioridadeFilter, filterRules, focusRowId, onFocused, onCreateRow, onOpenLead, registerScrollEl,
  onTableScroll,
  selectedIds, onToggleRow, onToggleAll,
  draggingIds, isDragOver, onRowDragStart, onRowDragEnd, onBoardDragOver, onBoardDragLeave, onBoardDrop,
  columnWidths, onResizeColumn, sdrLock, sdrPageBoards, quadrosTubarao, hideIanMateusCols, crmArthurLuis, crmDoSuporte,
}: BoardGroupProps) {
  // Quadro nasce fechado — só mostra os leads quando a pessoa abre de propósito. Exceto em "Novos
  // Leads": ali entra já aberto, sem precisar clicar, pedido específico dessa aba.
  const [open, setOpen] = React.useState(board.page === 'novos_leads')
  // Ordenação é por QUADRO — cada um guarda a própria coluna/direção, ao contrário de antes (um
  // botão só na barra de cima ordenando todos juntos por data). Disparada passando o mouse em
  // QUALQUER coluna, igual o Monday: aparece um ícone de ordenar, sem precisar de botão fixo.
  // "Reunião não comparecida" abre ordenada pelo Agendamento: sem data e as mais antigas em cima, a mais recente embaixo.
  // "Disparo em massa", pela entrada na coluna: quem entrou há mais tempo em cima, quem acabou de entrar no fim. Arrastar
  // um card troca pra ordem manual (position) só até recarregar a tela.
  const [sortBy, setSortBy] = React.useState<{ key: ChaveDeOrdem; desc: boolean }>(
    () => mesmoStatus(board.name, 'Reunião não comparecida') ? { key: 'agendamento', desc: false }
      // Follow-up Agendado: pela data de retomar, quem vence primeiro em cima.
      : ehQuadroDeFollowUpAgendado(board.name) ? { key: 'retornar', desc: false }
      : ehColunaDeDisparo(board.name) ? { key: 'entrouColuna', desc: false }
      : { key: 'createdAt', desc: false },
  )
  const toggleSort = (key: LeadRowField | 'createdAt') => {
    setSortBy((prev) => (prev.key === key ? { key, desc: !prev.desc } : { key, desc: false }))
  }
  // No CRM do Luis Closer a coluna que se chama SDR nos outros CRMs aparece como Closer.
  const consolidado = useCrmConsolidado()
  const allPages = useLeadPages()
  const cols = columnsForSdrLock(sdrLock, board.isVendas, hideIanMateusCols, board.name, crmArthurLuis, crmDoSuporte, board.page === 'novos_leads').map((c) =>
    board.page === 'crm-luis-closer' && c.key === 'sdr' ? { ...c, label: 'Closer' }
      : hideIanMateusCols && c.key === 'retornar' ? { ...c, label: 'Finalizar' }
      : c,
  )
  const tableWidth = CHECKBOX_COL_WIDTH
    + cols.reduce((sum, c) => sum + columnWidth(c, columnWidths), 0)

  const startResize = React.useCallback((e: React.MouseEvent, key: string, startWidth: number) => {
    e.preventDefault()
    e.stopPropagation()
    const startX = e.clientX
    const onMove = (ev: MouseEvent) => {
      onResizeColumn(key, Math.max(MIN_COL_WIDTH, startWidth + (ev.clientX - startX)))
    }
    const onUp = () => {
      window.removeEventListener('mousemove', onMove)
      window.removeEventListener('mouseup', onUp)
    }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
  }, [onResizeColumn])
  const allRows = useLeadRows(board.id)
  // CRM do Jean/João: o quadro de ENTREGAS mostra um mês por vez (o mês em que o card entrou nele, horário de Brasília),
  // a mesma conta da Comissão Suporte em Vendas — "12 entregas em dezembro" aqui é "12 entregas em dezembro" lá.
  // null = todos os meses.
  const quadroDeEntregas = crmDoSuporte && ehQuadroDeEntrega(board.name)
  const [mesDasEntregas, setMesDasEntregas] = React.useState<string | null>(() => mesDeHojeEmBrasilia())
  const rowsDoMes = React.useMemo(
    () => (quadroDeEntregas && mesDasEntregas ? allRows.filter((r) => mesQueEntrou(r) === mesDasEntregas) : allRows),
    [allRows, quadroDeEntregas, mesDasEntregas],
  )
  // CRM do Luis: o quadro "Follow-up Agendado" filtra pela semana do Retornar (null = todos).
  const quadroAgendado = ehQuadroDeFollowUpAgendado(board.name)
  const [faixaDoAgendado, setFaixaDoAgendado] = React.useState<Faixa | null>(null)
  const hojeDoAgendado = React.useMemo(() => todayKey(), [])
  const contagemDoAgendado = React.useMemo(
    () => (quadroAgendado ? contarPorFaixa(rowsDoMes, hojeDoAgendado) : null),
    [quadroAgendado, rowsDoMes, hojeDoAgendado],
  )
  const entregasComComissao = React.useMemo(
    () => (quadroDeEntregas ? rowsDoMes.filter(entregaComComissao).length : 0),
    [rowsDoMes, quadroDeEntregas],
  )
  const rows = React.useMemo(() => {
    const filtered = rowsDoMes.filter((r) =>
      (!quadroAgendado || !faixaDoAgendado || faixaDoRetorno(r.retornar, hojeDoAgendado, r.retornado) === faixaDoAgendado)
      && matchesSearch(r, search) && (!sdrFilter || r.sdr === sdrFilter) && passaNaMarca(r, marcaFilter) && passaNaPrioridade(r.prioridade, prioridadeFilter) && matchesLeadFilters(r, filterRules),
    )
    return [...filtered].sort((a, b) => {
      const cmp = compareRowsByColumn(a, b, sortBy.key)
      return sortBy.desc ? -cmp : cmp
    })
  }, [rowsDoMes, search, sdrFilter, marcaFilter, prioridadeFilter, filterRules, sortBy, quadroAgendado, faixaDoAgendado, hojeDoAgendado])
  const allSelected = rows.length > 0 && rows.every((r) => selectedIds.has(r.id))

  // CARREGA POR PARTES. Uma coluna com 2.100 cards punha ~136 mil elementos na tela: abrir levava 5s e
  // cada rolagem travava ~0,75s no iPhone. Agora entram LOTE por vez e o resto chega sozinho quando a
  // pessoa se aproxima do fim da lista (o <tr> sentinela encosta na tela). Nada muda no que a tabela
  // "sabe": filtro, ordenação, seleção, totais e exportação continuam usando `rows` inteiro — a fatia
  // é só o que vai pro DOM.
  const [quantasMostrar, setQuantasMostrar] = React.useState(LOTE_DE_LINHAS)
  React.useEffect(() => { setQuantasMostrar(LOTE_DE_LINHAS) }, [board.id, search, sdrFilter, marcaFilter, prioridadeFilter, filterRules, sortBy, mesDasEntregas, faixaDoAgendado])
  const rowsNaTela = React.useMemo(
    () => (rows.length > quantasMostrar ? rows.slice(0, quantasMostrar) : rows),
    [rows, quantasMostrar],
  )
  const sentinelaRef = React.useRef<HTMLTableRowElement>(null)
  React.useEffect(() => {
    const alvo = sentinelaRef.current
    if (!alvo || rowsNaTela.length >= rows.length) return
    const observador = new IntersectionObserver(
      (entradas) => { if (entradas.some((e) => e.isIntersecting)) setQuantasMostrar((n) => n + LOTE_DE_LINHAS) },
      // 600px antes de aparecer: o lote seguinte já está pronto quando a pessoa chega lá.
      { rootMargin: '600px' },
    )
    observador.observe(alvo)
    return () => observador.disconnect()
    // `open` entra nas dependências porque o quadro NASCE FECHADO: sem ele o efeito rodava uma vez com a
    // tabela ainda não renderizada (sentinela = null), saía fora, e nunca mais voltava — a lista ficava
    // presa nas primeiras 150 linhas e só o botão "carregar mais" funcionava.
  }, [open, rowsNaTela.length, rows.length])
  // Venda desfeita continua no quadro (pra não sumir o histórico) mas fica FORA dos totais —
  // senão o somatório de MRR contaria dinheiro que não entrou.
  const totalRows = React.useMemo(() => rows.filter((r) => !r.vendaRevertida), [rows])
  const totalMrr = React.useMemo(
    () => totalRows.reduce((sum, r) => sum + parseBRLCents(r.valorMrr), 0),
    [totalRows],
  )
  const totalImplementacao = React.useMemo(
    () => totalRows.reduce((sum, r) => sum + parseBRLCents(r.valorImplementacao), 0),
    [totalRows],
  )

  // Tipo, Dia de contato, Status, Ligação, SDR e Retornar propagam pra toda a seleção
  // quando editados numa linha que já está marcada — igual ao Monday.
  const applyFieldChange = (row: LeadRow, patch: Partial<LeadRow>) => {
    if (selectedIds.has(row.id) && selectedIds.size > 1) {
      for (const id of selectedIds) leadBoardsService.updateRow(id, patch)
    } else {
      leadBoardsService.updateRow(row.id, patch)
    }
  }

  const startDrag = (e: React.DragEvent, id: string, label: string) => {
    // Arrastar uma linha que já está selecionada leva a seleção inteira junto.
    const ids = selectedIds.has(id) && selectedIds.size > 1 ? Array.from(selectedIds) : [id]
    e.dataTransfer.setData('text/plain', id)
    e.dataTransfer.effectAllowed = 'move'
    const ghost = document.createElement('div')
    ghost.textContent = ids.length > 1 ? `${ids.length} leads selecionados` : (label || 'Lead sem nome')
    ghost.style.cssText =
      'position:fixed;top:-1000px;left:-1000px;padding:6px 12px;background:#4F8EF7;color:#fff;' +
      'font-size:12px;font-weight:600;border-radius:8px;box-shadow:0 6px 16px rgba(0,0,0,.25);' +
      'white-space:nowrap;font-family:inherit;'
    document.body.appendChild(ghost)
    e.dataTransfer.setDragImage(ghost, 14, 14)
    window.setTimeout(() => { document.body.removeChild(ghost) }, 0)
    onRowDragStart(ids)
  }

  /**
   * Reordena dentro do MESMO quadro (arrastar um lead pra cima/baixo de outro).
   *
   * Parte da ordem que está NA TELA, não da ordem de `position` guardada: quem arrasta espera que
   * a lead pare onde foi solta e o resto fique quieto. A lista inteira do quadro é renumerada no
   * servidor numa requisição só (ver /api/lead-rows/reorder) — antes a tela reaproveitava os
   * valores antigos de posição, e como posição repetida é comum (um quadro com 1053 leads tinha
   * 781 posições distintas), o empate fazia a lead voltar pro lugar ou embaralhar a lista.
   *
   * Leads escondidos por busca/filtro continuam na ordem relativa que já tinham — eles entram na
   * renumeração no mesmo lugar em que estariam se estivessem visíveis.
   */
  // Linha sobre a qual a lead vai cair — sem isso o arraste é às cegas: você solta e descobre
  // depois onde foi parar.
  const [alvoDoArraste, setAlvoDoArraste] = React.useState<string | null>(null)

  const reorderRow = (draggedId: string, targetId: string) => {
    const ordem = allRows.slice().sort((a, b) => {
      const cmp = compareRowsByColumn(a, b, sortBy.key)
      return sortBy.desc ? -cmp : cmp
    })
    const fromIdx = ordem.findIndex((r) => r.id === draggedId)
    let toIdx = ordem.findIndex((r) => r.id === targetId)
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return
    const [movida] = ordem.splice(fromIdx, 1)
    if (toIdx > fromIdx) toIdx -= 1
    ordem.splice(toIdx, 0, movida)

    leadBoardsService.reorderRows(board.id, ordem.map((r) => r.id))
    // A ordem manual só aparece quando a lista está ordenada por posição — que é, literalmente, a
    // ordem que acabou de ser definida.
    setSortBy({ key: 'position', desc: false })
  }

  return (
    <div
      className={cn(
        'mb-5 overflow-hidden rounded-2xl bg-card shadow-sm transition-all duration-150 hover:shadow-md',
        isDragOver && 'bg-accent/[0.03] shadow-lg ring-2 ring-accent/50',
      )}
      onDragOver={(e) => { e.preventDefault(); onBoardDragOver(board.id) }}
      onDragLeave={onBoardDragLeave}
      onDrop={(e) => { e.preventDefault(); onBoardDrop(board.id) }}
    >
      <div className="border-b border-line bg-card px-3 py-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setOpen((o) => !o)}
            aria-label={open ? 'Fechar quadro' : 'Abrir quadro'}
            // É o único jeito de abrir o quadro: tinha 20px, menos da metade do mínimo pro dedo.
            className="toque-44 grid h-5 w-5 shrink-0 place-items-center rounded text-foreground/40 transition-colors hover:bg-elevate/[0.05] hover:text-foreground/70"
          >
            <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', open ? '' : '-rotate-90')} />
          </button>
          <span className="h-2 w-2 shrink-0 rounded-full ring-4" style={{ backgroundColor: board.color, boxShadow: `0 0 0 3px ${board.color}1f` }} />
          <BoardNameEditor board={board} />
          <span className="rounded-full bg-elevate/[0.05] px-1.5 py-0.5 text-[11px] font-medium text-foreground/50">{rows.length}</span>
          {quadroDeEntregas && (
            <MesDasEntregas
              mes={mesDasEntregas}
              onChange={setMesDasEntregas}
              comComissao={entregasComComissao}
              semComissao={rowsDoMes.length - entregasComComissao}
            />
          )}
          {contagemDoAgendado && (
            <SemanaDoFollowUp faixa={faixaDoAgendado} onChange={setFaixaDoAgendado} contagem={contagemDoAgendado} />
          )}
          <input
            type="color"
            value={board.color}
            onChange={(e) => leadBoardsService.updateBoard(board.id, { color: e.target.value })}
            title="Cor do quadro"
            className="ml-auto h-5 w-5 shrink-0 cursor-pointer rounded border-0 bg-transparent p-0"
          />
          <button
            type="button"
            onClick={() => {
              if (window.confirm(`Excluir o quadro "${board.name}" e todos os leads dentro dele?`)) {
                void leadBoardsService.deleteBoard(board.id)
              }
            }}
            title="Excluir quadro"
            className="grid h-5 w-5 shrink-0 place-items-center rounded text-foreground/40 transition-colors hover:bg-danger/10 hover:text-danger"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        </div>
        {/* Fechado, o quadro vira um "resumo" — mostra o total pra não precisar abrir só pra contar. */}
        {!open && (
          <p className="ml-7 mt-0.5 text-[11px] text-foreground/40">
            {rows.length} Nome{quadroDeEntregas && mesDasEntregas ? ` em ${monthLabelPt(mesDasEntregas)}` : ''}
          </p>
        )}
      </div>

      {open && (
        <div
          ref={(el) => registerScrollEl(board.id, el)}
          className="no-scrollbar overflow-x-auto"
          style={{ borderLeft: `4px solid ${board.color}`, WebkitOverflowScrolling: 'touch' }}
          onScroll={(e) => onTableScroll(e.currentTarget.scrollLeft, e.currentTarget)}
        >
          <table className="border-collapse table-fixed" style={{ width: tableWidth }}>
            <thead>
              <tr className="border-b border-line bg-card text-left text-sm text-foreground">
                <th className={cn('px-2.5 py-2', GRID_BORDER)} style={{ width: CHECKBOX_COL_WIDTH }}>
                  <label className="grid h-11 w-6 cursor-pointer place-items-center lg:h-auto lg:w-auto">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={() => onToggleAll(rows.map((r) => r.id), !allSelected)}
                      className="h-5 w-5 rounded border-line lg:h-3.5 lg:w-3.5"
                    />
                  </label>
                </th>
                {cols.map((col) => {
                  const width = columnWidth(col, columnWidths)
                  const sortActive = sortBy.key === col.key
                  return (
                    <th
                      key={col.key}
                      className={cn('group relative truncate px-2.5 py-2 text-center font-normal', GRID_BORDER)}
                      style={{ width }}
                    >
                      <span className="inline-flex items-center justify-center gap-1">
                        <span className="truncate">{col.label}</span>
                        {col.required && <span className="text-danger" title="Obrigatório">*</span>}
                        {/* Igual o Monday: passa o mouse em QUALQUER coluna e aparece o ícone de
                            ordenar — cada quadro guarda a própria coluna/direção ativa. A coluna
                            que está ordenando agora fica com o ícone sempre visível (não só no hover). */}
                        <button
                          type="button"
                          onClick={() => toggleSort(col.key)}
                          title={sortActive ? (sortBy.desc ? 'Ordenar crescente' : 'Ordenar decrescente') : 'Ordenar'}
                          className={cn(
                            'grid h-4 w-4 shrink-0 place-items-center rounded transition-opacity hover:bg-elevate/[0.05] hover:text-accent',
                            sortActive ? 'text-accent opacity-100' : 'text-foreground/30 sm:opacity-0 sm:group-hover:opacity-100',
                          )}
                        >
                          <ArrowUpDown className={cn('h-3 w-3 transition-transform', sortActive && sortBy.desc && 'rotate-180')} />
                        </button>
                      </span>
                      {!col.widthLocked && (
                        <span
                          onMouseDown={(e) => startResize(e, col.key, width)}
                          title="Redimensionar coluna"
                          className="absolute right-0 top-0 h-full w-2 cursor-col-resize select-none hover:bg-accent/30 active:bg-accent/40"
                        />
                      )}
                    </th>
                  )
                })}
              </tr>
            </thead>
            <tbody>
              {rowsNaTela.map((row) => {
                const selected = selectedIds.has(row.id)
                return (
                <tr
                  key={row.id}
                  draggable
                  onDragStart={(e) => startDrag(e, row.id, row.nome)}
                  onDragEnd={() => { setAlvoDoArraste(null); onRowDragEnd() }}
                  onDragOver={(e) => {
                    e.preventDefault()
                    if (draggingIds?.length && !draggingIds.includes(row.id)) setAlvoDoArraste(row.id)
                  }}
                  onDragLeave={() => setAlvoDoArraste((atual) => (atual === row.id ? null : atual))}
                  onDrop={(e) => {
                    setAlvoDoArraste(null)
                    const draggedId = e.dataTransfer.getData('text/plain')
                    // Se o lead arrastado não é deste quadro, deixa o evento borbulhar pro
                    // onDrop do quadro (comportamento já existente: move de quadro).
                    if (!draggedId || draggedId === row.id || !allRows.some((r) => r.id === draggedId)) return
                    e.preventDefault()
                    e.stopPropagation()
                    reorderRow(draggedId, row.id)
                  }}
                  // Venda desfeita: fica visível (o histórico importa) mas apagada, pra ninguém
                  // ler como negócio fechado ao bater o olho. Já está fora dos totais.
                  title={row.vendaRevertida ? 'Venda revertida — o lead saiu de "Vendido"' : undefined}
                  className={cn(
                    'group border-b border-line transition-colors',
                    draggingIds?.includes(row.id) ? 'opacity-40' : '',
                    // Onde a lead vai cair (linha marcada em cima, como no Monday). O lead de Tubarão NÃO tem mais faixa na
                    // lateral (pedido de 30/11: todas as linhas iguais) — quem marca é a etiqueta TUBARÃO ao lado do nome.
                    alvoDoArraste === row.id ? 'shadow-[inset_0_2px_0_0_#4F8EF7]' : '',
                    row.vendaRevertida ? 'bg-elevate/[0.03] text-foreground/40 line-through decoration-foreground/30' : '',
                    // A Luiza está com a lead agora: linha inteira em lilás bem claro. Vem ANTES do `selected`
                    // pra seleção continuar vencendo (quem marcou precisa ver o que marcou).
                    row.iaAtiva && !selected
                      ? 'bg-violet-500/[0.07] hover:bg-violet-500/[0.12] dark:bg-violet-400/[0.20] dark:hover:bg-violet-400/[0.28]'
                      : '',
                    selected ? 'bg-accent/10 hover:bg-accent/15'
                      : row.iaAtiva ? '' : 'hover:bg-accent/[0.04]',
                  )}
                >
                  <td className={cn('px-1.5 py-1.5 align-middle', GRID_BORDER)}>
                    <div className="flex items-center gap-0.5">
                      <span
                        draggable
                        onDragStart={(e) => startDrag(e, row.id, row.nome)}
                        onDragEnd={onRowDragEnd}
                        title="Arrastar para reordenar aqui ou mover para outro quadro"
                        // No celular a pega e a caixinha ocupam a altura inteira da linha: a área de toque
                        // vira ~44px de alto mesmo sem engordar a tabela, que é estreita de propósito.
                        className="grid h-11 w-5 shrink-0 cursor-grab place-items-center text-foreground/30 hover:text-foreground/50 active:cursor-grabbing lg:h-5 lg:w-4"
                      >
                        <GripVertical className="h-3.5 w-3.5" />
                      </span>
                      <label className="grid h-11 w-6 shrink-0 cursor-pointer place-items-center lg:h-5 lg:w-4">
                        <input
                          type="checkbox"
                          checked={selected}
                          onChange={() => onToggleRow(row.id)}
                          className="h-5 w-5 rounded border-line lg:h-3.5 lg:w-3.5"
                        />
                      </label>
                    </div>
                  </td>
                  {cols.map((col) => (
                    <td key={col.key} className={cn('p-0 align-middle', GRID_BORDER)}>
                      {col.key === 'prioridade' || col.key === 'siteEmpresa' ? (
                        // Só texto, no mesmo estilo de "Dor do cliente" (sem cor nem selo).
                        <div
                          title={col.key === 'prioridade' ? prioridadeExibida(row.prioridade) : row.siteEmpresa || undefined}
                          className="min-h-[34px] truncate px-2.5 py-1.5 text-center text-sm text-foreground"
                        >
                          {col.key === 'prioridade' ? prioridadeExibida(row.prioridade) : row.siteEmpresa || '–'}
                        </div>
                      ) : col.readOnly ? (
                        <div className={cn('truncate px-2.5 py-1.5 text-sm text-foreground/40', col.align === 'center' && 'text-center')}>
                          {formatDateTimeShort(row.createdAt)}
                        </div>
                      ) : col.key === 'nome' ? (
                        /* Nome (14px) e marcas (10px) na MESMA linha, centrados (pedido de 30/11). O nome nunca aparece
                           cortado nem com "…": fora de edição ele é texto que quebra linha (ver EditableField.quebraLinha);
                           quem cede largura é a etiqueta (min-w-0 + truncate). O botão das Atualizações fica SEMPRE à
                           direita, fora do bloco que quebra — antes ele descia sozinho pra outra linha e a linha da
                           tabela dobrava de altura à toa. */
                        <div className="flex items-center gap-1 py-1 pr-1.5">
                         {/* No desktop esta linha NÃO quebra: quem cede é a etiqueta, com [flex-shrink:9999] — ela
                             encolhe quase dez mil vezes mais rápido que o nome, então trunca antes de o nome perder
                             um pixel. Só no celular/tablet (max-lg) a etiqueta desce pra linha de baixo. */}
                         <div className="flex min-w-0 flex-1 items-center gap-x-1.5 gap-y-0.5 max-lg:flex-wrap">
                          <EditableField
                            quebraLinha
                            comecaEditando={row.id === focusRowId}
                            ref={row.id === focusRowId ? (el) => {
                              if (el) { el.focus(); onFocused() }
                            } : undefined}
                            value={row.nome}
                            onSave={(next) => leadBoardsService.updateRow(row.id, { nome: next })}
                            className="min-w-0 bg-transparent px-2.5 py-0.5 text-sm font-normal leading-5 text-foreground"
                          />
                          {row.tubarao && (
                            <span
                              title="Lead de Tubarão"
                              className={SELO_DO_NOME + ' shrink-0 bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'}
                            >
                              TUBARÃO
                            </span>
                          )}
                          {/* Leads Frios do Luis: quem é o contato — DONO (mensagem manual do SDR) ou COMERCIAL (disparo em massa). */}
                          {ehLeadsFriosDoLuis(board) && CONTATOS_DE.some((c) => c.valor === row.contatoDe) && (
                            <span
                              title={CONTATOS_DE.find((c) => c.valor === row.contatoDe)?.rotulo}
                              className={SELO_DO_NOME + (row.contatoDe === 'dono'
                                ? ' shrink-0 bg-amber-500/15 text-amber-700 dark:text-amber-300'
                                : ' shrink-0 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300')}
                            >
                              {CONTATOS_DE.find((c) => c.valor === row.contatoDe)?.selo}
                            </span>
                          )}
                          {origemMostraSelo(row.origem) && (
                            <span
                              title={`Origem: ${rotuloDaOrigem(row.origem)}`}
                              className={SELO_DO_NOME + ' min-w-[3.5rem] truncate [flex-shrink:9999] bg-sky-500/15 text-sky-700 dark:text-sky-300'}
                            >
                              {rotuloDaOrigem(row.origem)}
                            </span>
                          )}
                          {row.iaAtiva && (
                            <span
                              title={`A IA Luiza está com esta lead${row.iaStatus ? `: ${row.iaStatus}` : ''}${
                                desdeQuando(row.iaAtualizadoEm) ? ` (${desdeQuando(row.iaAtualizadoEm)})` : ''}`}
                              className={SELO_DO_NOME + ' min-w-[3.5rem] truncate [flex-shrink:9999] bg-violet-500/15 text-violet-700 dark:text-violet-300'}
                            >
                              {row.iaStatus || 'com a Luiza'}
                            </span>
                          )}
                          {/* Aba travada num SDR (sem a coluna SDR): o SDR vai do lado do nome (pedido de 13/11). A IA Luiza
                              num CRM de outro SDR continua com o selo rosa. */}
                          {sdrLock && row.sdr && (
                            ehSdrDaIa(row.sdr) && row.sdr !== sdrLock ? (
                              <span
                                title="Agendada pela IA Luiza: conta nas métricas dela, não nas deste CRM"
                                className={SELO_DO_NOME + ' shrink-0 bg-pink-500/15 text-pink-600'}
                              >
                                IA Luiza
                              </span>
                            ) : (
                              <span title="SDR" className={SELO_DO_NOME + ' min-w-[3.5rem] truncate [flex-shrink:9999] bg-elevate/[0.06] text-foreground/55'}>
                                {row.sdr}
                              </span>
                            )
                          )}
                         </div>
                          <button
                            type="button"
                            onClick={() => onOpenLead(row.id)}
                            title="Abrir lead"
                            className={cn(
                              'toque-44 relative grid h-7 w-7 shrink-0 place-items-center rounded-md transition-colors',
                              row.notesCount > 0 ? 'bg-accent/15 hover:bg-accent/25' : 'hover:bg-elevate/[0.08]',
                            )}
                          >
                            <MessageCircle
                              className={cn('h-4 w-4', row.notesCount > 0 ? 'fill-accent text-accent' : 'text-foreground/30')}
                            />
                            {row.notesCount > 0 && (
                              <span className="absolute -top-1.5 -right-1.5 grid h-4 min-w-[1rem] place-items-center rounded-full bg-accent px-0.5 text-[10px] font-semibold text-white ring-2 ring-white">
                                {row.notesCount > 9 ? '9+' : row.notesCount}
                              </span>
                            )}
                          </button>
                        </div>
                      ) : col.tag ? (
                        <LeadLabelCell
                          field={col.key as LeadLabelField}
                          value={row[col.key as LeadRowField]}
                          required={col.required}
                          pageId={board.page}
                          limite={col.key === 'diaContato' ? limiteDeDiasDoTipo(row.tipo) : undefined}
                          soAteODia={col.key === 'diaContato' && ehLeadsFriosDoLuis(board) ? limiteDeDiasDoContato(row.contatoDe) : undefined}
                          onChange={(next) => {
                            if (col.key === 'status') {
                              // Move o lead pro quadro de MESMO NOME dentro da MESMA PÁGINA — nunca
                              // pra um quadro de outra página, mesmo que o nome bata (ex.: "Vendido"
                              // existe em várias páginas de SDR diferentes, e uma cópia arquivada
                              // pode ter um quadro com o mesmo nome; sem essa checagem de página o
                              // lead somia parar numa página arquivada e sumia da tela do SDR).
                              const quadro = quadroDoStatus(allBoards, board.page, next)
                              const target = quadro && quadro.id !== row.boardId ? quadro : undefined
                              applyFieldChange(row, target ? { status: next, boardId: target.id } : { status: next })
                            } else if (col.key === 'sdr') {
                              // Marcar o SDR aqui (só existe em abas sem dono, ex.: Novos Leads) já manda o lead pro CRM
                              // daquele SDR — ver marcarSdrNosLeads (mesma regra do "Editar" em massa). Com várias linhas
                              // selecionadas, cada uma vai pro quadro equivalente ao DELA.
                              const alvo = selectedIds.has(row.id) && selectedIds.size > 1
                                ? leadBoardsService.getRows().filter((x) => selectedIds.has(x.id))
                                : [row]
                              marcarSdrNosLeads(alvo, next, { allBoards, allPages, sdrPageBoards, quadrosTubarao, consolidado })
                            } else {
                              applyFieldChange(row, { [col.key]: next })
                            }
                          }}
                        />
                      ) : col.currency ? (
                        <CurrencyField
                          value={row[col.key as LeadRowField]}
                          onSave={(next) => leadBoardsService.updateRow(row.id, { [col.key]: next })}
                          className={cn('bg-transparent px-2.5 py-1.5 text-sm text-foreground', col.align === 'center' && 'text-center')}
                        />
                      ) : col.key === 'retornar' ? (
                        <RetornarField
                          value={row.retornar}
                          retornado={row.retornado}
                          onChange={(patch) => applyFieldChange(row, patch)}
                          className="bg-transparent px-2.5 py-1.5 text-sm text-foreground"
                        />
                      ) : col.key === 'telefone' && crmDoSuporte ? (
                        // CRM do Jean/João: número OU "grupo" (um dos dois é obrigatório).
                        <TelefoneOuGrupo
                          value={row.telefone}
                          onSave={(next) => leadBoardsService.updateRow(row.id, { telefone: next })}
                          className="pr-1"
                          campoClassName="px-2.5 py-1.5"
                        />
                      ) : col.key === 'telefone' ? (
                        <div className="flex items-center">
                          <EditableField
                            value={row.telefone}
                            placeholder={col.required ? 'Obrigatório' : undefined}
                            onSave={(next) => leadBoardsService.updateRow(row.id, { telefone: next })}
                            className={cn(
                              'min-w-0 flex-1 px-2.5 py-1.5 text-sm text-foreground',
                              col.required && !row.telefone ? 'bg-danger/10 ring-1 ring-inset ring-danger/30' : 'bg-transparent',
                            )}
                          />
                          <TelefoneAcoes telefone={row.telefone} className="mr-1" />
                        </div>
                      ) : col.key === 'agendamento' ? (
                        <AgendamentoField
                          value={row.agendamento}
                          onChange={(next) => leadBoardsService.updateRow(row.id, { agendamento: next })}
                          placeholder={col.required ? 'Obrigatório' : undefined}
                          className={cn(
                            'justify-center px-2.5 py-1.5 text-sm text-foreground',
                            col.required && !row.agendamento
                              ? 'bg-danger/10 ring-1 ring-inset ring-danger/30'
                              : 'bg-transparent',
                          )}
                        />
                      ) : (
                        <EditableField
                          // Resposta do Meta com "_": formatada só na tela (só grava se alguém editar o texto).
                          value={col.key === 'dorCliente' || col.key === 'numeroAtendentes' ? formatarResposta(row[col.key]) : row[col.key as LeadRowField]}
                          type={col.type}
                          placeholder={col.required ? 'Obrigatório' : undefined}
                          onSave={(next) => leadBoardsService.updateRow(row.id, { [col.key]: next })}
                          className={cn(
                            'px-2.5 py-1.5 text-sm text-foreground',
                            col.align === 'center' && 'text-center',
                            col.required && !row[col.key as LeadRowField]
                              ? 'bg-danger/10 ring-1 ring-inset ring-danger/30'
                              : 'bg-transparent',
                          )}
                        />
                      )}
                    </td>
                  ))}
                </tr>
                )
              })}
              {rows.length > 0 && (
                <tr className="border-t border-line bg-elevate/[0.03] text-sm font-semibold text-foreground">
                  <td className={GRID_BORDER} style={{ width: CHECKBOX_COL_WIDTH }} />
                  {cols.map((col) => (
                    <td key={col.key} className={cn('px-2.5 py-1.5 text-center', GRID_BORDER)}>
                      {col.key === 'valorMrr'
                        ? formatBRLCents(totalMrr)
                        : col.key === 'valorImplementacao'
                          ? formatBRLCents(totalImplementacao)
                          : null}
                    </td>
                  ))}
                </tr>
              )}
              <tr className="hover:bg-elevate/[0.04]">
                <td colSpan={cols.length + 1} className="px-2.5 py-2">
                  <button
                    type="button"
                    onClick={() => onCreateRow(board.id)}
                    className="flex items-center gap-1.5 text-xs text-foreground/40 transition-colors hover:text-accent"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Adicionar nome
                  </button>
                </td>
              </tr>
              {rowsNaTela.length < rows.length && (
                // Sentinela: quando esta linha chega perto da tela, o lote seguinte entra. O botão é a
                // saída manual de quem está com o JavaScript do observador bloqueado (ou com pressa).
                <tr ref={sentinelaRef}>
                  <td colSpan={cols.length + 1} className="px-3 py-3 text-center">
                    <button
                      type="button"
                      onClick={() => setQuantasMostrar((n) => n + LOTE_DE_LINHAS)}
                      className="toque-44 rounded-md px-3 py-2 text-xs font-medium text-foreground/50 transition-colors hover:bg-elevate/[0.06] hover:text-foreground"
                    >
                      Mostrando {rowsNaTela.length} de {rows.length} — carregar mais
                    </button>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}

function CreateBoardModal({ open, onClose, page }: { open: boolean; onClose: () => void; page: LeadBoardPage }) {
  const [name, setName] = React.useState('')
  const [color, setColor] = React.useState('#4F8EF7')

  const submit = () => {
    const trimmed = name.trim()
    if (!trimmed) return
    leadBoardsService.createBoard(trimmed, color, page)
    setName('')
    setColor('#4F8EF7')
    onClose()
  }

  return (
    <Modal open={open} onClose={onClose} title="Novo quadro" size="sm">
      <div className="space-y-4">
        <Input
          label="Nome do quadro"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Ex.: Leads Frios"
          autoFocus
          onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
        />
        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground/70">Cor</label>
          <input
            type="color"
            value={color}
            onChange={(e) => setColor(e.target.value)}
            className="h-10 w-16 cursor-pointer rounded-lg border border-line bg-transparent p-1"
          />
        </div>
      </div>
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <Button onClick={submit} disabled={!name.trim()}>Criar quadro</Button>
      </div>
    </Modal>
  )
}

/** Abas em que o admin vê o sininho do dono (Arthur: CRM ARTHUR e a aba CRM IA LUIZA; Luis: CRM LUIS CLOSER). */
const PAGINAS_COM_SININHO = new Set(['crm-arthur', 'crm-ia-luiza', 'crm-outbound', PAGINA_CRM_TUBARAO, 'crm-luis-closer'])

export interface LeadBoardsViewProps {
  page: LeadBoardPage
  /** Título do topo quando esta aba aparece dentro de outra (ver AbasJuntasView); a lógica segue pelo nome da própria aba. */
  tituloDaTela?: string
  /** Vai ao lado do título (o seletor das abas juntas). */
  aoLadoDoTitulo?: React.ReactNode
}

export function LeadBoardsView({ page, tituloDaTela, aoLadoDoTitulo }: LeadBoardsViewProps) {
  const { profile } = useAuth()
  const isAdmin = canManageUsers(profile?.role)
  const allPages = useLeadPages()
  const currentPage = allPages.find((p) => p.id === page)
  const title = currentPage?.name ?? '...'
  const isDemandas = currentPage?.section === 'demandas'
  const subtitle = currentPage?.noPipeline ? 'Suporte · CRM do time'
    : isDemandas ? 'Demandas · quadros do cliente' : 'Comercial · quadros de captação de leads'
  const sdrLabelsForLock = useLeadLabels('sdr')
  // Aba unificada (depois da consolidação): tem leads de mais de um SDR, então não trava (a coluna SDR aparece, com o
  // nome de quem fez, e o dashboard conta todos). Lead novo nasce com o SDR Luis.
  const consolidado = useCrmConsolidado()
  const unificado = consolidado && page === PAGINA_UNIFICADA
  const sdrLock = React.useMemo(() => (unificado ? undefined : sdrLockForPageName(title, sdrLabelsForLock)), [unificado, title, sdrLabelsForLock])
  const sdrDoLeadNovo = unificado ? 'Luis' : sdrLock
  const hideIanMateusCols = React.useMemo(() => isIanMateusPage(title) || isIanMateusPage(page), [title, page])
  // CRM do Jean/João (dentro do Pipeline): colunas próprias, só em lista, sem filtro de SDR.
  const crmDoSuporte = currentPage?.noPipeline === true
  // CRM do Arthur ou do Luis "normais" (o Closer tem outra rotina): é onde ficam as colunas de cadência. Casa também
  // pelo id da aba, que já existe antes de o nome carregar.
  const crmArthurLuis = React.useMemo(() => {
    // CRM TUBARAO (id crm-outbound) também mostra as colunas da régua (Disparo, Follow-up) — pedido de 13/11.
    const ehDeles = (s: string) => /(arthur|lu[ií]s|luiza|tubar[aã]o|crm-outbound)/i.test(s)
    return (ehDeles(title) || ehDeles(page)) && !/closer/i.test(title) && !/closer/i.test(page)
  }, [title, page])

  const booted = useLeadBoardsBooted()
  const allBoards = useLeadBoards()
  const boards = React.useMemo(() => {
    const daAba = allBoards.filter((b) => b.page === page)
    // CRM do Jean/João: "Vendas do mês" é sempre o último quadro (quadro criado depois entra antes dele).
    return crmDoSuporte ? vendasDoMesPorUltimo(daAba) : daAba
  }, [allBoards, page, crmDoSuporte])
  // Quadros de cada aba travada num SDR (CRM Luis/Arthur) — usado só em abas SEM trava (ex.: Novos
  // Leads): quando alguém marca o SDR ali, o lead pula sozinho pro quadro de MESMO NOME na aba
  // daquele SDR (ex.: "Leads Novos" em Novos Leads → "Leads Novos" em CRM Luis).
  const sdrPageBoards = React.useMemo(() => {
    const map = new Map<string, LeadBoard[]>()
    for (const l of sdrLabelsForLock) {
      const targetPage = allPages.find((p) => sdrLockForPageName(p.name, sdrLabelsForLock) === l.name)
      if (targetPage) map.set(l.name, allBoards.filter((b) => b.page === targetPage.id))
      // Consolidado: marcar "Luis" leva pro CRM unificado (e não pro CRM antigo com o nome dele).
      if (consolidado && /^lu[ií]s/i.test(l.name)) map.set(l.name, allBoards.filter((b) => b.page === PAGINA_UNIFICADA))
    }
    return map
  }, [sdrLabelsForLock, allPages, allBoards, consolidado])
  const quadrosTubarao = React.useMemo(
    () => allBoards.filter((b) => b.page === PAGINA_TUBARAO && !b.isVendas && !b.isContrato).sort((a, b) => a.position - b.position),
    [allBoards],
  )
  const allRows = useAllLeadRows()
  const pageRows = React.useMemo(() => {
    const boardIds = new Set(boards.map((b) => b.id))
    return allRows.filter((r) => boardIds.has(r.boardId))
  }, [allRows, boards])
  const [search, setSearch] = React.useState('')
  const [sdrFilter, setSdrFilter] = React.useState<string | null>(null)
  const [marcaFilter, setMarcaFilter] = React.useState<MarcaDoLead | null>(null)
  const [prioridadeEscolhida, setPrioridadeEscolhida] = React.useState<string | null>(null)
  // Só vale em Novos Leads: trocando de aba, o filtro não esconde lead de outro quadro.
  const prioridadeFilter = page === 'novos_leads' ? prioridadeEscolhida : null
  const [filterRules, setFilterRules] = React.useState<FilterRule[]>([])
  const [filtersOpen, setFiltersOpen] = React.useState(false)
  const [logOpen, setLogOpen] = React.useState(false)
  const [boardModalOpen, setBoardModalOpen] = React.useState(false)
  const [importModalOpen, setImportModalOpen] = React.useState(false)
  const [trashModalOpen, setTrashModalOpen] = React.useState(false)
  const [focusRowId, setFocusRowId] = React.useState<string | null>(null)
  const [openLeadId, setOpenLeadId] = React.useState<string | null>(null)
  // ?lead=<id> na URL (aviso da Luiza, push no celular) abre a ficha desse card assim que ele carregar nesta aba.
  const [params, setParams] = useSearchParams()
  const leadDaUrl = params.get('lead')
  React.useEffect(() => {
    if (!leadDaUrl || !pageRows.some((r) => r.id === leadDaUrl)) return
    setOpenLeadId(leadDaUrl)
    setParams((p) => { const n = new URLSearchParams(p); n.delete('lead'); return n }, { replace: true })
  }, [leadDaUrl, pageRows, setParams])
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set())
  const [draggingIds, setDraggingIds] = React.useState<string[] | null>(null)
  const [dragOverBoardId, setDragOverBoardId] = React.useState<string | null>(null)
  const [columnWidths, setColumnWidths] = React.useState<Record<string, number>>(() => loadColumnWidths(page))

  const handleResizeColumn = React.useCallback((key: string, width: number) => {
    setColumnWidths((prev) => {
      const next = { ...prev, [key]: width }
      try { window.localStorage.setItem(columnWidthsStorageKey(page), JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }, [page])

  // A barra de rolagem fixa vale pra todos os quadros: usa a largura do mais largo (os de cadência têm uma coluna a mais).
  const tableWidth = React.useMemo(() => {
    const larguraDe = (nome: string) =>
      columnsForSdrLock(sdrLock, false, hideIanMateusCols, nome, crmArthurLuis, crmDoSuporte, page === 'novos_leads').reduce((sum, c) => sum + columnWidth(c, columnWidths), 0)
    return CHECKBOX_COL_WIDTH + Math.max(larguraDe(''), ...boards.map((b) => larguraDe(b.name)))
  }, [columnWidths, sdrLock, hideIanMateusCols, crmArthurLuis, crmDoSuporte, boards])

  // Arrastar um lead perto da borda de cima/baixo da tela rola a página sozinha — sem isso, pra
  // mover um lead pra um quadro fora da área visível era preciso soltar, rolar manualmente e
  // arrastar de novo. Velocidade aumenta quanto mais perto da borda o ponteiro está.
  const scrollDirRef = React.useRef(0)
  React.useEffect(() => {
    if (!draggingIds) return
    const EDGE = 90
    const MAX_SPEED = 22
    const onDragOverWindow = (e: DragEvent) => {
      const y = e.clientY
      if (y < EDGE) {
        scrollDirRef.current = -MAX_SPEED * (1 - y / EDGE)
      } else if (y > window.innerHeight - EDGE) {
        scrollDirRef.current = MAX_SPEED * (1 - (window.innerHeight - y) / EDGE)
      } else {
        scrollDirRef.current = 0
      }
    }
    window.addEventListener('dragover', onDragOverWindow)
    // Girar a rodinha do mouse durante o arrasto — o navegador ignora scroll nativo nesse
    // momento (padrão do drag-and-drop HTML5), então rola manualmente na mesma quantidade.
    const onWheelWindow = (e: WheelEvent) => {
      e.preventDefault()
      window.scrollBy(0, e.deltaY)
    }
    window.addEventListener('wheel', onWheelWindow, { passive: false })
    let raf = 0
    const tick = () => {
      if (scrollDirRef.current !== 0) window.scrollBy(0, scrollDirRef.current)
      raf = window.requestAnimationFrame(tick)
    }
    raf = window.requestAnimationFrame(tick)
    return () => {
      window.removeEventListener('dragover', onDragOverWindow)
      window.removeEventListener('wheel', onWheelWindow)
      window.cancelAnimationFrame(raf)
      scrollDirRef.current = 0
    }
  }, [draggingIds])

  const handleRowDragStart = React.useCallback((ids: string[]) => setDraggingIds(ids), [])
  const handleRowDragEnd = React.useCallback(() => {
    setDraggingIds(null)
    setDragOverBoardId(null)
  }, [])
  const handleBoardDragOver = React.useCallback((boardId: string) => setDragOverBoardId(boardId), [])
  const handleBoardDragLeave = React.useCallback(() => setDragOverBoardId(null), [])
  const handleBoardDrop = React.useCallback((boardId: string) => {
    setDraggingIds((current) => {
      if (current) for (const id of current) leadBoardsService.updateRow(id, { boardId })
      return null
    })
    setDragOverBoardId(null)
  }, [])

  const toggleRow = React.useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }, [])

  const toggleAll = React.useCallback((ids: string[], select: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      for (const id of ids) { if (select) next.add(id); else next.delete(id) }
      return next
    })
  }, [])

  const scrollEls = React.useRef<Map<string, HTMLDivElement>>(new Map())
  const scrollBarEl = React.useRef<HTMLDivElement>(null)
  const registerScrollEl = React.useCallback((boardId: string, el: HTMLDivElement | null) => {
    if (el) scrollEls.current.set(boardId, el)
    else scrollEls.current.delete(boardId)
  }, [])
  // Sincroniza todo mundo (a barra flutuante + a tabela de cada quadro aberto) a partir de
  // QUALQUER um deles — antes só a barra flutuante mandava; agora rolar direto numa tabela
  // (arrastar com o dedo no celular) também atualiza a barra e as outras tabelas.
  const syncScroll = (left: number, source?: HTMLDivElement) => {
    if (scrollBarEl.current && scrollBarEl.current !== source) scrollBarEl.current.scrollLeft = left
    scrollEls.current.forEach((el) => { if (el !== source) el.scrollLeft = left })
  }
  const handleSharedScroll = (e: React.UIEvent<HTMLDivElement>) => syncScroll(e.currentTarget.scrollLeft, e.currentTarget)

  // CRM do Jean/João: card novo nasce pelo formulário (Telefone, Tipo e "Finalizar até" obrigatórios).
  const [novaDemandaEm, setNovaDemandaEm] = React.useState<LeadBoard | null>(null)
  const handleCreateRow = (boardId: string) => {
    if (crmDoSuporte) {
      const quadro = boards.find((b) => b.id === boardId)
      if (quadro) setNovaDemandaEm(quadro)
      return
    }
    // Aba travada num SDR (CRM Luis/Arthur) — lead criado aqui já nasce com o SDR certo, já que a
    // coluna nem aparece pra escolher manualmente. Sem isso, o lead ficava "Sem SDR" nos
    // dashboards (o funil por SDR conta pelo campo, não por em qual aba o lead está).
    const row = leadBoardsService.createRow(boardId, sdrDoLeadNovo ? { sdr: sdrDoLeadNovo } : undefined)
    setFocusRowId(row.id)
  }

  const handleCreateNome = () => {
    if (!boards.length) {
      if (isAdmin) setBoardModalOpen(true)
      else toast.error('Esta aba ainda não tem quadro. Peça pra um admin criar.')
      return
    }
    handleCreateRow(boards[0].id)
  }

  const visibleRows = React.useMemo(
    () => pageRows.filter((r) =>
      matchesSearch(r, search) && (!sdrFilter || r.sdr === sdrFilter) && passaNaMarca(r, marcaFilter) && passaNaPrioridade(r.prioridade, prioridadeFilter) && matchesLeadFilters(r, filterRules),
    ),
    [pageRows, search, sdrFilter, marcaFilter, prioridadeFilter, filterRules],
  )
  const visibleCount = visibleRows.length

  const dashboardRows = React.useMemo(
    () => (sdrLock ? visibleRows.filter((r) => r.sdr === sdrLock) : visibleRows),
    [visibleRows, sdrLock],
  )

  // Pesquisando, só mostra os quadros que TÊM algum resultado — sem isso, a lista inteira de
  // quadros vazios ficava à vista só pra achar o único cliente que bateu com a busca. Sem termo de
  // busca, volta a mostrar todos os quadros normalmente (mesmo que o filtro de SDR/Filtro avançado
  // esteja ativo — isso continua só esvaziando o quadro, não escondendo ele).
  const visibleBoards = React.useMemo(() => {
    if (!search.trim()) return boards
    const matchingBoardIds = new Set(visibleRows.map((r) => r.boardId))
    return boards.filter((b) => matchingBoardIds.has(b.id))
  }, [boards, visibleRows, search])

  // Kanban/Dashboard é uma preferência do usuário/navegador, vale pras 3 telas do Comercial.
  const [viewEscolhida, setView] = React.useState<'list' | 'kanban' | 'dashboard'>(() => {
    try {
      const stored = window.localStorage.getItem('comercial_view_mode')
      return stored === 'kanban' || stored === 'dashboard' ? stored : 'list'
    } catch { return 'list' }
  })
  React.useEffect(() => {
    try { window.localStorage.setItem('comercial_view_mode', viewEscolhida) } catch { /* ignore */ }
  }, [viewEscolhida])
  // Novos Leads é só a porta de entrada: fica SEMPRE em lista, sem Kanban, Dashboard, filtro de SDR nem
  // "Simular lead". A preferência de visão das outras abas continua guardada, só não vale aqui.
  const soLista = page === 'novos_leads'
  // CRM IAN: só em Kanban (sem lista, sem Dashboard, sem a troca Lista/Kanban, sem SDR, Filtro nem os quadrinhos
  // de status do dia).
  const kanbanIan = page === 'crm-ian'
  const view: 'list' | 'kanban' | 'dashboard' = soLista ? 'list' : kanbanIan ? 'kanban'
    : crmDoSuporte && viewEscolhida === 'kanban' ? 'list' : viewEscolhida
  React.useEffect(() => {
    if (soLista || kanbanIan || crmDoSuporte) setSdrFilter(null)
    if (kanbanIan) setFilterRules([])
  }, [soLista, kanbanIan, crmDoSuporte])
  const VIEW_LABEL: Record<'list' | 'kanban' | 'dashboard', string> = {
    list: 'lista', kanban: 'Kanban', dashboard: sdrLock ? 'Minhas métricas' : 'Dashboard',
  }
  // "Ligações" (3C Plus) só no CRM de quem liga. Não fica salvo: ao voltar pra aba, abre na visão de sempre.
  const temLigacoes = PAGINAS_COM_LIGACOES.has(page)
  const [verLigacoes, setVerLigacoes] = React.useState(false)
  React.useEffect(() => setVerLigacoes(false), [page])
  const changeView = (next: 'list' | 'kanban' | 'dashboard') => {
    setVerLigacoes(false)
    if (next === view) return
    setView(next)
    toast.success(`Visão em ${VIEW_LABEL[next]} aplicada — fica salva pra você.`)
  }

  return (
    <>
      <TopBar
        title={tituloDaTela ?? title}
        subtitle={subtitle}
        titleClassName="text-[22px] font-medium font-['Roboto'] lg:text-[26px]"
        titleAddon={aoLadoDoTitulo}
        breadcrumbs={[
          { label: 'Grupo NX Digital', to: '/' },
          currentPage?.noPipeline ? { label: 'Pipeline', to: '/pipeline' }
            : isDemandas ? { label: 'Demandas', to: '/demandas' } : { label: 'Comercial', to: '/comercial' },
          { label: tituloDaTela ?? title },
        ]}
        // CRM do Jean/João e CRM IAN/MATEUS: sem "Vincular pessoa", compromisso do dia e "Organizar com IA".
        rightSlot={crmDoSuporte || (isDemandas && hideIanMateusCols) ? undefined : isDemandas ? (
          <DemandaTopo pageId={page} pageName={title} responsavel={currentPage?.responsavel ?? ''} isAdmin={isAdmin} />
        ) : isAdmin && PAGINAS_COM_SININHO.has(page) ? (
          // Admin dentro do CRM do Arthur ou do Luis: o sininho daquele usuário, só pra olhar, e a rotina dele.
          <div className="flex items-center gap-2">
            <BotaoRotina pagina={page} />
            <SinoDeNotificacoes pagina={page} />
          </div>
        ) : PAGINAS_COM_SININHO.has(page) ? (
          // O dono do CRM: o checklist da rotina de hoje (some pra quem não é o dono).
          <BotaoRotina pagina={page} />
        ) : undefined}
      />

      <div className="flex min-h-dvh flex-col bg-card px-4 py-4 sm:px-6 sm:py-6 lg:px-8">
        {!booted ? (
          <div className="grid min-h-[30vh] place-items-center text-sm text-foreground/50">
            <span className="inline-flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              Carregando…
            </span>
          </div>
        ) : (
          <>
            <div className="mb-4 flex flex-wrap items-center gap-2">
              {view !== 'dashboard' && !verLigacoes && (
                <>
                  <Button rightIcon={<ChevronDown className="h-4 w-4" />} onClick={handleCreateNome}>
                    Criar nome
                  </Button>
                  <ToolbarButton icon={<Upload className="h-3.5 w-3.5" />} onClick={() => setImportModalOpen(true)}>
                    Importar
                  </ToolbarButton>
                  {isAdmin && <PageActionsMenu pageId={page} pageName={title} boards={boards} />}
                </>
              )}
              <div className="relative w-full sm:w-auto">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-foreground/40" />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Pesquisar"
                  className="h-9 w-full rounded-md border border-line bg-card pl-9 pr-2 text-sm sm:w-44 text-foreground placeholder:text-foreground/40 focus:border-accent/60 focus:outline-none"
                />
              </div>
              {!soLista && !kanbanIan && (
              <>
              <ToolbarButton
                icon={<LayoutDashboard className="h-3.5 w-3.5" />}
                onClick={() => changeView('dashboard')}
                className={view === 'dashboard' && !verLigacoes ? 'bg-accent/10 text-accent' : undefined}
                title="Ver resumo em relatório — só visualização"
              >
                {sdrLock ? 'Minhas métricas' : 'Dashboard'}
              </ToolbarButton>
              {temLigacoes && (
                <ToolbarButton
                  icon={<Phone className="h-3.5 w-3.5" />}
                  onClick={() => setVerLigacoes(true)}
                  className={verLigacoes ? 'bg-accent/10 text-accent' : undefined}
                  title="Ligações feitas pela 3C Plus — só visualização"
                >
                  Ligações
                </ToolbarButton>
              )}
              {!crmDoSuporte && (
              <div className="inline-flex overflow-hidden rounded-lg border border-line">
                <button
                  type="button"
                  onClick={() => changeView('list')}
                  title="Aplicar visão em lista"
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium transition-colors',
                    view === 'list' && !verLigacoes ? 'bg-accent/10 text-accent' : 'text-foreground/50 hover:bg-elevate/[0.04]',
                  )}
                >
                  <ListTodo className="h-3.5 w-3.5" />
                  Lista
                </button>
                <button
                  type="button"
                  onClick={() => changeView('kanban')}
                  title="Aplicar visão em Kanban"
                  className={cn(
                    'inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium transition-colors',
                    view === 'kanban' && !verLigacoes ? 'bg-accent/10 text-accent' : 'text-foreground/50 hover:bg-elevate/[0.04]',
                  )}
                >
                  <KanbanSquare className="h-3.5 w-3.5" />
                  Kanban
                </button>
              </div>
              )}
              {crmDoSuporte && view === 'dashboard' && (
                <ToolbarButton icon={<ListTodo className="h-3.5 w-3.5" />} onClick={() => changeView('list')}>Lista</ToolbarButton>
              )}
              {/* CRM ARTHUR e CRM LUIS CLOSER: sem o filtro de SDR/Closer (pedido de 12/11). */}
              {!crmDoSuporte && page !== 'crm-arthur' && page !== 'crm-luis-closer' && <SdrFilterButton value={sdrFilter} onChange={setSdrFilter} rotulo="SDR" />}
              {/* Tubarão e "com a Luiza": as duas perguntas do dia a dia, a um clique. Fora do CRM do suporte, que
                  não tem nem lead de Tubarão nem a Luiza. */}
              {!crmDoSuporte && <MarcaFilterButton value={marcaFilter} onChange={setMarcaFilter} />}
              </>
              )}
              {/* Novos Leads: sem o Filtro (pedido de 12/11); só o seletor de Prioridade. */}
              {page === 'novos_leads' && <PrioridadeFilterButton value={prioridadeFilter} onChange={setPrioridadeEscolhida} />}
              {!kanbanIan && page !== 'novos_leads' && (
                <ToolbarButton
                  icon={<Filter className="h-3.5 w-3.5" />}
                  onClick={() => setFiltersOpen(true)}
                  className={filterRules.length > 0 ? 'text-accent' : undefined}
                >
                  {filterRules.length > 0 ? `Filtro (${filterRules.length})` : 'Filtro'}
                </ToolbarButton>
              )}
              <ToolbarButton
                icon={<ScrollText className="h-3.5 w-3.5" />}
                onClick={() => setLogOpen(true)}
                title="Ver tudo que aconteceu nesta aba"
              >
                Log
              </ToolbarButton>
            </div>

            {boards.length === 0 ? (
              <EmptyState
                icon={<Rows3 className="h-5 w-5" />}
                title="Nenhum quadro criado ainda"
                description={isAdmin ? 'Crie o primeiro quadro para começar a registrar leads.' : 'Peça pra um admin criar o primeiro quadro desta aba.'}
                action={isAdmin ? <Button size="sm" onClick={() => setBoardModalOpen(true)}>Criar quadro</Button> : undefined}
              />
            ) : verLigacoes && temLigacoes ? (
              <LigacoesPainel pagina={page} pessoa={sdrDoLeadNovo ?? undefined} />
            ) : view === 'dashboard' && page === 'crm-luis-closer' ? (
              <CloserMetricsGrid rows={visibleRows} boards={boards} onOpenLead={setOpenLeadId} />
            ) : view === 'dashboard' && unificado ? (
              // O CRM unificado é o do SDR e o do closer: as métricas dos dois.
              <div className="space-y-6">
                <CloserMetricsGrid rows={visibleRows} boards={boards} onOpenLead={setOpenLeadId} />
                <LeadDashboardView rows={dashboardRows} boards={boards} onOpenLead={setOpenLeadId} />
              </div>
            ) : view === 'dashboard' && crmDoSuporte ? (
              <DashboardDoSuporte rows={visibleRows} boards={boards} onOpenLead={setOpenLeadId} />
            ) : view === 'dashboard' ? (
              <LeadDashboardView rows={dashboardRows} boards={boards} onOpenLead={setOpenLeadId} sdrTabLabel={sdrLock ? 'Minhas métricas' : undefined} onlySdr={!!sdrLock} />
            ) : view === 'kanban' ? (
              <LeadKanbanBoard rows={visibleRows} allBoards={boards} onOpenLead={setOpenLeadId} sdrLock={sdrDoLeadNovo ?? undefined} modoDemanda={hideIanMateusCols} />
            ) : (
              <>
                {!kanbanIan && <LeadTodayPanel rows={pageRows} boards={boards} onOpenLead={setOpenLeadId} closer={page === 'crm-luis-closer'} suporte={crmDoSuporte} />}
                <div className="flex-1">
                  {visibleBoards.map((board) => (
                    <BoardGroup
                      key={board.id}
                      board={board}
                      allBoards={boards}
                      search={search}
                      sdrFilter={sdrFilter}
                      marcaFilter={marcaFilter}
                      prioridadeFilter={prioridadeFilter}
                      filterRules={filterRules}
                      focusRowId={focusRowId}
                      onFocused={() => setFocusRowId(null)}
                      onCreateRow={handleCreateRow}
                      onOpenLead={setOpenLeadId}
                      registerScrollEl={registerScrollEl}
                      onTableScroll={syncScroll}
                      selectedIds={selectedIds}
                      onToggleRow={toggleRow}
                      onToggleAll={toggleAll}
                      draggingIds={draggingIds}
                      isDragOver={dragOverBoardId === board.id}
                      onRowDragStart={handleRowDragStart}
                      onRowDragEnd={handleRowDragEnd}
                      onBoardDragOver={handleBoardDragOver}
                      onBoardDragLeave={handleBoardDragLeave}
                      onBoardDrop={handleBoardDrop}
                      columnWidths={columnWidths}
                      onResizeColumn={handleResizeColumn}
                      sdrLock={sdrLock}
                      sdrPageBoards={sdrPageBoards}
                      quadrosTubarao={quadrosTubarao}
                      hideIanMateusCols={hideIanMateusCols}
                      crmArthurLuis={crmArthurLuis}
                      crmDoSuporte={crmDoSuporte}
                    />
                  ))}
                  {/* Criar quadro é só do admin — o usuário trabalha nos quadros que já existem no CRM dele. */}
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => setBoardModalOpen(true)}
                      className="flex h-9 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-line text-xs font-medium text-foreground/40 transition-colors hover:border-accent/50 hover:bg-accent/[0.03] hover:text-accent"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Novo quadro
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setTrashModalOpen(true)}
                    className="mt-2 flex items-center gap-1 text-[11px] text-foreground/40 transition-colors hover:text-foreground/70"
                  >
                    <Trash2 className="h-3 w-3" />
                    Excluídos
                  </button>
                </div>

                {/* Barra de rolagem horizontal única, flutuante — visível na tela toda,
                    não precisa descer até o fim da página pra arrastar. */}
                <div className="pointer-events-none fixed inset-x-0 bottom-3 z-30 px-4 sm:px-6 lg:px-8 lg:pl-[236px]">
                  <div
                    ref={scrollBarEl}
                    className="pointer-events-auto overflow-x-auto overflow-y-hidden rounded-full border border-line bg-card shadow-lg"
                    style={{ height: 14 }}
                    onScroll={handleSharedScroll}
                  >
                    <div style={{ width: tableWidth, height: 1 }} />
                  </div>
                </div>

                <BulkActionBar
                  selectedIds={selectedIds}
                  allRows={allRows}
                  allBoards={allBoards}
                  allPages={allPages}
                  onClear={() => setSelectedIds(new Set())}
                  pageId={page}
                  sdrLock={sdrLock}
                  sdrPageBoards={sdrPageBoards}
                  quadrosTubarao={quadrosTubarao}
                  consolidado={consolidado}
                />
              </>
            )}
          </>
        )}
      </div>

      <CreateBoardModal open={boardModalOpen} onClose={() => setBoardModalOpen(false)} page={page} />
      {importModalOpen && (
        <React.Suspense
          fallback={
            <div className="fixed inset-0 z-50 grid place-items-center bg-black/70 backdrop-blur-sm">
              <Loader2 className="h-6 w-6 animate-spin text-white" />
            </div>
          }
        >
          <LeadImportModal open={importModalOpen} onClose={() => setImportModalOpen(false)} page={page} boards={boards} podeCriarQuadro={isAdmin} />
        </React.Suspense>
      )}
      <LeadTrashModal open={trashModalOpen} onClose={() => setTrashModalOpen(false)} boards={boards} />
      {novaDemandaEm && (
        <NovaDemandaModal board={novaDemandaEm} onClose={() => setNovaDemandaEm(null)} onCriada={setFocusRowId} />
      )}
      <LeadDetailModal leadRowId={openLeadId} onClose={() => setOpenLeadId(null)} modoSimples={hideIanMateusCols} />
      <PageActivityLogModal
        open={logOpen}
        onClose={() => setLogOpen(false)}
        page={page}
        onOpenLead={(id) => { setLogOpen(false); setOpenLeadId(id) }}
      />
      <LeadFiltersModal
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        rules={filterRules}
        onChange={setFilterRules}
        visibleCount={visibleCount}
        totalCount={pageRows.length}
        pageId={page}
      />
    </>
  )
}
