import { STAGE_COLORS } from '@/constants/stageColors'
import type { PipelineStage } from '@/types/client'
import { cn } from '@/lib/utils'

/** Cor do "Inativo": cliente na etapa Ativo, mas com o sistema (tenant) inativado no NX. */
const INATIVO = {
  bg: 'rgba(239,68,68,0.10)',
  text: '#EF4444',
  ring: 'rgba(239,68,68,0.30)',
  dot: '#EF4444',
  label: 'Inativo',
}

export function StageBadge({
  stage,
  className,
  size = 'md',
  sistemaInativo = false,
}: {
  stage: PipelineStage
  className?: string
  size?: 'sm' | 'md'
  /** Tenant inativo no NX: na etapa "Ativo" mostra "Inativo" (só a etiqueta — a etapa do cliente não muda). */
  sistemaInativo?: boolean
}) {
  const style = stage === 'active' && sistemaInativo ? INATIVO : STAGE_COLORS[stage]
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-md border font-medium leading-5',
        size === 'sm'
          ? 'px-1.5 py-0 text-[10px]'
          : 'px-2 py-0.5 text-[11px]',
        className,
      )}
      style={{
        background: style.bg,
        color: style.text,
        borderColor: style.ring,
      }}
    >
      <span
        className="h-1.5 w-1.5 rounded-full"
        style={{ background: style.dot }}
      />
      {style.label}
    </span>
  )
}
