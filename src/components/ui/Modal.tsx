import * as React from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useAreaVisivel } from '@/hooks/useAreaVisivel'
import { cn } from '@/lib/utils'

export interface ModalProps {
  open: boolean
  onClose: () => void
  title?: React.ReactNode
  description?: React.ReactNode
  children: React.ReactNode
  footer?: React.ReactNode
  size?: 'sm' | 'md' | 'lg' | 'xl' | '2xl'
  closeOnBackdrop?: boolean
}

const sizes = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-3xl',
  '2xl': 'max-w-5xl',
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
  closeOnBackdrop = true,
}: ModalProps) {
  // Enquanto o modal está aberto, acompanha a área visível: é o que mantém campo, rodapé e botão de
  // fechar acima do teclado do iPhone (ver useAreaVisivel).
  useAreaVisivel(open)

  React.useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [open, onClose])

  if (!open) return null

  return createPortal(
    // A caixa toda ocupa a ÁREA VISÍVEL, não a tela: com o teclado aberto ela encolhe junto e nada
    // importante fica atrás dele. Sem visualViewport (desktop, navegador antigo) cai no 100dvh de sempre.
    <div
      className="fixed inset-x-0 z-50 flex items-center justify-center animate-fade-in max-sm:p-0 sm:p-4"
      style={{ top: 'var(--topo-visivel, 0px)', height: 'var(--altura-visivel, 100dvh)' }}
    >
      <div
        className="absolute inset-0 bg-black/70 backdrop-blur-sm"
        onClick={() => closeOnBackdrop && onClose()}
      />
      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          // Coluna com altura limitada: cabeçalho e rodapé fixos, só o miolo rola. É o que mantém o
          // "X" e o botão de salvar sempre à vista, de teclado aberto ou fechado.
          'relative z-10 flex max-h-full w-full flex-col overflow-hidden border-line bg-card shadow-2xl animate-scale-in',
          // No celular o modal é tela cheia (pedido de 30/11); do sm pra cima continua a caixa de sempre.
          'h-full rounded-none border-0 sm:h-auto sm:rounded-2xl sm:border',
          sizes[size],
        )}
      >
        {(title || description) && (
          <div className="flex shrink-0 items-start justify-between gap-4 border-b border-line px-4 py-3 pt-safe-mais sm:px-6 sm:py-4">
            <div className="min-w-0">
              {title && (
                <h2 className="break-words text-base font-semibold text-foreground">{title}</h2>
              )}
              {description && (
                <p className="mt-1 text-sm text-foreground/50">{description}</p>
              )}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              className="toque-44 -mr-1 shrink-0 rounded-md p-2 text-foreground/50 hover:bg-elevate/[0.06] hover:text-foreground focus-ring"
            >
              <X className="h-5 w-5 sm:h-4 sm:w-4" />
            </button>
          </div>
        )}
        {/* overflow-wrap:anywhere: link/e-mail/token sem espaço quebra linha em vez de passar da borda no celular. */}
        {/* No celular o miolo ocupa o que sobra da área visível; do sm pra cima volta ao teto de 70vh de
            antes, pra o modal no desktop ficar exatamente do mesmo tamanho de sempre. */}
        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 [overflow-wrap:anywhere] sm:max-h-[70vh] sm:flex-none sm:px-6 sm:py-5">{children}</div>
        {footer && (
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-line bg-elevate/[0.02] px-4 py-3 pb-safe-mais sm:px-6">
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}
