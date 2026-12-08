import * as React from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import {
  CheckCircle2,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  KeyRound,
  Link as LinkIcon,
  PlugZap,
  Power,
  RefreshCcw,
  RotateCcw,
  Save,
  Server as ServerIcon,
  XCircle,
} from 'lucide-react'
import { toast } from 'sonner'
import { useQueryClient } from '@tanstack/react-query'
import { TopBar } from '@/components/layout/TopBar'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Badge } from '@/components/ui/Badge'
import {
  DEFAULT_SERVERS,
  ServerConfig,
  useAuthStore,
} from '@/store/authStore'
import { tenantsApi } from '@/api/tenants'
import { extractErrorMessage } from '@/api/client'
import { cn } from '@/lib/utils'
import { copyToClipboard } from '@/lib/clipboard'
import { CrmSettingsSection } from '@/components/crm/CrmSettingsSection'
import { db } from '@/services/db'

export function SettingsPage({ abas }: { abas?: React.ReactNode } = {}) {
  const qc = useQueryClient()
  const servers = useAuthStore((s) => s.servers)
  const selectedServerId = useAuthStore((s) => s.selectedServerId)
  const setSelectedServer = useAuthStore((s) => s.setSelectedServer)
  const upsertServer = useAuthStore((s) => s.upsertServer)
  const toggleServer = useAuthStore((s) => s.toggleServer)
  const resetServers = useAuthStore((s) => s.resetServers)

  /** Persist the current server list to the shared backend after any mutation. */
  const persistServers = (nextServers: typeof servers) => {
    db.saveSettings({ ...db.getSettings(), servers: nextServers } as Parameters<typeof db.saveSettings>[0])
  }

  return (
    <>
      <TopBar
        title="Configurações"
        subtitle="Servidores e integrações do painel"
      />

      {abas}

      <div className={cn('space-y-6 px-4 pb-4 sm:px-6 sm:pb-6 lg:px-8', abas ? 'pt-3' : 'pt-4 sm:pt-6')}>
        <SettingsHeader />

        <section className="space-y-4">
          <header className="flex flex-col items-start justify-between gap-3 lg:flex-row lg:items-end">
            <div>
              <h2 className="text-sm font-medium text-foreground">Servidores</h2>
              <p className="text-xs text-foreground/45">
                Cada servidor tem sua própria URL e API token. O servidor
                selecionado é usado em todas as páginas; troque pelo switcher
                no rodapé da barra lateral.
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                resetServers()
                persistServers(DEFAULT_SERVERS)
                toast.success('Servidores padrão restaurados')
              }}
              leftIcon={<RotateCcw className="h-3.5 w-3.5" />}
            >
              Restaurar padrões
            </Button>
          </header>

          <div className="grid grid-cols-1 gap-4">
            {servers.map((server) => (
              <ServerCard
                key={server.id}
                server={server}
                isSelected={server.id === selectedServerId}
                onSelect={() => setSelectedServer(server.id)}
                onSave={(next) => {
                  upsertServer(next)
                  const updated = useAuthStore.getState().servers
                  persistServers(updated)
                  qc.invalidateQueries()
                  toast.success(`Servidor "${next.name}" salvo`)
                }}
                onToggle={(enabled) => {
                  toggleServer(server.id, enabled)
                  const updated = useAuthStore.getState().servers
                  persistServers(updated)
                }}
              />
            ))}
          </div>
        </section>

        <CrmSettingsSection />
      </div>
    </>
  )
}

function SettingsHeader() {
  const servers = useAuthStore((s) => s.servers)
  const active = useAuthStore((s) =>
    s.servers.find((x) => x.id === s.selectedServerId),
  )
  const enabledCount = servers.filter((s) => s.enabled).length

  return (
    <div className="grid grid-cols-1 gap-3 rounded-xl border border-line bg-card p-4 sm:grid-cols-3">
      <Stat
        icon={<ServerIcon className="h-4 w-4 text-accent" />}
        label="Servidor ativo"
        value={active?.name ?? '—'}
        sub={active?.baseUrl}
      />
      <Stat
        icon={<Power className="h-4 w-4 text-success" />}
        label="Habilitados"
        value={`${enabledCount}/${servers.length}`}
      />
      {import.meta.env.DEV && (
        <Stat
          icon={<PlugZap className="h-4 w-4 text-warning" />}
          label="Modo"
          value="dev + proxy"
          sub="Requisições passam pelo Vite (sem CORS)"
        />
      )}
    </div>
  )
}

function Stat({
  icon,
  label,
  value,
  sub,
}: {
  icon: React.ReactNode
  label: string
  value: string
  sub?: string
}) {
  return (
    <div className="flex items-start gap-3">
      <div className="grid h-9 w-9 place-items-center rounded-lg bg-elevate/[0.04] ring-1 ring-line">
        {icon}
      </div>
      <div className="min-w-0">
        <p className="text-[11px] uppercase tracking-wider text-foreground/40">{label}</p>
        <p className="truncate text-sm font-medium text-foreground">{value}</p>
        {sub && (
          <p className="truncate text-[11px] text-foreground/40" title={sub}>
            {sub}
          </p>
        )}
      </div>
    </div>
  )
}

const serverSchema = z.object({
  name: z.string().min(1, 'Nome obrigatório'),
  baseUrl: z
    .string()
    .min(8, 'URL inválida')
    .url('URL inválida — use o formato https://…'),
  // Vazio = manter o token atual (que fica só no backend, oculto por segurança).
  apiToken: z
    .string()
    .refine((v) => v === '' || v.trim().length >= 8, 'Token muito curto (mín. 8)'),
  loginUrl: z
    .string()
    .min(8, 'URL inválida')
    .url('URL inválida — use o formato https://…'),
  enabled: z.boolean(),
})

type ServerFormValues = z.infer<typeof serverSchema>

function ServerCard({
  server,
  isSelected,
  onSelect,
  onSave,
  onToggle,
}: {
  server: ServerConfig
  isSelected: boolean
  onSelect: () => void
  onSave: (next: ServerConfig) => void
  onToggle: (enabled: boolean) => void
}) {
  const {
    register,
    handleSubmit,
    reset,
    watch,
    formState: { errors, isDirty, isValid },
  } = useForm<ServerFormValues>({
    resolver: zodResolver(serverSchema),
    mode: 'onChange',
    defaultValues: {
      name: server.name,
      baseUrl: server.baseUrl,
      apiToken: server.apiToken,
      loginUrl: server.loginUrl,
      enabled: server.enabled,
    },
  })

  const [showToken, setShowToken] = React.useState(false)
  const [testing, setTesting] = React.useState(false)
  const [testResult, setTestResult] = React.useState<
    { ok: true; count: number } | { ok: false; message: string } | null
  >(null)

  React.useEffect(() => {
    reset({
      name: server.name,
      baseUrl: server.baseUrl,
      apiToken: server.apiToken,
      loginUrl: server.loginUrl,
      enabled: server.enabled,
    })
  }, [server, reset])

  const onSubmit = (values: ServerFormValues) => {
    const next: ServerConfig = {
      ...server,
      name: values.name.trim(),
      baseUrl: values.baseUrl.replace(/\/$/, ''),
      apiToken: values.apiToken.trim(),
      loginUrl: values.loginUrl.trim().replace(/\/$/, ''),
      enabled: values.enabled,
    }
    onSave(next)
    reset({
      name: next.name,
      baseUrl: next.baseUrl,
      apiToken: next.apiToken,
      loginUrl: next.loginUrl,
      enabled: next.enabled,
    })
    setTestResult(null)
  }

  const testConnection = async () => {
    setTesting(true)
    setTestResult(null)
    const values = watch()
    const next: ServerConfig = {
      ...server,
      name: values.name.trim(),
      baseUrl: values.baseUrl.replace(/\/$/, ''),
      apiToken: values.apiToken.trim(),
      loginUrl: values.loginUrl.trim().replace(/\/$/, ''),
      enabled: values.enabled,
    }
    onSave(next)
    onSelect()
    try {
      await new Promise((r) => setTimeout(r, 60))
      const list = await tenantsApi.list(next)
      setTestResult({ ok: true, count: list.length })
      toast.success(`${next.name}: ${list.length} tenant(s)`)
    } catch (err) {
      const message = extractErrorMessage(err, 'Falha ao conectar')
      setTestResult({ ok: false, message })
      toast.error(message)
    } finally {
      setTesting(false)
    }
  }

  const copy = async (value: string, label: string) => {
    const ok = await copyToClipboard(value)
    if (ok) {
      toast.success(`${label} copiado`)
    } else {
      toast.error('Não foi possível copiar')
    }
  }

  const current = watch()

  return (
    <form
      onSubmit={handleSubmit(onSubmit)}
      className={cn(
        'rounded-xl border bg-card transition-colors',
        isSelected
          ? 'border-accent/40 ring-1 ring-accent/20'
          : 'border-line',
      )}
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-5">
        <div className="flex items-center gap-3">
          <div
            className={cn(
              'grid h-8 w-8 place-items-center rounded-lg ring-1',
              isSelected
                ? 'bg-accent/15 text-accent ring-accent/30'
                : 'bg-elevate/[0.04] text-foreground/65 ring-line',
            )}
          >
            <ServerIcon className="h-4 w-4" />
          </div>
          <div>
            <h3 className="text-sm font-medium text-foreground">{server.name}</h3>
            <p className="text-[11px] text-foreground/40">{server.id}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2 lg:flex-nowrap">
          {isSelected && (
            <Badge tone="info" dot>
              Selecionado
            </Badge>
          )}
          <label className="flex items-center gap-2 rounded-md border border-line bg-elevate/[0.02] px-2 py-1 text-[11px] text-foreground/70 cursor-pointer">
            <input
              type="checkbox"
              className="h-3.5 w-3.5 accent-[#4F8EF7]"
              {...register('enabled')}
              onChange={(e) => {
                register('enabled').onChange(e)
                onToggle(e.target.checked)
              }}
            />
            Habilitado
          </label>
          {!isSelected && (
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={onSelect}
            >
              Usar este
            </Button>
          )}
        </div>
      </header>

      <div className="space-y-4 px-4 py-4 sm:px-5">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            label="Nome"
            placeholder="Chat"
            {...register('name')}
            error={errors.name?.message}
          />
          <Input
            label="Base URL"
            placeholder="https://chatapi.nxsystems.com.br"
            leftIcon={<LinkIcon className="h-4 w-4" />}
            rightIcon={
              <button
                type="button"
                onClick={() => copy(current.baseUrl, 'URL')}
                className="pointer-events-auto text-foreground/40 hover:text-foreground/80"
                aria-label="Copiar URL"
              >
                <Copy className="h-4 w-4" />
              </button>
            }
            {...register('baseUrl')}
            error={errors.baseUrl?.message}
          />
        </div>

        <Input
          label="URL de Login (front-end)"
          placeholder="https://chat.nxsystems.com.br/login"
          leftIcon={<ExternalLink className="h-4 w-4" />}
          rightIcon={
            <button
              type="button"
              onClick={() => copy(current.loginUrl, 'URL')}
              className="pointer-events-auto text-foreground/40 hover:text-foreground/80"
              aria-label="Copiar URL"
            >
              <Copy className="h-4 w-4" />
            </button>
          }
          {...register('loginUrl')}
          error={errors.loginUrl?.message}
          hint="Aberta ao clicar em 'Acessar' nos tenants deste servidor."
        />

        <Input
          label="API Token"
          type={showToken ? 'text' : 'password'}
          autoComplete="off"
          spellCheck={false}
          leftIcon={<KeyRound className="h-4 w-4" />}
          placeholder={server.apiTokenSet ? '•••••••• (configurado)' : 'Cole o token da API'}
          rightIcon={
            <div className="pointer-events-auto flex items-center gap-2 text-foreground/40">
              <button
                type="button"
                onClick={() => setShowToken((s) => !s)}
                className="hover:text-foreground/80"
                aria-label={showToken ? 'Ocultar' : 'Mostrar'}
              >
                {showToken ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          }
          {...register('apiToken')}
          error={errors.apiToken?.message}
          hint="Por segurança o token fica só no servidor e não é exibido. Deixe em branco para manter o atual."
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={testConnection}
              loading={testing}
              leftIcon={
                !testing ? <RefreshCcw className="h-3.5 w-3.5" /> : undefined
              }
            >
              Testar conexão
            </Button>
            {testResult && (
              <span
                className={cn(
                  'inline-flex items-center gap-1.5 text-xs',
                  testResult.ok ? 'text-success' : 'text-danger',
                )}
              >
                {testResult.ok ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" /> OK —{' '}
                    {testResult.count} tenant(s)
                  </>
                ) : (
                  <>
                    <XCircle className="h-3.5 w-3.5" /> {testResult.message}
                  </>
                )}
              </span>
            )}
          </div>
          <Button
            type="submit"
            size="sm"
            disabled={!isDirty || !isValid}
            leftIcon={<Save className="h-3.5 w-3.5" />}
          >
            Salvar alterações
          </Button>
        </div>
      </div>
    </form>
  )
}
