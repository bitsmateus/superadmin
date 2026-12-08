import * as React from 'react'
import { useQuery } from '@tanstack/react-query'
import { PackageCheck, Wallet } from 'lucide-react'
import { TopBar } from '@/components/layout/TopBar'
import { EmptyState } from '@/components/ui/EmptyState'
import { api } from '@/services/api'
import { addMonthsToId, currentMonthId, monthLabelPt } from '@/hooks/useMonthFilter'
import { formatBRLCents } from '@/lib/currency'
import { cn, formatDate } from '@/lib/utils'

type Origem = 'pipeline' | 'card' | 'manual'
type Entrega = {
  id: string; nome: string; empresa: string; data: string; pessoa: string; temBriefing: boolean
  itens: { rotulo: string; valorCentavos: number }[]; detalhes: string[]
  implantacaoCentavos: number | null; mensalidadeCentavos: number | null
  comissao: { id: string; valorCentavos: number; tipo: string; mes: string; pago: boolean; origem: Origem }
}
type Comissao = { id: string; pessoa: string; nome: string; tipo: string; valorCentavos: number; mes: string; pago: boolean; origem: Origem }
type Resposta = {
  financeiro: boolean; de: string; ate: string; desde: string
  suportes: { pessoa: string; nome: string }[]; entregas: Entrega[]; comissoes: Comissao[]
}

const ORIGEM: Record<Origem, string> = { pipeline: 'Pipeline', card: 'Card do CRM', manual: 'Lançada à mão' }
const soma = (ns: (number | null)[]) => ns.reduce<number>((s, n) => s + (n ?? 0), 0)

/**
 * Suporte > Entregas e comissão: o que cada suporte pôs em "Entregas realizadas" no CRM dele, no mês em que pôs (a
 * mesma conta de Vendas > Comissões), com o que foi entregue, os valores (card de cliente do Pipeline) e a comissão.
 * O cálculo e o lançamento são do servidor (server/src/lib/comissaoSuporte.ts).
 */
export function EntregasSuportePage() {
  const [de, setDe] = React.useState(currentMonthId)
  const [ate, setAte] = React.useState(currentMonthId)
  const [quem, setQuem] = React.useState('')
  const pills = React.useMemo(() => Array.from({ length: 6 }, (_, i) => addMonthsToId(currentMonthId(), i - 5)), [])

  const { data, error, isLoading, refetch } = useQuery({
    queryKey: ['entregas-suporte', de, ate],
    queryFn: () => api.get<Resposta>(`/api/entregas-suporte?de=${de}&ate=${ate}`),
    refetchInterval: 60_000,
  })

  const escolherDe = (m: string) => { if (!m) return; setDe(m); if (m > ate) setAte(m) }
  const escolherAte = (m: string) => { if (!m) return; setAte(m); if (m < de) setDe(m) }
  const periodo = de === ate ? monthLabelPt(de) : `${monthLabelPt(de)} a ${monthLabelPt(ate)}`

  const suportes = (data?.suportes ?? []).filter((s) => !quem || s.pessoa === quem)

  const campoMes = 'h-8 rounded-lg border border-line bg-surface px-2 text-xs text-foreground focus:border-accent focus:outline-none'
  const pill = (ativo: boolean) => cn(
    'rounded-full px-3 py-1.5 text-xs font-medium transition-colors',
    ativo ? 'bg-accent text-white' : 'bg-elevate/[0.05] text-foreground/60 hover:text-foreground',
  )

  return (
    <>
      <TopBar title="Entregas e comissão" subtitle="O que cada suporte pôs em Entregas realizadas no CRM, por mês" />
      <div className="space-y-5 px-4 py-5 lg:px-8">
        <div className="space-y-3 rounded-2xl bg-card p-4 shadow-sm">
          <div className="flex flex-wrap items-center gap-2">
            {pills.map((m) => (
              <button key={m} type="button" className={pill(de === m && ate === m)} onClick={() => { setDe(m); setAte(m) }}>
                {monthLabelPt(m)}
              </button>
            ))}
            <span className="ml-auto flex flex-wrap items-center gap-2 text-xs text-foreground/50">
              De <input type="month" aria-label="De" className={campoMes} value={de} onChange={(e) => escolherDe(e.target.value)} />
              até <input type="month" aria-label="Até" className={campoMes} value={ate} onChange={(e) => escolherAte(e.target.value)} />
            </span>
          </div>
          {data?.financeiro && (
            <div className="flex flex-wrap gap-2 border-t border-line pt-3">
              <button type="button" className={pill(!quem)} onClick={() => setQuem('')}>Todos</button>
              {data.suportes.map((s) => (
                <button key={s.pessoa} type="button" className={pill(quem === s.pessoa)} onClick={() => setQuem(s.pessoa)}>{s.nome}</button>
              ))}
            </div>
          )}
        </div>

        {error ? (
          <EmptyState title="Não deu pra carregar as entregas" description={(error as Error).message}
            action={<button type="button" className={pill(true)} onClick={() => void refetch()}>Tentar de novo</button>} />
        ) : isLoading || !data ? (
          <p className="py-10 text-center text-sm text-foreground/45">Carregando entregas…</p>
        ) : (
          <>
            {suportes.map((s) => (
              <BlocoDoSuporte key={s.pessoa} nome={s.nome} periodo={periodo} financeiro={data.financeiro}
                entregas={data.entregas.filter((e) => e.pessoa === s.pessoa)}
                comissoes={data.comissoes.filter((c) => c.pessoa === s.pessoa)} />
            ))}
            {data.suportes.length === 0 && (
              <EmptyState title="Nenhum suporte cadastrado" description="O suporte é quem tem CRM próprio dentro do Pipeline." />
            )}
            <p className="text-xs text-foreground/40">
              Conta o card no mês em que ele entrou em “Entregas realizadas”; o valor vem do Tipo do card (Gestão &gt; Comissões).
              Comissão automática conta a partir de {monthLabelPt(data.desde)}.
            </p>
          </>
        )}
      </div>
    </>
  )
}

function Numero({ rotulo, valor, destaque }: { rotulo: string; valor: string; destaque?: boolean }) {
  return (
    <div className="rounded-xl bg-elevate/[0.04] px-3 py-2.5">
      <p className="text-[11px] text-foreground/45">{rotulo}</p>
      <p className={cn('mt-0.5 text-base font-semibold tabular-nums', destaque ? 'text-success' : 'text-foreground')}>{valor}</p>
    </div>
  )
}

function Status({ pago }: { pago: boolean }) {
  return (
    <span className={cn('rounded-full px-2 py-0.5 text-[11px] font-medium', pago ? 'bg-success/15 text-success' : 'bg-warning/15 text-warning')}>
      {pago ? 'Pago' : 'A receber'}
    </span>
  )
}

const valorDaComissao = (v: number) => (v > 0 ? formatBRLCents(v) : 'a definir')

function BlocoDoSuporte({ nome, periodo, financeiro, entregas, comissoes }: {
  nome: string; periodo: string; financeiro: boolean; entregas: Entrega[]; comissoes: Comissao[]
}) {
  const total = soma(comissoes.map((c) => c.valorCentavos))
  const pago = soma(comissoes.filter((c) => c.pago).map((c) => c.valorCentavos))
  const aDefinir = comissoes.filter((c) => c.valorCentavos <= 0).length
  const dasEntregas = new Set(entregas.map((e) => e.comissao.id))
  const outras = comissoes.filter((c) => !dasEntregas.has(c.id))

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="grid h-8 w-8 place-items-center rounded-lg bg-success/10 text-success"><Wallet className="h-4 w-4" /></span>
        <h2 className="flex-1 text-sm font-semibold text-foreground">{nome} · {periodo}</h2>
        {aDefinir > 0 && <span className="text-xs text-warning">{aDefinir} com valor a definir</span>}
      </div>
      <div className={cn('mt-3 grid grid-cols-2 gap-2', financeiro ? 'lg:grid-cols-6' : 'lg:grid-cols-4')}>
        <Numero rotulo="Entregas" valor={String(entregas.length)} />
        {financeiro && <Numero rotulo="Implantação entregue" valor={formatBRLCents(soma(entregas.map((e) => e.implantacaoCentavos)))} />}
        {financeiro && <Numero rotulo="Mensalidade entregue" valor={formatBRLCents(soma(entregas.map((e) => e.mensalidadeCentavos)))} />}
        <Numero rotulo="Comissão do período" valor={formatBRLCents(total)} destaque />
        <Numero rotulo="Já pago" valor={formatBRLCents(pago)} />
        <Numero rotulo="A receber" valor={formatBRLCents(total - pago)} />
      </div>

      {entregas.length === 0 ? (
        <p className="mt-4 flex items-center gap-2 text-xs text-foreground/45">
          <PackageCheck className="h-4 w-4" /> Nenhum card entrou em Entregas realizadas nesse período.
        </p>
      ) : (
        <TabelaDeEntregas entregas={entregas} financeiro={financeiro} />
      )}

      {outras.length > 0 && (
        <div className="mt-4 border-t border-line pt-3">
          <h3 className="mb-1 text-xs font-semibold text-foreground/60">Outras comissões do período (Pipeline e lançamentos à mão)</h3>
          <ul className="divide-y divide-line/60 text-xs">
            {outras.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                <span className="min-w-0 flex-1 truncate font-medium text-foreground/75">{c.nome || '(sem nome)'}</span>
                <span className="text-foreground/55">{c.tipo}</span>
                <span className="text-foreground/40">{ORIGEM[c.origem]} · {monthLabelPt(c.mes)}</span>
                <span className={cn('tabular-nums', c.valorCentavos > 0 ? 'text-foreground/80' : 'text-warning')}>{valorDaComissao(c.valorCentavos)}</span>
                <Status pago={c.pago} />
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  )
}

function TabelaDeEntregas({ entregas, financeiro }: { entregas: Entrega[]; financeiro: boolean }) {
  const th = 'px-2 py-2 font-medium'
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[760px] text-left text-xs">
        <thead>
          <tr className="border-b border-line text-[11px] text-foreground/45">
            <th className={th}>Entrega</th>
            <th className={th}>Cliente</th>
            <th className={th}>O que foi entregue</th>
            {financeiro && <th className={cn(th, 'text-right')}>Implantação</th>}
            {financeiro && <th className={cn(th, 'text-right')}>Mensalidade</th>}
            <th className={cn(th, 'text-right')}>Comissão</th>
          </tr>
        </thead>
        <tbody>
          {entregas.map((e) => (
            <tr key={e.id} className="border-b border-line/60 align-top last:border-0">
              <td className="px-2 py-2.5 tabular-nums text-foreground/60">{formatDate(e.data)}</td>
              <td className="max-w-[16rem] px-2 py-2.5">
                <p className="truncate font-medium text-foreground">{e.empresa || e.nome || '(sem nome)'}</p>
                {e.nome && e.nome !== e.empresa && <p className="truncate text-foreground/45">{e.nome}</p>}
              </td>
              <td className="px-2 py-2.5">
                <div className="flex flex-wrap gap-1">
                  {e.itens.map((i) => (
                    <span key={i.rotulo} className="rounded-full bg-accent/10 px-2 py-0.5 text-[11px] font-medium text-accent">
                      {i.rotulo}{i.valorCentavos > 0 && ` · ${formatBRLCents(i.valorCentavos)}`}
                    </span>
                  ))}
                  {!e.temBriefing && <span className="rounded-full bg-warning/15 px-2 py-0.5 text-[11px] font-medium text-warning">Sem briefing</span>}
                </div>
                {e.detalhes.length > 0 && (
                  <details className="mt-1 text-foreground/50">
                    <summary className="cursor-pointer text-[11px] hover:text-foreground/75">Ver briefing</summary>
                    <ul className="mt-1 space-y-0.5">{e.detalhes.map((d) => <li key={d}>{d}</li>)}</ul>
                  </details>
                )}
              </td>
              {financeiro && <td className="px-2 py-2.5 text-right tabular-nums text-foreground/75">{e.implantacaoCentavos === null ? '—' : formatBRLCents(e.implantacaoCentavos)}</td>}
              {financeiro && <td className="px-2 py-2.5 text-right tabular-nums text-foreground/75">{e.mensalidadeCentavos === null ? '—' : formatBRLCents(e.mensalidadeCentavos)}</td>}
              <td className="px-2 py-2.5 text-right">
                <div className="flex flex-col items-end gap-1">
                  <span className={cn('font-semibold tabular-nums', e.comissao.valorCentavos > 0 ? 'text-success' : 'text-warning')}>{valorDaComissao(e.comissao.valorCentavos)}</span>
                  <Status pago={e.comissao.pago} />
                  <span className="text-[11px] text-foreground/40">{e.comissao.tipo} · {monthLabelPt(e.comissao.mes)}</span>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
