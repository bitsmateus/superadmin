import * as React from 'react'
import { useSearchParams } from 'react-router-dom'
import { Loader2, Radio, Users } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { cn } from '@/lib/utils'
import { ClientsPage } from './ClientsPage'

const CanaisPage = React.lazy(() => import('./CanaisPage').then((m) => ({ default: m.CanaisPage })))

/**
 * Clientes, Tenants e Canais numa tela só (pedido de 08/12). A aba "Clientes" é a lista unificada (cliente do CRM
 * com o tenant dele, e o tenant que ainda não tem cliente); "Canais" é a antiga tela de Canais, aqui dentro (?aba=canais).
 * Os endereços antigos /tenants e /canais levam pra cá.
 */
export const ABAS_DE_CLIENTES = [
  { id: 'clientes', rotulo: 'Clientes e tenants', icone: Users, marcas: ['clientes', 'tenants'] },
  { id: 'canais', rotulo: 'Canais', icone: Radio, marcas: ['canais'] },
] as const
type Aba = (typeof ABAS_DE_CLIENTES)[number]['id']

/** Abas que a pessoa enxerga: admin vê todas; o resto, pela marca de Permissões (Clientes/Tenants, Canais). */
export function abasLiberadas(role: string | undefined, menuAccess: readonly string[] | undefined): Aba[] {
  if (role === 'admin') return ABAS_DE_CLIENTES.map((a) => a.id)
  const marcas = new Set(menuAccess ?? [])
  return ABAS_DE_CLIENTES.filter((a) => a.marcas.some((m) => marcas.has(m))).map((a) => a.id)
}

export function ClientesHubPage() {
  const { profile } = useAuth()
  const [busca, setBusca] = useSearchParams()
  const liberadas = abasLiberadas(profile?.role, profile?.menuAccess)
  const pedida = busca.get('aba')
  const aba: Aba = liberadas.includes(pedida as Aba) ? (pedida as Aba) : liberadas[0] ?? 'clientes'

  const irPara = (id: Aba) => {
    const nova = new URLSearchParams(busca)
    if (id === 'clientes') nova.delete('aba')
    else nova.set('aba', id)
    setBusca(nova, { replace: true })
  }

  const abas =
    liberadas.length > 1 ? (
      <div className="px-4 pt-2 sm:px-6 lg:px-8">
        <div role="tablist" aria-label="Clientes" className="inline-flex rounded-lg border border-line bg-surface p-0.5">
          {ABAS_DE_CLIENTES.filter((a) => liberadas.includes(a.id)).map(({ id, rotulo, icone: Icone }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={aba === id}
              onClick={() => irPara(id)}
              className={cn(
                'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors',
                aba === id ? 'bg-elevate/[0.07] text-foreground' : 'text-foreground/55 hover:text-foreground',
              )}
            >
              <Icone className={cn('h-4 w-4', aba === id ? 'text-accent' : 'text-foreground/45')} />
              {rotulo}
            </button>
          ))}
        </div>
      </div>
    ) : null

  if (aba === 'canais') {
    return (
      <React.Suspense
        fallback={
          <div className="grid min-h-[40vh] place-items-center text-sm text-foreground/55">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        }
      >
        <CanaisPage abas={abas} />
      </React.Suspense>
    )
  }
  return <ClientsPage abas={abas} />
}
