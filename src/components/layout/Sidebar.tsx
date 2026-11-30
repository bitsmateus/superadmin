import { NavLink, useLocation, useNavigate } from 'react-router-dom'
import * as React from 'react'
import { toast } from 'sonner'
import { createPortal } from 'react-dom'
import {
  Archive,
  Bell,
  Briefcase,
  Building2,
  CalendarDays,
  ChevronDown,
  Columns3,
  Contact,
  Copy,
  FileSearch,
  Home,
  Megaphone,
  FileText,
  BarChart3,
  LayoutDashboard,
  Lightbulb,
  LifeBuoy,
  ListTodo,
  ListChecks,
  LogOut,
  MessageCircle,
  MessageSquare,
  Moon,
  MoreHorizontal,
  Pencil,
  Pin,
  SlidersHorizontal,
  PanelLeftClose,
  Plus,
  Radio,
  Headset,
  Newspaper,
  RotateCcw,
  Settings,
  ShieldCheck,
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
  Zap,
  Presentation,
  MousePointerClick,
  LayoutTemplate,
  UserCheck,
  Link2,
  Clock,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { abaDeFora } from '@/lib/abasJuntas'
import logoNx from '@/assets/logo-nx.jpg'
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
import { ServerSwitcher } from './ServerSwitcher'
import { SinoDeNotificacoes } from '@/components/notificacoes/SinoDeNotificacoes'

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
  { to: '/canais', label: 'Canais', icon: Radio },
  { to: '/tenants', label: 'Tenants', icon: Building2 },
  { to: '/comunicados', label: 'Comunicados', icon: Newspaper },
]

const SUPORTE_ROUTES = ['/dashboard-suporte', '/tarefas', '/pipeline', '/clients', '/followups', '/agenda', '/atendimento', '/canais', '/tenants', '/comunicados', '/nps', '/risco-churn', '/relatorios']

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
 * Abre/fecha um grupo do menu. A escolha vale enquanto a ABA do navegador está aberta (sessionStorage):
 * ao fechar a aba e voltar, todos os grupos aparecem FECHADOS, pra escolher a aba certa com um clique.
 * Recarregar a página na mesma aba mantém como estava.
 */
function useGrupoAberto(chave: string): [boolean, React.Dispatch<React.SetStateAction<boolean>>] {
  const nomeNoArmazenamento = `menu:${chave}:aberto`
  const [aberto, setAberto] = React.useState(() => {
    try {
      return window.sessionStorage.getItem(nomeNoArmazenamento) === '1'
    } catch {
      // Armazenamento bloqueado: fechado é o padrão, e nada quebra por causa disso.
      return false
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

/** As sub-abas do Demo Studio (demos interativas por link — docs/demo-studio/). */
const SUB_ABAS_DEMO_STUDIO = [
  { to: '/demo-studio', label: 'Visão geral', icon: BarChart3, end: true },
  { to: '/demo-studio/demos', label: 'Demos', icon: MousePointerClick, end: false },
  { to: '/demo-studio/exemplos', label: 'Exemplos', icon: LayoutTemplate, end: false },
  { to: '/demo-studio/leads', label: 'Leads', icon: UserCheck, end: false },
  { to: '/demo-studio/links', label: 'Links', icon: Link2, end: false },
  { to: '/demo-studio/configuracoes', label: 'Configurações', icon: Settings, end: false },
]

/** Chave estável de um item do menu pra guardar a ordem: a rota, ou o id quando é uma cópia
 * ("Duplicar"), que tem rota própria. */
function chaveDoItem(item: { to: string; pageId?: string }): string {
  return item.pageId ?? item.to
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
        // No celular não existe "passar o mouse": o alfinete fica sempre visível (só mais apagado), senão
        // não dá pra fixar nem desafixar nada pelo telefone.
        'toque-44 shrink-0 rounded p-1 transition-opacity hover:bg-elevate/[0.08]',
        pinned ? 'text-amber-500 opacity-100' : 'text-foreground/30 opacity-60 group-hover:opacity-100 lg:opacity-0',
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
      if (to === '/comunicados') return menuAllowed.has('comunicados')
      if (to === '/atendimento') return menuAllowed.has('monitor_atendimento')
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
      const list = map.get(p.sourceKey) ?? []
      list.push(p)
      map.set(p.sourceKey, list)
    }
    return map
  }, [supportPages])

  const { ordenar, arrastar } = useMenuArrastavel()

  const [archivedOpen, setArchivedOpen] = React.useState(false)
  const [supportArchiveOpen, setSupportArchiveOpen] = React.useState(false)
  // Os grupos nascem FECHADOS e lembram o que a pessoa deixou aberto. Antes eles abriam sozinhos
  // quando a URL era daquela seção — na prática o menu abria cheio no Dashboard, com dez itens de
  // Suporte na frente, e era preciso fechar toda vez. Quem quiser ver o grupo clica nele, e ele
  // fica assim até mandar o contrário.
  const [comercialOpen, setComercialOpen] = useGrupoAberto('comercial')
  const [demandasOpen, setDemandasOpen] = useGrupoAberto('demandas')
  const [financeiroOpen, setFinanceiroOpen] = useGrupoAberto('financeiro')
  const [suporteOpen, setSuporteOpen] = useGrupoAberto('suporte')
  const [clientesNxOpen, setClientesNxOpen] = useGrupoAberto('clientes-nx')
  const [demoStudioOpen, setDemoStudioOpen] = useGrupoAberto('demo-studio')
  const [newPageOpen, setNewPageOpen] = React.useState(false)
  const [pagesArchiveOpen, setPagesArchiveOpen] = React.useState(false)
  const [newDemandaPageOpen, setNewDemandaPageOpen] = React.useState(false)
  const [demandaArchiveOpen, setDemandaArchiveOpen] = React.useState(false)

  const suporte = withDuplicates(
    [
      ...suporteItems,
    ].filter((item) => canSee(item.to) && isSupportPageVisible(item.to)),
    duplicatesByKey,
  )
  const leadPages = useLeadPages()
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
        .map((p) => ({ to: `/comercial/${p.id}`, label: p.name, icon: Contact }))
    : []
  // O Dashboard Comercial entra na mesma lista dos demais — assim ele também pode ser arrastado
  // pra onde a pessoa quiser dentro do grupo, em vez de ficar preso no topo. A Agenda é a MESMA
  // agenda que aparece em Suporte (mesma rota /agenda) — só um segundo atalho até ela; quem abre
  // por aqui enxerga só as reuniões "comercial" (ver separação por área dentro de AgendaPage).
  // Cada atalho só entra com a marca dele: o Dashboard Comercial e a Agenda não vêm "de brinde" com as abas.
  const comercialItems = visibleComercialItems.length
    ? [
        ...(canSee('/comercial-dashboard') ? [{ to: '/comercial-dashboard', label: 'Dashboard Comercial', icon: LayoutDashboard }] : []),
        // A Agenda saiu do grupo Comercial (pedido de 12/11): continua em Suporte, na mesma rota /agenda.
        ...visibleComercialItems,
      ]
    : []
  // Demandas: mesma infra de lead_pages/lead_boards do Comercial (ver lead_pages.section), só num
  // menu lateral separado — cada aba é um "pipe" de entregas por cliente, não um funil de vendas.
  // Reaproveita a mesma trava de acesso do Comercial (canSee('/comercial')) de propósito: ainda
  // não existe uma chave de permissão própria pra Demandas.
  const demandasItems = canSee('/comercial')
    ? leadPages
        // As que moram no Pipeline do Suporte (CRM do Jean/João) aparecem lá, como sub-aba, e não aqui.
        .filter((p) => p.section === 'demandas' && !p.noPipeline)
        .map((p) => ({ to: `/demandas/${p.id}`, label: p.name, icon: ListTodo }))
    : []
  const hasVendasBoard = leadBoards.some((b) => b.isVendas)
  const hasContratoBoard = leadBoards.some((b) => b.isContrato)
  // Financeiro (Vendas, Contrato): SÓ Ian e Mateus — não existe marcação que libere.
  const visibleFinanceiroItems = seeFinancials
    ? [
        ...(hasVendasBoard ? [{ to: '/gestao/vendas', label: 'Vendas', icon: ShoppingBag }] : []),
        ...(hasContratoBoard ? [{ to: '/gestao/contrato', label: 'Contrato', icon: FileText }] : []),
        { to: '/gestao/pontos', label: 'Pontos', icon: Clock },
      ]
    : []
  // Cada grupo já sai na ordem que ESSA pessoa montou arrastando (ver useMenuArrastavel).
  const suporteOrdenado = ordenar('suporte', suporte)
  const comercialOrdenado = ordenar('comercial', comercialItems)
  const demandasOrdenado = ordenar('demandas', demandasItems)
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
      ...(isAdmin
        ? [{ to: '/users', label: 'Equipe', icon: ShieldCheck }]
        : []),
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
      ...demandasOrdenado,
      ...financeiroOrdenado,
      ...secundariosOrdenados,
      ...arquivadosOrdenados,
      // Abas do NX DIGITAL também fixam. No topo levam "· NX" pra não confundir com Tráfego/Demandas de outros grupos.
      ...SUB_ABAS_CLIENTES_NX.filter((sub) => canSee(sub.to)).map((sub) => ({ ...sub, label: `${sub.label} · NX` })),
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [suporteOrdenado, comercialOrdenado, demandasOrdenado, financeiroOrdenado, secundariosOrdenados, arquivadosOrdenados, profile?.menuAccess, profile?.role],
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

  return (
    <aside
      className={cn(
        // pt-safe/pb-safe/pl-safe: no iPhone o topo da gaveta ficava sob a barra de status e o último item
        // do menu sob a barra inferior (o "home indicator"), que engole o toque.
        // 260px no celular (era 220 em todo lugar): com 220 o rótulo "Configurações" saía cortado na gaveta.
        'fixed left-0 top-0 z-40 flex h-dvh w-[260px] flex-col border-r border-line bg-sidebar pb-safe pl-safe pt-safe transition-transform duration-200 ease-out lg:w-[220px]',
        open ? 'translate-x-0' : '-translate-x-full',
      )}
    >
      <div className="flex items-center gap-2 px-5 py-5">
        <img src={logoNx} alt="Grupo NX Digital" className="h-8 w-8 shrink-0 rounded-lg object-cover" />
        <div className="flex flex-col leading-tight">
          <span className="text-sm font-semibold text-foreground">GRUPO NX DIGITAL</span>
          <span className="text-[10px] uppercase tracking-wider text-foreground/40">
            Painel interno
          </span>
        </div>
        <button
          type="button"
          onClick={onToggle}
          aria-label="Recolher menu"
          className="toque-44 ml-auto grid h-7 w-7 shrink-0 place-items-center rounded-lg text-foreground/45 transition-colors hover:bg-elevate/[0.05] hover:text-foreground/80"
        >
          <PanelLeftClose className="h-4 w-4" />
        </button>
      </div>

      <nav className="mt-2 flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-3 pb-4">
        {/* Início: a tela de entrada (atalhos, páginas recentes e as demandas da pessoa). */}
        <NavLink
          to="/"
          end
          onClick={closeOnMobile}
          className={({ isActive }) =>
            cn(
              'group mb-1 flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 text-sm transition-colors',
              isActive ? 'bg-elevate/[0.05] text-foreground' : 'text-foreground/55 hover:bg-elevate/[0.03] hover:text-foreground/90',
            )
          }
        >
          {({ isActive }) => (
            <>
              <Home className={cn('h-4 w-4 shrink-0', isActive ? 'text-accent' : 'text-foreground/50 group-hover:text-foreground/75')} />
              <span>Início</span>
            </>
          )}
        </NavLink>
        {/* Fixados — o que a própria pessoa marcou com o alfinete, sempre no topo de tudo e com
            um tom de cor próprio (âmbar) pra se diferenciar do resto do menu. */}
        {pinnedItems.length > 0 && (
          <>
            <div className="flex items-center gap-1.5 px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-amber-500/80">
              <Pin className="h-3 w-3 fill-amber-500/30" />
              <span>Fixados</span>
            </div>
            {pinnedItems.map((item) => {
              const Icon = item.icon
              const key = chaveDoItem(item)
              const drag = arrastar('fixados', pinnedItems, item)
              return (
                <NavLink
                  key={`pinned-${key}`}
                  to={item.to}
                  end={'end' in item ? (item.end as boolean | undefined) : undefined}
                  onClick={closeOnMobile}
                  {...drag.handlers}
                  className={({ isActive }) =>
                    cn(
                      'group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 text-sm ring-1 transition-colors',
                      isActive
                        ? 'bg-amber-500/15 text-foreground ring-amber-500/40'
                        : 'bg-amber-500/[0.06] text-foreground/80 ring-amber-500/20 hover:bg-amber-500/10',
                      drag.classe,
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon className={cn('h-4 w-4 shrink-0', isActive ? 'text-amber-500' : 'text-amber-500/70')} />
                      <span className="truncate">{item.label}</span>
                      <PinToggle pinned onToggle={() => togglePin(key)} className="ml-auto" />
                    </>
                  )}
                </NavLink>
              )
            })}
            <div className="my-2 h-px bg-elevate/[0.05]" />
          </>
        )}

        {/* Suporte — grupo expansível com subpáginas */}
        {suporte.length > 0 && (
        <>
        <button
          type="button"
          onClick={() => setSuporteOpen((o) => !o)}
          className={cn(
            'group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 text-sm transition-colors',
            suporteActive
              ? 'text-foreground'
              : 'text-foreground/55 hover:bg-elevate/[0.03] hover:text-foreground/90',
          )}
        >
          <LifeBuoy
            className={cn(
              'h-4 w-4 shrink-0',
              suporteActive ? 'text-accent' : 'text-foreground/50 group-hover:text-foreground/75',
            )}
          />
          <span>Suporte</span>
          <ChevronDown
            className={cn(
              'ml-auto h-3.5 w-3.5 shrink-0 transition-transform',
              suporteOpen ? '' : '-rotate-90',
            )}
          />
        </button>
        {suporteOpen &&
          suporteOrdenado.map((item) => {
            const Icon = item.icon
            const badge =
              'badgeKey' in item && item.badgeKey === 'tasks' && myTasks > 0
                ? myTasks
                : null
            const drag = arrastar('suporte', suporteOrdenado, item)
            return (
              <NavLink
                key={item.pageId ?? item.to}
                to={item.to}
                end={'end' in item ? (item.end as boolean | undefined) : undefined}
                onClick={closeOnMobile}
                {...drag.handlers}
                className={({ isActive }) =>
                  cn(
                    'group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 pl-5 text-sm transition-colors',
                    isActive
                      ? 'bg-elevate/[0.05] text-foreground'
                      : 'text-foreground/45 hover:bg-elevate/[0.03] hover:text-foreground/80',
                    drag.classe,
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <Icon
                      className={cn(
                        'h-4 w-4 shrink-0',
                        isActive ? 'text-accent' : 'text-foreground/40 group-hover:text-foreground/70',
                      )}
                    />
                    <span className="truncate">{item.label}</span>
                    {badge !== null && (
                      <span className="ml-auto inline-flex h-5 min-w-[1.25rem] items-center justify-center rounded-full bg-danger px-1.5 text-[10px] font-semibold text-white">
                        {badge > 99 ? '99+' : badge}
                      </span>
                    )}
                    <PinToggle
                      pinned={isPinned(chaveDoItem(item))}
                      onToggle={() => togglePin(chaveDoItem(item))}
                      className={badge === null ? 'ml-auto' : undefined}
                    />
                    {isAdmin && item.pageId && item.pageId !== 'dashboard' && (
                      <SidebarPageMenu
                        pageId={item.pageId}
                        pageName={item.label}
                        sourceKey={item.sourceKey ?? item.pageId}
                      />
                    )}
                  </>
                )}
              </NavLink>
            )
          })}
        </>
        )}

        {/* Comercial — grupo expansível com subpáginas */}
        {visibleComercialItems.length > 0 && (
        <>
        <button
          type="button"
          onClick={() => setComercialOpen((o) => !o)}
          className={cn(
            'group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 text-sm transition-colors',
            location.pathname.startsWith('/comercial')
              ? 'text-foreground'
              : 'text-foreground/55 hover:bg-elevate/[0.03] hover:text-foreground/90',
          )}
        >
          <Briefcase
            className={cn(
              'h-4 w-4 shrink-0',
              location.pathname.startsWith('/comercial')
                ? 'text-accent'
                : 'text-foreground/50 group-hover:text-foreground/75',
            )}
          />
          <span>Comercial</span>
          {isAdmin && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => { e.stopPropagation(); setNewPageOpen(true) }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); setNewPageOpen(true) } }}
              title="Nova aba"
              className="toque-44 ml-auto grid h-5 w-5 shrink-0 place-items-center rounded text-foreground/35 hover:bg-elevate/[0.06] hover:text-foreground/70"
            >
              <Plus className="h-3.5 w-3.5" />
            </span>
          )}
          <ChevronDown
            className={cn(
              'h-3.5 w-3.5 shrink-0 transition-transform',
              comercialOpen ? '' : '-rotate-90',
              isAdmin ? '' : 'ml-auto',
            )}
          />
        </button>
        {comercialOpen && (
          <>
            {comercialOrdenado.map((item) => {
              const { to, label, icon: Icon } = item
              const drag = arrastar('comercial', comercialOrdenado, item)
              return (
                <NavLink
                  key={to}
                  to={to}
                  onClick={closeOnMobile}
                  {...drag.handlers}
                  className={({ isActive }) =>
                    cn(
                      'group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 pl-5 text-sm transition-colors',
                      isActive
                        ? 'bg-elevate/[0.05] text-foreground'
                        : 'text-foreground/45 hover:bg-elevate/[0.03] hover:text-foreground/80',
                      drag.classe,
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon
                        className={cn(
                          'h-4 w-4 shrink-0',
                          isActive ? 'text-accent' : 'text-foreground/40 group-hover:text-foreground/70',
                        )}
                      />
                      <span className="truncate">{label}</span>
                      <PinToggle
                        pinned={isPinned(chaveDoItem(item))}
                        onToggle={() => togglePin(chaveDoItem(item))}
                        className="ml-auto"
                      />
                    </>
                  )}
                </NavLink>
              )
            })}
          </>
        )}
        </>
        )}

        {/* Demandas — pipes/quadros por cliente, mesma infra do Comercial (lead_pages.section) */}
        {(demandasItems.length > 0 || isAdmin) && canSee('/comercial') && (
        <>
        <button
          type="button"
          onClick={() => setDemandasOpen((o) => !o)}
          className={cn(
            'group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 text-sm transition-colors',
            location.pathname.startsWith('/demandas')
              ? 'text-foreground'
              : 'text-foreground/55 hover:bg-elevate/[0.03] hover:text-foreground/90',
          )}
        >
          <ListTodo
            className={cn(
              'h-4 w-4 shrink-0',
              location.pathname.startsWith('/demandas')
                ? 'text-accent'
                : 'text-foreground/50 group-hover:text-foreground/75',
            )}
          />
          <span>Demandas</span>
          {isAdmin && (
            <span
              role="button"
              tabIndex={0}
              onClick={(e) => { e.stopPropagation(); setNewDemandaPageOpen(true) }}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.stopPropagation(); setNewDemandaPageOpen(true) } }}
              title="Nova aba"
              className="toque-44 ml-auto grid h-5 w-5 shrink-0 place-items-center rounded text-foreground/35 hover:bg-elevate/[0.06] hover:text-foreground/70"
            >
              <Plus className="h-3.5 w-3.5" />
            </span>
          )}
          <ChevronDown
            className={cn(
              'h-3.5 w-3.5 shrink-0 transition-transform',
              demandasOpen ? '' : '-rotate-90',
              isAdmin ? '' : 'ml-auto',
            )}
          />
        </button>
        {demandasOpen && (
          <>
            {demandasOrdenado.map((item) => {
              const { to, label, icon: Icon } = item
              const drag = arrastar('demandas', demandasOrdenado, item)
              return (
                <NavLink
                  key={to}
                  to={to}
                  onClick={closeOnMobile}
                  {...drag.handlers}
                  className={({ isActive }) =>
                    cn(
                      'group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 pl-5 text-sm transition-colors',
                      isActive
                        ? 'bg-elevate/[0.05] text-foreground'
                        : 'text-foreground/45 hover:bg-elevate/[0.03] hover:text-foreground/80',
                      drag.classe,
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon
                        className={cn(
                          'h-4 w-4 shrink-0',
                          isActive ? 'text-accent' : 'text-foreground/40 group-hover:text-foreground/70',
                        )}
                      />
                      <span className="truncate">{label}</span>
                      <PinToggle
                        pinned={isPinned(chaveDoItem(item))}
                        onToggle={() => togglePin(chaveDoItem(item))}
                        className="ml-auto"
                      />
                    </>
                  )}
                </NavLink>
              )
            })}
            {demandasItems.length === 0 && (
              <p className="px-3 py-2 pl-5 text-xs text-foreground/35">Nenhuma aba ainda — use o + pra criar.</p>
            )}
            {isAdmin && (
              <button
                type="button"
                onClick={() => setDemandaArchiveOpen(true)}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 pl-5 text-sm text-foreground/45 transition-colors hover:bg-elevate/[0.03] hover:text-foreground/80"
              >
                <Archive className="h-4 w-4 shrink-0 text-foreground/40" />
                <span>Abas arquivadas</span>
              </button>
            )}
          </>
        )}
        </>
        )}

        {/* Financeiro — grupo expansível com Vendas e Contrato */}
        {visibleFinanceiroItems.length > 0 && (
        <>
        <button
          type="button"
          onClick={() => setFinanceiroOpen((o) => !o)}
          className={cn(
            'group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 text-sm transition-colors',
            location.pathname.startsWith('/gestao')
              ? 'text-foreground'
              : 'text-foreground/55 hover:bg-elevate/[0.03] hover:text-foreground/90',
          )}
        >
          <Wallet
            className={cn(
              'h-4 w-4 shrink-0',
              location.pathname.startsWith('/gestao')
                ? 'text-accent'
                : 'text-foreground/50 group-hover:text-foreground/75',
            )}
          />
          <span>Gestão</span>
          <ChevronDown
            className={cn(
              'ml-auto h-3.5 w-3.5 shrink-0 transition-transform',
              financeiroOpen ? '' : '-rotate-90',
            )}
          />
        </button>
        {financeiroOpen && financeiroOrdenado.map((item) => {
          const { to, label, icon: Icon } = item
          const drag = arrastar('financeiro', financeiroOrdenado, item)
          return (
            <NavLink
              key={to}
              to={to}
              onClick={closeOnMobile}
              {...drag.handlers}
              className={({ isActive }) =>
                cn(
                  'group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 pl-5 text-sm transition-colors',
                  isActive
                    ? 'bg-elevate/[0.05] text-foreground'
                    : 'text-foreground/45 hover:bg-elevate/[0.03] hover:text-foreground/80',
                  drag.classe,
                )
              }
            >
              {({ isActive }) => (
                <>
                  <Icon
                    className={cn(
                      'h-4 w-4 shrink-0',
                      isActive ? 'text-accent' : 'text-foreground/40 group-hover:text-foreground/70',
                    )}
                  />
                  <span className="truncate">{label}</span>
                  <PinToggle
                    pinned={isPinned(chaveDoItem(item))}
                    onToggle={() => togglePin(chaveDoItem(item))}
                    className="ml-auto"
                  />
                </>
              )}
            </NavLink>
          )
        })}
        </>
        )}

        {/* NX DIGITAL — grupo próprio (Clientes, Tráfego, Estratégias), com chave de acesso própria */}
        {canSee('/clientesnxdigital') && (
        <>
        <button
          type="button"
          onClick={() => setClientesNxOpen((o) => !o)}
          className={cn(
            'group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 text-sm transition-colors',
            location.pathname.startsWith('/clientesnxdigital')
              ? 'text-foreground'
              : 'text-foreground/55 hover:bg-elevate/[0.03] hover:text-foreground/90',
          )}
        >
          <Contact
            className={cn(
              'h-4 w-4 shrink-0',
              location.pathname.startsWith('/clientesnxdigital')
                ? 'text-accent'
                : 'text-foreground/50 group-hover:text-foreground/75',
            )}
          />
          <span className="truncate">NX DIGITAL</span>
          <ChevronDown
            className={cn(
              'ml-auto h-3.5 w-3.5 shrink-0 transition-transform',
              clientesNxOpen ? '' : '-rotate-90',
            )}
          />
        </button>
        {clientesNxOpen &&
          SUB_ABAS_CLIENTES_NX.filter((sub) => canSee(sub.to)).map((sub) => (
            <NavLink
              key={sub.to}
              to={sub.to}
              onClick={closeOnMobile}
              className={({ isActive }) =>
                cn(
                  'group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 pl-5 text-sm transition-colors',
                  isActive
                    ? 'bg-elevate/[0.05] text-foreground'
                    : 'text-foreground/45 hover:bg-elevate/[0.03] hover:text-foreground/80',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <sub.icon
                    className={cn(
                      'h-4 w-4 shrink-0',
                      isActive ? 'text-accent' : 'text-foreground/40 group-hover:text-foreground/70',
                    )}
                  />
                  <span className="truncate">{sub.label}</span>
                  <PinToggle pinned={isPinned(sub.to)} onToggle={() => togglePin(sub.to)} className="ml-auto" />
                </>
              )}
            </NavLink>
          ))}
        </>
        )}

        {/* DEMO STUDIO — demos interativas por link, com marca de acesso própria (demo_studio) */}
        {canSee('/demo-studio') && (
        <>
        <button
          type="button"
          onClick={() => setDemoStudioOpen((o) => !o)}
          className={cn(
            'group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 text-sm transition-colors',
            location.pathname.startsWith('/demo-studio')
              ? 'text-foreground'
              : 'text-foreground/55 hover:bg-elevate/[0.03] hover:text-foreground/90',
          )}
        >
          <Presentation
            className={cn(
              'h-4 w-4 shrink-0',
              location.pathname.startsWith('/demo-studio')
                ? 'text-accent'
                : 'text-foreground/50 group-hover:text-foreground/75',
            )}
          />
          <span className="truncate">DEMO STUDIO</span>
          <ChevronDown
            className={cn(
              'ml-auto h-3.5 w-3.5 shrink-0 transition-transform',
              demoStudioOpen ? '' : '-rotate-90',
            )}
          />
        </button>
        {demoStudioOpen &&
          SUB_ABAS_DEMO_STUDIO.map((sub) => (
            <NavLink
              key={sub.to}
              to={sub.to}
              end={sub.end}
              onClick={closeOnMobile}
              className={({ isActive }) =>
                cn(
                  'group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 pl-5 text-sm transition-colors',
                  isActive
                    ? 'bg-elevate/[0.05] text-foreground'
                    : 'text-foreground/45 hover:bg-elevate/[0.03] hover:text-foreground/80',
                )
              }
            >
              {({ isActive }) => (
                <>
                  <sub.icon
                    className={cn(
                      'h-4 w-4 shrink-0',
                      isActive ? 'text-accent' : 'text-foreground/40 group-hover:text-foreground/70',
                    )}
                  />
                  <span className="truncate">{sub.label}</span>
                </>
              )}
            </NavLink>
          ))}
        </>
        )}

        {(secondaryItems.length > 0 || archivedItems.length > 0) && (
        <>
        <div className="my-2 h-px bg-elevate/[0.05]" />

        {secundariosOrdenados.map((item) => {
          const { to, label, icon: Icon, pageId, sourceKey } = item
          const drag = arrastar('secundarios', secundariosOrdenados, item)
          return (
          <NavLink
            key={pageId ?? to}
            to={to}
            onClick={closeOnMobile}
            {...drag.handlers}
            className={({ isActive }) =>
              cn(
                'group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 text-sm transition-colors',
                isActive
                  ? 'bg-elevate/[0.05] text-foreground'
                  : 'text-foreground/55 hover:bg-elevate/[0.03] hover:text-foreground/90',
                drag.classe,
              )
            }
          >
            {({ isActive }) => (
              <>
                <Icon
                  className={cn(
                    'h-4 w-4 shrink-0',
                    isActive
                      ? 'text-accent'
                      : 'text-foreground/50 group-hover:text-foreground/75',
                  )}
                />
                <span className="truncate">{label}</span>
                <PinToggle
                  pinned={isPinned(chaveDoItem(item))}
                  onToggle={() => togglePin(chaveDoItem(item))}
                  className="ml-auto"
                />
                {isAdmin && pageId && (
                  <SidebarPageMenu pageId={pageId} pageName={label} sourceKey={sourceKey ?? pageId} />
                )}
              </>
            )}
          </NavLink>
          )
        })}

        {/* Arquivados — recolhido por padrão */}
        {archivedItems.length > 0 && (
          <>
            <div className="my-2 h-px bg-elevate/[0.05]" />
            <button
              type="button"
              onClick={() => setArchivedOpen((o) => !o)}
              className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium uppercase tracking-wider text-foreground/40 transition-colors hover:bg-elevate/[0.03] hover:text-foreground/70"
            >
              <Archive className="h-3.5 w-3.5 shrink-0" />
              <span>Arquivados</span>
              <ChevronDown
                className={cn(
                  'ml-auto h-3.5 w-3.5 transition-transform',
                  archivedOpen ? '' : '-rotate-90',
                )}
              />
            </button>
            {archivedOpen &&
              arquivadosOrdenados.map((item) => {
                const { to, label, icon: Icon, pageId, sourceKey } = item
                const drag = arrastar('arquivados', arquivadosOrdenados, item)
                return (
                <NavLink
                  key={pageId ?? to}
                  to={to}
                  onClick={closeOnMobile}
                  {...drag.handlers}
                  className={({ isActive }) =>
                    cn(
                      'group flex min-h-11 items-center gap-2.5 rounded-lg px-3 py-2 lg:min-h-0 pl-5 text-sm transition-colors',
                      isActive
                        ? 'bg-elevate/[0.05] text-foreground'
                        : 'text-foreground/45 hover:bg-elevate/[0.03] hover:text-foreground/80',
                      drag.classe,
                    )
                  }
                >
                  {({ isActive }) => (
                    <>
                      <Icon
                        className={cn(
                          'h-4 w-4 shrink-0',
                          isActive ? 'text-accent' : 'text-foreground/40 group-hover:text-foreground/70',
                        )}
                      />
                      <span className="truncate">{label}</span>
                      <PinToggle
                        pinned={isPinned(chaveDoItem(item))}
                        onToggle={() => togglePin(chaveDoItem(item))}
                        className="ml-auto"
                      />
                      {isAdmin && pageId && (
                        <SidebarPageMenu pageId={pageId} pageName={label} sourceKey={sourceKey ?? pageId} />
                      )}
                    </>
                  )}
                </NavLink>
                )
              })}
            {archivedOpen && isAdmin && (
              <button
                type="button"
                onClick={() => setPagesArchiveOpen(true)}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 pl-5 text-sm text-foreground/45 transition-colors hover:bg-elevate/[0.03] hover:text-foreground/80"
              >
                <Briefcase className="h-4 w-4 shrink-0 text-foreground/40" />
                <span>Abas do Comercial</span>
              </button>
            )}
            {archivedOpen && isAdmin && (
              <button
                type="button"
                onClick={() => setSupportArchiveOpen(true)}
                className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 pl-5 text-sm text-foreground/45 transition-colors hover:bg-elevate/[0.03] hover:text-foreground/80"
              >
                <LifeBuoy className="h-4 w-4 shrink-0 text-foreground/40" />
                <span>Abas do Suporte</span>
              </button>
            )}
          </>
        )}
        </>
        )}
      </nav>

      <div className="border-t border-line p-3 space-y-1">
        <div className="mb-2">
          <ServerSwitcher />
        </div>

        {/* Usuário */}
        <div className="flex items-center gap-2 rounded-lg px-2 py-1.5">
          <div className="grid h-7 w-7 place-items-center rounded-full bg-elevate/[0.05] text-foreground/70 ring-1 ring-line">
            <UserCircle2 className="h-4 w-4" />
          </div>
          <div className="min-w-0 flex-1 leading-tight">
            <div className="truncate text-xs font-medium text-foreground/90">
              {profile?.name || profile?.email || '—'}
            </div>
            <div className="text-[10px] uppercase tracking-wider text-foreground/50">
              {profile ? ROLE_LABELS[profile.role] : '…'}
            </div>
          </div>
          {/* Notificações do comercial: só aparece pra quem recebe (Arthur e Luis). */}
          <SinoDeNotificacoes />
        </div>

        {/* Tema */}
        <button
          onClick={() => {
            const next = theme === 'dark' ? 'light' : 'dark'
            setTheme(next)
            void saveOwnTheme(next)
          }}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-foreground/65 transition-colors hover:bg-elevate/[0.04] hover:text-foreground"
        >
          {theme === 'dark'
            ? <Sun className="h-4 w-4 shrink-0" />
            : <Moon className="h-4 w-4 shrink-0" />}
          <span>{theme === 'dark' ? 'Tema claro' : 'Tema escuro'}</span>
        </button>

        {/* Sair */}
        <button
          onClick={onLogout}
          className="flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-sm text-foreground/65 transition-colors hover:bg-elevate/[0.04] hover:text-foreground"
        >
          <LogOut className="h-4 w-4 shrink-0" />
          Sair
        </button>

        {/* Versão */}
        <div className="pt-1 text-center text-[10px] text-foreground/30 select-none">
          v{__APP_VERSION__}
        </div>
      </div>

      <NewComercialPageModal
        open={newPageOpen}
        onClose={() => setNewPageOpen(false)}
        onCreated={(id) => { navigate(`/comercial/${id}`); closeOnMobile() }}
      />
      <ArchivedComercialPagesModal open={pagesArchiveOpen} onClose={() => setPagesArchiveOpen(false)} section="comercial" />
      <NewComercialPageModal
        open={newDemandaPageOpen}
        onClose={() => setNewDemandaPageOpen(false)}
        onCreated={(id) => { navigate(`/demandas/${id}`); closeOnMobile() }}
        section="demandas"
      />
      <ArchivedComercialPagesModal open={demandaArchiveOpen} onClose={() => setDemandaArchiveOpen(false)} section="demandas" />
      <ArchivedSupportPagesModal open={supportArchiveOpen} onClose={() => setSupportArchiveOpen(false)} />
    </aside>
  )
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
        // Mesma história do alfinete: sem mouse, "Mais opções" invisível é uma opção que não existe.
        className="toque-44 ml-auto shrink-0 rounded p-1 text-foreground/40 opacity-60 transition-opacity hover:bg-elevate/[0.08] hover:text-foreground/80 group-hover:opacity-100 lg:opacity-0"
      >
        <MoreHorizontal className="h-3.5 w-3.5" />
      </button>
      {open && coords && createPortal(
        <div
          ref={popRef}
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
      .then((all) => setPages(all.filter((p) => p.section === section)))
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
