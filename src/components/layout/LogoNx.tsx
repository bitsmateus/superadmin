import * as React from 'react'
import { cn } from '@/lib/utils'

/**
 * Marca "NX" do painel (canto do menu, cabeçalho do perfil e gaveta do celular).
 *
 * Usa o arquivo public/logo-nx.png (quadrado azul em degradê com "NX" branco). Enquanto o arquivo não
 * existir — ou se ele não carregar — desenha a mesma marca em CSS, pra nunca ficar um ícone quebrado.
 * O tamanho vem em px (`tamanho`) e não por classe: o cn() daqui não resolve conflito de classes, então
 * um h-8 vindo de fora não ganharia de um h-9 padrão.
 */
export function LogoNx({ tamanho = 36, className }: { tamanho?: number; className?: string }) {
  const [semArquivo, setSemArquivo] = React.useState(false)
  const estilo: React.CSSProperties = { width: tamanho, height: tamanho, borderRadius: Math.round(tamanho * 0.28) }

  if (semArquivo) {
    return (
      <span
        role="img"
        aria-label="NX"
        style={{ ...estilo, fontSize: Math.round(tamanho * 0.36) }}
        className={cn(
          'grid shrink-0 select-none place-items-center bg-gradient-to-br from-[#3b86ff] via-[#1f63f0] to-[#1546c9] font-extrabold leading-none tracking-tight text-white shadow-[0_6px_16px_-6px_rgba(31,99,240,0.6)]',
          className,
        )}
      >
        NX
      </span>
    )
  }

  return (
    <img
      src="/logo-nx.png"
      alt="NX"
      style={estilo}
      onError={() => setSemArquivo(true)}
      className={cn('shrink-0 object-cover', className)}
    />
  )
}
