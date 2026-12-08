import * as React from 'react'
import { Loader2, Radio, Users } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { AbasDaTela, useAbaDaUrl } from '@/components/layout/AbasDaTela'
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
  const liberadas = abasLiberadas(profile?.role, profile?.menuAccess)
  const [aba, irPara] = useAbaDaUrl<Aba>(liberadas)
  const abas = (
    <AbasDaTela rotulo="Clientes" abas={ABAS_DE_CLIENTES.filter((a) => liberadas.includes(a.id))} ativa={aba} onChange={irPara} />
  )

  if (aba === 'canais') {
    return (
      <React.Suspense
        fallback={
          <div className="grid min-h-[40vh] place-items-center text-sm text-foreground/55">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        }
      >
        <CanaisPage abas={liberadas.length > 1 ? abas : undefined} />
      </React.Suspense>
    )
  }
  return <ClientsPage abas={liberadas.length > 1 ? abas : undefined} />
}
