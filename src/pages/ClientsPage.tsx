import * as React from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import {
  Archive,
  ArrowRight,
  Building2,
  CreditCard,
  Download,
  Edit3,
  ExternalLink,
  FileSpreadsheet,
  Phone,
  PlusCircle,
  Search,
  Server as ServerIcon,
  Trash2,
  User as UserIcon,
  UserCircle2,
} from 'lucide-react'
import { toast } from 'sonner'
import { TopBar } from '@/components/layout/TopBar'
import { ServerFilter } from '@/components/layout/ServerFilter'
import { useSupportViewValue, useSupportViewText } from '@/components/support/SupportViewContext'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { Modal } from '@/components/ui/Modal'
import { Badge } from '@/components/ui/Badge'
import { EmptyState } from '@/components/ui/EmptyState'
import { Table, THead, TBody, TR, TH, TD } from '@/components/ui/Table'
import { StageBadge } from '@/components/crm/StageBadge'
import { ClientDrawer } from '@/components/crm/ClientDrawerLazy'
import { TenantImportModal } from '@/components/tenants/TenantImportModal'
import { OnboardingWizard } from '@/components/tenants/OnboardingWizard'
import { MenuDaLinha, useAcoesDoTenant, type ItemDoMenu } from '@/components/tenants/AcoesDoTenant'
import { PIPELINE_STAGES, STAGE_COLORS } from '@/constants/stageColors'
import { useClients } from '@/hooks/useClients'
import { useAllTenants, type TaggedTenant } from '@/hooks/useTenants'
import { useServerFilter } from '@/hooks/useServerFilter'
import { useAuth } from '@/hooks/useAuth'
import { useAuthStore } from '@/store/authStore'
import { db } from '@/services/db'
import { canSeeFinancials, canDeleteClient } from '@/services/supabase'
import { downloadCsv } from '@/lib/csv'
import {
  GRUPOS_CONFIG,
  atendeFiltroConfig,
  contarPorTag,
  tagsDoCliente,
  type TagConfig,
} from '@/lib/filtroConfigCliente'
import { asText, initials, isTenantActive, normalizeText } from '@/lib/utils'
import { daysSince, timeAgo } from '@/lib/time'
import type { Client, PipelineStage } from '@/types/client'
import { cn } from '@/lib/utils'

const newClientSchema = z.object({
  name: z.string().min(2, 'Mínimo 2 caracteres'),
  company: z.string().min(2, 'Mínimo 2 caracteres'),
  phone: z.string().min(8, 'Telefone inválido'),
})

type NewClientValues = z.infer<typeof newClientSchema>

/** Etapa do Pipeline, "todos" ou só os tenants do servidor que ainda não têm cliente no CRM. */
type FiltroEtapa = PipelineStage | 'all' | 'sem_crm'
type FiltroStatus = 'all' | 'active' | 'inactive' | 'sem_tenant'

/**
 * Uma linha da lista unificada (pedido de 08/12: Clientes e Tenants numa tela só). O cliente do CRM traz o tenant
 * ligado a ele (servidor Chat/App/Web e status); o tenant que ainda não tem cliente no CRM entra como linha própria.
 */
type Linha =
  | { tipo: 'cliente'; chave: string; cliente: Client; tenant: TaggedTenant | null }
  | { tipo: 'tenant'; chave: string; tenant: TaggedTenant }

const chaveDoTenant = (serverId: string, id: string | number) => `${serverId}:${String(id)}`

function textoDoTenant(t: TaggedTenant): string {
  return [t.name, t.domain, t.email, t.identity, t._serverName].map((x) => asText(x)).join(' ')
}

export function ClientsPage({ abas }: { abas?: React.ReactNode } = {}) {
  const clients = useClients()
  const tenantsQ = useAllTenants()
  const allTenants = tenantsQ.data
  const { profile } = useAuth()
  const seeFinancials = canSeeFinancials(profile)
  const canDelete = canDeleteClient(profile?.role)
  // Criar/editar/excluir tenant segue a marca "Tenants" de Permissões (admin pode tudo).
  const mexeEmTenant = profile?.role === 'admin' || (profile?.menuAccess ?? []).includes('tenants')
  const enabledServers = useAuthStore((s) => s.servers.filter((x) => x.enabled))
  const acoesTenant = useAcoesDoTenant()

  const onArchive = (id: string, label: string) => {
    const ok = window.confirm(
      `Arquivar "${label}"?\n\n` +
        'O cliente sai do pipeline e da lista, mas pode ser restaurado ou ' +
        'excluído permanentemente na tela "Arquivados".',
    )
    if (!ok) return
    db.archiveClient(id)
    toast.success('Cliente arquivado')
  }
  const [search, setSearch] = React.useState(useSupportViewText('search'))
  const [stageFilter, setStageFilter] = React.useState<FiltroEtapa>(
    useSupportViewValue<FiltroEtapa>('stageFilter', 'all'),
  )
  const [statusFilter, setStatusFilter] = React.useState<FiltroStatus>(
    useSupportViewValue<FiltroStatus>('statusFilter', 'all'),
  )
  const { selected: serverFilter, setSelected: setServerFilter } = useServerFilter()
  const todosOsServidores = enabledServers.every((s) => serverFilter.has(s.id))
  const [configFilter, setConfigFilter] = React.useState<ReadonlySet<TagConfig>>(() => new Set())
  const toggleConfig = (tag: TagConfig) =>
    setConfigFilter((atual) => {
      const next = new Set(atual)
      if (!next.delete(tag)) next.add(tag)
      return next
    })
  const [openNew, setOpenNew] = React.useState(false)
  const [wizardOpen, setWizardOpen] = React.useState(false)
  const [openClientId, setOpenClientId] = React.useState<string | null>(null)

  // ?open=<id> abre o drawer direto (vindo de outras páginas, ex.: /financeiro).
  const [searchParams, setSearchParams] = useSearchParams()
  React.useEffect(() => {
    const id = searchParams.get('open')
    if (!id) return
    setOpenClientId(id)
    // remove o param sem entrar na history pra não voltar ao "?open=" depois
    const next = new URLSearchParams(searchParams)
    next.delete('open')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])
  const [importOpen, setImportOpen] = React.useState(false)

  // Cliente ↔ tenant pelo vínculo salvo no cliente (servidor + id do tenant), o mesmo que a importação usa.
  const tenantPorChave = React.useMemo(
    () => new Map(allTenants.map((t) => [chaveDoTenant(t._serverId, t.id), t])),
    [allTenants],
  )
  const tenantDoCliente = React.useCallback(
    (c: Client) => (c.tenantServerId && c.tenantId ? tenantPorChave.get(chaveDoTenant(c.tenantServerId, c.tenantId)) ?? null : null),
    [tenantPorChave],
  )
  const tenantsForaDoCrm = React.useMemo(() => {
    const ligados = new Set(
      clients.filter((c) => c.tenantServerId && c.tenantId).map((c) => chaveDoTenant(c.tenantServerId!, c.tenantId!)),
    )
    return allTenants.filter((t) => !ligados.has(chaveDoTenant(t._serverId, t.id)))
  }, [allTenants, clients])
  const unlinkedCount = tenantsForaDoCrm.length

  const tagsPorCliente = React.useMemo(
    () => new Map(clients.map((c) => [c.id, tagsDoCliente(c)])),
    [clients],
  )

  // Servidor e status do tenant valem pras duas linhas; quem não tem tenant só aparece com "Todos" servidores.
  const passaServidorEStatus = React.useCallback(
    (t: TaggedTenant | null) => {
      if (!todosOsServidores && (!t || !serverFilter.has(t._serverId))) return false
      if (statusFilter === 'sem_tenant') return !t
      if (statusFilter === 'active') return !!t && isTenantActive(t)
      if (statusFilter === 'inactive') return !!t && !isTenantActive(t)
      return true
    },
    [todosOsServidores, serverFilter, statusFilter],
  )

  // Etapa + busca + servidor/status; o filtro de configuração entra depois pra contagem de cada opção sair daqui.
  const linhasSemConfig = React.useMemo<Linha[]>(() => {
    // Busca insensível a acento e maiúsculas ("João" == "joao").
    const q = normalizeText(search)
    const linhas: Linha[] = []
    if (stageFilter !== 'sem_crm') {
      for (const c of clients) {
        if (stageFilter !== 'all' && c.stage !== stageFilter) continue
        const tenant = tenantDoCliente(c)
        if (!passaServidorEStatus(tenant)) continue
        if (q) {
          const blob = normalizeText(
            [c.name, c.company, c.email, c.responsavel, c.responsavelComercial, c.responsavelEntrega, tenant ? textoDoTenant(tenant) : '']
              .filter(Boolean)
              .join(' '),
          )
          if (!blob.includes(q)) continue
        }
        linhas.push({ tipo: 'cliente', chave: c.id, cliente: c, tenant })
      }
    }
    if (stageFilter === 'all' || stageFilter === 'sem_crm') {
      for (const t of tenantsForaDoCrm) {
        if (!passaServidorEStatus(t)) continue
        if (q && !normalizeText(textoDoTenant(t)).includes(q)) continue
        linhas.push({ tipo: 'tenant', chave: chaveDoTenant(t._serverId, t.id), tenant: t })
      }
    }
    return linhas
  }, [clients, tenantsForaDoCrm, search, stageFilter, tenantDoCliente, passaServidorEStatus])

  const clientesDaLista = React.useMemo(
    () => linhasSemConfig.flatMap((l) => (l.tipo === 'cliente' ? [l.cliente] : [])),
    [linhasSemConfig],
  )

  // Filtro de configuração (do briefing) só existe pra cliente do CRM: com ele ligado, tenant sem cliente sai.
  const filtered = React.useMemo(
    () =>
      configFilter.size === 0
        ? linhasSemConfig
        : linhasSemConfig.filter((l) => l.tipo === 'cliente' && atendeFiltroConfig(tagsPorCliente.get(l.cliente.id)!, configFilter)),
    [linhasSemConfig, tagsPorCliente, configFilter],
  )

  const configCounts = React.useMemo(
    () => contarPorTag(clientesDaLista.map((c) => tagsPorCliente.get(c.id)!), configFilter),
    [clientesDaLista, tagsPorCliente, configFilter],
  )
  const semConfig = clientesDaLista.filter((c) => tagsPorCliente.get(c.id)!.size === 0).length

  const onExportExcel = () => {
    if (filtered.length === 0) {
      toast.error('Nenhum cliente para exportar')
      return
    }
    const rows = filtered.map((l) =>
      l.tipo === 'cliente'
        ? [asText(l.cliente.name), asText(l.cliente.phone)]
        : [asText(l.tenant.name), asText(l.tenant.phone)],
    )
    downloadCsv(`clientes_${new Date().toISOString().slice(0, 10)}.csv`, ['nome', 'telefone'], rows)
    toast.success(`${filtered.length} cliente(s) exportado(s)`)
  }

  const stageCounts = React.useMemo(() => {
    const counts: Record<string, number> = { all: clients.length + tenantsForaDoCrm.length }
    for (const c of clients)
      counts[c.stage] = (counts[c.stage] ?? 0) + 1
    return counts
  }, [clients, tenantsForaDoCrm])

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors, isValid },
  } = useForm<NewClientValues>({
    resolver: zodResolver(newClientSchema),
    mode: 'onChange',
  })

  const onCreate = (values: NewClientValues) => {
    const client = db.createClient({
      name: values.name.trim(),
      company: values.company.trim(),
      email: '',
      phone: values.phone.trim(),
      responsavel: undefined,
    })
    toast.success(`Cliente "${client.name}" criado`)
    setOpenNew(false)
    reset()
    setOpenClientId(client.id)
  }

  const itensDoTenant = (t: TaggedTenant): ItemDoMenu[] => [
    { rotulo: 'Ver tenant', icone: ArrowRight, to: `/tenants/${t._serverId}/${t.id}` },
    ...(mexeEmTenant
      ? [
          { rotulo: 'Editar tenant', icone: Edit3, onClick: () => acoesTenant.editar(t) },
          ...(canDelete ? [{ rotulo: 'Excluir tenant', icone: Trash2, onClick: () => acoesTenant.excluir(t), perigo: true }] : []),
        ]
      : []),
  ]

  const subtitulo = [
    `${clients.length} cliente(s) no CRM`,
    allTenants.length ? `${allTenants.length} tenant(s) em ${enabledServers.length} servidor(es)` : '',
  ]
    .filter(Boolean)
    .join(' · ')

  return (
    <>
      <TopBar
        title="Clientes"
        subtitle={subtitulo}
        rightSlot={
          <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
            <Button
              variant="secondary"
              onClick={onExportExcel}
              leftIcon={<FileSpreadsheet className="h-4 w-4" />}
              aria-label="Exportar Excel"
            >
              <span className="hidden lg:inline">Exportar Excel</span>
            </Button>
            <Button
              variant="secondary"
              onClick={() => setImportOpen(true)}
              disabled={allTenants.length === 0}
              leftIcon={<Download className="h-4 w-4" />}
              aria-label="Importar tenants"
            >
              <span className="hidden lg:inline">Importar tenants</span>
            </Button>
            {mexeEmTenant && (
              <Button
                variant="secondary"
                onClick={() => setWizardOpen(true)}
                leftIcon={<ServerIcon className="h-4 w-4" />}
                aria-label="Novo tenant"
              >
                <span className="hidden lg:inline">Novo tenant</span>
              </Button>
            )}
            <Button
              onClick={() => setOpenNew(true)}
              leftIcon={<PlusCircle className="h-4 w-4" />}
            >
              Novo cliente
            </Button>
          </div>
        }
      />

      {abas}

      <div className={cn('px-4 pb-4 sm:px-6 sm:pb-6 lg:px-8', abas ? 'pt-3' : 'pt-4 sm:pt-6')}>
        <div className="mb-3 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex flex-1 flex-wrap items-center gap-3 lg:flex-nowrap">
            <Input
              placeholder="Buscar por nome, empresa, e-mail, domínio…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              leftIcon={<Search className="h-4 w-4" />}
              containerClassName="sm:max-w-sm"
            />
            <Select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as FiltroStatus)}
              options={[
                { value: 'all', label: 'Todos status' },
                { value: 'active', label: 'Tenant ativo' },
                { value: 'inactive', label: 'Tenant inativo' },
                { value: 'sem_tenant', label: 'Sem tenant' },
              ]}
              className="sm:max-w-[180px]"
              aria-label="Status do tenant"
            />
          </div>
          <ServerFilter
            selected={serverFilter}
            onChange={setServerFilter}
            className="flex-wrap lg:flex-nowrap"
          />
        </div>

        <div className="mb-4 flex flex-wrap items-center gap-1.5">
          <StageChip
            active={stageFilter === 'all'}
            onClick={() => setStageFilter('all')}
            label={`Todos · ${stageCounts.all ?? 0}`}
          />
          {PIPELINE_STAGES.map((s) => (
            <StagePillFilter
              key={s}
              stage={s}
              active={stageFilter === s}
              count={stageCounts[s] ?? 0}
              onClick={() => setStageFilter(s)}
            />
          ))}
          {unlinkedCount > 0 && (
            <StageChip
              active={stageFilter === 'sem_crm'}
              onClick={() => setStageFilter('sem_crm')}
              label={`Fora do CRM · ${unlinkedCount}`}
            />
          )}
        </div>

        <div className="mb-4 space-y-2 rounded-xl border border-line bg-surface px-4 py-3">
          {GRUPOS_CONFIG.map((g) => (
            <div key={g.grupo} className="flex flex-wrap items-center gap-1.5">
              <span className="w-20 shrink-0 text-[11px] text-foreground/40">{g.label}</span>
              {g.opcoes.map((o) => (
                <StageChip
                  key={o.tag}
                  active={configFilter.has(o.tag)}
                  onClick={() => toggleConfig(o.tag)}
                  label={`${o.label} · ${configCounts.get(o.tag) ?? 0}`}
                />
              ))}
            </div>
          ))}
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2 text-[11px] text-foreground/45">
            <span>
              Com base na configuração do briefing
              {semConfig > 0 && ` · ${semConfig} sem nada marcado`}
            </span>
            {configFilter.size > 0 && (
              <span className="flex items-center gap-2">
                <span className="text-foreground/70">{filtered.length} cliente(s) no filtro</span>
                <button
                  type="button"
                  onClick={() => setConfigFilter(new Set())}
                  className="font-medium text-accent hover:underline"
                >
                  Limpar
                </button>
              </span>
            )}
          </div>
        </div>

        {unlinkedCount > 0 && stageFilter !== 'sem_crm' && (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-accent/30 bg-accent/[0.06] px-4 py-3">
            <div className="flex items-center gap-3 min-w-0">
              <ServerIcon className="h-4 w-4 shrink-0 text-accent" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {unlinkedCount} tenant{unlinkedCount !== 1 ? 's' : ''} no servidor sem vínculo no CRM
                </p>
                <p className="text-xs text-foreground/55">
                  Aparecem na lista como "Fora do CRM". Importe como clientes na etapa "Ativo" para acompanhar financeiro e histórico.
                </p>
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <Button size="sm" variant="secondary" onClick={() => setStageFilter('sem_crm')}>
                Ver
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() => setImportOpen(true)}
                leftIcon={<Download className="h-3.5 w-3.5" />}
              >
                Importar
              </Button>
            </div>
          </div>
        )}

        {tenantsQ.errorsByServer.length > 0 && (
          <div className="mb-3 rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-[12px] text-warning">
            Não deu pra ler os tenants de:{' '}
            {tenantsQ.errorsByServer.map((e) => e.server.name).join(', ')} — verifique tokens em Configurações.
          </div>
        )}

        {filtered.length === 0 ? (
          <EmptyState
            icon={<UserIcon className="h-5 w-5" />}
            title={
              clients.length === 0 && allTenants.length === 0
                ? 'Nenhum cliente ainda'
                : 'Nada encontrado'
            }
            description={
              clients.length === 0 && allTenants.length === 0
                ? 'Crie seu primeiro cliente para começar o onboarding.'
                : 'Tente outra busca ou limpe os filtros.'
            }
            action={
              clients.length === 0 && allTenants.length === 0 ? (
                <Button
                  onClick={() => setOpenNew(true)}
                  leftIcon={<PlusCircle className="h-4 w-4" />}
                >
                  Criar cliente
                </Button>
              ) : undefined
            }
          />
        ) : (
          <Table>
            <THead>
              <tr>
                <TH>Nome</TH>
                <TH>Empresa</TH>
                <TH>Etapa</TH>
                <TH>Sistema</TH>
                <TH className="hidden xl:table-cell">Dias no sistema</TH>
                <TH className="hidden lg:table-cell">Próxima ação</TH>
                <TH className="text-right">Ações</TH>
              </tr>
            </THead>
            <TBody>
              {filtered.map((l) =>
                l.tipo === 'cliente' ? (
                  <LinhaDoCliente
                    key={l.chave}
                    c={l.cliente}
                    tenant={l.tenant}
                    seeFinancials={seeFinancials}
                    onAbrir={() => setOpenClientId(l.cliente.id)}
                    onAcessar={l.tenant ? () => acoesTenant.abrirSistema(l.tenant!) : undefined}
                    itens={[
                      ...(l.tenant ? itensDoTenant(l.tenant) : []),
                      ...(canDelete
                        ? (['separador', { rotulo: 'Arquivar cliente', icone: Archive, onClick: () => onArchive(l.cliente.id, l.cliente.company || l.cliente.name), perigo: true }] as ItemDoMenu[])
                        : []),
                    ]}
                  />
                ) : (
                  <TR key={l.chave}>
                    <TD>
                      <div className="flex items-center gap-3">
                        <div className="grid h-8 w-8 place-items-center rounded-full border border-dashed border-line text-foreground/40">
                          <ServerIcon className="h-3.5 w-3.5" />
                        </div>
                        <div className="min-w-0">
                          <Link
                            to={`/tenants/${l.tenant._serverId}/${l.tenant.id}`}
                            className="text-sm font-medium text-foreground hover:text-accent"
                          >
                            {asText(l.tenant.name, '—')}
                          </Link>
                          <div className="text-[11px] text-foreground/40">{asText(l.tenant.domain) || asText(l.tenant.email)}</div>
                        </div>
                      </div>
                    </TD>
                    <TD className="text-foreground/35">—</TD>
                    <TD>
                      <span className="inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-medium text-foreground/55 ring-1 ring-line">
                        Fora do CRM
                      </span>
                    </TD>
                    <TD>
                      <SistemaDoTenant tenant={l.tenant} />
                    </TD>
                    <TD className="hidden text-foreground/60 xl:table-cell">
                      {l.tenant.created_at ? `${daysSince(l.tenant.created_at)} dia(s)` : '—'}
                    </TD>
                    <TD className="hidden text-foreground/60 lg:table-cell">Importar para o CRM</TD>
                    <TD className="text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <BotaoAcessar onClick={() => acoesTenant.abrirSistema(l.tenant)} nome={asText(l.tenant.name)} />
                        <Button size="sm" variant="secondary" onClick={() => setImportOpen(true)}>
                          Importar
                        </Button>
                        <MenuDaLinha itens={itensDoTenant(l.tenant)} />
                      </div>
                    </TD>
                  </TR>
                ),
              )}
            </TBody>
          </Table>
        )}
      </div>

      <Modal
        open={openNew}
        onClose={() => {
          setOpenNew(false)
          reset()
        }}
        title="Novo cliente"
        description="Crie o cliente — começa na etapa 'Boas-vindas'. Você pode avançar pela pipeline depois."
        size="md"
      >
        <form
          onSubmit={handleSubmit(onCreate)}
          className="grid grid-cols-1 gap-4 sm:grid-cols-2"
        >
          <div className="sm:col-span-2">
            <Input
              label="Nome *"
              leftIcon={<UserCircle2 className="h-4 w-4" />}
              {...register('name')}
              error={errors.name?.message}
            />
          </div>
          <div className="sm:col-span-2">
            <Input
              label="Empresa *"
              leftIcon={<Building2 className="h-4 w-4" />}
              {...register('company')}
              error={errors.company?.message}
            />
          </div>
          <div className="sm:col-span-2">
            <Input
              label="Telefone *"
              leftIcon={<Phone className="h-4 w-4" />}
              {...register('phone')}
              error={errors.phone?.message}
            />
          </div>
          <div className="sm:col-span-2 mt-2 flex items-center justify-end gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setOpenNew(false)
                reset()
              }}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={!isValid}>
              Criar cliente
            </Button>
          </div>
        </form>
      </Modal>

      <TenantImportModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        tenants={allTenants}
      />

      <OnboardingWizard open={wizardOpen} onClose={() => setWizardOpen(false)} />

      {acoesTenant.modais}

      <ClientDrawer
        clientId={openClientId}
        onClose={() => setOpenClientId(null)}
      />
    </>
  )
}

/** Servidor do tenant (Chat/App/Web) e se está ativo; "Sem tenant" quando o cliente ainda não tem um. */
function SistemaDoTenant({ tenant }: { tenant: TaggedTenant | null }) {
  if (!tenant) return <span className="text-[11px] text-foreground/35">Sem tenant</span>
  const ativo = isTenantActive(tenant)
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <Badge tone="info">{asText(tenant._serverName)}</Badge>
      <Badge tone={ativo ? 'success' : 'danger'} dot>
        {ativo ? 'Ativo' : 'Inativo'}
      </Badge>
    </div>
  )
}

function BotaoAcessar({ onClick, nome }: { onClick: () => void; nome: string }) {
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation()
        onClick()
      }}
      title="Abrir o sistema do cliente"
      className="inline-flex items-center gap-1.5 rounded-md bg-accent/10 px-2.5 py-2 text-xs font-medium text-accent ring-1 ring-accent/20 transition-colors hover:bg-accent/20 hover:ring-accent/40 lg:py-1.5"
      aria-label={`Acessar ${nome}`}
    >
      <ExternalLink className="h-3.5 w-3.5" />
      Acessar
    </button>
  )
}

function LinhaDoCliente({
  c,
  tenant,
  seeFinancials,
  onAbrir,
  onAcessar,
  itens,
}: {
  c: Client
  tenant: TaggedTenant | null
  seeFinancials: boolean
  onAbrir: () => void
  onAcessar?: () => void
  itens: ItemDoMenu[]
}) {
  const days = daysSince(c.createdAt)
  return (
    <TR className="cursor-pointer" onClick={onAbrir}>
      <TD>
        <div className="flex items-center gap-3">
          <div className="grid h-8 w-8 place-items-center rounded-full bg-elevate/[0.04] text-[11px] font-medium text-foreground/80 ring-1 ring-line">
            {initials(c.name) || <UserCircle2 className="h-4 w-4" />}
          </div>
          <div>
            <div className="text-sm font-medium text-foreground">{asText(c.name, '—')}</div>
            <div className="text-[11px] text-foreground/40">{asText(c.email)}</div>
          </div>
        </div>
      </TD>
      <TD>
        <div className="text-foreground/85">{asText(c.company)}</div>
        {seeFinancials && (
          <div className="mt-1 flex flex-wrap items-center gap-1.5">
            {c.monthlyValue ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-success/10 px-1.5 py-0.5 text-[11px] font-medium text-success ring-1 ring-success/20">
                R$ {c.monthlyValue.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}
                <span className="font-normal text-success/60">/mês</span>
              </span>
            ) : null}
            {c.asaasCustomerId ? (
              <span className="inline-flex items-center gap-1 rounded-md bg-accent/10 px-1.5 py-0.5 text-[11px] font-medium text-accent ring-1 ring-accent/20">
                <CreditCard className="h-2.5 w-2.5" />
                Asaas
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 rounded-md bg-elevate/[0.04] px-1.5 py-0.5 text-[11px] text-foreground/35 ring-1 ring-elevate/10">
                <CreditCard className="h-2.5 w-2.5" />
                Sem Asaas
              </span>
            )}
          </div>
        )}
      </TD>
      <TD>
        <StageBadge stage={c.stage} sistemaInativo={Boolean(tenant) && !isTenantActive(tenant!)} />
      </TD>
      <TD>
        <SistemaDoTenant tenant={tenant} />
      </TD>
      <TD className="hidden text-foreground/60 xl:table-cell">{days} dia(s)</TD>
      <TD className="hidden text-foreground/60 lg:table-cell">{summarizeNextAction(c)}</TD>
      <TD className="text-right">
        <div className="inline-flex items-center gap-1.5">
          {onAcessar && <BotaoAcessar onClick={onAcessar} nome={asText(c.company || c.name)} />}
          <Button
            size="sm"
            variant="secondary"
            onClick={(e) => {
              e.stopPropagation()
              onAbrir()
            }}
          >
            Abrir
          </Button>
          <MenuDaLinha itens={itens} />
        </div>
      </TD>
    </TR>
  )
}

function StageChip({
  label,
  active,
  onClick,
}: {
  label: string
  active: boolean
  onClick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'rounded-md px-2 py-1 text-[11px] font-medium transition-colors',
        active
          ? 'bg-accent/15 text-accent ring-1 ring-accent/30'
          : 'text-foreground/55 hover:bg-elevate/[0.04] hover:text-foreground',
      )}
    >
      {label}
    </button>
  )
}

function StagePillFilter({
  stage,
  active,
  count,
  onClick,
}: {
  stage: PipelineStage
  active: boolean
  count: number
  onClick: () => void
}) {
  const style = STAGE_COLORS[stage]
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-[11px] font-medium transition-all',
        !active && 'text-foreground/55 hover:bg-elevate/[0.04] hover:text-foreground',
      )}
      style={
        active
          ? {
              background: style.bg,
              color: style.text,
              boxShadow: `inset 0 0 0 1px ${style.ring}`,
            }
          : undefined
      }
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ background: style.dot }}
      />
      {style.label} · {count}
    </button>
  )
}

function summarizeNextAction(c: Client): string {
  switch (c.stage) {
    case 'welcome':
      return 'Enviar contrato'
    case 'contract':
      return c.contractSentAt
        ? 'Aguardar assinatura'
        : 'Enviar link do contrato'
    case 'briefing':
      if (c.briefingStatus === 'not_sent' || !c.briefingStatus)
        return 'Gerar link de briefing'
      if (c.briefingStatus === 'sent') return 'Aguardar preenchimento'
      if (c.briefingStatus === 'filled') return 'Revisar briefing'
      if (c.briefingStatus === 'revision') return 'Pedido de revisão'
      if (c.briefingStatus === 'approved') return 'Iniciar configuração'
      return 'Briefing'
    case 'setup':
      return 'Concluir configuração'
    case 'delivery':
      return 'Finalizar checklist e entregar'
    case 'delivered': {
      const next = c.followUps.find((f) => !f.sentAt)
      const dias = daysSince(c.stageUpdatedAt ?? c.createdAt)
      if (dias >= 30) return 'Mover para Ativo (entregue há 30+ dias)'
      if (next) return `Acompanhamento · follow-up dia ${next.dayNumber}`
      return 'Em acompanhamento (Entregas Recentes)'
    }
    case 'active': {
      const next = c.followUps.find((f) => !f.sentAt)
      if (next) return `Follow-up dia ${next.dayNumber} · ${timeAgo(next.scheduledFor)}`
      return 'Sem follow-ups pendentes'
    }
    case 'churned':
      return 'Cliente cancelado'
    default:
      return '—'
  }
}
