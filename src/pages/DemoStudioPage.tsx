import * as React from 'react'
import { useSearchParams } from 'react-router-dom'
import { BarChart3, LayoutTemplate, MousePointerClick, Plus } from 'lucide-react'
import { TopBar } from '@/components/layout/TopBar'
import { Button } from '@/components/ui/Button'
import { cn } from '@/lib/utils'
import { demoStudio, type MeuAcesso } from '@/services/demoStudio'
import { DemoOverviewPage } from './DemoAnalyticsPages'
import { DemoListPage } from './DemoListPage'
import { DemoExemplosPage } from './DemoExemplosPage'

/**
 * Demo Studio numa tela só (pedido de 08/12): Visão geral, Demos e Exemplos viram abas aqui dentro (?aba=), no lugar
 * das sub-abas do menu. Leads, Links e Configurações saíram do menu (não eram usados); os links de cada demo
 * continuam no editor dela.
 */
export const ABAS_DO_DEMO_STUDIO = [
  { id: 'visao-geral', rotulo: 'Visão geral', icone: BarChart3 },
  { id: 'demos', rotulo: 'Demos', icone: MousePointerClick },
  { id: 'exemplos', rotulo: 'Exemplos', icone: LayoutTemplate },
] as const
type Aba = (typeof ABAS_DO_DEMO_STUDIO)[number]['id']

export function DemoStudioPage() {
  const [busca, setBusca] = useSearchParams()
  const pedida = busca.get('aba')
  const aba: Aba = ABAS_DO_DEMO_STUDIO.some((a) => a.id === pedida) ? (pedida as Aba) : 'visao-geral'
  const [acesso, setAcesso] = React.useState<MeuAcesso | null>(null)
  const [novaDemo, setNovaDemo] = React.useState(0)
  React.useEffect(() => { demoStudio.eu().then(setAcesso).catch(() => undefined) }, [])
  const podeEditar = acesso?.role === 'ADMIN' || acesso?.role === 'EDITOR'

  const irPara = (id: Aba) => {
    const nova = new URLSearchParams(busca)
    if (id === 'visao-geral') nova.delete('aba')
    else nova.set('aba', id)
    setBusca(nova, { replace: true })
  }

  return (
    <>
      <TopBar
        compacto
        title="Demo Studio"
        subtitle="Demos interativas por link"
        breadcrumbs={[{ label: 'Grupo NX Digital', to: '/' }, { label: 'Demo Studio' }]}
        rightSlot={podeEditar ? (
          <Button size="sm" leftIcon={<Plus className="h-4 w-4" />} onClick={() => { if (aba !== 'demos') irPara('demos'); setNovaDemo((n) => n + 1) }}>
            Nova demo
          </Button>
        ) : undefined}
      />
      <div className="px-4 pb-4 pt-2 lg:px-6">
        <div role="tablist" aria-label="Demo Studio" className="inline-flex rounded-lg border border-line bg-surface p-0.5">
          {ABAS_DO_DEMO_STUDIO.map(({ id, rotulo, icone: Icone }) => (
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
      {aba === 'visao-geral' && <DemoOverviewPage embutido />}
      {aba === 'demos' && <DemoListPage embutido abrirNovaDemo={novaDemo} />}
      {aba === 'exemplos' && <DemoExemplosPage embutido />}
    </>
  )
}
