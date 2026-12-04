import { SetasPosicao } from '@/components/tabloide/SetasPosicao'

export interface ValorPosicaoPreco {
  /** Deslocamento do preço a partir do lugar normal, em pixels da folha A4. 0/vazio = no lugar. */
  precoX?: number
  precoY?: number
}

const PASSO = 10
const LIMITE_X = 300
const LIMITE_Y = 400
const prender = (v: number, limite: number) => Math.max(-limite, Math.min(limite, v))

/** Mover o preço da plaquinha: setas pra ajuste fino e controles deslizantes pra mover de uma vez. */
export function PosicaoPreco({ valor, onMuda }: { valor: ValorPosicaoPreco; onMuda: (v: Required<ValorPosicaoPreco>) => void }) {
  const x = valor.precoX ?? 0
  const y = valor.precoY ?? 0
  const posicionar = (nx: number, ny: number) => onMuda({ precoX: prender(nx, LIMITE_X), precoY: prender(ny, LIMITE_Y) })
  const eixos = [
    { rotulo: 'Horizontal', v: x, limite: LIMITE_X, muda: (n: number) => posicionar(n, y) },
    { rotulo: 'Vertical', v: y, limite: LIMITE_Y, muda: (n: number) => posicionar(x, n) },
  ]
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
        <SetasPosicao nome="o preço" onMover={(dx, dy) => posicionar(x + dx * PASSO, y + dy * PASSO)} />
        {(x !== 0 || y !== 0) && (
          <button type="button" onClick={() => posicionar(0, 0)} style={{ border: 'none', background: 'transparent', color: '#9A928B', fontSize: 12, fontWeight: 700, cursor: 'pointer', textDecoration: 'underline', fontFamily: 'inherit' }}>
            Voltar ao lugar normal
          </button>
        )}
      </div>
      {eixos.map((e) => (
        <label key={e.rotulo} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, fontWeight: 600, color: '#5B534D' }}>
          <span style={{ width: 78 }}>{e.rotulo}</span>
          <input type="range" min={-e.limite} max={e.limite} step={5} value={e.v} onChange={(ev) => e.muda(Number(ev.target.value))} style={{ flex: 1, accentColor: '#C1503F' }} />
          <span style={{ width: 34, textAlign: 'right' }}>{e.v > 0 ? `+${e.v}` : e.v}</span>
        </label>
      ))}
    </div>
  )
}
