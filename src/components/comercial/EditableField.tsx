import * as React from 'react'
import { useDebouncedCallback } from '@/hooks/useDebouncedCallback'
import { cn } from '@/lib/utils'

export interface EditableFieldProps {
  value: string
  type?: 'text' | 'date' | 'datetime-local'
  placeholder?: string
  onSave: (next: string) => void
  className?: string
  /**
   * Mostra o texto inteiro, quebrando linha, até alguém clicar pra editar. Só a coluna Nome usa: um <input>
   * corta o que não cabe na largura dele, e o nome do lead não pode aparecer cortado (pedido de 30/11).
   */
  quebraLinha?: boolean
  /** Já nasce em edição — o lead recém-criado, que o quadro manda focar. Só vale com `quebraLinha`. */
  comecaEditando?: boolean
}

/** Campo com auto-save: salva com debounce enquanto digita e também ao sair do campo. */
export const EditableField = React.forwardRef<HTMLInputElement, EditableFieldProps>(
  function EditableField({ value, type = 'text', placeholder, onSave, className, quebraLinha, comecaEditando }, ref) {
    const [local, setLocal] = React.useState(value)
    const [editando, setEditando] = React.useState(!!comecaEditando)
    const focusedRef = React.useRef(false)
    const debouncedSave = useDebouncedCallback((next: string) => onSave(next), 600)

    React.useEffect(() => {
      if (!focusedRef.current) setLocal(value)
    }, [value])

    React.useEffect(() => {
      if (comecaEditando) setEditando(true)
    }, [comecaEditando])

    // Fora de edição o valor vira texto que quebra linha: é o que garante o nome inteiro, sem "…".
    if (quebraLinha && !editando) {
      return (
        <span
          role="textbox"
          tabIndex={0}
          onClick={() => setEditando(true)}
          onFocus={() => setEditando(true)}
          className={cn('cursor-text whitespace-pre-wrap break-words outline-none', className)}
        >
          {local || <span className="text-foreground/30">{placeholder}</span>}
        </span>
      )
    }

    return (
      <input
        ref={ref}
        type={type}
        // Com `quebraLinha` o campo só existe enquanto edita: entra já focado, senão o clique não escreveria nada.
        autoFocus={quebraLinha ? true : undefined}
        value={local}
        placeholder={placeholder}
        onFocus={() => { focusedRef.current = true }}
        onChange={(e) => {
          setLocal(e.target.value)
          debouncedSave(e.target.value)
        }}
        onBlur={() => {
          focusedRef.current = false
          setEditando(false)
          if (local !== value) onSave(local)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') (e.target as HTMLInputElement).blur()
        }}
        className={cn('h-full w-full outline-none placeholder:text-foreground/30', className)}
      />
    )
  },
)
