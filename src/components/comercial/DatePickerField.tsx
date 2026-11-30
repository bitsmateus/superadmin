import * as React from 'react'
import { createPortal } from 'react-dom'
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react'
import { useOutsideClose } from '@/hooks/useOutsideClose'
import { cn } from '@/lib/utils'

const WEEKDAYS = ['D', 'S', 'T', 'Q', 'Q', 'S', 'S']
const MONTHS = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
]

function pad(n: number): string {
  return String(n).padStart(2, '0')
}

function sameDay(a: Date, b: Date): boolean {
  return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate()
}

function parseValue(value: string): Date | null {
  if (!value) return null
  const [y, m, d] = value.split('-').map(Number)
  if (!y || !m || !d) return null
  return new Date(y, m - 1, d)
}

function toValue(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

function formatDisplay(date: Date): string {
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()}`
}

export interface DatePickerFieldProps {
  value: string | null
  onChange: (next: string | null) => void
  className?: string
  placeholder?: string
}

/** Data (sem hora) num calendário flutuante — mesmo componente visual do Agendamento/Retornar,
 * só que sem o passo de hora. Escolher um dia já fecha o popover, já que não sobra mais nada pra
 * preencher. */
export function DatePickerField({ value, onChange, className, placeholder = 'Selecionar…' }: DatePickerFieldProps) {
  const [open, setOpen] = React.useState(false)
  const [coords, setCoords] = React.useState<{ top?: number; bottom?: number; left: number } | null>(null)
  const parsed = React.useMemo(() => parseValue(value ?? ''), [value])
  const [viewYear, setViewYear] = React.useState(() => (parsed ?? new Date()).getFullYear())
  const [viewMonth, setViewMonth] = React.useState(() => (parsed ?? new Date()).getMonth())
  const btnRef = React.useRef<HTMLButtonElement>(null)
  const popRef = React.useRef<HTMLDivElement>(null)
  useOutsideClose(popRef, open, () => setOpen(false))

  const openPicker = () => {
    const rect = btnRef.current?.getBoundingClientRect()
    if (rect) {
      // No celular o calendário é maior (dias de 44px, ver abaixo), então ocupa mais largura e mais altura
      // que no desktop — as duas contas de posição têm que usar o tamanho certo, senão ele abre pra fora
      // da tela ou pro lado errado.
      const celular = window.innerWidth < 640
      const largura = Math.min(celular ? 336 : 288, window.innerWidth - 16)
      const altura = celular ? 420 : 340
      const left = Math.max(8, Math.min(rect.left, window.innerWidth - 8 - largura))
      const spaceBelow = window.innerHeight - rect.bottom
      if (spaceBelow < altura && rect.top > spaceBelow) {
        setCoords({ bottom: window.innerHeight - rect.top + 4, left })
      } else {
        setCoords({ top: rect.bottom + 4, left })
      }
    }
    const base = parsed ?? new Date()
    setViewYear(base.getFullYear())
    setViewMonth(base.getMonth())
    setOpen(true)
  }

  const pickDay = (d: Date) => {
    onChange(toValue(d))
    setOpen(false)
  }

  const clear = () => { onChange(null); setOpen(false) }

  const prevMonth = () => {
    if (viewMonth === 0) { setViewMonth(11); setViewYear((y) => y - 1) } else setViewMonth((m) => m - 1)
  }
  const nextMonth = () => {
    if (viewMonth === 11) { setViewMonth(0); setViewYear((y) => y + 1) } else setViewMonth((m) => m + 1)
  }

  const firstOfMonth = new Date(viewYear, viewMonth, 1)
  const start = new Date(firstOfMonth)
  start.setDate(start.getDate() - firstOfMonth.getDay())
  const cells = Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start)
    d.setDate(start.getDate() + i)
    return d
  })
  const today = new Date()

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={openPicker}
        className={cn('flex h-full w-full items-center gap-1.5 truncate text-left', className)}
      >
        <Calendar className={cn('h-3.5 w-3.5 shrink-0', value ? 'text-accent' : 'text-foreground/40')} />
        {parsed ? (
          <span className="truncate font-medium text-foreground">{formatDisplay(parsed)}</span>
        ) : (
          <span className="truncate text-foreground/30">{placeholder}</span>
        )}
      </button>

      {open && coords && createPortal(
        <div
          ref={popRef}
          style={{
            position: 'fixed',
            left: coords.left,
            ...(coords.top !== undefined ? { top: coords.top } : { bottom: coords.bottom }),
          }}
          // 21rem no celular: é o que permite dia de 44px (7 × 44 = 308px) sem passar da borda da tela.
          className="z-50 w-[21rem] max-w-[calc(100vw-1rem)] rounded-2xl border border-line bg-card p-3 shadow-2xl sm:w-72"
        >
          <div className="mb-1 flex items-center justify-between">
            <button
              type="button"
              onClick={prevMonth}
              aria-label="Mês anterior"
              className="grid h-11 w-11 place-items-center rounded-full text-foreground/40 transition-colors hover:bg-elevate/[0.08] hover:text-foreground/70 sm:h-7 sm:w-7"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-sm font-semibold text-foreground">{MONTHS[viewMonth]} {viewYear}</span>
            <button
              type="button"
              onClick={nextMonth}
              aria-label="Próximo mês"
              className="grid h-11 w-11 place-items-center rounded-full text-foreground/40 transition-colors hover:bg-elevate/[0.08] hover:text-foreground/70 sm:h-7 sm:w-7"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-7 text-center text-[11px] font-medium text-foreground/40">
            {WEEKDAYS.map((w, i) => <div key={i} className="py-1">{w}</div>)}
          </div>

          <div className="grid grid-cols-7 gap-y-0.5">
            {cells.map((d, i) => {
              const current = d.getMonth() === viewMonth
              const selected = parsed ? sameDay(d, parsed) : false
              const isToday = sameDay(d, today)
              return (
                <button
                  key={i}
                  type="button"
                  onClick={() => pickDay(d)}
                  className={cn(
                    // 44px no celular (o mínimo pra acertar o dia com o dedo), 32px do sm pra cima.
                    'mx-auto grid h-11 w-11 place-items-center rounded-full text-sm transition-colors sm:h-8 sm:w-8 sm:text-xs',
                    !current && 'text-foreground/30 hover:bg-elevate/[0.04]',
                    current && !selected && 'text-foreground/70 hover:bg-accent/10',
                    selected && 'bg-accent font-semibold text-white',
                    isToday && !selected && 'ring-1 ring-inset ring-accent/50',
                  )}
                >
                  {d.getDate()}
                </button>
              )
            })}
          </div>

          <div className="mt-2.5 flex items-center justify-between border-t border-line/60 pt-2.5">
            <button
              type="button"
              onClick={clear}
              className="toque-44 px-1 text-sm font-medium text-foreground/40 hover:text-danger sm:text-xs"
            >
              Limpar
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="rounded-md bg-accent px-4 py-2.5 text-sm font-medium text-white hover:bg-accent/90 sm:px-3 sm:py-1.5 sm:text-xs"
            >
              Fechar
            </button>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
