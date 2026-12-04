import * as React from 'react'

/**
 * Setas de mover (esquerda, cima, baixo, direita) — um empurrãozinho por clique, no mascote e no preço.
 * Estilo inline pelo mesmo motivo do EscolherMascote: funciona nas telas em Tailwind e nas de estilo inline.
 */
export function SetasPosicao({ nome, onMover }: { nome: string; onMover: (dx: -1 | 0 | 1, dy: -1 | 0 | 1) => void }) {
  const setas = [
    { icone: '◀', texto: 'para a esquerda', dx: -1, dy: 0 },
    { icone: '▲', texto: 'para cima', dx: 0, dy: -1 },
    { icone: '▼', texto: 'para baixo', dx: 0, dy: 1 },
    { icone: '▶', texto: 'para a direita', dx: 1, dy: 0 },
  ] as const
  const estilo: React.CSSProperties = {
    width: 44,
    height: 36,
    borderRadius: 10,
    border: '1px solid #DED8D0',
    background: '#fff',
    color: '#C1503F',
    fontSize: 14,
    cursor: 'pointer',
    fontFamily: 'inherit',
  }
  return (
    <div style={{ display: 'flex', gap: 6 }}>
      {setas.map((s) => (
        <button key={s.texto} type="button" title={`Mover ${nome} ${s.texto}`} aria-label={`Mover ${nome} ${s.texto}`} onClick={() => onMover(s.dx, s.dy)} style={estilo}>
          {s.icone}
        </button>
      ))}
    </div>
  )
}
