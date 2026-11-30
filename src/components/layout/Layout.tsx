import * as React from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { Menu } from 'lucide-react'
import { Sidebar } from './Sidebar'
import { PageFallback } from './PageFallback'
import { cn } from '@/lib/utils'
import { useAsaasAutoSync } from '@/hooks/useAsaasAutoSync'
import { useTicketNotifications } from '@/hooks/useTicketNotifications'
import { usePushSubscription } from '@/hooks/usePushSubscription'
import { PopupDadosDoStatus } from '@/components/comercial/PopupDadosDoStatus'
import { ReuniaoResultadoPopup } from '@/components/comercial/ReuniaoResultadoPopup'
import { RetornoPropostaPopup } from '@/components/comercial/RetornoPropostaPopup'
import { PopupDeNotificacoes } from '@/components/notificacoes/PopupDeNotificacoes'
import { LembreteDeNotificacoes } from '@/components/notificacoes/LembreteDeNotificacoes'
import { useVisualNovo } from '@/lib/visualNovo'
import { useRegistrarPaginaRecente } from '@/hooks/usePaginasDaInicio'

const isDesktop = () =>
  typeof window !== 'undefined' && window.matchMedia('(min-width: 1024px)').matches

export function Layout() {
  useAsaasAutoSync()
  useTicketNotifications()
  usePushSubscription()
  const { pathname } = useLocation()
  // Visual novo (vidro) em todas as telas internas — ver lib/visualNovo.ts.
  useVisualNovo(pathname)
  // "Páginas recentes" da tela inicial.
  useRegistrarPaginaRecente()

  // Aberto por padrão no desktop, fechado no celular/tablet.
  const [open, setOpen] = React.useState(isDesktop)

  // No celular a gaveta cobre a tela inteira: ao navegar ela PRECISA fechar, senão a pessoa toca num
  // item do menu e continua olhando o menu, achando que o clique não pegou. No desktop ela é fixa e fica.
  React.useEffect(() => {
    if (!isDesktop()) setOpen(false)
  }, [pathname])

  return (
    <div className="min-h-dvh bg-bg text-foreground">
      {/* Backdrop — só no mobile/tablet, ao abrir o menu */}
      {open && (
        <div
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-30 bg-black/50 backdrop-blur-sm lg:hidden"
          aria-hidden
        />
      )}

      <PopupDadosDoStatus />
      <ReuniaoResultadoPopup />
      <RetornoPropostaPopup />
      <PopupDeNotificacoes />
      <LembreteDeNotificacoes />

      <Sidebar
        open={open}
        onClose={() => setOpen(false)}
        onToggle={() => setOpen((o) => !o)}
      />

      {/* Botão flutuante para reabrir o menu quando recolhido */}
      {!open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-label="Abrir menu"
          /* left-safe-3/top-safe-3 somam a área segura do iPhone ao afastamento (ver index.css): sem isso
             o botão fica embaixo do notch no retrato e da barra de status. h-11/w-11 = 44px, o mínimo de toque. */
          className="fixed left-safe-3 top-safe-3 z-40 grid h-11 w-11 place-items-center rounded-lg border border-line bg-sidebar text-foreground/70 shadow-sm transition-colors hover:bg-elevate/[0.06] hover:text-foreground lg:h-10 lg:w-10"
        >
          <Menu className="h-5 w-5" />
        </button>
      )}

      <main
        className={cn(
          'transition-[padding] duration-200 ease-out',
          open ? 'lg:pl-[220px]' : 'pl-0',
        )}
      >
        <div className="min-h-dvh">
          {/* Suspense fica aqui (não lá em cima em App.tsx) pra trocar de página lazy sem
           * desmontar a Sidebar/Layout inteiros — sem isso, toda navegação pra uma página cujo
           * chunk ainda não carregou fazia a tela inteira "piscar" (sidebar suméia e voltava). */}
          <React.Suspense fallback={<PageFallback />}>
            <Outlet />
          </React.Suspense>
        </div>
      </main>
    </div>
  )
}
