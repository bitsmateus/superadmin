import * as React from 'react'
import { createPortal } from 'react-dom'
import {
  DndContext,
  DragOverlay,
  useDraggable,
  useDroppable,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core'
import { useKanbanSensors } from '@/hooks/useKanbanSensors'
import { Archive, ArchiveRestore, Calendar, ChevronDown, ChevronUp, MessageCircle, Plus, Send, Settings2 } from 'lucide-react'
import { useLeadLabels } from '@/hooks/useLeadLabels'
import { leadBoardsService } from '@/services/leadBoards'
import { isLeadLabelsLoaded, leadLabelsService } from '@/services/leadLabels'
import { LeadLabelCell, ManageLabelsModal } from '@/components/comercial/LeadLabelCell'
import { cn } from '@/lib/utils'
import { desdeQuando } from '@/lib/marcaDoLead'
import { compararPorEntradaNaColuna, ehColunaDeDisparo, origemMostraSelo, quadroDoStatus, rotuloDaOrigem } from '@/lib/regraDoStatus'
import { KanbanColunasNav } from '@/components/ui/KanbanColunasNav'
import { formatBRLCompact, parseBRLCents } from '@/lib/currency'
import type { LeadBoard, LeadRow } from '@/types/leadBoard'

type GroupField = 'status' | 'diaContato'

const GROUP_OPTIONS: { value: GroupField; label: string }[] = [
  { value: 'status', label: 'Status' },
  { value: 'diaContato', label: 'Dia de contato' },
]

const GROUP_STORAGE_KEY = 'comercial_kanban_group_by'
const COLLAPSED_STORAGE_KEY = 'comercial_kanban_collapsed'

/** Status que representa "concluído e guardado" — vira a última coluna do Kanban de Demandas,
 * recolhida por padrão. É só um valor de Status (sem mudança no banco). */
const ARCHIVE_STATUS = 'Arquivado'
// 320px (era 256): com as etiquetas no tamanho do nome, 256 obrigava quase todo cartão a quebrar linha.
const COLUMN_W = 320

/**
 * Etiquetas ao lado do nome no cartão (TUBARÃO, origem, status da IA): mesmo tamanho de letra e mesma altura de
 * linha do nome, alinhadas no meio — igual à coluna Nome da lista (SELO_DO_NOME em LeadBoardsView).
 */
const SELO_DO_CARTAO = 'ml-1.5 inline-block rounded px-1.5 py-0.5 align-middle text-sm font-semibold leading-5'

type Column = { key: string; label: string; color: string; archive?: boolean }

function readCollapsed(): Record<string, boolean> {
  try {
    const raw = window.localStorage.getItem(COLLAPSED_STORAGE_KEY)
    const parsed = raw ? JSON.parse(raw) : {}
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function fmtShortDay(iso: string): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  return d.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' }).replace('.', '')
}

export interface LeadKanbanBoardProps {
  rows: LeadRow[]
  allBoards: LeadBoard[]
  onOpenLead: (id: string) => void
  /** Aba travada num SDR (CRM Luis/Arthur): o lead criado aqui já nasce com ele, como na lista. */
  sdrLock?: string
  /** CRM de demanda (Ian e Mateus): a data de Finalizar aparece ao lado do nome do card. */
  modoDemanda?: boolean
}

/** Visão alternativa em quadro — mesmos leads da lista, agrupados por Status ou Dia de
 * contato (à escolha) em vez de por quadro. Arrastar um card muda o campo agrupado. */
/** Espera as etiquetas (as colunas do Kanban) chegarem antes de desenhar: sem isso, nos primeiros instantes só
 * existia a coluna "Sem status" com TODOS os cards, e as colunas de verdade apareciam depois (o "pulo"). */
export function LeadKanbanBoard(props: LeadKanbanBoardProps) {
  React.useEffect(() => { void leadLabelsService.ensureLoaded() }, [])
  const carregado = React.useSyncExternalStore(leadLabelsService.subscribe, isLeadLabelsLoaded, isLeadLabelsLoaded)
  if (!carregado) return <div className="min-h-[40vh]" aria-busy="true" />
  return <LeadKanbanBoardPronto {...props} />
}

function LeadKanbanBoardPronto({ rows, allBoards, onOpenLead, sdrLock, modoDemanda }: LeadKanbanBoardProps) {
  const [groupFieldEscolhido, setGroupField] = React.useState<GroupField>(() => {
    try {
      return window.localStorage.getItem(GROUP_STORAGE_KEY) === 'diaContato' ? 'diaContato' : 'status'
    } catch {
      return 'status'
    }
  })
  // Nos CRMs de demanda o agrupamento é sempre por Status (não há "Dia de contato" ali) e a escolha guardada
  // das outras abas não se aplica.
  const groupField: GroupField = modoDemanda ? 'status' : groupFieldEscolhido
  React.useEffect(() => {
    if (modoDemanda) return
    try { window.localStorage.setItem(GROUP_STORAGE_KEY, groupField) } catch { /* ignore */ }
  }, [groupField, modoDemanda])

  React.useEffect(() => { void leadLabelsService.ensureLoaded() }, [])
  // allBoards já vem filtrado pra UMA aba só (LeadBoardsView) — dá pra tirar a aba dali direto.
  const pageId = allBoards[0]?.page
  const labels = useLeadLabels(groupField, pageId)

  const [activeId, setActiveId] = React.useState<string | null>(null)
  const [manageOpen, setManageOpen] = React.useState(false)
  // Mouse arrasta com 6px; no toque é preciso segurar o cartão (deslizar rola as colunas).
  const sensors = useKanbanSensors()

  const withArchive = groupField === 'status'
  const columns = React.useMemo<Column[]>(() => {
    const noneLabel = groupField === 'status' ? 'Sem status' : 'Sem dia de contato'
    const cols: Column[] = [
      { key: '', label: noneLabel, color: '#9CA3AF' },
      ...labels
        .filter((l) => !(withArchive && l.name.trim().toLowerCase() === ARCHIVE_STATUS.toLowerCase()))
        .map((l) => ({ key: l.name, label: l.name, color: l.color })),
    ]
    if (withArchive) cols.push({ key: ARCHIVE_STATUS, label: ARCHIVE_STATUS, color: '#6B7280', archive: true })
    return cols
  }, [labels, groupField, withArchive])

  // Colunas recolhidas — guardado no navegador por aba+agrupamento, então sobrevive ao F5.
  // Sem escolha salva, só a coluna Arquivado nasce recolhida.
  const [collapsedMap, setCollapsedMap] = React.useState<Record<string, boolean>>(readCollapsed)
  const collapseKey = (col: Column) => `${pageId ?? ''}:${groupField}:${col.key}`
  const isCollapsed = (col: Column) => collapsedMap[collapseKey(col)] ?? col.archive === true
  const toggleCollapsed = (col: Column) => {
    setCollapsedMap((prev) => {
      const next = { ...prev, [collapseKey(col)]: !(prev[collapseKey(col)] ?? col.archive === true) }
      try { window.localStorage.setItem(COLLAPSED_STORAGE_KEY, JSON.stringify(next)) } catch { /* ignore */ }
      return next
    })
  }

  const rowsByColumn = React.useMemo(() => {
    const map = new Map<string, LeadRow[]>()
    for (const col of columns) map.set(col.key, [])
    for (const row of rows) {
      const value = row[groupField]
      const key = map.has(value) ? value : ''
      map.get(key)!.push(row)
    }
    // "Disparo em massa": quem entrou na coluna há mais tempo em cima, quem acabou de entrar no fim (igual à lista).
    if (groupField === 'status') {
      for (const [key, lista] of map) if (ehColunaDeDisparo(key)) lista.sort(compararPorEntradaNaColuna)
    }
    return map
  }, [rows, columns, groupField])

  // Ao desarquivar, volta pra "Feito" se a aba tiver esse status; senão fica sem status.
  const doneLabel = labels.find((l) => l.name.trim().toLowerCase() === 'feito')?.name

  const activeRow = activeId ? rows.find((r) => r.id === activeId) ?? null : null

  // Colunas são w-80 (320px) com gap-3 (12px) entre elas — dá pra calcular a largura total
  // sem medir o DOM, e usar isso pra dimensionar a barra de rolagem flutuante abaixo.
  const scrollRef = React.useRef<HTMLDivElement>(null)
  const barRef = React.useRef<HTMLDivElement>(null)
  const contentWidth = columns.length * COLUMN_W + Math.max(0, columns.length - 1) * 12

  const onDragStart = (e: DragStartEvent) => setActiveId(String(e.active.id))
  const onDragEnd = (e: DragEndEvent) => {
    setActiveId(null)
    const rowId = String(e.active.id)
    const columnKey = e.over?.data.current?.column as string | undefined
    if (columnKey === undefined) return
    const row = rows.find((r) => r.id === rowId)
    if (row) moveToColumn(row, columnKey)
  }

  const moveToColumn = (row: LeadRow, columnKey: string) => {
    const rowId = row.id
    if (row[groupField] === columnKey) return

    // Arrastar pra uma coluna de Status move o lead pro quadro com o mesmo nome — igual à
    // lista, onde mudar o Status já leva o lead pro quadro correspondente. `allBoards` aqui já
    // vem filtrado pra UMA página só (ver comentário acima), então não corre o risco de casar
    // com um quadro de mesmo nome em outra página.
    if (groupField === 'status') {
      const quadro = allBoards[0] ? quadroDoStatus(allBoards, allBoards[0].page, columnKey) : undefined
      const target = quadro && quadro.id !== row.boardId ? quadro : undefined
      leadBoardsService.updateRow(rowId, target ? { status: columnKey, boardId: target.id } : { status: columnKey })
    } else {
      leadBoardsService.updateRow(rowId, { [groupField]: columnKey })
    }
  }

  // Cria o lead direto na coluna, já com o nome e o valor do agrupamento (status ou dia de contato). No
  // agrupamento por Status ele cai no quadro de mesmo nome da coluna — igual a arrastar um card pra ela —
  // e, sem quadro com esse nome, no primeiro quadro da aba.
  const criarNaColuna = (col: Column, nome: string) => {
    const quadro =
      (groupField === 'status' && allBoards[0] && quadroDoStatus(allBoards, allBoards[0].page, col.key)) ||
      allBoards[0]
    if (!quadro) return
    void leadBoardsService.createRowComRegra(quadro.id, {
      nome,
      [groupField]: col.key,
      ...(sdrLock ? { sdr: sdrLock } : {}),
    })
  }

  return (
    <div>
      <div className="mb-3 flex items-center gap-2">
        {!modoDemanda && <span className="text-xs font-medium text-foreground/50">Agrupar por</span>}
        <div className={cn('inline-flex overflow-hidden rounded-lg border border-line', modoDemanda && 'hidden')}>
          {GROUP_OPTIONS.map((o) => (
            <button
              key={o.value}
              type="button"
              onClick={() => setGroupField(o.value)}
              className={cn(
                'px-3 py-1.5 text-xs font-medium transition-colors',
                groupField === o.value ? 'bg-accent/10 text-accent' : 'text-foreground/50 hover:bg-elevate/[0.04]',
              )}
            >
              {o.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={() => setManageOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-line px-3 py-1.5 text-xs font-medium text-foreground/50 hover:bg-elevate/[0.04]"
        >
          <Settings2 className="h-3.5 w-3.5" />
          Colunas
        </button>
      </div>

      <KanbanColunasNav
        scrollRef={scrollRef}
        colunas={columns.map((c) => ({ key: c.key, label: c.label, color: c.color, count: rowsByColumn.get(c.key)?.length ?? 0 }))}
      />

      <DndContext sensors={sensors} onDragStart={onDragStart} onDragEnd={onDragEnd} onDragCancel={() => setActiveId(null)}>
        {/* No celular cada coluna ocupa quase a tela e "encaixa" ao deslizar; o encaixe sai durante o
            arrasto pra rolagem automática (cartão perto da borda) não brigar com ele. */}
        <div
          ref={scrollRef}
          className={cn(
            'no-scrollbar -mx-4 flex items-stretch sm:items-start gap-3 overflow-x-auto px-4 pb-4 sm:mx-0 sm:px-0',
            !activeId && 'snap-x snap-mandatory sm:snap-none',
          )}
          style={{ WebkitOverflowScrolling: 'touch' }}
          onScroll={(e) => {
            if (barRef.current && barRef.current.scrollLeft !== e.currentTarget.scrollLeft) {
              barRef.current.scrollLeft = e.currentTarget.scrollLeft
            }
          }}
        >
          {columns.map((col) => (
            <KanbanColumn
              key={col.key || '__none__'}
              col={col}
              rows={rowsByColumn.get(col.key) ?? []}
              onOpenLead={onOpenLead}
              collapsed={isCollapsed(col)}
              onToggle={() => toggleCollapsed(col)}
              showTag
              tagPageId={pageId}
              onArchive={withArchive ? (row) => moveToColumn(row, col.archive ? (doneLabel ?? '') : ARCHIVE_STATUS) : undefined}
              onCreate={col.archive ? undefined : (nome) => criarNaColuna(col, nome)}
              modoDemanda={modoDemanda}
            />
          ))}
        </div>
        {createPortal(
          <DragOverlay>
            {activeRow && <KanbanCard row={activeRow} overlay onOpenLead={() => {}} showTag tagPageId={pageId} modoDemanda={modoDemanda} />}
          </DragOverlay>,
          document.body,
        )}
      </DndContext>

      {/* Barra de rolagem horizontal flutuante, fixa na tela — igual à da Lista, pra não
          precisar descer até o fim de colunas cheias de card só pra arrastar de lado. No celular,
          o toque direto nas colunas já rola sozinho (overflow-x-auto acima) — essa barra fica só
          como atalho visual pro mouse, sincronizada nos dois sentidos. */}
      <div className="pointer-events-none fixed inset-x-0 bottom-3 z-30 hidden px-4 sm:block sm:px-6 lg:px-8 lg:pl-[236px]">
        <div
          ref={barRef}
          className="pointer-events-auto overflow-x-auto overflow-y-hidden rounded-full border border-line bg-card shadow-lg"
          style={{ height: 14 }}
          onScroll={(e) => {
            if (scrollRef.current && scrollRef.current.scrollLeft !== e.currentTarget.scrollLeft) {
              scrollRef.current.scrollLeft = e.currentTarget.scrollLeft
            }
          }}
        >
          <div style={{ width: contentWidth, height: 1 }} />
        </div>
      </div>

      <ManageLabelsModal field={groupField} pageId={pageId} open={manageOpen} onClose={() => setManageOpen(false)} />
    </div>
  )
}

function KanbanColumn({
  col,
  rows,
  onOpenLead,
  collapsed,
  onToggle,
  showTag,
  tagPageId,
  onArchive,
  onCreate,
  modoDemanda,
}: {
  col: Column
  rows: LeadRow[]
  onOpenLead: (id: string) => void
  collapsed: boolean
  onToggle: () => void
  showTag: boolean
  tagPageId?: string
  onArchive?: (row: LeadRow) => void
  /** Cria um card novo nesta coluna (sem isso, a coluna não mostra o "+ Adicionar"). */
  onCreate?: (nome: string) => void
  modoDemanda?: boolean
}) {
  const { setNodeRef, isOver } = useDroppable({ id: `col-${col.key}`, data: { column: col.key } })
  const totalMrr = React.useMemo(() => rows.reduce((sum, r) => sum + parseBRLCents(r.valorMrr), 0), [rows])
  const totalImplementacao = React.useMemo(
    () => rows.reduce((sum, r) => sum + parseBRLCents(r.valorImplementacao), 0),
    [rows],
  )
  return (
    <div
      ref={setNodeRef}
      data-kanban-col={col.key}
      className={cn(
        'w-[85vw] max-w-sm shrink-0 snap-center overflow-hidden rounded-xl bg-elevate/[0.03] transition-colors sm:w-80',
        isOver && 'bg-accent/[0.06] ring-2 ring-accent/40',
      )}
    >
      <div
        data-col-head=""
        // Nome da coluna + valores + contador não cabiam numa linha de 320px: o nome virava "Primeiro Co…".
        // Agora a linha quebra e os valores descem; o nome fica inteiro.
        className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 px-3 py-2 text-sm font-semibold text-white"
        style={{ backgroundColor: col.color, '--col': col.color } as React.CSSProperties}
      >
        <span className="min-w-0 break-words">{col.label}</span>
        <span className="ml-auto shrink-0 rounded-full bg-white/25 px-1.5 py-0.5 text-[11px]">{rows.length}</span>
        <button
          type="button"
          onClick={onToggle}
          title={collapsed ? 'Mostrar cards' : 'Recolher cards'}
          aria-label={collapsed ? 'Mostrar cards' : 'Recolher cards'}
          className="toque-44 grid h-7 w-7 shrink-0 place-items-center rounded hover:bg-white/20 sm:h-5 sm:w-5"
        >
          {collapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
        </button>
        {(totalMrr > 0 || totalImplementacao > 0) && (
          <span className="w-full text-[11px] font-medium text-white/85" title="Valor MRR / Valor de Implementação">
            {formatBRLCompact(totalMrr)} / {formatBRLCompact(totalImplementacao)}
          </span>
        )}
      </div>
      {/* Recolhida: só os cards somem (a coluna e o cabeçalho continuam do mesmo tamanho). Ainda
          dá pra soltar um card no cabeçalho pra mover pra essa coluna. */}
      <div className={cn('min-h-[40px] space-y-2 p-2', collapsed && 'hidden')}>
        {rows.map((row) => (
          <KanbanCard
            key={row.id}
            row={row}
            onOpenLead={onOpenLead}
            showTag={showTag}
            tagPageId={tagPageId}
            archived={col.archive}
            onArchive={onArchive}
            modoDemanda={modoDemanda}
          />
        ))}
        {rows.length === 0 && <p className="px-1 py-3 text-center text-[11px] text-foreground/40">Nenhum lead</p>}
        {onCreate && <AddCard onCreate={onCreate} />}
      </div>
    </div>
  )
}

/** "+ Adicionar" no pé da coluna: digita o nome, Enter cria o card e o campo continua aberto pro próximo. */
function AddCard({ onCreate }: { onCreate: (nome: string) => void }) {
  const [aberto, setAberto] = React.useState(false)
  const [nome, setNome] = React.useState('')

  const criar = () => {
    const limpo = nome.trim()
    if (!limpo) return
    onCreate(limpo)
    setNome('')
  }
  const fechar = () => { setAberto(false); setNome('') }

  if (!aberto) {
    return (
      <button
        type="button"
        onClick={() => setAberto(true)}
        className="flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-foreground/45 transition-colors hover:bg-elevate/[0.06] hover:text-foreground/75"
      >
        <Plus className="h-3.5 w-3.5" /> Adicionar
      </button>
    )
  }
  return (
    <div className="rounded-lg border border-accent/40 bg-card p-2 shadow-sm">
      <input
        autoFocus
        value={nome}
        onChange={(e) => setNome(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { e.preventDefault(); criar() }
          if (e.key === 'Escape') fechar()
        }}
        onBlur={() => { if (!nome.trim()) fechar() }}
        placeholder="Nome do cliente ou demanda"
        aria-label="Nome do novo card"
        className="h-8 w-full bg-transparent text-sm text-foreground outline-none placeholder:text-foreground/35"
      />
      <div className="mt-1.5 flex items-center justify-end gap-1.5">
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={fechar} className="rounded px-2 py-1 text-xs text-foreground/50 hover:text-foreground">
          Fechar
        </button>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={criar}
          disabled={!nome.trim()}
          className="rounded bg-accent px-2.5 py-1 text-xs font-medium text-white disabled:opacity-40"
        >
          Adicionar
        </button>
      </div>
    </div>
  )
}

function KanbanCard({
  row,
  overlay,
  onOpenLead,
  showTag,
  tagPageId,
  archived,
  onArchive,
  modoDemanda,
}: {
  row: LeadRow
  overlay?: boolean
  onOpenLead: (id: string) => void
  /** Mostra a etiqueta (Tipo) no card — pra marcar urgência. */
  showTag?: boolean
  tagPageId?: string
  archived?: boolean
  onArchive?: (row: LeadRow) => void
  modoDemanda?: boolean
}) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: row.id,
    data: { row },
    disabled: overlay,
  })
  const style = transform && !overlay
    ? { transform: `translate3d(${transform.x}px, ${transform.y}px, 0)` }
    : undefined

  return (
    <div
      ref={overlay ? undefined : setNodeRef}
      style={style}
      {...(overlay ? {} : listeners)}
      {...(overlay ? {} : attributes)}
      onClick={() => { if (!overlay) onOpenLead(row.id) }}
      className={cn(
        // touch-manipulation + sem menu do iOS: segurar o cartão pra arrastar não abre lupa/menu.
        'cursor-grab touch-manipulation select-none rounded-lg border border-line bg-card p-2.5 shadow-sm transition-shadow [-webkit-touch-callout:none] hover:shadow-md active:cursor-grabbing',
        !overlay && isDragging && 'opacity-40',
        overlay && 'w-80 rotate-2 shadow-xl',
        // Mesma leitura da lista: a Luiza com a lead deixa o cartão lilás, e o lead de Tubarão ganha faixa na
        // lateral (faixa, não fundo, pra as duas marcas aparecerem juntas). A faixa é a borda esquerda, não
        // box-shadow: o cartão já usa shadow-sm/hover:shadow-md, e uma sombra nova apagaria a elevação dele.
        row.iaAtiva && 'bg-violet-500/[0.07] dark:bg-violet-400/[0.20]',
        row.tubarao && 'border-l-[3px] border-l-cyan-500',
      )}
    >
      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-1 break-words text-sm font-medium text-foreground">
          {row.nome || 'Sem nome'}
          {/* O SDR do lado do nome (pedido de 13/11): "Fabiana · IA Luiza". */}
          {!modoDemanda && row.sdr && <span className="font-normal text-foreground/45"> · {row.sdr}</span>}
          {row.tubarao && (
            <span
              title="Lead de Tubarão"
              className={SELO_DO_CARTAO + ' bg-cyan-500/15 text-cyan-700 dark:text-cyan-300'}
            >
              TUBARÃO
            </span>
          )}
          {row.iaAtiva && (
            <span
              title={`A IA Luiza está com esta lead${row.iaStatus ? `: ${row.iaStatus}` : ''}${
                desdeQuando(row.iaAtualizadoEm) ? ` (${desdeQuando(row.iaAtualizadoEm)})` : ''}`}
              className={SELO_DO_CARTAO + ' max-w-full truncate bg-violet-500/15 text-violet-700 dark:text-violet-300'}
            >
              {row.iaStatus || 'com a Luiza'}
            </span>
          )}
          {origemMostraSelo(row.origem) && (
            <span
              title={`Origem: ${rotuloDaOrigem(row.origem)}`}
              className={SELO_DO_CARTAO + ' max-w-full truncate bg-sky-500/15 text-sky-700 dark:text-sky-300'}
            >
              {rotuloDaOrigem(row.origem)}
            </span>
          )}
          {modoDemanda && row.retornar && (
            <span
              className="ml-1.5 inline-flex items-center gap-1 whitespace-nowrap rounded bg-elevate/[0.06] px-1.5 py-0.5 align-middle text-[11px] font-medium text-foreground/60"
              title="Finalizar"
            >
              <Calendar className="h-3 w-3" />
              {fmtShortDay(row.retornar)}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); onOpenLead(row.id) }}
          title="Atualizações"
          // toque-44: a área de toque vira 44px sem engordar o botão, que divide a linha com o nome.
          className="toque-44 relative grid h-8 w-8 shrink-0 place-items-center rounded hover:bg-elevate/[0.08] lg:h-6 lg:w-6"
        >
          <MessageCircle className={cn('h-3.5 w-3.5', row.notesCount > 0 ? 'fill-accent text-accent' : 'text-foreground/30')} />
          {row.notesCount > 0 && (
            <span className="absolute -bottom-0.5 -right-0.5 grid h-3.5 min-w-[0.875rem] place-items-center rounded-full bg-accent px-0.5 text-[9px] font-semibold text-white ring-2 ring-card">
              {row.notesCount > 9 ? '9+' : row.notesCount}
            </span>
          )}
        </button>
        {onArchive && !overlay && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onArchive(row) }}
            title={archived ? 'Desarquivar' : 'Arquivar'}
            className="grid h-8 w-8 shrink-0 place-items-center rounded text-foreground/30 hover:bg-elevate/[0.08] hover:text-foreground/70 sm:h-6 sm:w-6"
          >
            {archived ? <ArchiveRestore className="h-3.5 w-3.5" /> : <Archive className="h-3.5 w-3.5" />}
          </button>
        )}
      </div>
      {showTag && (
        <div
          className="mt-1.5"
          onClick={(e) => e.stopPropagation()}
          onPointerDown={(e) => e.stopPropagation()}
        >
          {overlay ? (
            row.etiqueta && <span className="inline-block rounded px-2 py-0.5 text-[11px] font-semibold text-foreground/70">{row.etiqueta}</span>
          ) : (
            <div className="w-fit max-w-full overflow-hidden rounded">
              <LeadLabelCell
                field="etiqueta"
                value={row.etiqueta}
                pageId={tagPageId}
                onChange={(next) => leadBoardsService.updateRow(row.id, { etiqueta: next })}
                placeholder="+ Etiqueta"
                className="min-h-0 w-auto max-w-full px-2 py-0.5 text-[11px] font-semibold"
              />
            </div>
          )}
        </div>
      )}
      {row.lastNotePreview && (
        <p className="mt-1.5 line-clamp-2 text-[11px] leading-snug text-foreground/45">
          {row.lastNotePreview}
        </p>
      )}
      {(row.boasVindasEnviadaEm || row.boasVindasErro) && (
        <div
          title={row.boasVindasErro ?? `Template enviado em ${new Date(row.boasVindasEnviadaEm!).toLocaleString('pt-BR')}`}
          className={cn(
            'mt-1.5 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] font-medium',
            row.boasVindasEnviadaEm ? 'bg-emerald-500/10 text-emerald-600' : 'bg-red-500/10 text-red-500'
          )}
        >
          <Send className="h-3 w-3" />
          {row.boasVindasEnviadaEm ? 'Mensagem enviada' : 'Falha no envio'}
        </div>
      )}
      {row.retornar && !modoDemanda && (
        <div className="mt-1.5 inline-flex items-center gap-1 rounded bg-elevate/[0.05] px-1.5 py-0.5 text-[11px] text-foreground/50">
          <Calendar className="h-3 w-3" />
          {fmtShortDay(row.retornar)} (Retornar)
        </div>
      )}
    </div>
  )
}
