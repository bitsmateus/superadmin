import * as React from 'react'
import { Bell, Loader2, Newspaper } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { AbasDaTela, useAbaDaUrl } from '@/components/layout/AbasDaTela'
import { FollowUpsPage } from './FollowUpsPage'

const ComunicadosPage = React.lazy(() => import('./ComunicadosPage').then((m) => ({ default: m.ComunicadosPage })))

/**
 * Follow-ups e Comunicados numa tela só (pedido de 08/12), cada um numa aba: /followups e /followups?aba=comunicados.
 * O endereço antigo /comunicados leva pra cá. Cada aba segue a marca dela em Permissões.
 */
export const ABAS_DE_FOLLOWUPS = [
  { id: 'followups', rotulo: 'Follow-ups', icone: Bell, marca: 'followups' },
  { id: 'comunicados', rotulo: 'Comunicados', icone: Newspaper, marca: 'comunicados' },
] as const
type Aba = (typeof ABAS_DE_FOLLOWUPS)[number]['id']

export function abasDeFollowupsLiberadas(role: string | undefined, menuAccess: readonly string[] | undefined): Aba[] {
  if (role === 'admin') return ABAS_DE_FOLLOWUPS.map((a) => a.id)
  const marcas = new Set(menuAccess ?? [])
  return ABAS_DE_FOLLOWUPS.filter((a) => marcas.has(a.marca)).map((a) => a.id)
}

export function FollowUpsHubPage() {
  const { profile } = useAuth()
  const liberadas = abasDeFollowupsLiberadas(profile?.role, profile?.menuAccess)
  const [aba, irPara] = useAbaDaUrl<Aba>(liberadas)
  const abas = (
    <AbasDaTela rotulo="Follow-ups e Comunicados" abas={ABAS_DE_FOLLOWUPS.filter((a) => liberadas.includes(a.id))} ativa={aba} onChange={irPara} />
  )

  if (aba === 'comunicados') {
    return (
      <React.Suspense
        fallback={
          <div className="grid min-h-[40vh] place-items-center text-sm text-foreground/55">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        }
      >
        <ComunicadosPage abas={liberadas.length > 1 ? abas : undefined} />
      </React.Suspense>
    )
  }
  return <FollowUpsPage abas={liberadas.length > 1 ? abas : undefined} />
}
