import * as React from 'react'
import {
  Activity,
  Bot,
  ChevronDown,
  ChevronLeft,
  ClipboardList,
  ExternalLink,
  Folder,
  ListChecks,
  Loader2,
  MessageSquare,
  Power,
  Send,
  Settings2,
  StickyNote,
  Trash2,
} from 'lucide-react'
import { toast } from 'sonner'
import { accessClientSystem } from '@/lib/accessSystem'
import { Drawer } from '@/components/ui/Drawer'
import { Tabs } from '@/components/ui/Tabs'
import { Badge } from '@/components/ui/Badge'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { StageBadge } from './StageBadge'
import { OverviewTab } from './tabs/OverviewTab'
import { BriefingTab } from './tabs/BriefingTab'
import { ChatbotTab } from './tabs/ChatbotTab'
import { SetupPanel } from './setup/SetupPanel'
import { DeliveryTab } from './tabs/DeliveryTab'
import { FollowUpTab } from './tabs/FollowUpTab'
import { FichaTab } from './tabs/FichaTab'
import { NotasInternasTab } from './tabs/NotasInternasTab'
import { useClient, useCurrentUser } from '@/hooks/useClients'
import { useAuth } from '@/hooks/useAuth'
import { useOutsideClose } from '@/hooks/useOutsideClose'
import { tenantKeys, useTenant, useTenantDaLista } from '@/hooks/useTenants'
import { useQueryClient } from '@tanstack/react-query'
import { canDeleteClient, canManageTenantStatus } from '@/services/supabase'
import { db } from '@/services/db'
import { markSetupItemDone } from '@/lib/setupActions'
import { tenantsApi } from '@/api/tenants'
import { pedidoDeAtualizacaoDoTenant } from '@/lib/dadosDoTenantParaAtualizar'
import { extractErrorMessage } from '@/api/client'
import { getServerById } from '@/store/authStore'
import { NEXT_STAGE, PIPELINE_STAGES, PREV_STAGE, STAGE_COLORS } from '@/constants/stageColors'
import { asText, cn, initials, tenantActiveState } from '@/lib/utils'
import type { PipelineStage } from '@/types/client'

interface TabDef {
  value: string
  label: string
  icon: React.ReactNode
}

// Abas principais. "Entrega" é uma pasta: as abas de FOLDER_DEFS ficam só dentro dela.
const TAB_DEFS: TabDef[] = [
  { value: 'overview', label: 'Visão Geral', icon: <Activity className="h-3.5 w-3.5" /> },
  { value: 'notas', label: 'Notas internas', icon: <StickyNote className="h-3.5 w-3.5" /> },
  { value: 'setup', label: 'Configuração', icon: <Settings2 className="h-3.5 w-3.5" /> },
  { value: 'folder', label: 'Entrega', icon: <Folder className="h-3.5 w-3.5" /> },
  { value: 'ficha', label: 'Ficha de cadastro', icon: <ClipboardList className="h-3.5 w-3.5" /> },
]

const FOLDER_DEFS: TabDef[] = [
  { value: 'briefing', label: 'Briefing', icon: <MessageSquare className="h-3.5 w-3.5" /> },
  { value: 'chatbot', label: 'Chatbot', icon: <Bot className="h-3.5 w-3.5" /> },
  { value: 'delivery', label: 'Entrega', icon: <ListChecks className="h-3.5 w-3.5" /> },
  { value: 'followup', label: 'Follow-up', icon: <Send className="h-3.5 w-3.5" /> },
]


export interface ClientDrawerProps {
  clientId: string | null
  onClose: () => void
  /** Ação extra no cabeçalho, ao lado de "Avançar etapa"/"Acessar sistema" — ex.: "Criar
   * contrato" quando o drawer é aberto a partir da tela de Contrato. */
  extraHeaderAction?: React.ReactNode
  /** Aba extra "Lead do CRM" (ver CrmLeadTab) — só no Pipeline do Suporte, de propósito: é onde o
   * atendimento precisa entender o histórico do SDR com o cliente; em outras telas (Clientes,
   * Contrato) esse mesmo vínculo já aparece de outro jeito, então fica de fora pra não duplicar. */
  showCrmLeadTab?: boolean
}

export function ClientDrawer({ clientId, onClose, extraHeaderAction, showCrmLeadTab }: ClientDrawerProps) {
  // A "Lead do CRM" (só no Pipeline do Suporte) agora fica na aba Notas internas, em cima; a pasta Entrega tem Briefing, Chatbot, Entrega e Follow-up.
  const folderDefs = FOLDER_DEFS
  const tabDefs = TAB_DEFS
  const client = useClient(clientId ?? undefined)
  // Carrega os campos pesados (ex.: contract_file) que a listagem em massa
  // omite pra aliviar o boot.
  React.useEffect(() => {
    if (clientId) void db.loadFullClient(clientId)
  }, [clientId])
  const [tab, setTab] = React.useState('overview')
  const [folderTab, setFolderTab] = React.useState('briefing')
  // Leva pra qualquer aba, inclusive as que ficam dentro da pasta "Entrega".
  const goTo = (t: string) => {
    if (FOLDER_DEFS.some((f) => f.value === t)) {
      setFolderTab(t)
      setTab('folder')
    } else setTab(t)
  }
  const [stageMenu, setStageMenu] = React.useState(false)
  const stageMenuRef = React.useRef<HTMLDivElement>(null)
  useOutsideClose(stageMenuRef, stageMenu, () => setStageMenu(false))
  const [confirmArchive, setConfirmArchive] = React.useState(false)
  const [confirmTenantStatus, setConfirmTenantStatus] = React.useState(false)
  const [tenantStatusConfirmText, setTenantStatusConfirmText] = React.useState('')
  const [tenantStatusBusy, setTenantStatusBusy] = React.useState(false)
  const [user] = useCurrentUser()
  const { profile } = useAuth()
  const canDelete = canDeleteClient(profile?.role)
  const canToggleTenant = canManageTenantStatus(profile?.role)
  const tenantQ = useTenant(client?.tenantServerId ?? undefined, client?.tenantId ?? undefined)
  // Status pela LISTA do servidor (a mesma da tela de Clientes, que mostra certo); a consulta individual nem sempre
  // traz o status. Sem status reconhecível em nenhuma = trata como ativo (nunca oferece "ativar" por engano).
  const tenantDaLista = useTenantDaLista(client?.tenantServerId, client?.tenantId)
  const tenantIsActive =
    (tenantDaLista ? tenantActiveState(tenantDaLista) : null) ??
    (tenantQ.data ? tenantActiveState(tenantQ.data) : null) ??
    true
  const qc = useQueryClient()

  // "Acessar sistema": abre o login e já copia o e-mail de suporte (evita ter
  // que voltar aqui só para copiá-lo antes de logar). A lógica vive em
  // lib/accessSystem pra ser reaproveitada em outras telas (ex.: Kanban do
  // Suporte).
  const accessSystem = () => accessClientSystem(client)

  React.useEffect(() => {
    setTab('overview')
    setFolderTab('briefing')
    setStageMenu(false)
    setConfirmArchive(false)
    setConfirmTenantStatus(false)
    setTenantStatusConfirmText('')
  }, [clientId])

  if (!clientId || !client) {
    return (
      <Drawer open={Boolean(clientId)} onClose={onClose} title="Cliente">
        <div className="grid h-full place-items-center p-10 text-sm text-foreground/50">
          <span className="inline-flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" /> Cliente não encontrado
          </span>
        </div>
      </Drawer>
    )
  }

  const advance = (next: PipelineStage) => {
    db.updateClient(client.id, { stage: next })
    db.addLog(
      client.id,
      'Etapa alterada',
      `${STAGE_COLORS[client.stage].label} → ${STAGE_COLORS[next].label}`,
    )
    toast.success(`Etapa: ${STAGE_COLORS[next].label}`)
    setStageMenu(false)
  }

  const regress = () => {
    const prevStage = PREV_STAGE[client.stage]
    if (!prevStage) return
    db.updateClient(client.id, { stage: prevStage })
    db.addLog(
      client.id,
      'Etapa revertida',
      `${STAGE_COLORS[client.stage].label} → ${STAGE_COLORS[prevStage].label}`,
    )
    toast.success(`Etapa: ${STAGE_COLORS[prevStage].label}`)
  }

  const archive = () => {
    db.archiveClient(client.id)
    toast.success('Cliente arquivado · veja em "Arquivados"')
    setConfirmArchive(false)
    onClose()
  }

  const tenantName = asText(client.tenantName || client.company || client.name, 'tenant')
  const tenantStatusMatches =
    tenantStatusConfirmText.trim().toLowerCase() === tenantName.trim().toLowerCase()

  const toggleTenantStatus = async () => {
    if (!client.tenantId || !client.tenantServerId) return
    const server = getServerById(client.tenantServerId)
    if (!server) {
      toast.error('Servidor do tenant não encontrado em Configurações')
      return
    }
    const nextStatus = tenantIsActive ? 'inactive' : 'active'
    setTenantStatusBusy(true)
    try {
      // O NX exige o identity do tenant (e os dados atuais vão junto pra nada ser zerado).
      // Se a consulta do tenant não trouxer o identity, pega da lista do servidor (que traz). Sem Identidade no NX,
      // pedidoDeAtualizacaoDoTenant nem tenta e explica como preencher.
      const atual = await tenantsApi.comIdentidade(server, tenantQ.data ?? (await tenantQ.refetch()).data, client.tenantId)
      await tenantsApi.update(server, pedidoDeAtualizacaoDoTenant(atual, { status: nextStatus }, client.tenantId))
      await tenantQ.refetch()
      // A lista (Clientes, etiqueta da etapa, este botão) também tem que ver o status novo.
      await qc.invalidateQueries({ queryKey: tenantKeys.list(server.id) })
      db.addLog(
        client.id,
        nextStatus === 'inactive' ? 'Tenant inativado' : 'Tenant ativado',
        user ? `Por ${user}` : undefined,
      )
      toast.success(nextStatus === 'inactive' ? 'Tenant inativado' : 'Tenant ativado')
      setConfirmTenantStatus(false)
      setTenantStatusConfirmText('')
    } catch (err) {
      toast.error(extractErrorMessage(err))
    } finally {
      setTenantStatusBusy(false)
    }
  }

  return (
    <>
      <Drawer
        open
        onClose={onClose}
        header={
          <div className="space-y-2.5 sm:space-y-3">
            <div className="flex items-start gap-3">
              <div
                className="grid h-10 w-10 shrink-0 place-items-center rounded-full text-sm font-semibold ring-1"
                style={{
                  background: STAGE_COLORS[client.stage].bg,
                  color: STAGE_COLORS[client.stage].text,
                  boxShadow: `inset 0 0 0 1px ${STAGE_COLORS[client.stage].ring}`,
                }}
              >
                {initials(client.name)}
              </div>
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-base font-semibold text-foreground">
                  {asText(client.name, 'Cliente')}
                </h2>
                <p className="truncate text-xs text-foreground/50">
                  {asText(client.company, '—')}
                </p>
                <div className="mt-1.5 flex flex-wrap items-center gap-2">
                  <StageBadge stage={client.stage} sistemaInativo={Boolean(client.tenantId) && !tenantIsActive} />
                  {user && (
                    <span className="text-[10px] uppercase tracking-wider text-foreground/40">
                      Operador: {user}
                    </span>
                  )}
                </div>
              </div>
            </div>
            {/* No celular os botões ficam numa linha só, com rótulos curtos: o cabeçalho é fixo e,
                com os nomes inteiros, quebrava em duas linhas e comia quase metade da tela. */}
            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <div className="relative" ref={stageMenuRef}>
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => setStageMenu((s) => !s)}
                  rightIcon={<ChevronDown className="h-3.5 w-3.5" />}
                >
                  <span>Avançar<span className="hidden sm:inline"> etapa</span></span>
                </Button>
                {stageMenu && (
                  <div className="absolute left-0 z-10 mt-1 w-64 rounded-lg border border-line bg-card shadow-xl animate-fade-in lg:w-80">
                    <ul className="py-1">
                      {NEXT_STAGE[client.stage] && (
                        <li>
                          <button
                            type="button"
                            onClick={() => advance(NEXT_STAGE[client.stage]!)}
                            className="flex w-full items-center justify-between gap-2 px-3 py-2 text-sm text-foreground hover:bg-elevate/[0.05]"
                          >
                            <span className="whitespace-nowrap">Próxima</span>
                            <StageBadge
                              stage={NEXT_STAGE[client.stage]!}
                              size="sm"
                            />
                          </button>
                        </li>
                      )}
                      <li className="my-1 border-t border-line" />
                      {/* Só etapas À FRENTE da atual — "Avançar etapa" não é pra voltar (ex.:
                          cliente em "Iniciar Configuração" não pode ver "Boas-vindas"/"Contrato"
                          aqui, isso já ficou pra trás). */}
                      {PIPELINE_STAGES.filter(
                        (s) => PIPELINE_STAGES.indexOf(s) > PIPELINE_STAGES.indexOf(client.stage),
                      ).map(
                        (s) => (
                          <li key={s}>
                            <button
                              type="button"
                              onClick={() => advance(s)}
                              className="flex w-full items-center justify-between gap-2 px-3 py-2 text-sm text-foreground/70 hover:bg-elevate/[0.05] hover:text-foreground"
                            >
                              <span className="whitespace-nowrap">{STAGE_COLORS[s].label}</span>
                              <StageBadge stage={s} size="sm" />
                            </button>
                          </li>
                        ),
                      )}
                    </ul>
                  </div>
                )}
              </div>
              {PREV_STAGE[client.stage] && (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={regress}
                  leftIcon={<ChevronLeft className="h-3.5 w-3.5" />}
                  title={`Voltar para ${STAGE_COLORS[PREV_STAGE[client.stage]!].label}`}
                  aria-label="Voltar etapa"
                >
                  <span className="hidden sm:inline">Voltar etapa</span>
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                onClick={accessSystem}
                leftIcon={<ExternalLink className="h-3.5 w-3.5" />}
              >
                <span>Acessar<span className="hidden sm:inline"> sistema</span></span>
              </Button>
              {extraHeaderAction}
              {(canToggleTenant || canDelete) && (
                <div className="ml-auto flex items-center gap-1">
                  {canToggleTenant && client.tenantId && client.tenantServerId && (
                    <button
                      type="button"
                      onClick={() => setConfirmTenantStatus(true)}
                      aria-label={tenantIsActive ? 'Inativar tenant' : 'Ativar tenant'}
                      title={tenantIsActive ? 'Inativar tenant' : 'Ativar tenant'}
                      className={cn(
                        'rounded-md p-2.5 transition-colors lg:p-2',
                        tenantIsActive
                          ? 'text-foreground/40 hover:bg-warning/10 hover:text-warning'
                          : 'text-foreground/40 hover:bg-success/10 hover:text-success',
                      )}
                    >
                      <Power className="h-4 w-4" />
                    </button>
                  )}
                  {canDelete && (
                    <button
                      type="button"
                      onClick={() => setConfirmArchive(true)}
                      aria-label="Arquivar cliente"
                      title="Arquivar cliente"
                      className="rounded-md p-2.5 text-foreground/40 hover:bg-danger/10 hover:text-danger transition-colors lg:p-2"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        }
      >
        <Tabs
          value={tab}
          onChange={(v) => {
            setTab(v)
            setStageMenu(false)
          }}
          items={tabDefs.map((t) => ({
            value: t.value,
            label: (
              <span className="inline-flex items-center gap-1.5">
                {t.icon}
                {t.label}
              </span>
            ),
          }))}
        />

        <div className="p-4 sm:p-5">
          {tab === 'overview' && <OverviewTab client={client} />}
          {tab === 'notas' && <NotasInternasTab client={client} comLeadDoCrm={showCrmLeadTab} />}
          {tab === 'setup' && <SetupPanel client={client} onGoTo={goTo} showAdvanced />}
          {tab === 'folder' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-1.5">
                {folderDefs.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    onClick={() => setFolderTab(f.value)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors',
                      folderTab === f.value
                        ? 'bg-accent/10 text-accent ring-1 ring-accent/25'
                        : 'text-foreground/55 hover:bg-elevate/[0.06] hover:text-foreground',
                    )}
                  >
                    {f.icon}
                    {f.label}
                  </button>
                ))}
              </div>
              {folderTab === 'briefing' && <BriefingTab client={client} />}
              {folderTab === 'chatbot' && (
                <ChatbotTab client={client} onGenerated={() => markSetupItemDone(client, 'flow_generated', 'Chatbot/IA gerado')} />
              )}
              {folderTab === 'delivery' && <DeliveryTab client={client} />}
              {folderTab === 'followup' && <FollowUpTab client={client} />}
            </div>
          )}
          {tab === 'ficha' && <FichaTab client={client} />}
        </div>
      </Drawer>

      <Modal
        open={confirmArchive}
        onClose={() => setConfirmArchive(false)}
        title="Arquivar cliente"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setConfirmArchive(false)}>
              Cancelar
            </Button>
            <Button variant="danger" onClick={archive}>
              Arquivar
            </Button>
          </>
        }
      >
        <p className="text-sm text-foreground/70">
          Confirma arquivar{' '}
          <span className="font-semibold text-foreground">
            {asText(client.name)}
          </span>
          ? Ele sai do pipeline e da lista de clientes, mas você pode restaurá-lo
          ou excluí-lo permanentemente na tela <strong>Arquivados</strong>.
        </p>
      </Modal>

      <Modal
        open={confirmTenantStatus}
        onClose={() => {
          setConfirmTenantStatus(false)
          setTenantStatusConfirmText('')
        }}
        title={tenantIsActive ? 'Inativar tenant' : 'Ativar tenant'}
        size="sm"
        footer={
          <>
            <Button
              variant="secondary"
              onClick={() => {
                setConfirmTenantStatus(false)
                setTenantStatusConfirmText('')
              }}
            >
              Cancelar
            </Button>
            <Button
              variant={tenantIsActive ? 'danger' : 'primary'}
              onClick={toggleTenantStatus}
              disabled={!tenantStatusMatches}
              loading={tenantStatusBusy}
            >
              {tenantIsActive ? 'Inativar' : 'Ativar'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <p className="text-sm text-foreground/70">
            {tenantIsActive ? (
              <>
                Isso bloqueia o acesso do cliente ao sistema imediatamente. Para confirmar, digite o nome do
                tenant:
              </>
            ) : (
              <>Isso libera o acesso do cliente ao sistema novamente. Para confirmar, digite o nome do tenant:</>
            )}{' '}
            <span className="font-semibold text-foreground">{tenantName}</span>
          </p>
          <Input
            value={tenantStatusConfirmText}
            onChange={(e) => setTenantStatusConfirmText(e.target.value)}
            placeholder={tenantName}
            autoFocus
          />
        </div>
      </Modal>
    </>
  )
}

// Helper for sub-components (keeps Tailwind happy with consistent labels)
export function FieldLabel({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[11px] uppercase tracking-wider text-foreground/40">
      {children}
    </div>
  )
}

export function Section({
  title,
  children,
  action,
  className,
}: {
  title?: React.ReactNode
  children: React.ReactNode
  action?: React.ReactNode
  className?: string
}) {
  return (
    <section className={cn('rounded-xl border border-line bg-elevate/[0.02] p-4', className)}>
      {(title || action) && (
        <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
          {title && (
            <h3 className="text-sm font-medium text-foreground">{title}</h3>
          )}
          {action}
        </header>
      )}
      {children}
    </section>
  )
}

