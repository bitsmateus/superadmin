import * as React from 'react'

/**
 * Mede a ÁREA REALMENTE VISÍVEL da tela (visualViewport) e publica no <html> como `--altura-visivel` e
 * `--topo-visivel`.
 *
 * Por que não dá pra usar só `100dvh`: no iPhone, abrir o teclado NÃO muda o dvh. A página continua
 * "do mesmo tamanho", o teclado cobre a parte de baixo e um modal centralizado fica com o campo e o botão
 * de salvar atrás dele. O visualViewport é o único que encolhe junto com o teclado — e `offsetTop` diz
 * quanto o Safari empurrou a página pra cima pra mostrar o campo focado.
 *
 * No desktop (e em qualquer navegador sem visualViewport) os valores são a janela inteira, então quem usa
 * as variáveis se comporta exatamente como antes.
 */
export function useAreaVisivel(ativo: boolean) {
  React.useEffect(() => {
    if (!ativo) return
    const raiz = document.documentElement
    const vv = window.visualViewport

    const medir = () => {
      const altura = vv?.height ?? window.innerHeight
      const topo = vv?.offsetTop ?? 0
      raiz.style.setProperty('--altura-visivel', `${Math.round(altura)}px`)
      raiz.style.setProperty('--topo-visivel', `${Math.round(topo)}px`)
    }

    medir()
    vv?.addEventListener('resize', medir)
    vv?.addEventListener('scroll', medir)
    window.addEventListener('orientationchange', medir)
    return () => {
      vv?.removeEventListener('resize', medir)
      vv?.removeEventListener('scroll', medir)
      window.removeEventListener('orientationchange', medir)
      raiz.style.removeProperty('--altura-visivel')
      raiz.style.removeProperty('--topo-visivel')
    }
  }, [ativo])
}
