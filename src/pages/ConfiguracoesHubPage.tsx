import * as React from 'react'
import { Loader2, Settings, ShieldCheck } from 'lucide-react'
import { useAuth } from '@/hooks/useAuth'
import { canManageUsers } from '@/services/supabase'
import { AbasDaTela, useAbaDaUrl } from '@/components/layout/AbasDaTela'
import { SettingsPage } from './SettingsPage'

const UsersPage = React.lazy(() => import('./UsersPage').then((m) => ({ default: m.UsersPage })))

/**
 * Configurações com a Equipe dentro (pedido de 08/12): /settings e /settings?aba=equipe. O endereço antigo /users
 * leva pra cá. A aba Equipe continua só de administrador, como a tela antiga.
 */
const ABAS = [
  { id: 'configuracoes', rotulo: 'Configurações', icone: Settings },
  { id: 'equipe', rotulo: 'Equipe', icone: ShieldCheck },
] as const
type Aba = (typeof ABAS)[number]['id']

export function ConfiguracoesHubPage() {
  const { profile } = useAuth()
  const liberadas: Aba[] = canManageUsers(profile?.role) ? ['configuracoes', 'equipe'] : ['configuracoes']
  const [aba, irPara] = useAbaDaUrl<Aba>(liberadas)
  const abas = liberadas.length > 1
    ? <AbasDaTela rotulo="Configurações" abas={ABAS.filter((a) => liberadas.includes(a.id))} ativa={aba} onChange={irPara} />
    : undefined

  if (aba === 'equipe') {
    return (
      <React.Suspense
        fallback={
          <div className="grid min-h-[40vh] place-items-center text-sm text-foreground/55">
            <Loader2 className="h-4 w-4 animate-spin" />
          </div>
        }
      >
        <UsersPage abas={abas} />
      </React.Suspense>
    )
  }
  return <SettingsPage abas={abas} />
}
