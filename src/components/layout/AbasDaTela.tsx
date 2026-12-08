import * as React from 'react'
import { useSearchParams } from 'react-router-dom'
import { cn } from '@/lib/utils'

export type AbaDaTela<Id extends string> = {
  id: Id
  rotulo: string
  icone: React.ComponentType<{ className?: string }>
}

/**
 * Aba escolhida pelo endereço (?aba=<id>), entre as que a pessoa pode abrir. A primeira da lista é a padrão e
 * não aparece no endereço. Usado pelas telas que juntam duas antigas (Clientes + Canais, Follow-ups + Comunicados).
 */
export function useAbaDaUrl<Id extends string>(liberadas: readonly Id[]): [Id | undefined, (id: Id) => void] {
  const [busca, setBusca] = useSearchParams()
  const pedida = busca.get('aba') as Id | null
  const aba = pedida && liberadas.includes(pedida) ? pedida : liberadas[0]
  const irPara = (id: Id) => {
    const nova = new URLSearchParams(busca)
    if (id === liberadas[0]) nova.delete('aba')
    else nova.set('aba', id)
    setBusca(nova, { replace: true })
  }
  return [aba, irPara]
}

/** Seletor de abas logo abaixo do cabeçalho da página. Com uma aba só, não aparece. */
export function AbasDaTela<Id extends string>({
  abas,
  ativa,
  onChange,
  rotulo,
}: {
  abas: readonly AbaDaTela<Id>[]
  ativa: Id | undefined
  onChange: (id: Id) => void
  rotulo: string
}) {
  if (abas.length < 2) return null
  return (
    <div className="px-4 pt-1 sm:px-6 lg:px-8 lg:pt-0">
      <div role="tablist" aria-label={rotulo} className="inline-flex rounded-lg border border-line bg-surface p-0.5">
        {abas.map(({ id, rotulo: texto, icone: Icone }) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={ativa === id}
            onClick={() => onChange(id)}
            className={cn(
              'inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm transition-colors',
              ativa === id ? 'bg-elevate/[0.07] text-foreground' : 'text-foreground/55 hover:text-foreground',
            )}
          >
            <Icone className={cn('h-4 w-4', ativa === id ? 'text-accent' : 'text-foreground/45')} />
            {texto}
          </button>
        ))}
      </div>
    </div>
  )
}
