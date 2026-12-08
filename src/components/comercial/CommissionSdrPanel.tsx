import * as React from 'react'
import { toast } from 'sonner'
import { Check, Plus, Settings2, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Select } from '@/components/ui/Select'
import { Modal } from '@/components/ui/Modal'
import { CurrencyField } from '@/components/comercial/CurrencyField'
import {
  commissionsService,
  type CommissionEntry,
  type CommissionKind,
  type CommissionRole,
  type CommissionType,
} from '@/services/commissions'
import { formatBRLCents, parseBRLCents, prettifyCurrencyRaw, sanitizeCurrencyRaw } from '@/lib/currency'
import { monthLabelPt } from '@/hooks/useMonthFilter'
import { cn, initials } from '@/lib/utils'

/**
 * Comissões — nasceu como a tela separada "Gestão Interna" e foi unificada dentro de Vendas (mesmo
 * período, mesma tela). A comissão do SDR nasce junto com a venda, já valendo, e o tipo se troca na
 * coluna "Comissão" da lista de vendas — por isso não há mais a tabela "Comissão SDR" aqui. Ficam o
 * fechamento do closer (calculado sozinho), o que foi lançado à mão em "Registrar comissão" e o total
 * por pessoa.
 */

const ROLE_LABEL: Record<CommissionRole, string> = { sdr: 'SDR', suporte: 'Suporte' }
// Arthur saiu (suspenso, 08/12): só aparece no Total por pessoa se tiver comissão lançada no período (entra como extra).
const TOTAL_NAMES = ['Luis', 'Jean', 'Joao']

/** Comissão de quem FECHA a venda que veio do funil de outro SDR — valor escalonado por volume do
 * mês, lançado sozinho pelo servidor (ver leadBoards.ts). Fica numa tabela à parte pra não
 * misturar com a comissão de quem agendou. */
export const CLOSER_TYPE_LABEL = 'Fechamento closer'

function rateLabel(t: Pick<CommissionType, 'kind' | 'rateCents' | 'ratePercent'>): string {
  return t.kind === 'fixed' ? formatBRLCents(t.rateCents ?? 0) : `${t.ratePercent ?? 0}%`
}

/* ---------- Visual (o mesmo da lista de Vendas, pra tela ficar com uma cara só) ---------- */
const CARD = 'rounded-2xl border border-line bg-card shadow-sm'
const THEAD_ROW = 'border-b border-line bg-elevate/[0.025] text-left text-[11px] font-semibold uppercase tracking-wider text-foreground/45'
/** Verde/âmbar de texto: no tema claro os tons do token ficam claros demais sobre branco. */
const OK_TEXT = 'text-success [[data-theme=light]_&]:text-emerald-600'
const WARN_TEXT = 'text-warning [[data-theme=light]_&]:text-amber-600'
const CHIP = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1.5 text-[11px] font-medium leading-4 ring-1 ring-inset transition-colors lg:py-0.5'
const CHIP_OK = cn(CHIP, 'bg-success/10 ring-success/25 hover:bg-success/15', OK_TEXT)
const CHIP_WARN = cn(CHIP, 'bg-warning/10 ring-warning/30 hover:bg-warning/15', WARN_TEXT)

function SectionHeader({ title, hint, right }: { title: string; hint?: string; right?: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 border-b border-line px-4 py-3">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {hint && <p className="mt-0.5 text-xs text-foreground/45">{hint}</p>}
      </div>
      {right}
    </div>
  )
}

/** Botão "Tipos de comissão" pra usar na TopBar de quem incorpora esse painel. */
export function CommissionTypesButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="ghost" onClick={onClick} leftIcon={<Settings2 className="h-4 w-4" />}>
      Tipos de comissão
    </Button>
  )
}

/** Botão "Registrar comissão" pra usar na TopBar de quem incorpora esse painel. */
export function RegisterCommissionButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="secondary" onClick={onClick} leftIcon={<Plus className="h-4 w-4" />}>
      Registrar comissão
    </Button>
  )
}

/** Fechamentos do closer, lançamentos feitos à mão e Total por pessoa — `entries` já vem filtrada pro
 * período que a tela host estiver mostrando (mesmo período da lista de Vendas). */
export function CommissionSdrSection({
  entries, types, periodLabel, onOpenLead,
}: {
  entries: CommissionEntry[]
  types: CommissionType[]
  periodLabel: string
  /** Abre os dados da lead a partir do lançamento (recebe a linha da venda ligada a ele). */
  onOpenLead?: (vendaLeadId: string) => void
}) {
  const visiveis = entries
  // Só o que foi registrado à mão ("Registrar comissão") precisa de lista: é o único lançamento que não
  // tem uma venda por trás pra ser ajustado na linha dela. Sem nenhum, a tabela nem aparece.
  const manuais = React.useMemo(
    () => visiveis.filter((e) => !e.vendaLeadId && !e.leadRowId && e.typeLabel !== CLOSER_TYPE_LABEL),
    [visiveis],
  )
  // Entregas do suporte (cards do CRM do Jean/João que entraram em ENTREGAS REALIZADAS): uma tabela por pessoa.
  const entregasPorPessoa = React.useMemo(() => {
    const mapa = new Map<string, CommissionEntry[]>()
    for (const e of visiveis) {
      if (!e.leadRowId) continue
      mapa.set(e.person, [...(mapa.get(e.person) ?? []), e])
    }
    return [...mapa.entries()].sort((a, b) => a[0].localeCompare(b[0]))
  }, [visiveis])
  // Fechamentos ficam separados POR PESSOA: a faixa de volume é individual, então cada closer tem
  // a própria contagem e o próprio valor por venda — misturar numa tabela só escondia isso.
  const closerPorPessoa = React.useMemo(() => {
    const mapa = new Map<string, CommissionEntry[]>()
    for (const e of visiveis) {
      if (e.typeLabel !== CLOSER_TYPE_LABEL) continue
      const lista = mapa.get(e.person) ?? []
      lista.push(e)
      mapa.set(e.person, lista)
    }
    return [...mapa.entries()].sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]))
  }, [visiveis])

  const toggleStatus = (entry: CommissionEntry) => {
    void commissionsService.setEntryStatus(entry.id, entry.status === 'pago' ? 'pendente' : 'pago')
  }

  // Total do período por pessoa. Os nomes fixos aparecem sempre (mesmo zerados, pra comparar o
  // time); quem tiver lançamento e não estiver na lista entra também — senão um closer novo (o
  // caso do Ian) somava centenas de reais e não aparecia em lugar nenhum. Duas leituras: por PAPEL
  // (quanto veio de SDR e quanto de fechamento) e por CONTRATO (só o Assinado entra no pagamento;
  // Pendente é um "a caminho").
  const totalsByPerson = React.useMemo(() => {
    const vazio = () => ({ sdr: 0, closer: 0, suporte: 0, assinado: 0, pendente: 0 })
    const totals = new Map<string, ReturnType<typeof vazio>>(TOTAL_NAMES.map((n) => [n, vazio()]))
    for (const e of entries) {
      const pessoa = e.person.trim()
      if (!pessoa) continue
      const chave = TOTAL_NAMES.find((n) => n.toLowerCase() === pessoa.toLowerCase()) ?? pessoa
      const t = totals.get(chave) ?? vazio()
      if (e.typeLabel === CLOSER_TYPE_LABEL) t.closer += e.amountCents
      else if (e.role === 'suporte') t.suporte += e.amountCents
      else t.sdr += e.amountCents
      if (e.contratoAssinado) t.assinado += e.amountCents
      else t.pendente += e.amountCents
      totals.set(chave, t)
    }
    return totals
  }, [entries])

  const pessoasDoTotal = React.useMemo(() => {
    const extras = [...totalsByPerson.keys()].filter((n) => !TOTAL_NAMES.includes(n))
    return [...TOTAL_NAMES, ...extras.sort()]
  }, [totalsByPerson])

  return (
    <div className="space-y-4">
      {manuais.length > 0 && (
        <EntriesTable
          title="Comissões lançadas à mão"
          entries={manuais}
          onToggle={toggleStatus}
          types={types}
          onOpenLead={onOpenLead}
          hint="O que foi registrado em “Registrar comissão”, sem uma venda da lista por trás."
        />
      )}

      {entregasPorPessoa.map(([pessoa, lista]) => (
        <EntriesTable
          key={`suporte-${pessoa}`}
          title={`Comissão Suporte (entregas) — ${pessoa}`}
          entries={lista}
          onToggle={toggleStatus}
          types={types}
          onOpenLead={onOpenLead}
          hint={`${lista.length} entrega(s) no período · ${formatBRLCents(lista.reduce((s, e) => s + e.amountCents, 0))}. O sistema lança sozinho quando o card entra em “Entregas realizadas” no CRM dele (o valor vem do Tipo do card).`}
        />
      ))}

      {closerPorPessoa.map(([pessoa, lista]) => (
        <EntriesTable
          key={pessoa}
          title={`Comissão Closer (fechamento) — ${pessoa}`}
          entries={lista}
          onToggle={toggleStatus}
          types={types}
          onOpenLead={onOpenLead}
          hint={`${lista.length} fechamento(s) no período · ${formatBRLCents(lista[0]?.amountCents ?? 0)} por venda (faixa de volume de cada closer — o sistema lança e recalcula sozinho).`}
        />
      ))}

      <div className={cn(CARD, 'overflow-hidden')}>
        <SectionHeader
          title={`Total por pessoa — ${periodLabel}`}
          hint="Só o que está com contrato Assinado entra no pagamento — Pendente é só referência."
        />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[620px]">
            <thead>
              <tr className={THEAD_ROW}>
                <th className="px-4 py-2.5">Pessoa</th>
                <th className="w-36 px-4 py-2.5 text-right">Como SDR</th>
                <th className="w-36 px-4 py-2.5 text-right">Como closer</th>
                <th className="w-36 px-4 py-2.5 text-right">Como suporte</th>
                <th className="w-36 px-4 py-2.5 text-right">Assinado</th>
                <th className="w-36 px-4 py-2.5 text-right">Pendente</th>
              </tr>
            </thead>
            <tbody>
              {pessoasDoTotal.map((name) => {
                const t = totalsByPerson.get(name) ?? { sdr: 0, closer: 0, suporte: 0, assinado: 0, pendente: 0 }
                // Zero fica apagado: o olho vai direto pra quem tem valor.
                const valor = (cents: number, cor = 'text-foreground/75') => (cents > 0 ? cor : 'text-foreground/30')
                const zerado = t.sdr + t.closer + t.suporte + t.assinado + t.pendente === 0
                return (
                  <tr key={name} className="border-b border-lineSoft text-sm tabular-nums last:border-0 hover:bg-elevate/[0.025]">
                    <td className={cn('px-4 py-2.5 font-medium', zerado ? 'text-foreground/40' : 'text-foreground')}>
                      <div className="flex items-center gap-2.5">
                        <span
                          className={cn(
                            'grid h-6 w-6 shrink-0 place-items-center rounded-full text-[10px] font-semibold',
                            zerado ? 'bg-elevate/[0.05] text-foreground/35' : 'bg-accent/10 text-accent',
                          )}
                        >
                          {initials(name)}
                        </span>
                        {name}
                      </div>
                    </td>
                    <td className={cn('px-4 py-2.5 text-right', valor(t.sdr))}>
                      {formatBRLCents(t.sdr)}
                    </td>
                    <td className={cn('px-4 py-2.5 text-right', valor(t.closer))}>
                      {formatBRLCents(t.closer)}
                    </td>
                    <td className={cn('px-4 py-2.5 text-right', valor(t.suporte))}>
                      {formatBRLCents(t.suporte)}
                    </td>
                    <td className={cn('px-4 py-2.5 text-right', t.assinado > 0 ? cn('font-semibold', OK_TEXT) : 'text-foreground/30')}>
                      {formatBRLCents(t.assinado)}
                    </td>
                    <td className={cn('px-4 py-2.5 text-right', t.pendente > 0 ? cn('font-medium', WARN_TEXT) : 'text-foreground/30')}>
                      {formatBRLCents(t.pendente)}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>

      <p className="px-1 text-[11px] text-foreground/40">
        A comissão do SDR nasce junto com a venda e o tipo se troca na coluna “Comissão” da lista de
        vendas. O fechamento do closer é calculado sozinho.
      </p>
    </div>
  )
}

function EntriesTable({
  title,
  entries,
  onToggle,
  types,
  hint,
  onOpenLead,
}: {
  title: string
  entries: CommissionEntry[]
  onToggle: (entry: CommissionEntry) => void
  types: CommissionType[]
  hint?: string
  onOpenLead?: (vendaLeadId: string) => void
}) {
  const total = entries.reduce((sum, e) => sum + e.amountCents, 0)
  const [deleting, setDeleting] = React.useState<CommissionEntry | null>(null)

  return (
    <div className={cn(CARD, 'overflow-hidden')}>
      <SectionHeader
        title={title}
        hint={hint}
        right={(
          <div className="shrink-0 rounded-xl bg-elevate/[0.04] px-3 py-1.5 text-right">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-foreground/45">Total</p>
            <p className="text-base font-semibold leading-tight tabular-nums text-foreground">{formatBRLCents(total)}</p>
          </div>
        )}
      />
      {entries.length === 0 ? (
        <p className="px-4 py-6 text-center text-xs text-foreground/40">Nenhum lançamento nesse período.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[640px]">
            <thead>
              <tr className={THEAD_ROW}>
                <th className="px-4 py-2.5">Nome</th>
                <th className="px-4 py-2.5">Pessoa</th>
                <th className="w-28 px-4 py-2.5">Contrato</th>
                <th className="px-4 py-2.5">Tipo</th>
                <th className="px-4 py-2.5">Referência</th>
                <th className="w-32 px-4 py-2.5 text-right">Valor</th>
                <th className="w-32 px-4 py-2.5 text-center">Status</th>
                <th className="w-10 px-2 py-2.5" />
              </tr>
            </thead>
            <tbody>
              {entries.map((e) => {
                const paid = e.status === 'pago'
                const incomplete = !e.typeId || e.amountCents <= 0
                return (
                  <tr
                    key={e.id}
                    className={cn(
                      'border-b border-lineSoft last:border-0 hover:bg-elevate/[0.025]',
                      incomplete && 'bg-warning/[0.04]',
                    )}
                  >
                    <td className="px-4 py-2 text-sm">
                      <NomeCell entry={e} onOpenLead={onOpenLead} />
                    </td>
                    <td className="px-4 py-2">
                      <PersonCell entry={e} />
                    </td>
                    <td className="px-4 py-2">
                      <button
                        type="button"
                        onClick={() => void commissionsService.updateEntry(e.id, { contratoAssinado: !e.contratoAssinado })}
                        title={e.contratoAssinado ? 'Assinado — clique pra marcar como pendente' : 'Pendente — clique pra marcar como assinado'}
                        className={e.contratoAssinado ? CHIP_OK : CHIP_WARN}
                      >
                        <span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', e.contratoAssinado ? 'bg-success' : 'bg-warning')} aria-hidden />
                        {e.contratoAssinado ? 'Assinado' : 'Pendente'}
                      </button>
                    </td>
                    <td className="px-4 py-2 text-sm">
                      <TypeCell entry={e} types={types} />
                    </td>
                    <td className="px-4 py-2 text-sm">
                      <ReferenceCell entry={e} />
                    </td>
                    <td className="px-4 py-2 text-right text-sm font-medium tabular-nums text-foreground">
                      <AmountCell entry={e} />
                    </td>
                    <td className="px-4 py-2">
                      <button
                        type="button"
                        onClick={() => onToggle(e)}
                        title={paid ? 'Pago — clique pra marcar como pendente' : 'Pendente — clique pra marcar como pago'}
                        className={cn('mx-auto flex', paid ? CHIP_OK : CHIP_WARN)}
                      >
                        {paid
                          ? <Check className="h-3 w-3" />
                          : <span className="mx-[3px] h-1.5 w-1.5 shrink-0 rounded-full bg-warning" aria-hidden />}
                        {paid ? 'Pago' : 'Pendente'}
                      </button>
                    </td>
                    <td className="px-2 py-2">
                      <button
                        type="button"
                        onClick={() => setDeleting(e)}
                        title="Excluir lançamento"
                        className="grid h-9 w-9 place-items-center rounded-md text-foreground/30 transition-colors hover:bg-danger/10 hover:text-danger lg:h-7 lg:w-7"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}

      <Modal
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Excluir lançamento"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDeleting(null)}>Cancelar</Button>
            <Button
              variant="danger"
              onClick={() => {
                if (deleting) void commissionsService.deleteEntry(deleting.id)
                setDeleting(null)
              }}
            >
              Excluir
            </Button>
          </>
        }
      >
        <p className="text-sm text-foreground/70">
          Excluir a comissão de <strong>{deleting?.person}</strong> ({deleting?.typeLabel},{' '}
          {deleting && formatBRLCents(deleting.amountCents)})?
        </p>
      </Modal>
    </div>
  )
}

/** Nome do cliente/venda. Em lançamento LIGADO a uma venda o nome vem de lá e se atualiza sozinho,
 * então aqui ele não se edita — clicar abre os dados da lead, pra saber de quem é a comissão sem
 * precisar caçar na lista de cima. Lançamento manual (sem venda) segue editável no lugar. */
function NomeCell({ entry, onOpenLead }: { entry: CommissionEntry; onOpenLead?: (vendaLeadId: string) => void }) {
  const [editing, setEditing] = React.useState(false)
  const [value, setValue] = React.useState(entry.nome)

  // A venda por trás do lançamento, ou o card do CRM do suporte que gerou a comissão de entrega.
  const ligado = entry.vendaLeadId ?? entry.leadRowId
  if (ligado && onOpenLead) {
    return (
      <button
        type="button"
        onClick={() => onOpenLead(ligado)}
        title="Ver dados do lead"
        className="rounded px-1 py-0.5 text-left text-sm font-medium text-foreground underline-offset-2 transition-colors hover:text-accent hover:underline"
      >
        {entry.nome || 'Sem nome'}
      </button>
    )
  }

  if (editing) {
    return (
      <input
        autoFocus
        value={value}
        onChange={(ev) => setValue(ev.target.value)}
        onBlur={() => { setEditing(false); if (value !== entry.nome) void commissionsService.updateEntry(entry.id, { nome: value }) }}
        onKeyDown={(ev) => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur() }}
        className="h-8 w-full rounded-md border border-accent/40 bg-surface px-2 text-xs text-foreground outline-none"
      />
    )
  }

  return (
    <button
      type="button"
      onClick={() => { setValue(entry.nome); setEditing(true) }}
      className={cn('rounded px-1 py-0.5 text-left text-sm font-medium hover:bg-elevate/[0.06]', entry.nome ? 'text-foreground' : WARN_TEXT)}
    >
      {entry.nome || 'Definir nome…'}
    </button>
  )
}

/** Pessoa (quem recebe a comissão), editável no lugar — pra corrigir se registrou com o nome
 * errado, sem precisar apagar e recriar o lançamento inteiro. */
function PersonCell({ entry }: { entry: CommissionEntry }) {
  const [editing, setEditing] = React.useState(false)
  const [value, setValue] = React.useState(entry.person)

  if (editing) {
    return (
      <input
        autoFocus
        value={value}
        onChange={(ev) => setValue(ev.target.value)}
        onBlur={() => { setEditing(false); if (value.trim() && value !== entry.person) void commissionsService.updateEntry(entry.id, { person: value }) }}
        onKeyDown={(ev) => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur() }}
        className="h-8 w-32 rounded-md border border-accent/40 bg-surface px-2 text-xs text-foreground outline-none"
      />
    )
  }

  return (
    <button
      type="button"
      onClick={() => { setValue(entry.person); setEditing(true) }}
      className="flex items-center gap-2.5 rounded px-1 py-0.5 hover:bg-elevate/[0.06]"
    >
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-accent/10 text-[10px] font-semibold text-accent">
        {initials(entry.person)}
      </span>
      <span className="text-sm font-medium text-foreground">{entry.person}</span>
    </button>
  )
}

/** Tipo de um lançamento, editável no lugar — clica no texto, escolhe na lista (do mesmo papel do
 * lançamento) e já salva. Se o valor ainda estiver ZERADO (lançamento criado sozinho pela venda),
 * escolher o tipo já preenche o valor da tabela — era o passo manual repetido em todo lançamento.
 * Com valor já preenchido, trocar o tipo NÃO mexe nele: ali o número é intencional (ajuste caso a
 * caso), e sobrescrever apagaria a correção de quem lançou. */
function TypeCell({ entry, types }: { entry: CommissionEntry; types: CommissionType[] }) {
  const [editing, setEditing] = React.useState(false)
  // "Fechamento closer" fica FORA da escolha manual: quem lança e calcula o valor (por faixa de
  // volume do mês) é o servidor. Escolher à mão criava um fechamento duplicado — um do sistema e
  // outro convertido de uma comissão de SDR — e com valor fora da faixa.
  const options = React.useMemo(
    () => types
      .filter((t) => t.role === entry.role && !t.archived && t.label !== CLOSER_TYPE_LABEL)
      .sort((a, b) => a.position - b.position),
    [types, entry.role],
  )

  if (editing) {
    return (
      <select
        autoFocus
        defaultValue={entry.typeId ?? ''}
        onBlur={() => setEditing(false)}
        onChange={(ev) => {
          const type = options.find((t) => t.id === ev.target.value)
          if (type) {
            const patch: { typeId: string; typeLabel: string; amountCents?: number } = {
              typeId: type.id,
              typeLabel: type.label,
            }
            if (entry.amountCents <= 0 && type.kind === 'fixed' && (type.rateCents ?? 0) > 0) {
              patch.amountCents = type.rateCents ?? 0
            }
            void commissionsService.updateEntry(entry.id, patch)
          }
          setEditing(false)
        }}
        className="h-8 rounded-md border border-accent/40 bg-surface px-2 text-xs text-foreground outline-none"
      >
        <option value="" disabled>Selecionar…</option>
        {options.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
      </select>
    )
  }

  return (
    <button
      type="button"
      onClick={() => setEditing(true)}
      className={cn(
        'rounded px-1.5 py-0.5 text-left hover:bg-elevate/[0.06]',
        entry.typeId ? 'text-foreground/70' : WARN_TEXT,
      )}
    >
      {entry.typeId ? entry.typeLabel : 'Escolher tipo…'}
    </button>
  )
}

/** Referência (nome do cliente/venda), editável no lugar. */
function ReferenceCell({ entry }: { entry: CommissionEntry }) {
  const [editing, setEditing] = React.useState(false)
  const [value, setValue] = React.useState(entry.reference)

  if (editing) {
    return (
      <input
        autoFocus
        value={value}
        onChange={(ev) => setValue(ev.target.value)}
        onBlur={() => { setEditing(false); if (value !== entry.reference) void commissionsService.updateEntry(entry.id, { reference: value }) }}
        onKeyDown={(ev) => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur() }}
        className="h-8 w-full rounded-md border border-accent/40 bg-surface px-2 text-xs text-foreground outline-none"
      />
    )
  }

  return (
    <button
      type="button"
      onClick={() => { setValue(entry.reference); setEditing(true) }}
      className="rounded px-1.5 py-0.5 text-left text-foreground/55 hover:bg-elevate/[0.06]"
    >
      {entry.reference || '—'}
    </button>
  )
}

/** Valor do lançamento, editável no lugar (input simples, não o CurrencyField — aqui fecha só no
 * blur, sem o auto-save enquanto ainda digitando que o CurrencyField faz pra outras telas). */
function AmountCell({ entry }: { entry: CommissionEntry }) {
  const [editing, setEditing] = React.useState(false)
  // Sem "R$"/pontos de milhar enquanto edita — só dígitos e vírgula, igual o CurrencyField (evita
  // o bug de digitar "100" e virar R$1,00: sem passar pelo prettify, "100" ia direto pra
  // parseBRLCents como 100 CENTAVOS em vez de R$100,00).
  const [value, setValue] = React.useState(() => (entry.amountCents > 0 ? sanitizeCurrencyRaw(formatBRLCents(entry.amountCents)) : ''))

  if (editing) {
    return (
      <input
        autoFocus
        inputMode="decimal"
        value={value}
        onFocus={(ev) => ev.target.select()}
        onChange={(ev) => setValue(sanitizeCurrencyRaw(ev.target.value))}
        onBlur={() => {
          setEditing(false)
          const cents = parseBRLCents(value ? prettifyCurrencyRaw(value) : '')
          if (cents !== entry.amountCents) void commissionsService.updateEntry(entry.id, { amountCents: cents })
        }}
        onKeyDown={(ev) => { if (ev.key === 'Enter') (ev.target as HTMLInputElement).blur() }}
        className="h-8 w-28 rounded-md border border-accent/40 bg-surface px-2 text-right text-xs text-foreground outline-none"
      />
    )
  }

  return (
    <button
      type="button"
      onClick={() => { setValue(entry.amountCents > 0 ? sanitizeCurrencyRaw(formatBRLCents(entry.amountCents)) : ''); setEditing(true) }}
      className={cn('rounded px-1.5 py-0.5 hover:bg-elevate/[0.06]', entry.amountCents <= 0 && WARN_TEXT)}
    >
      {entry.amountCents > 0 ? formatBRLCents(entry.amountCents) : 'Definir valor…'}
    </button>
  )
}

export function RegisterCommissionModal({
  open,
  onClose,
  types,
  month,
}: {
  open: boolean
  onClose: () => void
  types: CommissionType[]
  month: string
}) {
  const [role, setRole] = React.useState<CommissionRole>('sdr')
  const [nome, setNome] = React.useState('')
  const [person, setPerson] = React.useState('')
  const [typeId, setTypeId] = React.useState('')
  const [reference, setReference] = React.useState('')
  const [baseValue, setBaseValue] = React.useState('')
  const [amount, setAmount] = React.useState('')
  const [amountTouched, setAmountTouched] = React.useState(false)
  const [saving, setSaving] = React.useState(false)

  // Igual ao TypeCell: fechamento de closer não se lança à mão, o sistema cria e calcula sozinho.
  const typesForRole = React.useMemo(
    () => types
      .filter((t) => t.role === role && !t.archived && t.label !== CLOSER_TYPE_LABEL)
      .sort((a, b) => a.position - b.position),
    [types, role],
  )
  const selectedType = typesForRole.find((t) => t.id === typeId) ?? null

  React.useEffect(() => {
    if (!open) return
    setRole('sdr')
    setNome('')
    setPerson('')
    setTypeId('')
    setReference('')
    setBaseValue('')
    setAmount('')
    setAmountTouched(false)
  }, [open])

  // Troca de papel invalida o tipo escolhido (cardápio é diferente).
  React.useEffect(() => { setTypeId(''); setAmountTouched(false) }, [role])

  // Recalcula o valor sozinho a partir do tipo/valor base — só enquanto a pessoa não mexeu no
  // campo de valor à mão (edição manual sempre vence, pra permitir ajuste caso a caso).
  React.useEffect(() => {
    if (!selectedType || amountTouched) return
    if (selectedType.kind === 'fixed') {
      setAmount(formatBRLCents(selectedType.rateCents ?? 0))
    } else {
      const baseCents = parseBRLCents(baseValue)
      const cents = Math.round((baseCents * (selectedType.ratePercent ?? 0)) / 100)
      setAmount(baseCents > 0 ? formatBRLCents(cents) : '')
    }
  }, [selectedType, baseValue, amountTouched])

  const submit = async () => {
    if (!person.trim()) { toast.error('Informe a pessoa.'); return }
    if (!selectedType) { toast.error('Escolha o tipo de comissão.'); return }
    const amountCents = parseBRLCents(amount)
    if (amountCents <= 0) { toast.error('Informe o valor da comissão.'); return }
    setSaving(true)
    try {
      await commissionsService.createEntry({
        nome: nome.trim(),
        person: person.trim(),
        role,
        typeId: selectedType.id,
        typeLabel: selectedType.label,
        reference: reference.trim(),
        baseValueCents: selectedType.kind === 'percent' ? parseBRLCents(baseValue) : null,
        amountCents,
        month,
      })
      toast.success('Comissão registrada.')
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Registrar comissão"
      description={`Mês: ${monthLabelPt(month)}`}
      size="md"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button onClick={submit} loading={saving}>Registrar</Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-2">
          {(['sdr', 'suporte'] as const).map((r) => (
            <button
              key={r}
              type="button"
              onClick={() => setRole(r)}
              className={cn(
                'rounded-lg border px-3 py-2 text-sm font-medium transition-colors',
                role === r ? 'border-accent/40 bg-accent/10 text-accent' : 'border-line text-foreground/60 hover:bg-elevate/[0.03]',
              )}
            >
              {ROLE_LABEL[r]}
            </button>
          ))}
        </div>

        <Input label="Nome (cliente/venda)" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: mesmo nome da aba Vendas" autoFocus />

        <Input label="Pessoa" value={person} onChange={(e) => setPerson(e.target.value)} placeholder="Ex.: Arthur" />

        <Select
          label="Tipo de comissão"
          value={typeId}
          onChange={(e) => setTypeId(e.target.value)}
          options={[
            { value: '', label: 'Selecionar…' },
            ...typesForRole.map((t) => ({ value: t.id, label: `${t.label} (${rateLabel(t)})` })),
          ]}
        />

        {selectedType?.kind === 'percent' && (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground/70">
              Valor da venda/mensalidade (base do {selectedType.ratePercent}%)
            </label>
            <CurrencyField
              value={baseValue}
              onSave={setBaseValue}
              className="h-10 rounded-lg border border-line bg-surface px-3 text-foreground"
            />
          </div>
        )}

        <div>
          <label className="mb-1.5 block text-xs font-medium text-foreground/70">
            Valor da comissão {selectedType?.kind === 'percent' ? '(calculado — pode ajustar)' : ''}
          </label>
          <CurrencyField
            value={amount}
            onSave={(v) => { setAmount(v); setAmountTouched(true) }}
            className="h-10 rounded-lg border border-line bg-surface px-3 text-foreground"
          />
        </div>

        <Input
          label="Referência (opcional)"
          value={reference}
          onChange={(e) => setReference(e.target.value)}
          placeholder="Ex.: nome do cliente/venda"
        />
      </div>
    </Modal>
  )
}

export function CommissionTypesModal({ open, onClose, types }: { open: boolean; onClose: () => void; types: CommissionType[] }) {
  const [adding, setAdding] = React.useState<CommissionRole | null>(null)

  return (
    <Modal open={open} onClose={onClose} title="Tipos de comissão" size="lg">
      <div className="space-y-5">
        {(['sdr', 'suporte'] as const).map((role) => (
          <div key={role}>
            <div className="mb-2 flex items-center justify-between">
              <p className="text-sm font-semibold text-foreground">{ROLE_LABEL[role]}</p>
              <Button size="sm" variant="ghost" onClick={() => setAdding(role)} leftIcon={<Plus className="h-3.5 w-3.5" />}>
                Novo tipo
              </Button>
            </div>
            <ul className="space-y-1.5">
              {types
                .filter((t) => t.role === role)
                .sort((a, b) => a.position - b.position)
                .map((t) => (
                  <TypeRow key={t.id} type={t} />
                ))}
            </ul>
          </div>
        ))}
      </div>

      <NewTypeModal open={!!adding} role={adding} onClose={() => setAdding(null)} />
    </Modal>
  )
}

function TypeRow({ type }: { type: CommissionType }) {
  const [editing, setEditing] = React.useState(false)
  const [label, setLabel] = React.useState(type.label)
  const [kind, setKind] = React.useState<CommissionKind>(type.kind)
  const [rateValue, setRateValue] = React.useState(
    type.kind === 'fixed' ? formatBRLCents(type.rateCents ?? 0) : String(type.ratePercent ?? 0),
  )
  const [saving, setSaving] = React.useState(false)

  const startEdit = () => {
    setLabel(type.label)
    setKind(type.kind)
    setRateValue(type.kind === 'fixed' ? formatBRLCents(type.rateCents ?? 0) : String(type.ratePercent ?? 0))
    setEditing(true)
  }

  const save = async () => {
    setSaving(true)
    try {
      await commissionsService.updateType(type.id, {
        label,
        kind,
        rateCents: kind === 'fixed' ? parseBRLCents(rateValue) : null,
        ratePercent: kind === 'percent' ? Number(rateValue.replace(',', '.')) || 0 : null,
      })
      setEditing(false)
    } finally {
      setSaving(false)
    }
  }

  if (editing) {
    return (
      <li className="rounded-lg border border-accent/30 bg-accent/[0.03] p-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <input
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            className="h-8 flex-1 rounded-md border border-line px-2 text-sm outline-none focus:border-accent"
          />
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as CommissionKind)}
            className="h-8 rounded-md border border-line px-2 text-xs text-foreground/70 outline-none"
          >
            <option value="fixed">R$ fixo</option>
            <option value="percent">%</option>
          </select>
          <input
            value={rateValue}
            onChange={(e) => setRateValue(e.target.value)}
            placeholder={kind === 'fixed' ? 'R$ 0,00' : '0'}
            className="h-8 w-24 rounded-md border border-line px-2 text-sm outline-none focus:border-accent"
          />
          <Button size="sm" variant="ghost" onClick={() => setEditing(false)} disabled={saving}>Cancelar</Button>
          <Button size="sm" onClick={save} loading={saving}>Salvar</Button>
        </div>
      </li>
    )
  }

  return (
    <li
      className={cn(
        'flex items-center justify-between gap-2 rounded-lg border px-3 py-2',
        type.archived ? 'border-line/50 opacity-50' : 'border-line/60',
      )}
    >
      <button type="button" onClick={startEdit} className="min-w-0 flex-1 text-left text-sm text-foreground/85 hover:text-foreground">
        {type.label}
      </button>
      <span className="shrink-0 text-xs font-medium text-foreground/50">{rateLabel(type)}</span>
      <button
        type="button"
        onClick={() => void commissionsService.updateType(type.id, { archived: !type.archived })}
        title={type.archived ? 'Reativar' : 'Arquivar'}
        className="shrink-0 text-[11px] font-medium text-foreground/40 hover:text-danger"
      >
        {type.archived ? 'Reativar' : 'Arquivar'}
      </button>
    </li>
  )
}

function NewTypeModal({ open, role, onClose }: { open: boolean; role: CommissionRole | null; onClose: () => void }) {
  const [label, setLabel] = React.useState('')
  const [kind, setKind] = React.useState<CommissionKind>('fixed')
  const [rateValue, setRateValue] = React.useState('')
  const [saving, setSaving] = React.useState(false)

  React.useEffect(() => {
    if (!open) return
    setLabel('')
    setKind('fixed')
    setRateValue('')
  }, [open])

  const submit = async () => {
    if (!role || !label.trim()) { toast.error('Informe o nome do tipo.'); return }
    setSaving(true)
    try {
      await commissionsService.createType({
        role,
        label: label.trim(),
        kind,
        rateCents: kind === 'fixed' ? parseBRLCents(rateValue) : null,
        ratePercent: kind === 'percent' ? Number(rateValue.replace(',', '.')) || 0 : null,
      })
      toast.success('Tipo criado.')
      onClose()
    } finally {
      setSaving(false)
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Novo tipo — ${role ? ROLE_LABEL[role] : ''}`}
      size="sm"
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button onClick={submit} loading={saving}>Criar</Button>
        </>
      }
    >
      <div className="space-y-3">
        <Input label="Nome" value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Ex.: Venda cross-sell" autoFocus />
        <Select
          label="Formato"
          value={kind}
          onChange={(e) => setKind(e.target.value as CommissionKind)}
          options={[
            { value: 'fixed', label: 'Valor fixo (R$)' },
            { value: 'percent', label: 'Percentual (%)' },
          ]}
        />
        {kind === 'fixed' ? (
          <div>
            <label className="mb-1.5 block text-xs font-medium text-foreground/70">Valor fixo</label>
            <CurrencyField value={rateValue} onSave={setRateValue} className="h-10 rounded-lg border border-line bg-surface px-3 text-foreground" />
          </div>
        ) : (
          <Input label="Percentual (%)" value={rateValue} onChange={(e) => setRateValue(e.target.value)} placeholder="Ex.: 10" />
        )}
      </div>
    </Modal>
  )
}
