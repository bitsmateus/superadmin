import * as React from 'react'
import { Award, FileText, Link2, Loader2, Plus, RotateCcw, Search, ShoppingBag, Trash2, TrendingUp, Wrench } from 'lucide-react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { TopBar } from '@/components/layout/TopBar'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { Modal } from '@/components/ui/Modal'
import { CurrencyField } from '@/components/comercial/CurrencyField'
import { LeadDetailModal } from '@/components/comercial/LeadDetailModal'
import { ClientDrawer } from '@/components/crm/ClientDrawerLazy'
import { api } from '@/services/api'
import {
  CLOSER_TYPE_LABEL, CommissionSdrSection, CommissionTypesButton, CommissionTypesModal,
  RegisterCommissionButton, RegisterCommissionModal,
} from '@/components/comercial/CommissionSdrPanel'
import { useDebouncedCallback } from '@/hooks/useDebouncedCallback'
import { useLeadBoards, useLeadRows } from '@/hooks/useLeadBoards'
import { useCommissionEntries, useCommissionTypes } from '@/hooks/useCommissions'
import { useClients } from '@/hooks/useClients'
import { useContracts } from '@/hooks/useContracts'
import { contractsService } from '@/services/contracts'
import { addMonthsToId, currentMonthId, monthIdBounds, monthLabelPt } from '@/hooks/useMonthFilter'
import { leadBoardsService } from '@/services/leadBoards'
import { commissionsService, type CommissionEntry, type CommissionType } from '@/services/commissions'
import { formatBRLCents, parseBRLCents, prettifyCurrencyRaw, sanitizeCurrencyRaw } from '@/lib/currency'
import { cn, initials } from '@/lib/utils'
import type { LeadRow } from '@/types/leadBoard'

/**
 * Aba Vendas — o fechado do período, e só isso.
 *
 * Deliberadamente NÃO é a tabela do CRM: aqui não há status, dia de contato, ligação nem arrastar
 * entre quadros. Uma venda fechada tem três informações que importam (nome, MRR, implementação) e
 * uma pergunta ("quanto no período"), então a tela é uma lista simples com totais no rodapé.
 *
 * As linhas vêm do quadro marcado como de vendas: entram sozinhas quando um lead vira "Vendido"
 * num CRM, ou pelo botão "Registrar venda" (negócio que não passou pelo funil). O período filtra
 * pela DATA DE FECHAMENTO, não pela data em que a linha foi criada.
 */

type Periodo = 'mes_atual' | 'mes_passado' | 'personalizado'

/** Quem pode aparecer como SDR ou como quem fechou a venda. Jean e Joao entram porque também
 * fecham venda (as que nascem no Suporte, depois da entrega). */
const QUEM_FECHA = ['Arthur', 'Luis', 'Jean', 'Joao', 'Ian', 'Mateus']
/** Dia (AAAA-MM-DD) em que a pessoa saiu do time (Arthur: suspenso, pedido de 08/12). Do mês dela em diante não
 * aparece mais no Resumo por SDR, no filtro de SDR nem no "Quem fechou" — a não ser que tenha venda no período
 * (ou já esteja marcada na venda), pra nenhuma informação sumir. Meses anteriores seguem como eram. */
const SAIU_DO_TIME_EM: Record<string, string> = { Arthur: '2026-12-01' }
/** Está no time num período que começa em `desde` (AAAA-MM-DD)? Sem `desde`, vale o dia de hoje. */
function estaNoTime(nome: string, desde?: string): boolean {
  const saiu = SAIU_DO_TIME_EM[nome]
  if (!saiu) return true
  return (desde ?? new Date().toISOString().slice(0, 10)) < saiu
}

function isoDay(d: Date): string {
  return d.toISOString().slice(0, 10)
}

/** Primeiro e último dia do mês, deslocado por `offset` (0 = atual, -1 = passado). */
function monthRange(offset: number): { from: string; to: string } {
  const now = new Date()
  const first = new Date(now.getFullYear(), now.getMonth() + offset, 1)
  const last = new Date(now.getFullYear(), now.getMonth() + offset + 1, 0)
  return { from: isoDay(first), to: isoDay(last) }
}

/** Comissão só guarda mês ('YYYY-MM'), não uma data — pra filtrar pelo mesmo período de Vendas
 * (que é um intervalo de datas), compara o mês inteiro contra o intervalo [from, to]. */
function monthOverlapsRange(month: string, from: string, to: string): boolean {
  const bounds = monthIdBounds(month)
  return bounds.to >= from && bounds.from <= to
}

/* ---------- Visual compartilhado da tela (só aparência) ---------- */

/** Cartão padrão da tela: mesmo raio, borda e sombra em todos os blocos. */
const CARD = 'rounded-2xl border border-line bg-card shadow-sm'
/** Cabeçalho de tabela: mesma altura, tamanho e cor em todas as tabelas da tela. */
const THEAD_ROW = 'border-b border-line bg-elevate/[0.025] text-left text-[11px] font-semibold uppercase tracking-wider text-foreground/45'
/** Linha de total no rodapé das tabelas. */
const TFOOT_ROW = 'border-t border-line bg-elevate/[0.025] text-sm font-semibold text-foreground'
/** Verde/âmbar de texto: no tema claro os tons do token ficam claros demais sobre branco. */
const OK_TEXT = 'text-success [[data-theme=light]_&]:text-emerald-600'
const WARN_TEXT = 'text-warning [[data-theme=light]_&]:text-amber-600'

/** Seletor dentro da linha da tabela (Fechou, Comissão). */
const CELL_SELECT = 'h-7 cursor-pointer truncate rounded-md border-0 pl-2 pr-1 text-xs font-medium outline-none ring-1 ring-inset transition-colors focus:ring-accent/50'

type ChipTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral'
const CHIP_TONE: Record<ChipTone, string> = {
  success: cn('bg-success/10 ring-success/25 hover:bg-success/15', OK_TEXT),
  warning: cn('bg-warning/10 ring-warning/30 hover:bg-warning/15', WARN_TEXT),
  danger: 'bg-danger/10 text-danger ring-danger/25 hover:bg-danger/15 [[data-theme=light]_&]:text-red-600',
  info: 'bg-accent/10 text-accent ring-accent/25 hover:bg-accent/15',
  neutral: 'bg-elevate/[0.04] text-foreground/55 ring-line hover:bg-elevate/[0.08]',
}
const CHIP_DOT: Record<ChipTone, string> = {
  success: 'bg-success',
  warning: 'bg-warning',
  danger: 'bg-danger',
  info: 'bg-accent',
  neutral: 'bg-foreground/30',
}
/** Etiqueta de status (Funil, Contrato, Ficha…): um formato só, cor pelo significado. */
function chipClass(tone: ChipTone): string {
  return cn(
    'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1.5 text-[11px] font-medium leading-4 ring-1 ring-inset transition-colors lg:py-0.5',
    CHIP_TONE[tone],
  )
}
function ChipDot({ tone }: { tone: ChipTone }) {
  return <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', CHIP_DOT[tone])} aria-hidden />
}

function SectionHeader({ title, hint, right }: { title: string; hint?: string; right?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-b border-line px-4 py-3">
      <div className="flex min-w-0 items-baseline gap-2">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {hint && <span className="truncate text-xs text-foreground/45">{hint}</span>}
      </div>
      {right}
    </div>
  )
}

export function VendasView({ pageId }: { pageId: string }) {
  const boards = useLeadBoards()
  const board = React.useMemo(
    () => boards.find((b) => b.page === pageId && b.isVendas) ?? boards.find((b) => b.page === pageId),
    [boards, pageId],
  )
  const rows = useLeadRows(board?.id ?? '')

  // A venda cai aqui via INSERT feito pelo BACKEND (ao marcar "Vendido" num CRM) — não existe
  // criação otimista local pra essa linha, então essa tela depende 100% do SSE avisar. Como rede
  // de segurança, recarrega ao focar a aba/janela e a cada 15s enquanto estiver aberta — assim,
  // mesmo se uma notificação se perder, a demora pra aparecer é de segundos, não "precisa dar F5".
  React.useEffect(() => {
    void leadBoardsService.reloadRows()
    const onVisible = () => { if (document.visibilityState === 'visible') void leadBoardsService.reloadRows() }
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('focus', onVisible)
    const interval = window.setInterval(() => void leadBoardsService.reloadRows(), 15000)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('focus', onVisible)
      window.clearInterval(interval)
    }
  }, [])

  const [periodo, setPeriodo] = React.useState<Periodo>('mes_atual')
  const [from, setFrom] = React.useState(() => monthRange(0).from)
  const [to, setTo] = React.useState(() => monthRange(0).to)
  const [registrarOpen, setRegistrarOpen] = React.useState(false)
  const [trashOpen, setTrashOpen] = React.useState(false)
  const [openLeadId, setOpenLeadId] = React.useState<string | null>(null)
  const [onlyPending, setOnlyPending] = React.useState(false)
  // Filtro vindo do painel de pendências (só um por vez — é "me mostre o que falta AGORA").
  const [foco, setFoco] = React.useState<'nenhum' | 'contrato' | 'sem_comissao' | 'sem_contrato' | 'sem_ficha'>('nenhum')
  // Recorte por pessoa: vale pra lista, pros cards de resumo, pras pendências e pras comissões —
  // é "me mostre só o Arthur", não só um filtro da tabela.
  const [sdrFiltro, setSdrFiltro] = React.useState('')
  const [commissionRegisterOpen, setCommissionRegisterOpen] = React.useState(false)
  const [commissionTypesOpen, setCommissionTypesOpen] = React.useState(false)

  // Comissões — unificadas aqui (era a tela separada "Gestão Interna"): mesmo período de Vendas,
  // pra não ter dois seletores de data mostrando praticamente a mesma coisa em telas diferentes.
  const commissionTypes = useCommissionTypes()
  const commissionEntries = useCommissionEntries()
  // A comissão de SDR de cada venda (uma por venda) e os tipos que podem ser escolhidos na linha dela.
  // Valor fixo só: tipo em % precisa de uma base que a linha da venda não informa.
  const comissaoSdrPorVenda = React.useMemo(() => {
    const mapa = new Map<string, CommissionEntry>()
    for (const e of commissionEntries) {
      if (!e.vendaLeadId || e.typeLabel === CLOSER_TYPE_LABEL || mapa.has(e.vendaLeadId)) continue
      mapa.set(e.vendaLeadId, e)
    }
    return mapa
  }, [commissionEntries])
  const tiposDeSdr = React.useMemo(
    () => commissionTypes
      .filter((x) => x.role === 'sdr' && !x.archived && x.kind === 'fixed' && x.label !== CLOSER_TYPE_LABEL)
      .sort((a, b) => a.position - b.position),
    [commissionTypes],
  )
  const contratos = useContracts()

  // Estado da ficha de cadastro de cada venda, em uma consulta só (ver ficha-status-lote): a lista
  // mostra isso por linha, e perguntar de uma em uma deixaria a tela lenta.
  const [fichas, setFichas] = React.useState<Record<string, { status: string; clientId: string | null }>>({})
  const [fichasVersao, setFichasVersao] = React.useState(0)
  React.useEffect(() => {
    let cancelado = false
    api.get<Record<string, { status: string; clientId: string | null }>>('/api/lead-rows/ficha-status-lote')
      .then((res) => { if (!cancelado) setFichas(res) })
      .catch(() => { if (!cancelado) setFichas({}) })
    return () => { cancelado = true }
  }, [rows.length, fichasVersao])
  const [fichaClientId, setFichaClientId] = React.useState<string | null>(null)
  // Venda cuja ficha de cadastro está sendo vinculada à mão.
  const [vincularFichaDe, setVincularFichaDe] = React.useState<string | null>(null)
  const commissionsInPeriod = React.useMemo(
    () => commissionEntries.filter(
      (e) => monthOverlapsRange(e.month, from, to) && (!sdrFiltro || e.person === sdrFiltro),
    ),
    [commissionEntries, from, to, sdrFiltro],
  )
  const periodLabel = periodo === 'personalizado'
    ? `${from.split('-').reverse().join('/')} a ${to.split('-').reverse().join('/')}`
    : monthLabelPt(periodo === 'mes_atual' ? currentMonthId() : addMonthsToId(currentMonthId(), -1))
  // "Mês passado" registra a comissão nesse mês de propósito (backfill) — "Personalizado" não tem
  // um mês único óbvio, então cai no mês atual por padrão.
  const commissionMonth = periodo === 'mes_passado' ? addMonthsToId(currentMonthId(), -1) : currentMonthId()

  // Seleção "estilo Excel" — marca várias linhas (ou todas) e vê o total de MRR/implementação só
  // delas, sem precisar mudar o período. Some sozinha ao trocar de período (ids de outra janela
  // de tempo não fazem sentido continuar marcados).
  const [selectedIds, setSelectedIds] = React.useState<Set<string>>(new Set())
  React.useEffect(() => { setSelectedIds(new Set()) }, [from, to])

  React.useEffect(() => {
    if (periodo === 'personalizado') return
    const r = monthRange(periodo === 'mes_atual' ? 0 : -1)
    setFrom(r.from)
    setTo(r.to)
  }, [periodo])

  // Tudo do período, sem os filtros de pendência — é a base pra CONTAR o que falta (os contadores
  // não podem mudar conforme o filtro ligado, senão o painel deixa de ser um retrato do mês).
  const doPeriodo = React.useMemo(() => {
    return rows
      .filter((r) => {
        // Sem data de fechamento a venda não pertence a período nenhum — em vez de sumir, cai no
        // dia em que a linha foi criada, que é o melhor palpite disponível.
        const dia = (r.fechamento || r.createdAt).slice(0, 10)
        return dia >= from && dia <= to
      })
      .filter((r) => !sdrFiltro || r.sdr === sdrFiltro)
      .sort((a, b) => (a.fechamento || a.createdAt).localeCompare(b.fechamento || b.createdAt))
  }, [rows, from, to, sdrFiltro])

  /** Nomes pro filtro: os da equipe + qualquer SDR que apareça nas vendas (nome antigo, importado). Quem saiu do
   * time só entra se tiver venda no período (ou já estiver escolhido no filtro). */
  const sdrsDisponiveis = React.useMemo(() => {
    const dasVendas = rows
      .filter((r) => estaNoTime(r.sdr, from) || (() => { const dia = (r.fechamento || r.createdAt).slice(0, 10); return dia >= from && dia <= to })())
      .map((r) => r.sdr)
      .filter(Boolean)
    return Array.from(new Set([...QUEM_FECHA.filter((n) => estaNoTime(n, from)), ...dasVendas, ...(sdrFiltro ? [sdrFiltro] : [])])).sort()
  }, [rows, from, to, sdrFiltro])

  const vendasComComissao = React.useMemo(
    () => new Set(commissionsInPeriod.map((c) => c.vendaLeadId).filter(Boolean) as string[]),
    [commissionsInPeriod],
  )

  // Contrato de cada venda: o vínculo (contracts.venda_lead_id) aponta pro lead do CRM ou, em venda
  // avulsa, pra própria linha da venda — por isso as duas chaves.
  const contratoPorVenda = React.useMemo(() => {
    const porLead = new Map<string, { id: string; assinado: boolean }>()
    for (const c of contratos) {
      if (!c.vendaLeadId) continue
      porLead.set(c.vendaLeadId, { id: c.id, assinado: c.status === 'assinado' })
    }
    const mapa = new Map<string, { id: string; assinado: boolean }>()
    for (const r of rows) {
      const achado = (r.vendaOrigemId && porLead.get(r.vendaOrigemId)) || porLead.get(r.id)
      if (achado) mapa.set(r.id, achado)
    }
    return mapa
  }, [contratos, rows])

  const noPeriodo = React.useMemo(() => {
    return doPeriodo
      .filter((r) => !onlyPending || r.mrrPendente || r.implPendente)
      .filter((r) => foco !== 'contrato' || !r.contratoAssinado)
      .filter((r) => foco !== 'sem_comissao' || !vendasComComissao.has(r.id))
      .filter((r) => foco !== 'sem_contrato' || !contratoPorVenda.has(r.id))
      .filter((r) => foco !== 'sem_ficha' || fichas[r.id]?.status !== 'preenchida')
  }, [doPeriodo, onlyPending, foco, vendasComComissao, contratoPorVenda, fichas])

  const pendencias = React.useMemo(() => {
    const base = doPeriodo.filter((r) => !r.vendaRevertida)
    return {
      contrato: base.filter((r) => !r.contratoAssinado).length,
      cobranca: base.filter((r) => r.mrrPendente || r.implPendente).length,
      semComissao: base.filter((r) => !vendasComComissao.has(r.id)).length,
      semContrato: base.filter((r) => !contratoPorVenda.has(r.id)).length,
      semFicha: base.filter((r) => fichas[r.id]?.status !== 'preenchida').length,
    }
  }, [doPeriodo, vendasComComissao, contratoPorVenda, fichas])

  // Revertida continua visível (o histórico importa) mas fora da conta.
  const validas = React.useMemo(() => noPeriodo.filter((r) => !r.vendaRevertida), [noPeriodo])
  const totalMrr = React.useMemo(
    () => validas.reduce((sum, r) => sum + parseBRLCents(r.valorMrr), 0),
    [validas],
  )
  const totalImpl = React.useMemo(
    () => validas.reduce((sum, r) => sum + parseBRLCents(r.valorImplementacao), 0),
    [validas],
  )

  const allSelected = noPeriodo.length > 0 && noPeriodo.every((r) => selectedIds.has(r.id))
  const toggleSelectAll = () => {
    setSelectedIds(allSelected ? new Set() : new Set(noPeriodo.map((r) => r.id)))
  }
  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }
  const selectedRows = React.useMemo(
    () => noPeriodo.filter((r) => selectedIds.has(r.id)),
    [noPeriodo, selectedIds],
  )
  const selMrr = React.useMemo(
    () => selectedRows.reduce((sum, r) => sum + parseBRLCents(r.valorMrr), 0),
    [selectedRows],
  )
  const selImpl = React.useMemo(
    () => selectedRows.reduce((sum, r) => sum + parseBRLCents(r.valorImplementacao), 0),
    [selectedRows],
  )

  // Mesmos nomes do seletor "Quem fechou a venda" — sempre aparecem, mesmo zerados, pra dar
  // pra comparar o time inteiro de cara. Jean e Joao entram porque também fecham venda (as que
  // nascem do Suporte, depois da entrega). Alguém fora dessa lista (sdr em branco, nome antigo)
  // cai num "Outros" só se tiver de fato alguma venda.
  const resumoPorSdr = React.useMemo(() => {
    // Quem saiu do time deixa de aparecer zerado a partir do mês da saída (pedido de 08/12: Arthur, de
    // Dez/2026 em diante). Períodos que começam antes continuam com ele; e se tiver venda no período,
    // a linha dele volta pelo bucket próprio abaixo (nenhuma venda some da conta).
    const nomes = ['Arthur', 'Luis', 'Ian', 'Mateus', 'Jean', 'Joao']
      .filter((nome) => estaNoTime(nome, from))
    const buckets = new Map<string, { vendas: number; assinadas: number; mrr: number; impl: number }>()
    for (const nome of nomes) buckets.set(nome, { vendas: 0, assinadas: 0, mrr: 0, impl: 0 })
    for (const r of validas) {
      const nome = nomes.includes(r.sdr) ? r.sdr : (r.sdr || 'Outros')
      const b = buckets.get(nome) ?? { vendas: 0, assinadas: 0, mrr: 0, impl: 0 }
      b.vendas += 1
      if (r.contratoAssinado) b.assinadas += 1
      b.mrr += parseBRLCents(r.valorMrr)
      b.impl += parseBRLCents(r.valorImplementacao)
      buckets.set(nome, b)
    }
    const foraDaLista = [...buckets.keys()].filter((nome) => !nomes.includes(nome) && nome !== 'Outros')
    return [...nomes, ...foraDaLista, ...(buckets.has('Outros') ? ['Outros'] : [])]
      .map((nome) => ({ nome, ...buckets.get(nome)! }))
  }, [validas, from])
  const maxSdrTotal = React.useMemo(
    () => Math.max(1, ...resumoPorSdr.map((r) => r.mrr + r.impl)),
    [resumoPorSdr],
  )

  if (!board) {
    return (
      <>
        <TopBar title="Financeiro" subtitle="Comercial" />
        <div className="mx-auto mt-10 max-w-md rounded-2xl bg-card p-6 text-center shadow-sm">
          <ShoppingBag className="mx-auto h-8 w-8 text-foreground/30" />
          <p className="mt-3 text-sm font-medium text-foreground">Nenhum quadro de vendas nesta aba</p>
          <p className="mt-1 text-xs text-foreground/50">
            Crie um quadro aqui e marque-o como quadro de vendas (ícone de sacola) para as vendas
            começarem a cair nesta tela.
          </p>
        </div>
      </>
    )
  }

  return (
    <>
      <TopBar
        title="Financeiro"
        subtitle={`${validas.length} venda(s) no período`}
        rightSlot={
          <div className="flex flex-wrap items-center gap-1.5">
            <Button variant="ghost" onClick={() => setTrashOpen(true)} leftIcon={<Trash2 className="h-4 w-4" />}>
              Lixeira
            </Button>
            <CommissionTypesButton onClick={() => setCommissionTypesOpen(true)} />
            <span className="mx-1 hidden h-5 w-px bg-line sm:block" aria-hidden />
            <RegisterCommissionButton onClick={() => setCommissionRegisterOpen(true)} />
            <Button onClick={() => setRegistrarOpen(true)} leftIcon={<Plus className="h-4 w-4" />}>
              Registrar venda
            </Button>
          </div>
        }
      />

      <div className="space-y-4 px-4 pb-10 pt-5 lg:px-8">
        {/* Resumo do período — o que importa de cara, antes de entrar na lista linha a linha. */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
          <SummaryCard
            icon={<ShoppingBag className="h-4 w-4" />}
            label="Vendas no período"
            value={validas.length.toLocaleString('pt-BR')}
            tone="info"
          />
          <SummaryCard
            icon={<TrendingUp className="h-4 w-4" />}
            label="MRR do período"
            value={formatBRLCents(totalMrr)}
            tone="success"
          />
          <SummaryCard
            icon={<Wrench className="h-4 w-4" />}
            label="Implementação"
            value={formatBRLCents(totalImpl)}
            tone="info"
          />
          <SummaryCard
            icon={<Award className="h-4 w-4" />}
            label="Total fechado"
            value={formatBRLCents(totalMrr + totalImpl)}
            tone="warning"
          />
        </div>

        {/* Filtros (período, pessoa, só pendentes) e, logo abaixo, o que falta — um cartão só. */}
        <div className={CARD}>
        <div className="flex flex-wrap items-center gap-2 px-4 py-3">
          <div className="inline-flex items-center gap-0.5 rounded-lg bg-elevate/[0.05] p-0.5">
            <PeriodoTab active={periodo === 'mes_atual'} onClick={() => setPeriodo('mes_atual')}>
              Mês atual
            </PeriodoTab>
            <PeriodoTab active={periodo === 'mes_passado'} onClick={() => setPeriodo('mes_passado')}>
              Mês passado
            </PeriodoTab>
            <PeriodoTab active={periodo === 'personalizado'} onClick={() => setPeriodo('personalizado')}>
              Personalizado
            </PeriodoTab>
          </div>

          {periodo === 'personalizado' && (
            <div className="flex items-center gap-2">
              <input
                type="date"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="h-8 rounded-lg border border-line bg-surface px-2 text-xs text-foreground/80 outline-none focus:border-accent"
              />
              <span className="text-xs text-foreground/40">até</span>
              <input
                type="date"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="h-8 rounded-lg border border-line bg-surface px-2 text-xs text-foreground/80 outline-none focus:border-accent"
              />
            </div>
          )}

          <span className="mx-1 hidden h-5 w-px bg-line sm:block" aria-hidden />

          <select
            value={sdrFiltro}
            onChange={(e) => setSdrFiltro(e.target.value)}
            title="Ver só as vendas (e as comissões) de uma pessoa"
            className={cn(
              'h-8 rounded-lg border pl-2.5 pr-7 text-sm font-medium outline-none transition-colors focus:border-accent',
              sdrFiltro ? 'border-accent/40 bg-accent/10 text-accent' : 'border-line bg-surface text-foreground/70',
            )}
          >
            <option value="">Todos os SDRs</option>
            {sdrsDisponiveis.map((n) => <option key={n} value={n}>{n}</option>)}
          </select>

          <button
            type="button"
            onClick={() => setOnlyPending((v) => !v)}
            aria-pressed={onlyPending}
            className={cn(
              'ml-auto inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-sm font-medium transition-colors',
              onlyPending
                ? cn('border-warning/40 bg-warning/10', WARN_TEXT)
                : 'border-line text-foreground/60 hover:bg-elevate/[0.04] hover:text-foreground',
            )}
          >
            <span className={cn('h-2 w-2 shrink-0 rounded-full', onlyPending ? 'bg-warning' : 'bg-warning/70')} />
            Só pendentes
          </button>
        </div>

        {/* O que falta fechar no período — cada número filtra a lista (ou a comissão) no clique. */}
        <div className="flex flex-wrap items-center gap-2 border-t border-line px-4 py-3">
          <span className="mr-1 text-[11px] font-semibold uppercase tracking-wider text-foreground/45">
            O que falta
          </span>
          <PendenciaChip
            label="contrato pendente"
            count={pendencias.contrato}
            active={foco === 'contrato'}
            onClick={() => setFoco((f) => (f === 'contrato' ? 'nenhum' : 'contrato'))}
          />
          <PendenciaChip
            label="cobrança pendente"
            count={pendencias.cobranca}
            active={onlyPending}
            onClick={() => setOnlyPending((v) => !v)}
          />
          <PendenciaChip
            label="sem contrato gerado"
            count={pendencias.semContrato}
            active={foco === 'sem_contrato'}
            onClick={() => setFoco((f) => (f === 'sem_contrato' ? 'nenhum' : 'sem_contrato'))}
          />
          <PendenciaChip
            label="sem ficha preenchida"
            count={pendencias.semFicha}
            active={foco === 'sem_ficha'}
            onClick={() => setFoco((f) => (f === 'sem_ficha' ? 'nenhum' : 'sem_ficha'))}
          />
          <PendenciaChip
            label="sem comissão lançada"
            count={pendencias.semComissao}
            active={foco === 'sem_comissao'}
            onClick={() => setFoco((f) => (f === 'sem_comissao' ? 'nenhum' : 'sem_comissao'))}
          />
          {(foco !== 'nenhum' || onlyPending) && (
            <button
              type="button"
              onClick={() => { setFoco('nenhum'); setOnlyPending(false) }}
              className="ml-auto text-xs font-medium text-accent hover:underline"
            >
              Limpar filtros
            </button>
          )}
        </div>
        </div>

        {/* Barra de seleção — some quando nada está marcado. */}
        {selectedRows.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 rounded-2xl border border-accent/25 bg-accent/[0.07] px-4 py-3">
            <span className="text-sm font-semibold text-accent">
              {selectedRows.length} selecionado{selectedRows.length === 1 ? '' : 's'}
            </span>
            <span className="text-sm text-foreground/70">
              MRR: <strong className="tabular-nums text-foreground">{formatBRLCents(selMrr)}</strong>
            </span>
            <span className="text-sm text-foreground/70">
              Implementação: <strong className="tabular-nums text-foreground">{formatBRLCents(selImpl)}</strong>
            </span>
            <span className="text-sm text-foreground/70">
              Total: <strong className="tabular-nums text-foreground">{formatBRLCents(selMrr + selImpl)}</strong>
            </span>
            <div className="ml-auto flex items-center gap-3">
              <button
                type="button"
                onClick={() => { for (const r of selectedRows) leadBoardsService.updateRow(r.id, { veioDoFunil: true }) }}
                className="text-xs font-medium text-accent hover:underline"
              >
                Marcar como Funil
              </button>
              <button
                type="button"
                onClick={() => { for (const r of selectedRows) leadBoardsService.updateRow(r.id, { veioDoFunil: false }) }}
                className="text-xs font-medium text-foreground/60 hover:underline"
              >
                Marcar como Avulsa
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="text-xs font-medium text-accent hover:underline"
              >
                Limpar seleção
              </button>
            </div>
          </div>
        )}

        {/* Lista */}
        <div className={cn(CARD, 'overflow-hidden')}>
          <SectionHeader
            title="Vendas do período"
            hint={periodLabel}
            right={(
              <span
                className="inline-flex items-center gap-1.5 text-xs text-foreground/50"
                title="Clique na bolinha ao lado do valor para marcar como pago (ou pendente de novo)"
              >
                <span className="h-2 w-2 rounded-full bg-warning" /> pagamento pendente
              </span>
            )}
          />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1100px]">
              <thead>
                <tr className={THEAD_ROW}>
                  <th className="w-9 py-2.5 pl-4 pr-1">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      onChange={toggleSelectAll}
                      disabled={noPeriodo.length === 0}
                      title="Selecionar todos"
                      className="h-4 w-4 rounded border-line align-middle accent-accent"
                    />
                  </th>
                  <th className="min-w-[160px] px-2.5 py-2.5">Nome</th>
                  <th className="w-20 px-2.5 py-2.5">SDR</th>
                  <th className="w-28 px-2.5 py-2.5">Fechou</th>
                  <th className="w-40 px-2.5 py-2.5">Comissão</th>
                  <th className="w-20 px-2.5 py-2.5">Funil</th>
                  <th className="w-32 px-2.5 py-2.5">Contrato</th>
                  <th className="w-32 px-2.5 py-2.5">Ficha</th>
                  <th className="w-36 px-2.5 py-2.5 text-right">Valor MRR</th>
                  <th className="w-36 whitespace-nowrap px-2.5 py-2.5 text-right" title="Valor de implementação">Implementação</th>
                  <th className="w-44 px-2.5 py-2.5">Observações</th>
                  <th className="w-8 px-1 py-2.5" />
                </tr>
              </thead>
              <tbody>
                {noPeriodo.length === 0 && (
                  <tr>
                    <td colSpan={12} className="px-4 py-12 text-center text-sm text-foreground/40">
                      {onlyPending ? 'Nenhuma venda pendente de pagamento neste período.' : 'Nenhuma venda neste período.'}
                    </td>
                  </tr>
                )}
                {noPeriodo.map((r) => (
                  <VendaRow
                    key={r.id}
                    row={r}
                    contrato={contratoPorVenda.get(r.id) ?? null}
                    comissao={comissaoSdrPorVenda.get(r.id) ?? null}
                    tiposDeSdr={tiposDeSdr}
                    ficha={fichas[r.id]}
                    onAbrirCliente={setFichaClientId}
                    onVincularFicha={() => setVincularFichaDe(r.id)}
                    selected={selectedIds.has(r.id)}
                    onToggleSelect={() => toggleSelect(r.id)}
                    // A linha daqui é uma CÓPIA que o sistema cria sozinho ao marcar "Vendido" —
                    // ela nunca tem Atualizações/linha do tempo (ficam só no lead original do CRM).
                    // Com vendaOrigemId, abre o original de verdade; sem ele (venda avulsa, sem
                    // lead de origem), abre a própria linha — não tem outro lugar com mais dado.
                    onOpenLead={() => setOpenLeadId(r.vendaOrigemId || r.id)}
                  />
                ))}
              </tbody>
              {noPeriodo.length > 0 && (
                <tfoot>
                  <tr className={TFOOT_ROW}>
                    <td />
                    <td className="px-2.5 py-3">Total</td>
                    <td />
                    <td />
                    <td />
                    <td />
                    <td />
                    <td />
                    <td className={cn('whitespace-nowrap py-3 pl-2.5 pr-[18px] text-right tabular-nums', OK_TEXT)}>
                      {formatBRLCents(totalMrr)}
                    </td>
                    <td className={cn('whitespace-nowrap py-3 pl-2.5 pr-[18px] text-right tabular-nums', OK_TEXT)}>
                      {formatBRLCents(totalImpl)}
                    </td>
                    <td />
                    <td />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </div>

        {/* Resumo por SDR — mesmo período da lista acima */}
        <div className={cn(CARD, 'overflow-hidden')}>
          <SectionHeader title="Resumo por SDR" hint={periodLabel} />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px]">
              <thead>
                <tr className={THEAD_ROW}>
                  <th className="px-4 py-2.5">SDR</th>
                  <th className="w-32 whitespace-nowrap px-4 py-2.5 text-right">Vendas total</th>
                  <th className="w-40 whitespace-nowrap px-4 py-2.5 text-right" title="Vendas com o contrato marcado como Assinado">Vendas assinadas</th>
                  <th className="w-40 whitespace-nowrap px-4 py-2.5 text-right">MRR (R$)</th>
                  <th className="w-48 whitespace-nowrap px-4 py-2.5 text-right">Implementação (R$)</th>
                  <th className="w-48 px-4 py-2.5">Participação</th>
                </tr>
              </thead>
              <tbody>
                {resumoPorSdr.map((r) => {
                  // Sem nada no período: continua na lista (pra comparar o time), só que apagada.
                  const zerado = r.vendas === 0 && r.mrr + r.impl === 0
                  return (
                  <tr
                    key={r.nome}
                    className={cn(
                      'border-b border-lineSoft text-sm last:border-0 hover:bg-elevate/[0.03]',
                      zerado ? 'text-foreground/35' : 'text-foreground',
                    )}
                  >
                    <td className="px-4 py-2.5 font-medium">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10px] font-semibold',
                            zerado ? 'bg-elevate/[0.05] text-foreground/35' : 'bg-accent/10 text-accent',
                          )}
                        >
                          {initials(r.nome)}
                        </span>
                        {r.nome}
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{r.vendas}</td>
                    <td className={cn('px-4 py-2.5 text-right tabular-nums', r.assinadas > 0 ? OK_TEXT : zerado ? '' : 'text-foreground/40')}>
                      {r.assinadas}
                    </td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{formatBRLCents(r.mrr)}</td>
                    <td className="px-4 py-2.5 text-right tabular-nums">{formatBRLCents(r.impl)}</td>
                    <td className="px-4 py-2.5">
                      <div
                        className="h-1.5 w-full overflow-hidden rounded-full bg-elevate/[0.06]"
                        role="img"
                        aria-label={`${Math.round(((r.mrr + r.impl) / maxSdrTotal) * 100)}% do maior total entre os SDRs`}
                      >
                        <div
                          className={cn('h-full rounded-full', zerado ? 'bg-foreground/15' : 'bg-accent')}
                          style={{ width: `${Math.max(2, ((r.mrr + r.impl) / maxSdrTotal) * 100)}%` }}
                        />
                      </div>
                    </td>
                  </tr>
                  )
                })}
              </tbody>
              <tfoot>
                <tr className={TFOOT_ROW}>
                  <td className="px-4 py-3">Equipe</td>
                  <td className="px-4 py-3 text-right tabular-nums">{validas.length}</td>
                  <td className={cn('px-4 py-3 text-right tabular-nums', OK_TEXT)}>{validas.filter((r) => r.contratoAssinado).length}</td>
                  <td className={cn('px-4 py-3 text-right tabular-nums', OK_TEXT)}>{formatBRLCents(totalMrr)}</td>
                  <td className={cn('px-4 py-3 text-right tabular-nums', OK_TEXT)}>{formatBRLCents(totalImpl)}</td>
                  <td />
                </tr>
              </tfoot>
            </table>
          </div>
        </div>

        <CommissionSdrSection
          entries={commissionsInPeriod}
          types={commissionTypes}
          periodLabel={periodLabel}
          // Mesmo destino do clique no nome lá em cima: o lead ORIGINAL do CRM (é onde moram as
          // Atualizações); a linha da venda é só uma cópia e não tem histórico.
          onOpenLead={(vendaLeadId) => {
            const venda = rows.find((r) => r.id === vendaLeadId)
            setOpenLeadId(venda?.vendaOrigemId || vendaLeadId)
          }}
        />
      </div>

      <RegistrarVendaModal
        open={registrarOpen}
        onClose={() => setRegistrarOpen(false)}
        boardId={board.id}
      />
      <VendasTrashModal
        open={trashOpen}
        onClose={() => setTrashOpen(false)}
        boardId={board.id}
      />
      <LeadDetailModal mostrarContrato leadRowId={openLeadId} onClose={() => setOpenLeadId(null)} />
      <ClientDrawer clientId={fichaClientId} onClose={() => setFichaClientId(null)} />
      <VincularFichaModal
        row={vincularFichaDe ? rows.find((x) => x.id === vincularFichaDe) ?? null : null}
        atual={vincularFichaDe ? fichas[vincularFichaDe]?.clientId ?? null : null}
        onClose={() => setVincularFichaDe(null)}
        onSalvo={() => setFichasVersao((v) => v + 1)}
      />
      <RegisterCommissionModal
        open={commissionRegisterOpen}
        onClose={() => setCommissionRegisterOpen(false)}
        types={commissionTypes}
        month={commissionMonth}
      />
      <CommissionTypesModal open={commissionTypesOpen} onClose={() => setCommissionTypesOpen(false)} types={commissionTypes} />
    </>
  )
}

function SummaryCard({
  icon,
  label,
  value,
  tone,
}: {
  icon: React.ReactNode
  label: string
  value: string
  tone: 'info' | 'success' | 'warning'
}) {
  const tones = {
    info: 'bg-accent/10 text-accent',
    success: cn('bg-success/10', OK_TEXT),
    warning: cn('bg-warning/10', WARN_TEXT),
  }
  return (
    <div className={cn(CARD, 'flex items-center gap-3.5 px-4 py-4')}>
      <span className={cn('grid h-10 w-10 shrink-0 place-items-center rounded-xl', tones[tone])}>{icon}</span>
      <div className="min-w-0">
        <div className="truncate text-xs font-medium text-foreground/50">{label}</div>
        <div className="mt-0.5 truncate text-xl font-semibold tracking-tight tabular-nums text-foreground">{value}</div>
      </div>
    </div>
  )
}

/** Ficha de cadastro do cliente dessa venda: verde = preenchida (clica e abre o cadastro dele),
 * vermelho = pendente (cliente existe, sem ficha) ou sem cliente atrelado — nesses dois o clique
 * abre o formulário público pra mandar pro cliente. Mesma regra do botão dentro da lead. */
function FichaCell({
  ficha, onAbrirCliente, onVincular,
}: {
  ficha: { status: string; clientId: string | null } | undefined
  onAbrirCliente: (clientId: string) => void
  onVincular: () => void
}) {
  if (!ficha) return <span className="text-xs text-foreground/25">—</span>
  const preenchida = ficha.status === 'preenchida' && !!ficha.clientId
  const semCliente = ficha.status !== 'pendente' && !preenchida
  const titulo = preenchida
    ? 'Ficha preenchida — clique pra ver o cadastro do cliente'
    : ficha.status === 'pendente'
      ? 'Cliente cadastrado, mas ainda sem ficha. Clique pra abrir o formulário.'
      : 'Nenhum cliente casou com essa venda por telefone ou nome (ou há mais de um parecido). Clique pra vincular a ficha de cadastro à mão.'

  return (
    <div className="flex items-center gap-1">
      <button
        type="button"
        title={titulo}
        onClick={() => {
          if (preenchida) onAbrirCliente(ficha.clientId!)
          else if (semCliente) onVincular()
          else window.open(`${window.location.origin}/ficha`, '_blank', 'noopener,noreferrer')
        }}
        className={chipClass(preenchida ? 'success' : 'danger')}
      >
        <ChipDot tone={preenchida ? 'success' : 'danger'} />
        {preenchida ? 'Preenchida' : ficha.status === 'pendente' ? 'Pendente' : 'Sem cliente'}
      </button>
      <button
        type="button"
        title={semCliente ? 'Vincular a ficha de cadastro' : 'Trocar a ficha de cadastro vinculada'}
        onClick={onVincular}
        className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-foreground/30 transition-colors hover:bg-accent/10 hover:text-accent"
      >
        <Link2 className="h-3.5 w-3.5" />
      </button>
    </div>
  )
}

/** Escolhe a ficha de cadastro (cliente) dessa venda, à mão — pra quando o telefone ou o nome não batem e o sistema não achou sozinho. */
/** Quando o cliente preencheu a ficha (ou foi cadastrado, se ainda não preencheu) — pra listar do mais novo pro mais antigo. */
function dataDaFicha(c: { createdAt?: string; fichaCadastro?: { submittedAt?: string } }): number {
  const t = new Date(c.fichaCadastro?.submittedAt ?? c.createdAt ?? '').getTime()
  return Number.isFinite(t) ? t : 0
}

function VincularFichaModal({
  row, atual, onClose, onSalvo,
}: {
  row: LeadRow | null
  atual: string | null
  onClose: () => void
  onSalvo: () => void
}) {
  const clients = useClients()
  const [q, setQ] = React.useState('')
  const [salvando, setSalvando] = React.useState(false)
  React.useEffect(() => { if (row) setQ('') }, [row?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const lista = React.useMemo(() => {
    const n = q.trim().toLowerCase()
    const nd = n.replace(/\D/g, '')
    return clients
      .filter((c) => !n || (c.company ?? '').toLowerCase().includes(n) || (c.name ?? '').toLowerCase().includes(n)
        || (nd.length >= 3 && ((c.phone ?? '').replace(/\D/g, '').includes(nd) || (c.fichaCadastro?.cnpj ?? '').replace(/\D/g, '').includes(nd))))
      // Mais recentes em cima: pela data em que a ficha foi preenchida (ou, sem ficha, pela data do cadastro).
      .sort((a, b) => dataDaFicha(b) - dataDaFicha(a))
      .slice(0, 60)
  }, [clients, q])

  const salvar = async (clientId: string | null) => {
    if (!row) return
    setSalvando(true)
    try {
      await api.put(`/api/lead-rows/${row.id}/ficha-cliente`, { clientId })
      toast.success(clientId ? 'Ficha vinculada à venda.' : 'Vínculo removido.')
      onSalvo()
      onClose()
    } catch (err) {
      toast.error((err as Error).message || 'Não deu pra salvar o vínculo.')
    } finally {
      setSalvando(false)
    }
  }

  return (
    <Modal open={!!row} onClose={onClose} title="Vincular a ficha de cadastro" description={`Venda: ${row?.empresa || row?.nome || ''}. Escolha o cliente que preencheu a ficha.`} size="md">
      <Input placeholder="Buscar por empresa, nome, telefone ou CNPJ…" value={q} onChange={(e) => setQ(e.target.value)} leftIcon={<Search className="h-4 w-4" />} autoFocus />
      <div className="mt-3 max-h-80 space-y-1 overflow-y-auto">
        {lista.map((c) => (
          <button
            key={c.id}
            type="button"
            disabled={salvando}
            onClick={() => void salvar(c.id)}
            className={cn('flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left transition-colors hover:bg-elevate/[0.06]', c.id === atual && 'bg-accent/10')}
          >
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-foreground">{c.company || c.name}</span>
              <span className="block truncate text-xs text-foreground/50">{[c.name !== c.company ? c.name : '', c.phone, dataDaFicha(c) ? new Date(dataDaFicha(c)).toLocaleDateString('pt-BR') : ''].filter(Boolean).join(' · ') || '—'}</span>
            </span>
            <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-medium', c.fichaCadastro ? 'bg-success/10 text-success' : 'bg-elevate/[0.06] text-foreground/50')}>
              {c.id === atual ? 'vinculada' : c.fichaCadastro ? 'ficha preenchida' : 'sem ficha'}
            </span>
          </button>
        ))}
        {lista.length === 0 && <p className="px-3 py-6 text-center text-xs text-foreground/40">Nenhum cliente encontrado.</p>}
      </div>
      {atual && (
        <div className="mt-3 flex justify-end">
          <Button variant="ghost" size="sm" disabled={salvando} onClick={() => void salvar(null)}>Remover o vínculo feito à mão</Button>
        </div>
      )}
    </Modal>
  )
}

/** Número do painel "O que falta": zerado fica apagado e não clica (não há o que filtrar). */
function PendenciaChip({
  label, count, active, onClick,
}: {
  label: string
  count: number
  active: boolean
  onClick: () => void
}) {
  const vazio = count === 0
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={vazio}
      aria-pressed={active}
      className={cn(
        'inline-flex h-8 items-center gap-2 rounded-full border pl-1 pr-3 text-xs font-medium transition-colors',
        vazio
          ? 'border-transparent text-foreground/30'
          : active
            ? cn('border-warning/40 bg-warning/10', WARN_TEXT)
            : 'border-line text-foreground/65 hover:border-warning/40 hover:bg-warning/[0.05]',
      )}
    >
      <span
        className={cn(
          'grid h-6 min-w-6 place-items-center rounded-full px-1.5 text-[11px] font-semibold tabular-nums',
          vazio ? 'bg-elevate/[0.04]' : active ? 'bg-warning/20' : cn('bg-warning/15', WARN_TEXT),
        )}
      >
        {count}
      </span>
      {label}
    </button>
  )
}

function PeriodoTab({
  active,
  onClick,
  children,
}: {
  active: boolean
  onClick: () => void
  children: React.ReactNode
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'h-7 rounded-md px-3 text-sm font-medium transition-colors',
        active ? 'bg-card text-foreground shadow-sm ring-1 ring-line' : 'text-foreground/55 hover:text-foreground',
      )}
    >
      {children}
    </button>
  )
}

/** Bolinha âmbar = pagamento pendente daquele valor — marcação manual, ninguém calcula isso
 * sozinho. Toda venda nasce pendente (default true no banco); a pessoa desmarca quando confirma
 * o pagamento clicando na bolinha. Bolinha vazia = pago/tudo certo. */
function PendenteValueCell({
  value,
  onSave,
  pendente,
  onTogglePendente,
  strikethrough,
}: {
  value: string
  onSave: (next: string) => void
  pendente: boolean
  onTogglePendente: () => void
  strikethrough?: boolean
}) {
  return (
    <td className={cn('px-2.5 py-2 text-sm tabular-nums', strikethrough && 'line-through')}>
      <div className="flex items-center gap-1">
        <button
          type="button"
          onClick={onTogglePendente}
          title={pendente ? 'Pendente de pagamento — clique para marcar como pago' : 'Pago — clique para marcar como pendente'}
          aria-label={pendente ? 'Pagamento pendente' : 'Pago'}
          className="group/dot grid h-7 w-7 shrink-0 place-items-center rounded-full transition-colors hover:bg-elevate/[0.06] lg:h-5 lg:w-5"
        >
          <span
            className={cn(
              'h-2 w-2 rounded-full transition-all',
              pendente
                ? 'bg-warning ring-[3px] ring-warning/20'
                : 'bg-transparent ring-1 ring-inset ring-foreground/20 group-hover/dot:ring-foreground/45',
            )}
          />
        </button>
        <div className="h-8 min-w-[92px] flex-1">
          <CurrencyField
            value={value}
            onSave={onSave}
            className="rounded-md bg-transparent px-2 text-right transition-colors hover:bg-elevate/[0.04] focus:bg-surface focus:ring-1 focus:ring-accent/30"
          />
        </div>
      </div>
    </td>
  )
}

/** Comentário livre pro controle manual (ex.: "paga metade metade", condição especial negociada)
 * — só existe aqui na aba Vendas, não é uma coluna do CRM. */
function ObservacoesCell({ value, onSave }: { value: string; onSave: (next: string) => void }) {
  const [local, setLocal] = React.useState(value)
  const focusedRef = React.useRef(false)
  const debouncedSave = useDebouncedCallback((next: string) => onSave(next), 600)

  React.useEffect(() => {
    if (!focusedRef.current) setLocal(value)
  }, [value])

  return (
    <td className="px-2.5 py-2">
      <input
        value={local}
        placeholder="Ex.: paga metade/metade..."
        onFocus={() => { focusedRef.current = true }}
        onChange={(e) => { setLocal(e.target.value); debouncedSave(e.target.value) }}
        onBlur={() => {
          focusedRef.current = false
          if (local !== value) onSave(local)
        }}
        className="h-8 w-full min-w-[120px] rounded-md border border-transparent bg-elevate/[0.03] px-2.5 text-xs text-foreground/75 outline-none transition-colors placeholder:text-foreground/30 hover:border-line focus:border-accent/40 focus:bg-surface"
      />
    </td>
  )
}

/** Opção do seletor pra venda que não paga comissão de SDR (fica registrada, valendo zero). */
const SEM_COMISSAO = 'Sem comissão'
/** Comissão com valor digitado na hora, fora da tabela de tipos (acordo caso a caso). */
const PERSONALIZADO = 'Personalizado'

/**
 * Comissão do SDR dessa venda. Nasce como "Venda sistema" (o servidor lança junto com a venda) e se troca
 * aqui: escolher um tipo grava o tipo e o valor dele na hora, e "Personalizado" abre um campo pra digitar
 * o valor daquela venda. Fechamento do closer não entra — esse o sistema calcula sozinho pela faixa de volume.
 */
function ComissaoSdrCell({ entry, tipos }: { entry: CommissionEntry | null; tipos: CommissionType[] }) {
  // Valor que está sendo digitado em "Personalizado" (null = seletor normal). Só dígitos e vírgula enquanto
  // edita, como nos outros campos de valor: digitar "80" tem que virar R$ 80,00, não 80 centavos.
  const [digitando, setDigitando] = React.useState<string | null>(null)

  if (!entry) {
    return (
      <span title="Venda sem SDR informado: não há comissão de SDR lançada" className="text-xs text-foreground/25">
        —
      </span>
    )
  }
  const doTipo = tipos.find((x) => x.id === entry.typeId)
  const semComissao = !entry.typeId && entry.typeLabel === SEM_COMISSAO
  // "Do jeito que está": lançamento antigo sem tipo, tipo arquivado ou valor ajustado à mão — aparece como
  // está em vez de fingir que é um dos tipos da lista.
  const padrao = !!doTipo && (doTipo.rateCents ?? 0) === entry.amountCents
  const valor = padrao ? entry.typeId! : semComissao ? '__sem' : '__atual'
  const aDefinir = !padrao && !semComissao && entry.amountCents <= 0

  if (digitando !== null) {
    const salvar = () => {
      const cents = parseBRLCents(digitando ? prettifyCurrencyRaw(digitando) : '')
      setDigitando(null)
      // Vazio ou zero = desistiu: fica como estava (pra zerar existe o "Sem comissão").
      if (cents > 0 && (cents !== entry.amountCents || entry.typeLabel !== PERSONALIZADO)) {
        void commissionsService.updateEntry(entry.id, { typeId: null, typeLabel: PERSONALIZADO, amountCents: cents })
      }
    }
    return (
      <div className="flex items-center gap-1">
        <span className="text-[11px] text-foreground/45">R$</span>
        <input
          autoFocus
          inputMode="decimal"
          value={digitando}
          placeholder="0,00"
          aria-label={`Valor personalizado da comissão de ${entry.person}`}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setDigitando(sanitizeCurrencyRaw(e.target.value))}
          onBlur={salvar}
          onKeyDown={(e) => {
            if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
            if (e.key === 'Escape') setDigitando(null)
          }}
          className="h-7 w-24 rounded-md border border-accent/40 bg-surface px-2 text-right text-xs text-foreground outline-none"
        />
      </div>
    )
  }

  return (
    <select
      value={valor}
      onChange={(e) => {
        const v = e.target.value
        if (v === '__atual') return
        if (v === '__custom') {
          setDigitando(entry.amountCents > 0 ? sanitizeCurrencyRaw(formatBRLCents(entry.amountCents)) : '')
          return
        }
        if (v === '__sem') {
          void commissionsService.updateEntry(entry.id, { typeId: null, typeLabel: SEM_COMISSAO, amountCents: 0 })
          return
        }
        const tipo = tipos.find((x) => x.id === v)
        if (tipo) void commissionsService.updateEntry(entry.id, { typeId: tipo.id, typeLabel: tipo.label, amountCents: tipo.rateCents ?? 0 })
      }}
      title={`Comissão de ${entry.person} nessa venda: ${formatBRLCents(entry.amountCents)}. Troque o tipo aqui.`}
      className={cn(
        CELL_SELECT,
        'max-w-[160px]',
        aDefinir
          ? cn('bg-warning/10 ring-warning/30', WARN_TEXT)
          : semComissao ? 'bg-elevate/[0.04] text-foreground/45 ring-line' : 'bg-accent/[0.08] text-accent ring-accent/20',
      )}
    >
      {valor === '__atual' && (
        <option value="__atual">
          {aDefinir ? 'a definir' : `${entry.typeLabel} · ${formatBRLCents(entry.amountCents)}`}
        </option>
      )}
      {tipos.map((x) => (
        <option key={x.id} value={x.id}>
          {x.label} · {formatBRLCents(x.rateCents ?? 0)}
        </option>
      ))}
      <option value="__custom">{PERSONALIZADO}…</option>
      <option value="__sem">{SEM_COMISSAO}</option>
    </select>
  )
}

function VendaRow({
  row,
  contrato,
  comissao,
  tiposDeSdr,
  ficha,
  selected,
  onToggleSelect,
  onOpenLead,
  onAbrirCliente,
  onVincularFicha,
}: {
  row: LeadRow
  /** Contrato gerado pra essa venda na aba Contrato (null = ainda não existe). */
  contrato: { id: string; assinado: boolean } | null
  /** Comissão de SDR lançada pra essa venda (null = venda sem SDR, nada lançado). */
  comissao: CommissionEntry | null
  tiposDeSdr: CommissionType[]
  /** Estado da ficha de cadastro do cliente dessa venda. */
  ficha: { status: string; clientId: string | null } | undefined
  selected: boolean
  onToggleSelect: () => void
  onOpenLead: () => void
  onAbrirCliente: (clientId: string) => void
  onVincularFicha: () => void
}) {
  const [excluirOpen, setExcluirOpen] = React.useState(false)

  // Corrige o valor "oficial" (ex.: desconto negociado no fechamento) — se essa venda veio de um
  // lead do CRM (vendaOrigemId), o servidor propaga o mesmo valor pro lead de origem também.
  const saveMrr = (next: string) => leadBoardsService.updateRow(row.id, { valorMrr: next })
  const saveImpl = (next: string) => leadBoardsService.updateRow(row.id, { valorImplementacao: next })
  const saveObs = (next: string) => leadBoardsService.updateRow(row.id, { observacoes: next })

  return (
    <tr
      className={cn(
        'group border-b border-lineSoft last:border-0 hover:bg-elevate/[0.025]',
        selected && 'bg-accent/[0.06] hover:bg-accent/[0.08]',
        row.vendaRevertida && 'text-foreground/40',
      )}
    >
      <td className="py-2 pl-4 pr-1">
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggleSelect}
          className="h-4 w-4 rounded border-line align-middle accent-accent"
        />
      </td>
      <td className="px-2.5 py-2">
        <button
          type="button"
          onClick={onOpenLead}
          title="Ver dados do lead"
          className="group/name flex items-center gap-2.5 rounded-md text-left"
        >
          <span
            className={cn(
              'grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent/10 text-[11px] font-semibold text-accent',
              row.vendaRevertida && 'bg-elevate/[0.06] text-foreground/40',
            )}
          >
            {initials(row.nome)}
          </span>
          <span className="flex min-w-0 flex-col items-start gap-1">
            <span
              className={cn(
                'text-sm font-medium leading-snug underline-offset-2 group-hover/name:text-accent group-hover/name:underline',
                row.vendaRevertida ? 'line-through decoration-foreground/30' : 'text-foreground',
              )}
            >
              {row.nome || 'Sem nome'}
            </span>
            {row.vendaRevertida && (
              <span className={cn(chipClass('neutral'), 'py-0 lg:py-0')}>
                revertida
              </span>
            )}
          </span>
        </button>
      </td>
      <td className={cn('px-2.5 py-2 text-sm text-foreground/70', row.vendaRevertida && 'line-through')}>
        {row.sdr || '—'}
      </td>
      <td className="px-2.5 py-2">
        <select
          value={row.closer}
          onChange={(e) => leadBoardsService.updateRow(row.id, { closer: e.target.value })}
          title="Quem fechou a venda. Só o Luis (closer) tem a comissão escalonada de fechamento — pros demais o campo é só registro de quem fechou."
          className={cn(
            CELL_SELECT,
            'w-[92px]',
            row.closer ? 'bg-elevate/[0.03] text-foreground/80 ring-line hover:ring-foreground/25' : 'bg-transparent text-foreground/40 ring-line hover:ring-foreground/25',
          )}
        >
          <option value="">não informado</option>
          {[...QUEM_FECHA.filter((n) => estaNoTime(n)), ...(row.closer && !QUEM_FECHA.filter((n) => estaNoTime(n)).includes(row.closer) ? [row.closer] : [])]
            .map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </td>
      <td className="px-2.5 py-2">
        <ComissaoSdrCell entry={comissao} tipos={tiposDeSdr} />
      </td>
      <td className="px-2.5 py-2">
        <button
          type="button"
          onClick={() => leadBoardsService.updateRow(row.id, { veioDoFunil: !row.veioDoFunil })}
          title={row.veioDoFunil ? 'Veio do funil — clique pra marcar como avulsa' : 'Avulsa — clique pra marcar como funil'}
          className={chipClass(row.veioDoFunil ? 'info' : 'neutral')}
        >
          {row.veioDoFunil ? 'Funil' : 'Avulsa'}
        </button>
      </td>
      <td className="px-2.5 py-2">
        <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => {
            const proximo = !row.contratoAssinado
            leadBoardsService.updateRow(row.id, { contratoAssinado: proximo })
            // O servidor também marca os lançamentos de comissão e o contrato dessa venda; estas
            // duas chamadas só antecipam na tela, pra nada parecer que ficou pra trás.
            commissionsService.marcarContratoDaVenda(row.id, proximo)
            if (contrato) void contractsService.updateContract(contrato.id, { status: proximo ? 'assinado' : 'pendente' })
          }}
          title={row.contratoAssinado ? 'Assinado — clique pra marcar como pendente' : 'Pendente — clique pra marcar como assinado'}
          className={chipClass(row.contratoAssinado ? 'success' : 'warning')}
        >
          <ChipDot tone={row.contratoAssinado ? 'success' : 'warning'} />
          {row.contratoAssinado ? 'Assinado' : 'Pendente'}
        </button>
        {contrato ? (
          <Link
            to={`/gestao/contrato?contrato=${contrato.id}`}
            title={contrato.assinado ? 'Abrir o contrato (assinado)' : 'Abrir o contrato (ainda não assinado lá)'}
            className="grid h-6 w-6 shrink-0 place-items-center rounded-md text-foreground/35 transition-colors hover:bg-accent/10 hover:text-accent"
          >
            <FileText className="h-3.5 w-3.5" />
          </Link>
        ) : (
          <span title="Nenhum contrato gerado na aba Contrato pra essa venda" className="whitespace-nowrap text-[10px] text-foreground/35">
            sem doc
          </span>
        )}
        </div>
      </td>
      <td className="px-2.5 py-2">
        <FichaCell ficha={ficha} onAbrirCliente={onAbrirCliente} onVincular={onVincularFicha} />
      </td>
      <PendenteValueCell
        value={row.valorMrr}
        onSave={saveMrr}
        pendente={row.mrrPendente}
        onTogglePendente={() => leadBoardsService.updateRow(row.id, { mrrPendente: !row.mrrPendente })}
        strikethrough={row.vendaRevertida}
      />
      <PendenteValueCell
        value={row.valorImplementacao}
        onSave={saveImpl}
        pendente={row.implPendente}
        onTogglePendente={() => leadBoardsService.updateRow(row.id, { implPendente: !row.implPendente })}
        strikethrough={row.vendaRevertida}
      />
      <ObservacoesCell value={row.observacoes} onSave={saveObs} />
      <td className="px-1 py-2">
        <button
          type="button"
          onClick={() => setExcluirOpen(true)}
          title="Excluir venda"
          className="grid h-9 w-9 place-items-center rounded text-foreground/30 opacity-100 transition-opacity hover:bg-danger/10 hover:text-danger lg:h-6 lg:w-6 lg:opacity-0 lg:group-hover:opacity-100"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </td>
      <ExcluirVendaModal open={excluirOpen} onClose={() => setExcluirOpen(false)} row={row} />
    </tr>
  )
}

/** Excluir só tira a venda desta lista (soft delete, vai pra Lixeira) — o lead de origem no CRM
 * não é tocado, continua "Vendido" lá normalmente. Pede o motivo pra ficar registrado. */
function ExcluirVendaModal({
  open,
  onClose,
  row,
}: {
  open: boolean
  onClose: () => void
  row: LeadRow
}) {
  const [motivo, setMotivo] = React.useState('')
  const [saving, setSaving] = React.useState(false)

  React.useEffect(() => { if (open) setMotivo('') }, [open])

  const confirmar = async () => {
    setSaving(true)
    try {
      await leadBoardsService.deleteRow(row.id, motivo.trim())
      toast.success(`Venda de "${row.nome || 'sem nome'}" excluída.`)
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Excluir venda"
      description={`Some só desta lista — o lead "${row.nome || 'sem nome'}" continua "Vendido" no CRM normalmente. Vai pra Lixeira, dá pra restaurar depois.`}
      size="sm"
    >
      <Input
        label="Motivo (opcional)"
        value={motivo}
        onChange={(e) => setMotivo(e.target.value)}
        placeholder="Ex.: venda duplicada, cancelamento..."
        autoFocus
        onKeyDown={(e) => { if (e.key === 'Enter') void confirmar() }}
      />
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={saving}>Cancelar</Button>
        <Button variant="danger" onClick={confirmar} loading={saving}>Excluir</Button>
      </div>
    </Modal>
  )
}

/** Vendas excluídas desta aba (Lixeira) — mesma trilha de soft delete/restore da Lixeira do CRM,
 * só que filtrada pro quadro de vendas e mostrando o motivo informado ao excluir. */
function VendasTrashModal({
  open,
  onClose,
  boardId,
}: {
  open: boolean
  onClose: () => void
  boardId: string
}) {
  const [loading, setLoading] = React.useState(false)
  const [rows, setRows] = React.useState<LeadRow[]>([])
  const [restoringId, setRestoringId] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open) return
    setLoading(true)
    leadBoardsService.getTrash()
      .then((all) => setRows(all.filter((r) => r.boardId === boardId)))
      .catch((err) => toast.error('Falha ao carregar a lixeira: ' + (err as Error).message))
      .finally(() => setLoading(false))
  }, [open, boardId])

  const restore = async (id: string) => {
    setRestoringId(id)
    try {
      await leadBoardsService.restoreRow(id)
      setRows((prev) => prev.filter((r) => r.id !== id))
      toast.success('Venda restaurada.')
    } catch (err) {
      toast.error('Falha ao restaurar: ' + (err as Error).message)
    } finally {
      setRestoringId(null)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Lixeira de Vendas" description="Vendas excluídas desta lista — restaure se precisar." size="lg">
      {loading ? (
        <div className="grid place-items-center py-10 text-sm text-foreground/50">
          <Loader2 className="h-5 w-5 animate-spin" />
        </div>
      ) : rows.length === 0 ? (
        <div className="grid place-items-center gap-2 py-10 text-center">
          <Trash2 className="h-6 w-6 text-foreground/25" />
          <p className="text-sm text-foreground/40">Nenhuma venda excluída por aqui.</p>
        </div>
      ) : (
        <ul className="max-h-[50vh] divide-y divide-lineSoft overflow-y-auto">
          {rows.map((r) => (
            <li key={r.id} className="flex items-center gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{r.nome || 'Sem nome'}</p>
                <p className="truncate text-[11px] text-foreground/45">
                  {r.valorMrr ? formatBRLCents(parseBRLCents(r.valorMrr)) : '—'}
                  {r.deleteReason && <> · {r.deleteReason}</>}
                </p>
              </div>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => restore(r.id)}
                loading={restoringId === r.id}
                leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
              >
                Restaurar
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

/** Venda que não veio de lead (indicação, cliente antigo voltando, negócio fora do funil). */
function RegistrarVendaModal({
  open,
  onClose,
  boardId,
}: {
  open: boolean
  onClose: () => void
  boardId: string
}) {
  const [nome, setNome] = React.useState('')
  const [mrr, setMrr] = React.useState('')
  const [impl, setImpl] = React.useState('')
  const [fechamento, setFechamento] = React.useState('')
  const [fechadoPor, setFechadoPor] = React.useState('')
  const [observacoes, setObservacoes] = React.useState('')
  const [veioDoFunil, setVeioDoFunil] = React.useState(false)

  React.useEffect(() => {
    if (!open) return
    setNome('')
    setMrr('')
    setImpl('')
    setFechamento(isoDay(new Date()))
    setFechadoPor('')
    setObservacoes('')
    setVeioDoFunil(false)
  }, [open])

  const submit = () => {
    const trimmed = nome.trim()
    if (!trimmed) return
    leadBoardsService.createRow(boardId, {
      nome: trimmed,
      valorMrr: mrr.trim(),
      valorImplementacao: impl.trim(),
      fechamento,
      sdr: fechadoPor,
      status: 'Vendido',
      observacoes: observacoes.trim(),
      veioDoFunil,
    })
    toast.success(`Venda de "${trimmed}" registrada.`)
    onClose()
  }

  return (
    <Modal open={open} onClose={onClose} title="Registrar venda" size="sm">
      <div className="space-y-6">
        <Input
          label="Nome"
          value={nome}
          onChange={(e) => setNome(e.target.value)}
          autoFocus
          placeholder="Cliente ou empresa"
          onKeyDown={(e) => { if (e.key === 'Enter') submit() }}
        />
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground/70">Valor MRR</label>
            <CurrencyField
              value={mrr}
              onSave={setMrr}
              className="h-10 rounded-lg border border-line bg-surface px-3 text-foreground"
            />
          </div>
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground/70">Valor de implementação</label>
            <CurrencyField
              value={impl}
              onSave={setImpl}
              className="h-10 rounded-lg border border-line bg-surface px-3 text-foreground"
            />
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Select
            label="Quem fechou a venda"
            value={fechadoPor}
            onChange={(e) => setFechadoPor(e.target.value)}
            options={[
              { value: '', label: 'Selecionar...' },
              { value: 'Arthur', label: 'SDR Arthur' },
              { value: 'Luis', label: 'SDR Luis' },
              { value: 'Jean', label: 'Jean (Suporte)' },
              { value: 'Joao', label: 'Joao (Suporte)' },
              { value: 'Ian', label: 'Ian' },
              { value: 'Mateus', label: 'Mateus' },
            ]}
          />
          <Input
            label="Data de fechamento"
            type="date"
            value={fechamento}
            onChange={(e) => setFechamento(e.target.value)}
          />
        </div>
        <Input
          label="Observações (opcional)"
          value={observacoes}
          onChange={(e) => setObservacoes(e.target.value)}
          placeholder="Ex.: paga metade/metade, condição especial..."
        />
        <label className="flex items-center gap-2 text-sm text-foreground/70">
          <input
            type="checkbox"
            checked={veioDoFunil}
            onChange={(e) => setVeioDoFunil(e.target.checked)}
            className="h-4 w-4 rounded border-line accent-accent"
          />
          Veio do funil (SDR agendou/trabalhou o lead) — deixe desmarcado se for avulsa de verdade
        </label>
      </div>
      <div className="mt-6 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose}>Cancelar</Button>
        <Button onClick={submit} disabled={!nome.trim()}>Registrar</Button>
      </div>
    </Modal>
  )
}
