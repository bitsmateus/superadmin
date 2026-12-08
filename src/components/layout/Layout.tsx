import * as React from 'react'
import { Outlet, useLocation } from 'react-router-dom'
import { Sidebar } from './Sidebar'
import { PageFallback } from './PageFallback'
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

  // Gaveta do menu no celular/tablet (no desktop o menu fica na barra do topo e no trilho à esquerda).
  const [open, setOpen] = React.useState(false)

  // No celular a gaveta cobre a tela inteira: ao navegar ela PRECISA fechar, senão a pessoa toca num
  // item do menu e continua olhando o menu, achando que o clique não pegou. No desktop a gaveta nem aparece.
  React.useEffect(() => {
    if (!isDesktop()) setOpen(false)
  }, [pathname])

  return (
    <div className="min-h-dvh bg-bg text-foreground">
      {/* Backdrop — só no mobile/tablet, ao abrir o menu */}
      {open && (
        <div
          onClick={() => setOpen(false)}
          className="fixed inset-0 z-[35] bg-black/50 backdrop-blur-sm lg:hidden"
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

      {/* No desktop o conteúdo abre espaço pro trilho flutuante da esquerda (ver Sidebar): somado ao
          lg:px-8 das telas, começa a ~96px da borda. */}
      <main className="lg:pl-16">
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
