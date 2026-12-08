import { useLocation, Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { useSupportView } from '@/components/support/SupportViewContext'
import { SinoDeNotificacoes } from '@/components/notificacoes/SinoDeNotificacoes'

const labels: Record<string, string> = {
  '': 'Início',
  'dashboard-suporte': 'Dashboard Suporte',
  tenants: 'Tenants',
  atendimento: 'Monitor de Atendimento',
  clients: 'Clientes',
  pipeline: 'Pipeline',
  financeiro: 'Gestão',
  gestao: 'Gestão',
  users: 'Equipe',
  settings: 'Configurações',
  briefing: 'Briefing',
  edit: 'Editar',
  comando: 'Centro de Comando',
  equipe: 'Performance',
  auditoria: 'Auditoria',
  tickets: 'Tickets',
  templates: 'Templates',
  kb: 'Conhecimento',
  nps: 'NPS',
  followups: 'Follow-ups',
  'entregas-suporte': 'Entregas e comissão',
  vendas: 'Financeiro',
  contrato: 'Contratos',
  pontos: 'Pontos',
}

export interface TopBarProps {
  rightSlot?: React.ReactNode
  title?: string
  subtitle?: string
  /** Sobrescreve o tamanho/peso padrão do <h1> (34px, semibold) — ex.: "text-[36px]". */
  titleClassName?: string
  /** Fica ao lado do título (ex.: o seletor de abas do CRM ARTHUR | CRM IA LUIZA). */
  titleAddon?: React.ReactNode
  breadcrumbs?: { label: string; to?: string }[]
  /** No celular: sem migalhas e sem subtítulo, só o título e as ações numa linha. */
  compacto?: boolean
}

export function TopBar({ rightSlot, title, subtitle, titleClassName, titleAddon, breadcrumbs, compacto }: TopBarProps) {
  const location = useLocation()
  const parts = location.pathname.split('/').filter(Boolean)
  // Numa cópia do menu Suporte a URL é /visao/<id>, que viraria um breadcrumb "visao / a1b2c3".
  // Mostra o nome da cópia — é o que confirma pro usuário que ele abriu a cópia, e não a original.
  const supportView = useSupportView()

  const computedCrumbs =
    breadcrumbs ??
    (supportView
      ? [
          { label: 'Grupo NX Digital', to: '/' },
          { label: supportView.pageName },
        ]
      : [
          { label: 'Grupo NX Digital', to: '/' },
          ...parts.map((p, i) => {
            const path = '/' + parts.slice(0, i + 1).join('/')
            return { label: labels[p] || p, to: path }
          }),
        ])

  const heading =
    title ??
    (parts.length === 0 ? 'Início' : labels[parts[0]] ?? 'Página')

  // As migalhas só aparecem em tela mais funda: "Grupo NX Digital > Página" não diz nada que o título já não diga.
  const mostraMigalhas = computedCrumbs.length > 2

  return (
    // Cabeçalho da página no estilo do menu novo: sem cartão, título grande e as ações à direita.
    // Não fica mais preso no topo — rola junto com a página (o menu é que fica sempre à mão).
    // Respiro curto em cima e embaixo: o conteúdo começa logo abaixo do título (pedido de 08/12).
    <header data-topbar className="px-4 pb-3 pt-2 sm:px-6 lg:px-8 lg:pb-3 lg:pt-1">
      {mostraMigalhas && (
        // As migalhas quebram em BLOCOS inteiros: sem o whitespace-nowrap, um nome comprido virava várias
        // linhas empilhadas no iPhone, porque só o espaço entre palavras cedia.
        <nav className={cn('mb-1 flex-wrap items-center gap-x-1 text-xs text-foreground/45', compacto ? 'hidden sm:flex' : 'flex')}>
          {computedCrumbs.map((c, i) => (
            <span key={i} className="flex items-center gap-1">
              {i > 0 && <ChevronRight className="h-3 w-3 shrink-0 text-foreground/25" />}
              {c.to ? (
                <Link
                  to={c.to}
                  className="whitespace-nowrap rounded px-1 hover:bg-elevate/[0.04] hover:text-foreground/70"
                >
                  {c.label}
                </Link>
              ) : (
                <span className="whitespace-nowrap px-1 text-foreground/70">{c.label}</span>
              )}
            </span>
          ))}
        </nav>
      )}
      {/* No celular, se as ações não couberem ao lado do título, descem pra uma segunda linha (antes vazavam da tela).
          O compacto continua numa linha só, com título menor. */}
      <div
        className={cn(
          'flex items-start justify-between gap-x-4 gap-y-3 sm:flex-nowrap',
          !compacto && 'flex-wrap',
          compacto && 'max-sm:items-center',
        )}
      >
        <div className={cn('flex-1', compacto ? 'min-w-0' : 'min-w-[9rem] sm:min-w-0')}>
          {/* No celular/tablet o título não leva "…" (virava "Agen…" / "CRM LUIS AT…"): a linha quebra. No desktop
              (lg) fica numa linha só, com truncate. */}
          <div className={cn('flex items-center gap-x-3 gap-y-1 max-lg:flex-wrap', titleAddon && 'lg:flex-wrap')}>
            <h1
              className={cn(
                'text-foreground max-lg:break-words lg:truncate',
                titleClassName ??
                  cn(
                    'font-semibold leading-[1.1] tracking-tight lg:text-[26px]',
                    compacto ? 'text-[20px] sm:text-[22px]' : 'text-[22px] sm:text-[24px]',
                  ),
              )}
            >
              {heading}
            </h1>
            {titleAddon}
          </div>
          {subtitle && (
            <p data-subtitulo className={cn('mt-0.5 text-[13px] text-foreground/55', compacto && 'hidden sm:block')}>{subtitle}</p>
          )}
        </div>
        {rightSlot && <div className="max-w-full shrink-0">{rightSlot}</div>}
        {/* Sininho das notificações do comercial no topo de toda tela (só aparece pra quem recebe: Arthur e Luis). */}
        <SinoDeNotificacoes />
      </div>
    </header>
  )
}
