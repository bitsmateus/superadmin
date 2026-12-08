import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom'
import * as React from 'react'
import { toast } from 'sonner'
import { createPortal } from 'react-dom'
import {
  Archive,
  Bell,
  Briefcase,
  CalendarDays,
  ChevronDown,
  Columns3,
  Contact,
  Copy,
  Home,
  Megaphone,
  FileText,
  LayoutDashboard,
  LayoutGrid,
  LifeBuoy,
  ListTodo,
  ListChecks,
  LogOut,
  Menu as MenuIcon,
  MessageCircle,
  MessageSquare,
  Moon,
  MoreHorizontal,
  Pencil,
  Pin,
  SlidersHorizontal,
  Plus,
  Headset,
  RotateCcw,
  Settings,
  ShoppingBag,
  Sun,
  Trash2,
  Trophy,
  UserCircle2,
  Users,
  KanbanSquare,
  Palette,
  Activity,
  Wallet,
  X,
  Zap,
  Presentation,
  Clock,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { abaDeFora } from '@/lib/abasJuntas'
import { signOut, useAuth, saveOwnTheme, saveOwnSidebarOrder, saveOwnPinnedMenu } from '@/hooks/useAuth'
import { canManageUsers, canSeeFinancials } from '@/services/supabase'
import { useMyOpenTaskCount } from '@/hooks/useTickets'
import { useTheme } from '@/hooks/useTheme'
import { useOutsideClose } from '@/hooks/useOutsideClose'
import { useLeadPages } from '@/hooks/useLeadPages'
import { useLeadBoards } from '@/hooks/useLeadBoards'
import { useSupportPages, useSupportPagesBooted } from '@/hooks/useSupportPages'
import { MENU_KEY_BY_PATH, MENU_ACCESS_ITEMS, acessoAAgenda } from '@/constants/menuAccess'
import { leadPagesService } from '@/services/leadPages'
import { supportPagesService, isSupportCopy } from '@/services/supportPages'
import type { SupportDuplicateMode } from '@/services/supportPages'
import { supportViewFields, describeSupportView } from '@/lib/supportViews'
import type { SupportViewField } from '@/lib/supportViews'
import type { SupportPage } from '@/services/supportPages'
import { Modal } from '@/components/ui/Modal'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import type { LeadPage, LeadPageSection } from '@/types/leadBoard'
import { caminhoComIdDaAba, slugDaAba } from '@/lib/enderecoDaAba'
import { LogoNx } from './LogoNx'

// "Tarefas" (/tarefas) saiu daqui de propósito — agora só se chega lá pela aba dentro de
// Pipeline (ver PipelineSectionTabs), não mais como item próprio do menu. A rota continua
// funcionando normal (por isso segue em SUPORTE_ROUTES, pra "Suporte" acender como seção ativa).
const suporteItems = [
  // O Dashboard do Suporte saiu da raiz (/ é a tela inicial de todo mundo) e virou item do grupo.
  { to: '/dashboard-suporte', label: 'Dashboard', icon: LayoutDashboard },
  { to: '/pipeline', label: 'Pipeline', icon: Columns3 },
  { to: '/clients', label: 'Clientes', icon: Users },
  { to: '/followups', label: 'Follow-ups', icon: Bell },
  { to: '/agenda', label: 'Agenda', icon: CalendarDays },
  { to: '/atendimento', label: 'Atendimento', icon: Headset },
  // Canais e Tenants viraram abas dentro de Clientes (pedido de 08/12) — ver ClientesHubPage.
  // Comunicados virou aba dentro de Follow-ups (/followups?aba=comunicados); /comunicados redireciona pra lá.
]

const SUPORTE_ROUTES = ['/dashboard-suporte', '/tarefas', '/pipeline', '/clients', '/followups', '/agenda', '/atendimento', '/canais', '/tenants', '/nps', '/risco-churn', '/relatorios']

/** Intercala cópias ("Duplicar") logo depois do item original de cada rota. A cópia herda só o
 * ícone; o nome, o id e a ROTA são próprios dela: `/visao/<id>`, que abre a mesma tela do original
 * com a visão salva da cópia (ver SupportViewPage). Antes as duas apontavam pra mesma URL, então
 * clicar na cópia não saía do lugar e os dois itens acendiam como ativos ao mesmo tempo.
 * Itens sem entrada em MENU_KEY_BY_PATH (Conhecimento, Equipe…) nunca têm cópia. */
function withDuplicates<T extends { to: string; label: string }>(
  items: T[],
  duplicatesByKey: Map<string, SupportPage[]>,
): (T & { pageId?: string; sourceKey?: string })[] {
  return items.flatMap((item) => {
    const key = MENU_KEY_BY_PATH[item.to]
    const dups = key ? duplicatesByKey.get(key) ?? [] : []
    return [
      { ...item, pageId: key, sourceKey: key } as T & { pageId?: string; sourceKey?: string },
      ...dups.map(
        (d) =>
          ({
            ...item,
            to: `/visao/${d.id}`,
            label: d.name,
            pageId: d.id,
            sourceKey: d.sourceKey,
          }) as T & { pageId?: string; sourceKey?: string },
      ),
    ]
  })
}

const ROLE_LABELS = {
  admin: 'Administrador',
  supervisor: 'Supervisor',
  suporte: 'Usuário',
} as const

/**
 * Abre/fecha uma seção da gaveta do menu (celular/tablet). A escolha vale enquanto a ABA do navegador está
 * aberta (sessionStorage): ao fechar a aba e voltar, cada seção volta ao padrão dela (`padrao`).
 * Recarregar a página na mesma aba mantém como estava. No desktop os grupos são menus suspensos e não usam isto.
 */
function useGrupoAberto(chave: string, padrao = false): [boolean, React.Dispatch<React.SetStateAction<boolean>>] {
  const nomeNoArmazenamento = `menu:${chave}:aberto`
  const [aberto, setAberto] = React.useState(() => {
    try {
      const salvo = window.sessionStorage.getItem(nomeNoArmazenamento)
      return salvo === null ? padrao : salvo === '1'
    } catch {
      // Armazenamento bloqueado: vale o padrão, e nada quebra por causa disso.
      return padrao
    }
  })
  React.useEffect(() => {
    try {
      window.sessionStorage.setItem(nomeNoArmazenamento, aberto ? '1' : '0')
    } catch { /* idem */ }
  }, [nomeNoArmazenamento, aberto])
  return [aberto, setAberto]
}

/** As sub-abas do grupo "Clientes NX Digital", na ordem em que aparecem. */
const SUB_ABAS_CLIENTES_NX = [
  { to: '/clientesnxdigital/clientes', label: 'Clientes', icon: Users },
  { to: '/clientesnxdigital/trafego', label: 'Tráfego', icon: Activity },
  { to: '/clientesnxdigital/demandas', label: 'Kanban demandas', icon: KanbanSquare },
  { to: '/clientesnxdigital/socialmedia', label: 'Social media', icon: Palette },
  { to: '/clientesnxdigital/demandassocial', label: 'Demandas social', icon: ListChecks },
]

/** Chave estável de um item do menu pra guardar a ordem: a rota, ou o id quando é uma cópia
 * ("Duplicar"), que tem rota própria. */
function chaveDoItem(item: { to: string; pageId?: string }): string {
  // Aba com apelido no endereço (/comercial/crm-luis) guarda pelo id de sempre (/comercial/crm-arthur): a ordem e
  // os fixados salvos antes do apelido continuam valendo.
  return item.pageId ?? caminhoComIdDaAba(item.to)
}

/** Aba do Comercial/Demandas é a MESMA aba nos dois menus: um fixado salvo como /comercial/x continua valendo
 * quando ela passa a ficar em Demandas (/demandas/x), e vice-versa. */
function chaveComparavel(chave: string): string {
  const aba = chave.match(/^\/(?:comercial|demandas)\/(.+)$/)
  return aba ? `aba:${aba[1]}` : chave
}

/**
 * Arrastar os itens do menu pra montar a sequência que a pessoa quiser.
 *
 * A ordem é DE CADA UM (fica salva no perfil, ver profiles.sidebar_order) e vale só dentro de um
 * grupo — arrastar não tira item de Comercial pra Financeiro, só reordena ali dentro. Como a lista
 * de cada grupo já vem filtrada pelo que aquela pessoa enxerga, quem não tem acesso a uma aba
 * simplesmente não a tem pra arrastar, e a ordem salva de quem tem não interfere na de ninguém.
 */
function useMenuArrastavel() {
  const { profile } = useAuth()
  const ordemSalva = profile?.sidebarOrder ?? {}
  const [arrastando, setArrastando] = React.useState<{ grupo: string; chave: string } | null>(null)
  const [alvo, setAlvo] = React.useState<string | null>(null)

  /** Aplica a ordem escolhida. Item sem posição salva (aba criada depois) vai pro fim, mantendo a
   * ordem natural entre os novos — nunca some nem embaralha. */
  const ordenar = React.useCallback(
    <T extends { to: string; pageId?: string }>(grupo: string, itens: T[]): T[] => {
      const salva = ordemSalva[grupo]
      if (!salva?.length) return itens
      const posicao = new Map(salva.map((chave, i) => [chave, i]))
      return itens
        .map((item, i) => ({ item, i, pos: posicao.get(chaveDoItem(item)) ?? Number.MAX_SAFE_INTEGER }))
        .sort((a, b) => a.pos - b.pos || a.i - b.i)
        .map((x) => x.item)
    },
    [ordemSalva],
  )

  /** Props do item arrastável: os handlers pro NavLink e a classe do feedback visual (o que está
   * sendo arrastado fica apagado; onde vai cair ganha uma linha no topo). */
  const arrastar = <T extends { to: string; pageId?: string }>(grupo: string, itens: T[], item: T) => {
    const chave = chaveDoItem(item)
    const mesmoGrupo = arrastando?.grupo === grupo
    return {
      handlers: {
        draggable: true,
        onDragStart: (e: React.DragEvent) => {
          setArrastando({ grupo, chave })
          e.dataTransfer.effectAllowed = 'move'
          // Firefox só inicia o arraste se tiver algum dado no evento.
          e.dataTransfer.setData('text/plain', chave)
        },
        onDragOver: (e: React.DragEvent) => {
          if (!mesmoGrupo || arrastando?.chave === chave) return
          e.preventDefault()
          setAlvo(chave)
        },
        onDragLeave: () => setAlvo((atual) => (atual === chave ? null : atual)),
        onDrop: (e: React.DragEvent) => {
          e.preventDefault()
          const origem = arrastando
          setArrastando(null)
          setAlvo(null)
          if (!origem || origem.grupo !== grupo || origem.chave === chave) return
          const chaves = ordenar(grupo, itens).map(chaveDoItem)
          const de = chaves.indexOf(origem.chave)
          const para = chaves.indexOf(chave)
          if (de === -1 || para === -1) return
          chaves.splice(para, 0, chaves.splice(de, 1)[0])
          void saveOwnSidebarOrder({ ...ordemSalva, [grupo]: chaves })
        },
        onDragEnd: () => {
          setArrastando(null)
          setAlvo(null)
        },
      },
      classe: cn(
        'active:cursor-grabbing',
        arrastando?.chave === chave && mesmoGrupo && 'opacity-40',
        // Onde vai cair: fundo marcado em vez de uma borda — borda muda a altura da linha e o menu
        // inteiro treme enquanto se arrasta por cima dos itens.
        alvo === chave && mesmoGrupo && 'bg-accent/15',
      ),
    }
  }

  return { ordenar, arrastar }
}

/** Botão de alfinete em cada item do menu — fixa/desafixa (ver profiles.pinned_menu). Fica
 * discreto (só aparece no hover) quando o item não está fixado, e sempre visível e colorido
 * quando está, pra servir de lembrete do que já foi fixado sem precisar passar o mouse. */
function PinToggle({ pinned, onToggle, className }: { pinned: boolean; onToggle: () => void; className?: string }) {
  return (
    <span
      role="button"
      tabIndex={0}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); onToggle() }}
      onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); onToggle() } }}
      title={pinned ? 'Desafixar do topo' : 'Fixar no topo'}
      className={cn(
        'shrink-0 rounded p-1 transition-opacity hover:bg-elevate/[0.08]',
        pinned ? 'text-amber-500 opacity-100' : 'text-foreground/30 opacity-0 group-hover:opacity-100',
        className,
      )}
    >
      <Pin className={cn('h-3.5 w-3.5', pinned && 'fill-amber-500/30')} />
    </span>
  )
}

export interface SidebarProps {
  open: boolean
  onClose: () => void
  onToggle: () => void
}

export function Sidebar({ open, onClose, onToggle }: SidebarProps) {
  const navigate = useNavigate()
  const location = useLocation()
  const { profile } = useAuth()
  const [theme, setTheme] = useTheme()

  // No mobile/tablet, ao navegar fechamos o menu. No desktop mantemos aberto.
  const closeOnMobile = React.useCallback(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches) {
      onClose()
    }
  }, [onClose])

  const onLogout = async () => {
    await signOut()
    navigate('/login', { replace: true })
  }

  const isAdmin = canManageUsers(profile?.role)
  const seeFinancials = canSeeFinancials(profile)
  const myTasks = useMyOpenTaskCount(profile?.id)

  // Usuário com acesso restrito só enxerga os itens liberados em Permissões (Equipe).
  // Itens fora dessa lista (admin-only, financeiro) já têm gate próprio por papel.
  // Quem não é administrador só enxerga o que foi marcado em Permissões. Sem marca, não vê.
  const menuAllowed = profile?.role !== 'admin' ? new Set(profile?.menuAccess ?? []) : null
  const canSee = React.useCallback(
    (to: string) => {
      if (menuAllowed === null) return true
      // Comercial é tudo-ou-nada por uma chave só — as abas são dinâmicas, então o caminho
      // exato (/comercial/<id>) nunca bate igualzinho num dicionário fixo.
      if (to.startsWith('/comercial')) return menuAllowed.has('comercial')
      if (to === '/agenda') return acessoAAgenda(menuAllowed)
      // Follow-ups junta Comunicados (aba dentro da mesma tela): aparece com qualquer uma das duas marcas.
      if (to === '/followups') return menuAllowed.has('followups') || menuAllowed.has('comunicados')
      if (to === '/atendimento') return menuAllowed.has('monitor_atendimento')
      // Clientes junta Tenants e Canais: aparece com qualquer uma das três marcas.
      if (to === '/clients') return ['clientes', 'tenants', 'canais'].some((k) => menuAllowed.has(k))
      // O grupo NX DIGITAL aparece se QUALQUER aba dele está liberada; cada aba, pela chave dela.
      if (to === '/clientesnxdigital') return [...menuAllowed].some((k) => k.startsWith('nxdigital_'))
      if (to === '/comercial-dashboard') return menuAllowed.has('comercial_dashboard')
      if (to === '/demo-studio' || to.startsWith('/demo-studio/')) return menuAllowed.has('demo_studio')
      // Financeiro inteiro: só administrador (menuAllowed só existe pra quem não é).
      if (to.startsWith('/gestao') || to.startsWith('/financeiro') || to === '/comando' || to === '/trafego') return false
      const key = MENU_KEY_BY_PATH[to]
      return key ? menuAllowed.has(key) : true
    },
    [menuAllowed],
  )

  // Itens do Suporte podem ser arquivados individualmente por um admin (some do menu, fica
  // salvo em "Abas do Suporte" pra restaurar) — Dashboard fica de fora, é a rota raiz.
  const supportPages = useSupportPages()
  const supportPagesBooted = useSupportPagesBooted()
  const isSupportPageVisible = React.useCallback((to: string) => {
    if (to === '/' || to === '/dashboard-suporte' || !supportPagesBooted) return true
    const key = MENU_KEY_BY_PATH[to]
    if (!key) return true
    return supportPages.some((p) => p.id === key)
  }, [supportPages, supportPagesBooted])

  // Cópias ("Duplicar") de um item do Suporte — abrem a MESMA rota do original, com nome
  // próprio. Agrupadas pelo id do item de origem pra saber onde encaixar cada uma no menu.
  const duplicatesByKey = React.useMemo(() => {
    const map = new Map<string, SupportPage[]>()
    for (const p of supportPages) {
      if (p.id === p.sourceKey) continue
      // Cópias de Tenants e de Canais (que saíram do menu) ficam logo abaixo de Clientes.
      // Cópias de Comunicados (que virou aba de Follow-ups) ficam logo abaixo de Follow-ups.
      const ondeFica =
        p.sourceKey === 'tenants' || p.sourceKey === 'canais'
          ? 'clientes'
          : p.sourceKey === 'comunicados'
            ? 'followups'
            : p.sourceKey
      const list = map.get(ondeFica) ?? []
      list.push(p)
      map.set(ondeFica, list)
    }
    return map
  }, [supportPages])

  const { ordenar, arrastar } = useMenuArrastavel()

  const [supportArchiveOpen, setSupportArchiveOpen] = React.useState(false)
  const [newPageOpen, setNewPageOpen] = React.useState(false)
  const [pagesArchiveOpen, setPagesArchiveOpen] = React.useState(false)

  const leadPages = useLeadPages()
  const suporte = withDuplicates(
    [
      ...suporteItems,
    ].filter((item) => canSee(item.to) && isSupportPageVisible(item.to)),
    duplicatesByKey,
  )
  const leadBoards = useLeadBoards()
  // Vendas e Contrato saíram do grupo "Comercial" e viraram subpáginas de "Financeiro" — a aba
  // continua sendo uma lead_page comum por trás, só não aparece mais duas vezes no menu.
  const financeiroPageIds = React.useMemo(
    () => new Set(leadBoards.filter((b) => b.isVendas || b.isContrato).map((b) => b.page)),
    [leadBoards],
  )
  const visibleComercialItems = canSee('/comercial')
    ? leadPages
        .filter((p) => p.section === 'comercial' && !financeiroPageIds.has(p.id))
        // Aba que vive dentro de outra (CRM IA LUIZA, dentro do CRM ARTHUR) não ganha item próprio no menu: entra-se
        // por lá. Quem não enxerga a de fora continua com o item dela.
        .filter((p) => { const fora = abaDeFora(p.id); return !fora || !leadPages.some((o) => o.id === fora) })
        .map((p) => ({ to: `/comercial/${slugDaAba(p.id, leadPages.map((x) => x.id))}`, label: p.name, icon: Contact }))
    : []
  // O Dashboard Comercial entra na mesma lista dos demais — assim ele também pode ser arrastado
  // pra onde a pessoa quiser dentro do grupo, em vez de ficar preso no topo. A Agenda é a MESMA
  // agenda que aparece em Suporte (mesma rota /agenda) — só um segundo atalho até ela; quem abre
  // por aqui enxerga só as reuniões "comercial" (ver separação por área dentro de AgendaPage).
  // Cada atalho só entra com a marca dele: o Dashboard Comercial e a Agenda não vêm "de brinde" com as abas.
  // Abas de Demandas (CRM IAN, Mateus…): mesma infra de lead_pages/lead_boards do Comercial (ver lead_pages.section).
  // O grupo "Demandas" saiu do menu (pedido de 08/12): essas abas aparecem dentro de Comercial, no fim, e seguem
  // abrindo em /demandas/<id> com tudo igual. Mesma trava de acesso do Comercial (canSee('/comercial')).
  const demandasItems = canSee('/comercial')
    ? leadPages
        // As que moram no Pipeline do Suporte (CRM do Jean/João) aparecem lá, como sub-aba, e não aqui.
        .filter((p) => p.section === 'demandas' && !p.noPipeline)
        .map((p) => ({ to: `/demandas/${p.id}`, label: p.name, icon: ListTodo }))
    : []
  const comercialItems = visibleComercialItems.length || demandasItems.length
    ? [
        ...(canSee('/comercial-dashboard') ? [{ to: '/comercial-dashboard', label: 'Dashboard Comercial', icon: LayoutDashboard }] : []),
        // A Agenda saiu do grupo Comercial (pedido de 12/11): continua em Suporte, na mesma rota /agenda.
        ...visibleComercialItems,
        ...demandasItems,
      ]
    : []
  const hasVendasBoard = leadBoards.some((b) => b.isVendas)
  const hasContratoBoard = leadBoards.some((b) => b.isContrato)
  // Financeiro (Vendas, Contrato): SÓ Ian e Mateus — não existe marcação que libere.
  const visibleFinanceiroItems = seeFinancials
    ? [
        ...(hasVendasBoard ? [{ to: '/gestao/vendas', label: 'Financeiro', icon: ShoppingBag }] : []),
        ...(hasContratoBoard ? [{ to: '/gestao/contrato', label: 'Contratos', icon: FileText }] : []),
        { to: '/gestao/pontos', label: 'Pontos', icon: Clock },
      ]
    : []
  // Cada grupo já sai na ordem que ESSA pessoa montou arrastando (ver useMenuArrastavel).
  const suporteOrdenado = ordenar('suporte', suporte)
  const comercialOrdenado = ordenar('comercial', comercialItems)
  const financeiroOrdenado = ordenar('financeiro', visibleFinanceiroItems)

  // Numa cópia a URL é /visao/<id>, que não diz nada sobre qual grupo do menu destacar/abrir —
  // quem decide é a TELA de origem dela. Sem isso, abrir "Pipeline (cópia)" deixava o grupo
  // "Suporte" fechado e sem destaque, como se nada tivesse acontecido.
  const activePath = React.useMemo(() => {
    const match = location.pathname.match(/^\/visao\/(.+)$/)
    if (!match) return location.pathname
    const page = supportPages.find((p) => p.id === match[1])
    if (!page) return location.pathname
    return MENU_ACCESS_ITEMS.find((i) => i.key === page.sourceKey)?.path ?? location.pathname
  }, [location.pathname, supportPages])

  const suporteActive = SUPORTE_ROUTES.some((r) =>
    r === '/' ? activePath === '/' : activePath.startsWith(r),
  )

  const secondaryItems = withDuplicates(
    [
      // Gasto da empresa: só admin e supervisor (SDR não vê). A API também bloqueia.
      ...(seeFinancials ? [{ to: '/trafego', label: 'Tráfego', icon: Megaphone }] : []),
      // "Equipe" (/users) virou aba dentro de Configurações (/settings?aba=equipe); /users redireciona pra lá.
      // "Auditoria" saiu do menu (pedido de 12/11). A rota /auditoria continua, só sem atalho aqui.
      { to: '/settings', label: 'Configurações', icon: Settings },
    ].filter((item) => canSee(item.to) && isSupportPageVisible(item.to)),
    duplicatesByKey,
  )

  // Movidos para "Arquivados" (acessíveis, fora do caminho do dia a dia).
  const archivedItems = withDuplicates(
    [
      { to: '/arquivados', label: 'Clientes arquivados', icon: Archive },
      { to: '/tickets', label: 'Tickets', icon: MessageCircle },
      ...(seeFinancials
        ? [
            { to: '/comando', label: 'Comando', icon: Zap },
            { to: '/gestao', label: 'Gestão', icon: Wallet },
          ]
        : []),
      { to: '/templates', label: 'Templates', icon: MessageSquare },
      ...(isAdmin ? [{ to: '/equipe', label: 'Performance', icon: Trophy }] : []),
    ].filter((item) => canSee(item.to) && isSupportPageVisible(item.to)),
    duplicatesByKey,
  )

  const secundariosOrdenados = ordenar('secundarios', secondaryItems)
  const arquivadosOrdenados = ordenar('arquivados', archivedItems)

  // Fixados: reúne os itens de todo grupo arrastável num mapa só, pra achar pela chave quando
  // montar a seção do topo — a MESMA chave usada em sidebar_order (ver chaveDoItem).
  const pinnableItems = React.useMemo(
    () => [
      ...suporteOrdenado,
      ...comercialOrdenado,
      ...financeiroOrdenado,
      ...secundariosOrdenados,
      ...arquivadosOrdenados,
      // Abas do NX DIGITAL também fixam. No topo levam "· NX" pra não confundir com Tráfego/Demandas de outros grupos.
      ...SUB_ABAS_CLIENTES_NX.filter((sub) => canSee(sub.to)).map((sub) => ({ ...sub, label: `${sub.label} · NX` })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [suporteOrdenado, comercialOrdenado, financeiroOrdenado, secundariosOrdenados, arquivadosOrdenados, profile?.menuAccess, profile?.role],
  )
  const pinnedKeys = profile?.pinnedMenu ?? []
  const pinnedNaOrdemDoPin = React.useMemo(() => {
    const vistos = new Set<string>()
    return pinnedKeys
      .map((key) => pinnableItems.find((item) => chaveComparavel(chaveDoItem(item)) === chaveComparavel(key)))
      .filter((item): item is (typeof pinnableItems)[number] => {
        if (!item) return false
        const k = chaveComparavel(chaveDoItem(item))
        if (vistos.has(k)) return false
        vistos.add(k)
        return true
      })
  }, [pinnedKeys, pinnableItems])
  // Os fixados também se arrastam pra cima e pra baixo: a ordem fica no perfil, como a dos outros grupos.
  const pinnedItems = ordenar('fixados', pinnedNaOrdemDoPin)
  const isPinned = React.useCallback(
    (key: string) => pinnedKeys.some((k) => chaveComparavel(k) === chaveComparavel(key)),
    [pinnedKeys],
  )
  const togglePin = (key: string) => {
    void saveOwnPinnedMenu(
      isPinned(key) ? pinnedKeys.filter((k) => chaveComparavel(k) !== chaveComparavel(key)) : [...pinnedKeys, key],
    )
  }

  // ---------- Navegação: barra do topo + trilho flutuante à esquerda + gaveta no celular ----------
  // Os itens, as permissões, os fixados e a ordem de cada grupo são os mesmos de sempre (calculados acima);
  // daqui pra baixo muda só ONDE eles aparecem. Um menu flutuante aberto por vez: grupo do topo
  // ("g:<grupo>"), botão do trilho ("rail:<x>") ou perfil ("perfil:<onde>").
  const [aberto, setAberto] = React.useState<{ id: string; ancora?: DOMRect } | null>(null)
  const popRef = React.useRef<HTMLDivElement>(null)
  const fecharFlutuante = React.useCallback(() => setAberto(null), [])
  const alternar = (id: string, el?: HTMLElement | null) =>
    setAberto((atual) => (atual?.id === id ? null : { id, ancora: el?.getBoundingClientRect() }))
  useFecharMenuFlutuante(popRef, aberto !== null, fecharFlutuante)
  // Trocou de tela (inclusive pelo "Duplicar", que navega sozinho): o menu flutuante fecha.
  React.useEffect(() => { setAberto(null) }, [location.pathname])

  const aoNavegar = React.useCallback(() => {
    setAberto(null)
    closeOnMobile()
  }, [closeOnMobile])

  const alternarTema = () => {
    const next = theme === 'dark' ? 'light' : 'dark'
    setTheme(next)
    void saveOwnTheme(next)
  }

  const iniciais = iniciaisDe(profile?.name || profile?.email || '')
  const rotaAtual = (to: string) => location.pathname === to
  const comercialAtivo = location.pathname.startsWith('/comercial') || location.pathname.startsWith('/demandas')
  const subAbasNx = SUB_ABAS_CLIENTES_NX.filter((sub) => canSee(sub.to))

  /** Uma linha do menu (link). Mesma linha nos menus do topo, no trilho e na gaveta do celular: alfinete,
   * arrastar pra reordenar, contador e o "⋯" do admin vêm daqui, iguais em todo lugar. */
  const renderItem = <T extends ItemDoMenu>(
    item: T,
    opts: { grupo?: string; lista?: T[]; pinKey?: string; fixado?: boolean; comMenu?: boolean; badge?: number | null; chave?: string } = {},
  ) => {
    const Icon = item.icon
    const chave = opts.pinKey ?? chaveDoItem(item)
    const drag = opts.grupo && opts.lista ? arrastar(opts.grupo, opts.lista, item) : null
    const badge = opts.badge ?? null
    // Follow-ups acende também no endereço antigo de Comunicados, e Configurações no de Equipe: viraram abas
    // dessas telas e redirecionam pra lá.
    const ativoExtra =
      (item.to === '/followups' && location.pathname.startsWith('/comunicados')) ||
      (item.to === '/settings' && location.pathname.startsWith('/users'))
    return (
      <NavLink
        key={opts.chave ?? item.pageId ?? item.to}
        to={item.to}
        end={'end' in item ? (item.end as boolean | undefined) : undefined}
        onClick={aoNavegar}
        {...(drag?.handlers ?? {})}
        className={({ isActive }) =>
          cn(
            'group flex items-center gap-2.5 rounded-xl px-3 py-2 text-[14px] transition-colors',
            isActive || ativoExtra
              ? 'bg-accent/10 text-accent'
              : 'text-foreground/75 hover:bg-elevate/[0.05] hover:text-foreground',
            drag?.classe,
          )
        }
      >
        {({ isActive }) => (
          <>
            <Icon
              className={cn(
                'h-4 w-4 shrink-0',
                opts.fixado ? 'text-amber-500' : isActive || ativoExtra ? 'text-accent' : 'text-foreground/45 group-hover:text-foreground/70',
              )}
            />
            <span className="truncate">{item.label}</span>
            {badge !== null && (
              <span className="ml-auto inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-danger px-1.5 text-[10px] font-semibold text-white">
                {badge > 99 ? '99+' : badge}
              </span>
            )}
            <PinToggle
              pinned={opts.fixado || isPinned(chave)}
              onToggle={() => togglePin(chave)}
              className={badge === null ? 'ml-auto' : undefined}
            />
            {opts.comMenu && isAdmin && item.pageId && item.pageId !== 'dashboard' && (
              <SidebarPageMenu pageId={item.pageId} pageName={item.label} sourceKey={item.sourceKey ?? item.pageId} />
            )}
          </>
        )}
      </NavLink>
    )
  }

  const badgeDoSuporte = (item: (typeof suporteOrdenado)[number]) =>
    'badgeKey' in item && item.badgeKey === 'tasks' && myTasks > 0 ? myTasks : null

  // Os grupos do menu, na ordem de sempre. Cada um só existe se já existia no menu lateral pra essa pessoa.
  const grupos: GrupoDoMenu[] = []
  if (suporte.length > 0) {
    grupos.push({
      id: 'suporte',
      rotulo: 'Suporte',
      icone: LifeBuoy,
      ativo: suporteActive,
      itens: () =>
        suporteOrdenado.map((item) =>
          renderItem(item, { grupo: 'suporte', lista: suporteOrdenado, comMenu: true, badge: badgeDoSuporte(item) }),
        ),
    })
  }
  if (comercialItems.length > 0) {
    grupos.push({
      id: 'comercial',
      rotulo: 'Comercial',
      icone: Briefcase,
      ativo: comercialAtivo,
      // "+ Nova aba" (admin): cria uma aba vazia do Comercial.
      novaAba: isAdmin ? () => { setAberto(null); setNewPageOpen(true) } : undefined,
      itens: () => comercialOrdenado.map((item) => renderItem(item, { grupo: 'comercial', lista: comercialOrdenado })),
    })
  }
  if (visibleFinanceiroItems.length > 0) {
    grupos.push({
      id: 'financeiro',
      rotulo: 'Gestão',
      icone: Wallet,
      ativo: location.pathname.startsWith('/gestao'),
      itens: () => financeiroOrdenado.map((item) => renderItem(item, { grupo: 'financeiro', lista: financeiroOrdenado })),
    })
  }
  // NX DIGITAL — grupo próprio, com chave de acesso própria. As sub-abas não se arrastam (como antes).
  if (canSee('/clientesnxdigital')) {
    grupos.push({
      id: 'clientes-nx',
      rotulo: 'NX Digital',
      icone: Contact,
      ativo: location.pathname.startsWith('/clientesnxdigital'),
      itens: () => subAbasNx.map((sub) => renderItem(sub, { pinKey: sub.to })),
    })
  }
  // DEMO STUDIO — link direto (Visão geral, Demos e Exemplos são abas dentro da tela).
  const mostraDemoStudio = canSee('/demo-studio')
  const demoStudioAtivo = location.pathname.startsWith('/demo-studio')

  const abrirArquivoComercial = () => { setAberto(null); closeOnMobile(); setPagesArchiveOpen(true) }
  const abrirArquivoSuporte = () => { setAberto(null); closeOnMobile(); setSupportArchiveOpen(true) }

  /** Botões do admin no fim de "Arquivados": abas arquivadas do Comercial e do Suporte, pra restaurar. */
  const acoesDosArquivados = isAdmin ? (
    <>
      <button type="button" onClick={abrirArquivoComercial} className={classeDaAcao}>
        <Briefcase className="h-4 w-4 shrink-0 text-foreground/45" />
        <span>Abas do Comercial</span>
      </button>
      <button type="button" onClick={abrirArquivoSuporte} className={classeDaAcao}>
        <LifeBuoy className="h-4 w-4 shrink-0 text-foreground/45" />
        <span>Abas do Suporte</span>
      </button>
    </>
  ) : null

  const itensFixados = pinnedItems.map((item) =>
    renderItem(item, { grupo: 'fixados', lista: pinnedItems, fixado: true, chave: `pinned-${chaveDoItem(item)}` }),
  )
  const avisoSemFixados = (
    <p className="px-3 py-2 text-[13px] leading-snug text-foreground/55">
      Nada fixado ainda. Abra um grupo do menu, passe o mouse num item e clique no alfinete
      <Pin className="mx-1 inline h-3.5 w-3.5 -translate-y-px text-amber-500" />
      pra ele aparecer aqui.
    </p>
  )

  // Perfil: marca e versão (só nos menus flutuantes — a gaveta já tem a marca no alto), quem está logado,
  // tema e Sair.
  const conteudoDoPerfil = (comMarca = true) => (
    <>
      {comMarca && (
        <div className="flex items-center gap-3 px-2 pb-3 pt-1.5">
          <LogoNx tamanho={36} />
          <div className="min-w-0 leading-tight">
            <div className="text-[12px] font-semibold uppercase tracking-[0.14em] text-foreground">Grupo NX Digital</div>
            <div className="mt-0.5 text-[11px] text-foreground/50">Painel interno · v{__APP_VERSION__}</div>
          </div>
        </div>
      )}
      <div className="flex items-center gap-3 rounded-xl bg-elevate/[0.04] px-2.5 py-2">
        <Avatar iniciais={iniciais} tamanho="sm" />
        <div className="min-w-0 flex-1 leading-tight">
          <div className="truncate text-[13px] font-medium text-foreground/90">{profile?.name || profile?.email || '—'}</div>
          <div className="text-[10px] uppercase tracking-wider text-foreground/50">{profile ? ROLE_LABELS[profile.role] : '…'}</div>
        </div>
      </div>
      <div className="mt-1.5 space-y-0.5">
        <button type="button" onClick={alternarTema} className={classeDaAcao}>
          {theme === 'dark' ? <Sun className="h-4 w-4 shrink-0" /> : <Moon className="h-4 w-4 shrink-0" />}
          <span>{theme === 'dark' ? 'Tema claro' : 'Tema escuro'}</span>
        </button>
        <button type="button" onClick={onLogout} className={classeDaAcao}>
          <LogOut className="h-4 w-4 shrink-0" />
          <span>Sair</span>
        </button>
      </div>
    </>
  )

  // Fora da tela Início o menu do topo fica mais baixo (pílulas, logo e perfil menores, menos respiro), pra
  // sobrar tela pro conteúdo. Continua lá e funciona igual — só encolhe.
  const menuCompacto = location.pathname !== '/'
  const pilula = (ativo: boolean, abertoAgora = false) =>
    cn(
      'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full transition-colors',
      menuCompacto ? 'h-8 px-3.5 text-[14px]' : 'h-10 px-4 text-[15px]',
      ativo
        ? 'bg-accent text-white shadow-[0_8px_20px_-10px_rgba(79,142,247,0.9)]'
        : abertoAgora
          ? 'bg-elevate/[0.06] text-foreground'
          : 'text-foreground/75 hover:bg-elevate/[0.05] hover:text-foreground',
    )

  // O que cada botão do trilho mostra. Só aparece o que essa pessoa já via no menu lateral.
  const botoesDoTrilho: BotaoDoTrilho[] = [
    {
      id: 'rail:fixados',
      titulo: 'Fixados',
      icone: LayoutGrid,
      ativo: pinnedItems.some((i) => rotaAtual(i.to)),
      conteudo: () => (pinnedItems.length > 0 ? itensFixados : avisoSemFixados),
    },
    ...(secundariosOrdenados.length > 0
      ? [{
          id: 'rail:mais',
          titulo: 'Mais',
          icone: Settings,
          ativo: secundariosOrdenados.some((i) => rotaAtual(i.to)) || location.pathname.startsWith('/users'),
          conteudo: () => secundariosOrdenados.map((item) => renderItem(item, { grupo: 'secundarios', lista: secundariosOrdenados, comMenu: true })),
        }]
      : []),
    ...(arquivadosOrdenados.length > 0
      ? [{
          id: 'rail:arquivados',
          titulo: 'Arquivados',
          icone: Archive,
          ativo: arquivadosOrdenados.some((i) => rotaAtual(i.to)),
          conteudo: () => (
            <>
              {arquivadosOrdenados.map((item) => renderItem(item, { grupo: 'arquivados', lista: arquivadosOrdenados, comMenu: true }))}
              {acoesDosArquivados && <div className="my-1.5 h-px bg-line" />}
              {acoesDosArquivados}
            </>
          ),
        }]
      : []),
  ]
  const trilhoAberto = aberto?.id.startsWith('rail:') ? botoesDoTrilho.find((b) => b.id === aberto.id) : undefined

  return (
    <>
      {/* ---------- Barra do topo: marca à esquerda, grupos numa pílula no centro, perfil à direita ----------
          No celular vira uma linha compacta (menu ☰, marca e perfil) que fica presa no alto da tela. */}
      <header
        data-menu-topo
        data-compacto={menuCompacto || undefined}
        className={cn(
          'relative z-30 flex items-center gap-3 pb-[6px] max-lg:sticky max-lg:top-0 max-lg:border-b max-lg:border-line max-lg:bg-bg/85 max-lg:backdrop-blur-md lg:grid lg:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]',
          menuCompacto ? 'lg:pb-1.5' : 'lg:pb-4',
        )}
        style={{
          // Respiro e margens por tamanho de tela vêm de index.css ([data-menu-topo]); aqui só se soma a área segura.
          paddingTop: 'calc(env(safe-area-inset-top, 0px) + var(--menu-topo-respiro))',
          paddingLeft: 'calc(env(safe-area-inset-left, 0px) + var(--menu-topo-lado))',
          paddingRight: 'calc(env(safe-area-inset-right, 0px) + var(--menu-topo-lado))',
        }}
      >
        <button
          type="button"
          onClick={onToggle}
          aria-label="Abrir menu"
          className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-line bg-card text-foreground/75 shadow-sm transition-colors hover:text-foreground lg:hidden"
        >
          <MenuIcon className="h-5 w-5" />
        </button>

        <Link to="/" onClick={aoNavegar} className="flex min-w-0 items-center gap-2.5 justify-self-start" aria-label="Grupo NX Digital — Início">
          <LogoNx tamanho={menuCompacto ? 30 : 36} />
          <span className="truncate text-[13px] font-bold uppercase tracking-[0.16em] text-foreground max-lg:text-[12px] lg:hidden xl:inline">
            Grupo NX Digital
          </span>
          <span className="hidden shrink-0 rounded-full border border-line px-2 py-0.5 text-[10px] leading-4 text-foreground/55 xl:inline">
            v{__APP_VERSION__}
          </span>
        </Link>

        <nav aria-label="Menu principal" className="hidden min-w-0 justify-center lg:flex">
          <div className="menu-pilula flex items-center gap-0.5 rounded-full border border-line bg-card p-1 shadow-[0_10px_30px_-18px_rgba(20,35,70,0.35)]">
            <NavLink to="/" end onClick={aoNavegar} className={({ isActive }) => pilula(isActive)}>
              Início
            </NavLink>
            {grupos.map((g) => {
              const esteAberto = aberto?.id === `g:${g.id}`
              return (
                <div key={g.id} className="relative">
                  <button
                    type="button"
                    data-nav-gatilho
                    aria-expanded={esteAberto}
                    aria-haspopup="true"
                    onClick={() => alternar(`g:${g.id}`)}
                    className={pilula(g.ativo, esteAberto)}
                  >
                    {g.rotulo}
                    <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 opacity-70 transition-transform', esteAberto && 'rotate-180')} />
                  </button>
                  {esteAberto && (
                    <div
                      ref={popRef}
                      className="menu-flutuante absolute left-1/2 top-full z-40 mt-3 flex w-[300px] -translate-x-1/2 flex-col rounded-2xl border border-line bg-card p-2 shadow-xl"
                    >
                      <CabecalhoDoFlutuante
                        rotulo={g.rotulo}
                        acao={g.novaAba && (
                          <button
                            type="button"
                            onClick={g.novaAba}
                            title="Nova aba"
                            className="inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-[12px] text-foreground/60 transition-colors hover:bg-elevate/[0.06] hover:text-foreground"
                          >
                            <Plus className="h-3.5 w-3.5" />
                            Nova aba
                          </button>
                        )}
                      />
                      <div className="max-h-[min(70vh,560px)] space-y-0.5 overflow-y-auto">{g.itens()}</div>
                    </div>
                  )}
                </div>
              )
            })}
            {mostraDemoStudio && (
              <NavLink to="/demo-studio" onClick={aoNavegar} className={() => pilula(demoStudioAtivo)}>
                Demo Studio
              </NavLink>
            )}
          </div>
        </nav>

        <div className="relative ml-auto flex items-center gap-2 lg:ml-0 lg:justify-self-end">
          <button
            type="button"
            data-nav-gatilho
            aria-label="Perfil"
            aria-expanded={aberto?.id === 'perfil:topo'}
            onClick={() => alternar('perfil:topo')}
            className="rounded-full transition-transform hover:scale-[1.03]"
          >
            <Avatar iniciais={iniciais} tamanho={menuCompacto ? 'sm' : 'md'} />
          </button>
          {aberto?.id === 'perfil:topo' && (
            <div
              ref={popRef}
              className="menu-flutuante absolute right-0 top-full z-40 mt-3 w-[280px] rounded-2xl border border-line bg-card p-2 shadow-xl"
            >
              {conteudoDoPerfil()}
            </div>
          )}
        </div>
      </header>

      {/* ---------- Trilho flutuante à esquerda (desktop): fixados, mais, arquivados, perfil e tema ---------- */}
      <div className="pointer-events-none fixed inset-y-0 left-4 z-30 hidden items-center lg:flex">
        <nav
          aria-label="Atalhos"
          className="menu-trilho pointer-events-auto flex w-14 flex-col items-center gap-1.5 rounded-full border border-line bg-card py-2 shadow-[0_10px_30px_-18px_rgba(20,35,70,0.35)]"
        >
          {botoesDoTrilho.map((b, i) => (
            <React.Fragment key={b.id}>
              <BotaoRedondo
                titulo={b.titulo}
                icone={b.icone}
                ativo={b.ativo || aberto?.id === b.id}
                onClick={(el) => alternar(b.id, el)}
              />
              {i === 0 && <div className="my-0.5 h-px w-6 bg-line" aria-hidden />}
            </React.Fragment>
          ))}
          <BotaoRedondo
            titulo="Perfil"
            icone={UserCircle2}
            ativo={aberto?.id === 'perfil:trilho'}
            onClick={(el) => alternar('perfil:trilho', el)}
          />
          <BotaoRedondo
            titulo={theme === 'dark' ? 'Tema claro' : 'Tema escuro'}
            icone={theme === 'dark' ? Sun : Moon}
            ativo={false}
            semGatilho
            onClick={alternarTema}
          />
        </nav>
      </div>
      {(trilhoAberto || aberto?.id === 'perfil:trilho') && aberto?.ancora && (
        <div
          ref={popRef}
          style={posicaoAoLadoDoTrilho(aberto.ancora)}
          className="menu-flutuante fixed z-40 hidden w-[288px] flex-col rounded-2xl border border-line bg-card p-2 shadow-xl lg:flex"
        >
          {trilhoAberto ? (
            <>
              <CabecalhoDoFlutuante rotulo={trilhoAberto.titulo} />
              <div className="min-h-0 space-y-0.5 overflow-y-auto">{trilhoAberto.conteudo()}</div>
            </>
          ) : (
            conteudoDoPerfil()
          )}
        </div>
      )}

      {/* ---------- Gaveta do celular/tablet: todos os grupos empilhados, mais o que fica no trilho ---------- */}
      <aside
        aria-label="Menu"
        className={cn(
          'menu-gaveta fixed inset-y-0 left-0 z-40 flex w-[300px] max-w-[86vw] flex-col border-r border-line bg-card shadow-2xl transition-transform duration-200 ease-out lg:hidden',
          open ? 'translate-x-0' : '-translate-x-full',
        )}
        style={{
          paddingTop: 'env(safe-area-inset-top, 0px)',
          paddingLeft: 'env(safe-area-inset-left, 0px)',
          paddingBottom: 'env(safe-area-inset-bottom, 0px)',
        }}
      >
        <div className="flex items-center gap-2.5 px-4 py-4">
          <LogoNx tamanho={34} />
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-[12px] font-bold uppercase tracking-[0.14em] text-foreground">Grupo NX Digital</div>
            <div className="text-[10px] text-foreground/45"><span className="uppercase tracking-wider">Painel interno</span> · v{__APP_VERSION__}</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar menu"
            className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-foreground/55 transition-colors hover:bg-elevate/[0.06] hover:text-foreground"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <nav className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-3 pb-4">
          <NavLink
            to="/"
            end
            onClick={aoNavegar}
            className={({ isActive }) =>
              cn(
                'group mb-1 flex items-center gap-2.5 rounded-xl px-3 py-2 text-[14px] transition-colors',
                isActive ? 'bg-accent/10 text-accent' : 'text-foreground/75 hover:bg-elevate/[0.05] hover:text-foreground',
              )
            }
          >
            <Home className="h-4 w-4 shrink-0" />
            <span>Início</span>
          </NavLink>
          {pinnedItems.length > 0 && (
            <SecaoDaGaveta chave="fixados" rotulo="Fixados" icone={Pin}>
              {itensFixados}
            </SecaoDaGaveta>
          )}
          {grupos.map((g) => (
            <SecaoDaGaveta
              key={g.id}
              chave={g.id}
              rotulo={g.rotulo}
              icone={g.icone}
              ativo={g.ativo}
              acao={g.novaAba && (
                <span
                  role="button"
                  tabIndex={0}
                  onClick={(e) => { e.stopPropagation(); g.novaAba?.() }}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); g.novaAba?.() } }}
                  title="Nova aba"
                  className="grid h-6 w-6 shrink-0 place-items-center rounded-full text-foreground/45 hover:bg-elevate/[0.06] hover:text-foreground/80"
                >
                  <Plus className="h-3.5 w-3.5" />
                </span>
              )}
            >
              {g.itens()}
            </SecaoDaGaveta>
          ))}
          {mostraDemoStudio && (
            <NavLink
              to="/demo-studio"
              onClick={aoNavegar}
              className={cn(
                'group flex items-center gap-2.5 rounded-xl px-3 py-2 text-[14px] transition-colors',
                demoStudioAtivo ? 'bg-accent/10 text-accent' : 'text-foreground/75 hover:bg-elevate/[0.05] hover:text-foreground',
              )}
            >
              <Presentation className="h-4 w-4 shrink-0" />
              <span className="truncate">Demo Studio</span>
            </NavLink>
          )}
          {secundariosOrdenados.length > 0 && (
            <SecaoDaGaveta chave="mais" rotulo="Mais" icone={Settings}>
              {secundariosOrdenados.map((item) => renderItem(item, { grupo: 'secundarios', lista: secundariosOrdenados, comMenu: true }))}
            </SecaoDaGaveta>
          )}
          {arquivadosOrdenados.length > 0 && (
            <SecaoDaGaveta chave="arquivados" rotulo="Arquivados" icone={Archive} padrao={false}>
              {arquivadosOrdenados.map((item) => renderItem(item, { grupo: 'arquivados', lista: arquivadosOrdenados, comMenu: true }))}
              {acoesDosArquivados}
            </SecaoDaGaveta>
          )}
        </nav>

        <div className="border-t border-line p-3">{conteudoDoPerfil(false)}</div>
      </aside>

      <NewComercialPageModal
        open={newPageOpen}
        onClose={() => setNewPageOpen(false)}
        onCreated={(id) => { navigate(`/comercial/${id}`); closeOnMobile() }}
      />
      <ArchivedComercialPagesModal open={pagesArchiveOpen} onClose={() => setPagesArchiveOpen(false)} section="comercial" />
      <ArchivedSupportPagesModal open={supportArchiveOpen} onClose={() => setSupportArchiveOpen(false)} />
    </>
  )
}

/** Um item de qualquer grupo do menu. */
type ItemDoMenu = {
  to: string
  label: string
  icon: React.ComponentType<{ className?: string }>
  pageId?: string
  sourceKey?: string
}

type GrupoDoMenu = {
  id: string
  rotulo: string
  icone: React.ComponentType<{ className?: string }>
  ativo: boolean
  /** Só no Comercial, pra admin: abre "Nova aba do Comercial". */
  novaAba?: () => void
  itens: () => React.ReactNode
}

type BotaoDoTrilho = {
  id: string
  titulo: string
  icone: React.ComponentType<{ className?: string }>
  ativo: boolean
  conteudo: () => React.ReactNode
}

const classeDaAcao =
  'flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left text-[14px] text-foreground/75 transition-colors hover:bg-elevate/[0.05] hover:text-foreground'

/** "MB" de "Mateus Bitencourt"; uma letra só quando há um nome só. */
function iniciaisDe(nome: string): string {
  const partes = nome.replace(/@.*/, '').trim().split(/\s+/).filter(Boolean)
  if (partes.length === 0) return '?'
  const primeira = partes[0][0] ?? ''
  const ultima = partes.length > 1 ? partes[partes.length - 1][0] ?? '' : ''
  return (primeira + ultima).toUpperCase()
}

function Avatar({ iniciais, tamanho = 'md' }: { iniciais: string; tamanho?: 'sm' | 'md' }) {
  return (
    <span
      className={cn(
        'grid shrink-0 select-none place-items-center rounded-full bg-accent font-semibold text-white shadow-[0_8px_18px_-10px_rgba(79,142,247,0.9)]',
        tamanho === 'sm' ? 'h-8 w-8 text-[12px]' : 'h-10 w-10 text-[13px]',
      )}
    >
      {iniciais}
    </span>
  )
}

/** Título pequeno em caixa alta no alto de um menu flutuante ("SUPORTE", "FIXADOS"…). */
function CabecalhoDoFlutuante({ rotulo, acao }: { rotulo: string; acao?: React.ReactNode }) {
  return (
    <div className="flex min-h-8 shrink-0 items-center justify-between gap-2 px-3 pb-1.5 pt-1">
      <span className="text-[11px] font-semibold uppercase tracking-[0.14em] text-foreground/45">{rotulo}</span>
      {acao}
    </div>
  )
}

/** Botão redondo do trilho. Ativo = círculo azul com ícone branco. */
function BotaoRedondo({
  titulo,
  icone: Icone,
  ativo,
  onClick,
  semGatilho,
}: {
  titulo: string
  icone: React.ComponentType<{ className?: string }>
  ativo: boolean
  onClick: (el: HTMLButtonElement) => void
  /** Botão que não abre menu (tema): não precisa da marca de gatilho. */
  semGatilho?: boolean
}) {
  return (
    <button
      type="button"
      title={titulo}
      aria-label={titulo}
      data-nav-gatilho={semGatilho ? undefined : true}
      onClick={(e) => onClick(e.currentTarget)}
      className={cn(
        'grid h-11 w-11 place-items-center rounded-full transition-colors',
        ativo
          ? 'bg-accent text-white shadow-[0_8px_18px_-10px_rgba(79,142,247,0.9)]'
          : 'text-foreground/60 hover:bg-elevate/[0.06] hover:text-foreground',
      )}
    >
      <Icone className="h-[19px] w-[19px]" />
    </button>
  )
}

/** Seção da gaveta do celular: título que abre/fecha (lembrado na aba do navegador, ver useGrupoAberto). */
function SecaoDaGaveta({
  chave,
  rotulo,
  icone: Icone,
  ativo,
  acao,
  padrao = true,
  children,
}: {
  chave: string
  rotulo: string
  icone: React.ComponentType<{ className?: string }>
  ativo?: boolean
  acao?: React.ReactNode
  padrao?: boolean
  children: React.ReactNode
}) {
  const [aberto, setAberto] = useGrupoAberto(`gaveta-${chave}`, padrao)
  return (
    <div className="mt-2">
      <button
        type="button"
        onClick={() => setAberto((o) => !o)}
        className={cn(
          'flex w-full items-center gap-2 rounded-xl px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] transition-colors hover:bg-elevate/[0.04]',
          ativo ? 'text-accent' : 'text-foreground/45',
        )}
      >
        <Icone className="h-3.5 w-3.5 shrink-0" />
        <span className="truncate">{rotulo}</span>
        <span className="ml-auto flex items-center gap-1">
          {acao}
          <ChevronDown className={cn('h-3.5 w-3.5 shrink-0 transition-transform', aberto ? '' : '-rotate-90')} />
        </span>
      </button>
      {aberto && <div className="mt-0.5 space-y-0.5">{children}</div>}
    </div>
  )
}

/** Onde abre o menu de um botão do trilho: ao lado dele, sem passar da borda de cima nem da de baixo. */
function posicaoAoLadoDoTrilho(ancora: DOMRect): React.CSSProperties {
  const margem = 12
  const altura = window.innerHeight
  const left = ancora.right + 14
  if (ancora.top < altura / 2) {
    const top = Math.max(margem, ancora.top - 8)
    return { left, top, maxHeight: altura - top - margem }
  }
  const bottom = Math.max(margem, altura - ancora.bottom - 8)
  return { left, bottom, maxHeight: altura - bottom - margem }
}

/**
 * Fecha o menu flutuante aberto ao clicar fora dele ou apertar Esc — com três exceções, pra não
 * desmontar no meio do caminho o que foi aberto DE DENTRO dele:
 *  - clique num botão que abre menu (data-nav-gatilho): ele mesmo alterna, senão fecharia e reabriria;
 *  - clique no "⋯" de uma aba, que abre por portal fora do menu (data-menu-portal);
 *  - qualquer janela aberta (Duplicar, Renomear, Editar visão…): ela vive dentro do item do menu, e
 *    fechar o menu agora fecharia a janela junto. O Esc, nesse caso, é só da janela.
 */
function useFecharMenuFlutuante(ref: React.RefObject<HTMLElement>, open: boolean, onClose: () => void) {
  React.useEffect(() => {
    if (!open) return
    const temJanelaAberta = () => document.querySelector('[aria-modal="true"]') !== null
    const onMouseDown = (e: MouseEvent) => {
      const alvo = e.target
      if (!(alvo instanceof Element)) return
      if (ref.current?.contains(alvo)) return
      if (alvo.closest('[data-nav-gatilho], [data-menu-portal]')) return
      if (temJanelaAberta()) return
      onClose()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !temJanelaAberta()) onClose()
    }
    document.addEventListener('mousedown', onMouseDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onMouseDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [ref, open, onClose])
}

/** "..." de um item do menu Suporte — admin only. "Duplicar" cria uma segunda entrada no menu
 * com nome próprio, mas que abre a MESMA tela do original (essas telas não são um container
 * genérico como o Comercial, então uma cópia não tem dados independentes — é um atalho nomeado
 * pra mesma rota, útil pra organizar/rotular sem duplicar nada por trás). */
function SidebarPageMenu({
  pageId,
  pageName,
  sourceKey,
}: {
  pageId: string
  pageName: string
  /** Tela de origem — define quais filtros o modal de duplicar oferece. */
  sourceKey: string
}) {
  const [open, setOpen] = React.useState(false)
  const [coords, setCoords] = React.useState<{ top: number; left: number } | null>(null)
  const [duplicateOpen, setDuplicateOpen] = React.useState(false)
  const [editViewOpen, setEditViewOpen] = React.useState(false)
  const [renameOpen, setRenameOpen] = React.useState(false)
  // Só cópia tem visão própria pra editar — o item de origem define o padrão da tela.
  const pages = useSupportPages()
  const page = pages.find((p) => p.id === pageId)
  const isCopy = page ? isSupportCopy(page) : false
  const btnRef = React.useRef<HTMLButtonElement>(null)
  const popRef = React.useRef<HTMLDivElement>(null)
  useOutsideClose(popRef, open, () => setOpen(false))

  const openMenu = (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    const rect = btnRef.current?.getBoundingClientRect()
    if (rect) setCoords({ top: rect.bottom + 4, left: Math.min(rect.left, window.innerWidth - 180) })
    setOpen((o) => !o)
  }

  const excluir = async (e: React.MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (!window.confirm(`Arquivar "${pageName}"? Some do menu, mas fica salva pra restaurar depois.`)) return
    setOpen(false)
    try {
      await supportPagesService.archive(pageId)
      toast.success(`"${pageName}" arquivada.`)
    } catch (err) {
      toast.error('Falha ao arquivar: ' + (err as Error).message)
    }
  }

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={openMenu}
        title="Mais opções"
        className="ml-auto shrink-0 rounded p-1 text-foreground/40 opacity-0 transition-opacity hover:bg-elevate/[0.08] hover:text-foreground/80 group-hover:opacity-100"
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>
      {open && coords && createPortal(
        <div
          ref={popRef}
          data-menu-portal
          style={{ position: 'fixed', top: coords.top, left: coords.left }}
          className="z-50 w-44 rounded-lg border border-line bg-card p-1 shadow-xl"
        >
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); setDuplicateOpen(true) }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground/80 hover:bg-elevate/[0.06]"
          >
            <Copy className="h-3.5 w-3.5" />
            Duplicar
          </button>
          <button
            type="button"
            onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); setRenameOpen(true) }}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground/80 hover:bg-elevate/[0.06]"
          >
            <Pencil className="h-3.5 w-3.5" />
            Renomear
          </button>
          {isCopy && supportViewFields(sourceKey).length > 0 && (
            <button
              type="button"
              onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(false); setEditViewOpen(true) }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-foreground/80 hover:bg-elevate/[0.06]"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              Editar visão
            </button>
          )}
          <button
            type="button"
            onClick={excluir}
            className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-danger hover:bg-danger/10"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Excluir aba
          </button>
        </div>,
        document.body,
      )}
      {/* Este menu vive DENTRO do <NavLink> do item, e os modais abrem por portal. Portal tira o
          DOM de dentro do link, mas o evento do React continua subindo pela árvore de componentes
          — sem parar aqui, cada clique no modal chegava ao NavLink e virava navegação, o que
          travava os radios de "O que duplicar" na primeira opção. Segurar na borda cobre tudo que
          está dentro dos modais de uma vez (radios, checkboxes, selects, inputs e botões). */}
      <span onClick={(e) => e.stopPropagation()}>
        <DuplicateSupportPageModal
          open={duplicateOpen}
          onClose={() => setDuplicateOpen(false)}
          sourceId={pageId}
          sourceName={pageName}
          sourceKey={sourceKey}
          initialConfig={page?.viewConfig ?? {}}
        />
        <RenameSupportPageModal
          open={renameOpen}
          onClose={() => setRenameOpen(false)}
          pageId={pageId}
          currentName={pageName}
        />
        {isCopy && page && (
          <EditSupportViewModal
            open={editViewOpen}
            onClose={() => setEditViewOpen(false)}
            pageId={page.id}
            pageName={page.name}
            sourceKey={page.sourceKey}
            current={page.viewConfig}
          />
        )}
      </span>
    </>
  )
}

/**
 * Estado dos campos de visão (o que a cópia mostra) — compartilhado por "Duplicar" e "Editar
 * visão". Só o que estiver marcado vira view_config; o resto a tela resolve com o padrão dela.
 */
function useViewFieldsState(sourceKey: string, initial: Record<string, string>, open: boolean) {
  const fields = React.useMemo(() => supportViewFields(sourceKey), [sourceKey])
  const [enabled, setEnabled] = React.useState<Set<string>>(new Set())
  const [values, setValues] = React.useState<Record<string, string>>({})

  // Reabrir recomeça do que está salvo — sem isso o modal guardaria a edição abandonada.
  React.useEffect(() => {
    if (!open) return
    setEnabled(new Set(fields.filter((f) => initial[f.key] !== undefined).map((f) => f.key)))
    setValues(Object.fromEntries(fields.map((f) => [f.key, initial[f.key] ?? f.default])))
    // `initial` vem de objeto novo a cada render do pai; a dependência real é abrir/fechar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, fields])

  const toggle = (key: string) => {
    setEnabled((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  const build = (): Record<string, string> => {
    const config: Record<string, string> = {}
    for (const field of fields) {
      if (!enabled.has(field.key)) continue
      const value = values[field.key] ?? ''
      if (value.trim() !== '') config[field.key] = value.trim()
    }
    return config
  }

  return { fields, enabled, setEnabled, values, setValues, toggle, build }
}

/** Lista de filtros marcáveis de uma tela — o "o que você quer duplicar daquilo". */
function ViewFieldsEditor({
  fields,
  enabled,
  setEnabled,
  values,
  setValues,
  toggle,
  emptyHint,
}: {
  fields: SupportViewField[]
  enabled: Set<string>
  setEnabled: (next: Set<string>) => void
  values: Record<string, string>
  setValues: React.Dispatch<React.SetStateAction<Record<string, string>>>
  toggle: (key: string) => void
  emptyHint: string
}) {
  if (fields.length === 0) return null
  return (
    <div className="mt-4">
      <div className="mb-2 flex items-center justify-between">
        <label className="text-xs font-medium text-foreground/70">O que essa aba deve mostrar</label>
        <button
          type="button"
          onClick={() => setEnabled(enabled.size === fields.length ? new Set() : new Set(fields.map((f) => f.key)))}
          className="text-[11px] text-accent hover:underline"
        >
          {enabled.size === fields.length ? 'Desmarcar todos' : 'Marcar todos'}
        </button>
      </div>
      <div className="max-h-64 space-y-2 overflow-y-auto rounded-lg border border-line p-2">
        {fields.map((field) => {
          const on = enabled.has(field.key)
          return (
            <div key={field.key} className="rounded-md px-1 py-1">
              <label className="flex items-center gap-2 text-xs text-foreground/80">
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => toggle(field.key)}
                  className="h-3.5 w-3.5 accent-accent"
                />
                {field.label}
              </label>
              {on && (
                <div className="mt-1.5 pl-5">
                  {field.type === 'select' ? (
                    <select
                      value={values[field.key] ?? field.default}
                      onChange={(e) => setValues((v) => ({ ...v, [field.key]: e.target.value }))}
                      className="h-8 w-full rounded-lg border border-line bg-elevate/[0.04] px-2 text-xs text-foreground/80 outline-none focus:border-accent/40"
                    >
                      {field.options?.map((o) => (
                        <option key={o.value} value={o.value}>{o.label}</option>
                      ))}
                    </select>
                  ) : (
                    <input
                      type="text"
                      value={values[field.key] ?? ''}
                      placeholder={field.placeholder}
                      onChange={(e) => setValues((v) => ({ ...v, [field.key]: e.target.value }))}
                      className="h-8 w-full rounded-lg border border-line bg-elevate/[0.04] px-2 text-xs text-foreground/80 outline-none focus:border-accent/40"
                    />
                  )}
                  {field.hint && <p className="mt-1 text-[11px] text-foreground/45">{field.hint}</p>}
                </div>
              )}
            </div>
          )
        })}
      </div>
      <p className="mt-2 text-[11px] text-foreground/45">{emptyHint}</p>
    </div>
  )
}

const DUPLICATE_MODES: { value: SupportDuplicateMode; label: string; hint: string }[] = [
  {
    value: 'full',
    label: 'Com tudo',
    hint: 'Os quadros e os clientes de hoje, já distribuídos. Os clientes são os mesmos — mover ou editar aqui não duplica ninguém no sistema.',
  },
  {
    value: 'structure',
    label: 'Só os quadros',
    hint: 'As mesmas colunas, sem nenhum cliente. Você adiciona quem quiser depois.',
  },
  {
    value: 'view',
    label: 'Só um recorte',
    hint: 'Sem quadros próprios: abre a tela original filtrada do jeito que você escolher abaixo.',
  },
]

/**
 * "Duplicar" um item do Suporte — admin only.
 *
 * Pergunta o nome E o que a cópia deve mostrar: cada tela expõe seus próprios filtros/modo de
 * exibição em SUPPORT_VIEW_FIELDS, e só o que for marcado é salvo na visão da cópia. É isso que
 * faz "Pipeline (entregas do Arthur)" ser uma tela diferente de "Pipeline", e não um atalho
 * repetido. Ao terminar, navega pra cópia — antes ela era criada e você continuava onde estava,
 * que é o que dava a impressão de que "duplicar não abriu".
 */
function DuplicateSupportPageModal({
  open,
  onClose,
  sourceId,
  sourceName,
  sourceKey,
  initialConfig,
}: {
  open: boolean
  onClose: () => void
  sourceId: string
  sourceName: string
  sourceKey: string
  /** Duplicar uma cópia parte dos filtros dela; a partir do item de origem, começa do padrão. */
  initialConfig: Record<string, string>
}) {
  const navigate = useNavigate()
  const [name, setName] = React.useState('')
  const [mode, setMode] = React.useState<SupportDuplicateMode>('view')
  const [saving, setSaving] = React.useState(false)
  const view = useViewFieldsState(sourceKey, initialConfig, open)
  // Só o Pipeline sabe se desenhar a partir das etapas da cópia, saindo igual à tela original.
  // Nas outras, oferecer "com tudo" entregaria um layout diferente do que a pessoa duplicou —
  // então nem mostramos a escolha (o back também cai pra 'view' se vier forçado).
  const stageable = sourceKey === 'pipeline'

  React.useEffect(() => {
    if (!open) return
    setName(`${sourceName} (cópia)`)
    setMode(stageable ? 'full' : 'view')
  }, [open, sourceName, stageable])

  const submit = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setSaving(true)
    try {
      const page = await supportPagesService.duplicate(
        sourceId,
        trimmed,
        mode,
        mode === 'view' ? view.build() : undefined,
      )
      const summary = mode === 'view' ? describeSupportView(page.sourceKey, page.viewConfig) : ''
      toast.success(
        mode === 'full'
          ? `"${page.name}" criada com os quadros e os clientes de hoje.`
          : mode === 'structure'
            ? `"${page.name}" criada só com os quadros, sem clientes.`
            : summary
              ? `"${page.name}" criada — ${summary}.`
              : `"${page.name}" criada.`,
      )
      onClose()
      navigate(`/visao/${page.id}`)
    } catch (err) {
      toast.error('Falha ao duplicar: ' + (err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Duplicar aba"
      description={
        view.fields.length > 0
          ? `A cópia abre a mesma tela de "${sourceName}", com os filtros que você marcar aqui. Os dados são os mesmos — o que muda é o recorte.`
          : `A cópia abre a mesma tela de "${sourceName}". Essa tela não tem filtros para pré-configurar, então a cópia só ganha um nome próprio no menu.`
      }
      size="sm"
    >
      <Input
        label="Nome da cópia"
        value={name}
        onChange={(e) => setName(e.target.value)}
        autoFocus
        onKeyDown={(e) => { if (e.key === 'Enter' && !stageable && view.fields.length === 0) void submit() }}
      />

      {stageable && (
        <div className="mt-4">
          <label className="mb-2 block text-xs font-medium text-foreground/70">O que duplicar</label>
          <div className="space-y-1.5">
            {DUPLICATE_MODES.map((opt) => (
              <label
                key={opt.value}
                className={cn(
                  'flex cursor-pointer gap-2.5 rounded-lg border p-2.5 transition-colors',
                  mode === opt.value
                    ? 'border-accent/50 bg-accent/[0.06]'
                    : 'border-line hover:bg-elevate/[0.03]',
                )}
              >
                <input
                  type="radio"
                  name="duplicate-mode"
                  checked={mode === opt.value}
                  onChange={() => setMode(opt.value)}
                  className="mt-0.5 h-3.5 w-3.5 shrink-0 accent-accent"
                />
                <span>
                  <span className="block text-xs font-medium text-foreground/85">{opt.label}</span>
                  <span className="mt-0.5 block text-[11px] leading-snug text-foreground/50">{opt.hint}</span>
                </span>
              </label>
            ))}
          </div>
        </div>
      )}

      {mode === 'view' && <ViewFieldsEditor
        fields={view.fields}
        enabled={view.enabled}
        setEnabled={view.setEnabled}
        values={view.values}
        setValues={view.setValues}
        toggle={view.toggle}
        emptyHint={`Nada marcado = a cópia abre igual a "${sourceName}".`}
      />}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={saving}>Cancelar</Button>
        <Button onClick={submit} disabled={!name.trim()} loading={saving}>Duplicar</Button>
      </div>
    </Modal>
  )
}

/** Renomear um item do menu Suporte — admin only. Vale pro item de origem e pra cópia; o id (que
 * é a URL da cópia) nunca muda junto, senão links já compartilhados parariam de funcionar. */
function RenameSupportPageModal({
  open,
  onClose,
  pageId,
  currentName,
}: {
  open: boolean
  onClose: () => void
  pageId: string
  currentName: string
}) {
  const [name, setName] = React.useState('')
  const [saving, setSaving] = React.useState(false)

  React.useEffect(() => { if (open) setName(currentName) }, [open, currentName])

  const submit = async () => {
    const trimmed = name.trim()
    if (!trimmed || trimmed === currentName) { onClose(); return }
    setSaving(true)
    try {
      const page = await supportPagesService.rename(pageId, trimmed)
      toast.success(`Agora chama "${page.name}".`)
      onClose()
    } catch (err) {
      toast.error('Falha ao renomear: ' + (err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Renomear" size="sm">
      <Input
        label="Nome"
        value={name}
        onChange={(e) => setName(e.target.value)}
        autoFocus
        onKeyDown={(e) => { if (e.key === 'Enter') void submit() }}
      />
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={saving}>Cancelar</Button>
        <Button onClick={submit} disabled={!name.trim()} loading={saving}>Salvar</Button>
      </div>
    </Modal>
  )
}

/** "Editar visão" de uma cópia — admin only. Sem isso, corrigir um filtro exigiria apagar a cópia
 * e refazer. Não aparece no item de origem: mexer nele mudaria o padrão da tela pra todo mundo. */
function EditSupportViewModal({
  open,
  onClose,
  pageId,
  pageName,
  sourceKey,
  current,
}: {
  open: boolean
  onClose: () => void
  pageId: string
  pageName: string
  sourceKey: string
  current: Record<string, string>
}) {
  const [saving, setSaving] = React.useState(false)
  const view = useViewFieldsState(sourceKey, current, open)

  const submit = async () => {
    setSaving(true)
    try {
      const page = await supportPagesService.saveView(pageId, view.build())
      const summary = describeSupportView(page.sourceKey, page.viewConfig)
      toast.success(summary ? `"${page.name}" — ${summary}.` : `"${page.name}" voltou ao padrão da tela.`)
      onClose()
    } catch (err) {
      toast.error('Falha ao salvar: ' + (err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Editar visão"
      description={`Define o recorte que "${pageName}" mostra ao abrir. Os dados são os mesmos da tela original.`}
      size="sm"
    >
      {view.fields.length === 0 ? (
        <p className="text-xs text-foreground/55">Essa tela não tem filtros para pré-configurar.</p>
      ) : (
        <ViewFieldsEditor
          fields={view.fields}
          enabled={view.enabled}
          setEnabled={view.setEnabled}
          values={view.values}
          setValues={view.setValues}
          toggle={view.toggle}
          emptyHint="Nada marcado = abre igual à tela original."
        />
      )}
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={saving}>Cancelar</Button>
        <Button onClick={submit} loading={saving} disabled={view.fields.length === 0}>Salvar</Button>
      </div>
    </Modal>
  )
}

/** Itens do Suporte arquivados — admin only. Restaurar devolve pro menu na hora; a tela e os
 * dados dela nunca deixaram de existir, só ficaram escondidos. */
function ArchivedSupportPagesModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [loading, setLoading] = React.useState(false)
  const [pages, setPages] = React.useState<SupportPage[]>([])
  const [restoringId, setRestoringId] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open) return
    setLoading(true)
    supportPagesService.getArchived()
      .then(setPages)
      .catch((err) => toast.error('Falha ao carregar abas arquivadas: ' + (err as Error).message))
      .finally(() => setLoading(false))
  }, [open])

  const restore = async (page: SupportPage) => {
    setRestoringId(page.id)
    try {
      await supportPagesService.restore(page.id)
      setPages((prev) => prev.filter((p) => p.id !== page.id))
      toast.success(`"${page.name}" restaurada.`)
    } catch (err) {
      toast.error('Falha ao restaurar: ' + (err as Error).message)
    } finally {
      setRestoringId(null)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Abas do Suporte arquivadas" description="A tela e os dados continuam salvos — restaure se precisar." size="sm">
      {loading ? (
        <p className="py-6 text-center text-xs text-foreground/40">Carregando…</p>
      ) : pages.length === 0 ? (
        <p className="py-6 text-center text-xs text-foreground/40">Nenhuma aba arquivada.</p>
      ) : (
        <ul className="space-y-1.5">
          {pages.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-elevate/[0.02] px-3 py-2">
              <span className="truncate text-sm text-foreground/85">{p.name}</span>
              <Button size="sm" variant="secondary" onClick={() => restore(p)} loading={restoringId === p.id} leftIcon={<RotateCcw className="h-3.5 w-3.5" />}>
                Restaurar
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}

/** Nova aba do Comercial OU de Demandas (section) — admin only, cria vazia (sem quadro nenhum,
 * dá pra montar/duplicar pra dentro dela depois). */
function NewComercialPageModal({
  open,
  onClose,
  onCreated,
  section = 'comercial',
}: {
  open: boolean
  onClose: () => void
  onCreated: (id: string) => void
  section?: LeadPageSection
}) {
  const [name, setName] = React.useState('')
  const [saving, setSaving] = React.useState(false)

  React.useEffect(() => { if (open) setName('') }, [open])

  const submit = async () => {
    const trimmed = name.trim()
    if (!trimmed) return
    setSaving(true)
    try {
      const page = await leadPagesService.create(trimmed, section)
      toast.success(`Aba "${page.name}" criada.`)
      onClose()
      onCreated(page.id)
    } catch (err) {
      toast.error('Falha ao criar aba: ' + (err as Error).message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title={section === 'demandas' ? 'Nova aba de Demandas' : 'Nova aba do Comercial'} size="sm">
      <Input
        label="Nome da aba"
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder={section === 'demandas' ? 'Ex.: Nome do cliente' : 'Ex.: CRM NX Time 2'}
        autoFocus
        onKeyDown={(e) => { if (e.key === 'Enter') void submit() }}
      />
      <div className="mt-5 flex justify-end gap-2">
        <Button variant="ghost" onClick={onClose} disabled={saving}>Cancelar</Button>
        <Button onClick={submit} disabled={!name.trim()} loading={saving}>Criar aba</Button>
      </div>
    </Modal>
  )
}

/** Abas arquivadas do Comercial OU de Demandas (section) — admin only. Restaurar devolve pro
 * menu na hora; quadros e leads da aba nunca foram apagados, só ficaram escondidos. */
function ArchivedComercialPagesModal({
  open,
  onClose,
  section = 'comercial',
}: {
  open: boolean
  onClose: () => void
  section?: LeadPageSection
}) {
  const [loading, setLoading] = React.useState(false)
  const [pages, setPages] = React.useState<LeadPage[]>([])
  const [restoringId, setRestoringId] = React.useState<string | null>(null)

  React.useEffect(() => {
    if (!open) return
    setLoading(true)
    leadPagesService.getArchived()
      // Sem o grupo Demandas no menu, as abas arquivadas de lá (fora as do Pipeline do suporte) aparecem junto com as do Comercial.
      .then((all) => setPages(all.filter((p) => p.section === section || (section === 'comercial' && p.section === 'demandas' && !p.noPipeline))))
      .catch((err) => toast.error('Falha ao carregar abas arquivadas: ' + (err as Error).message))
      .finally(() => setLoading(false))
  }, [open, section])

  const restore = async (page: LeadPage) => {
    setRestoringId(page.id)
    try {
      await leadPagesService.restore(page.id)
      setPages((prev) => prev.filter((p) => p.id !== page.id))
      toast.success(`"${page.name}" restaurada.`)
    } catch (err) {
      toast.error('Falha ao restaurar: ' + (err as Error).message)
    } finally {
      setRestoringId(null)
    }
  }

  return (
    <Modal open={open} onClose={onClose} title="Abas arquivadas" description="Os quadros e leads continuam salvos — restaure se precisar." size="sm">
      {loading ? (
        <p className="py-6 text-center text-xs text-foreground/40">Carregando…</p>
      ) : pages.length === 0 ? (
        <p className="py-6 text-center text-xs text-foreground/40">Nenhuma aba arquivada.</p>
      ) : (
        <ul className="space-y-1.5">
          {pages.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-2 rounded-lg border border-line bg-elevate/[0.02] px-3 py-2">
              <span className="truncate text-sm text-foreground/85">{p.name}</span>
              <Button size="sm" variant="secondary" onClick={() => restore(p)} loading={restoringId === p.id} leftIcon={<RotateCcw className="h-3.5 w-3.5" />}>
                Restaurar
              </Button>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  )
}
