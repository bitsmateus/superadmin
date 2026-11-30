import * as React from 'react'
import { TelefoneAcoes } from '@/components/comercial/TelefoneAcoes'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import {
  AlertCircle,
  ArrowRight,
  ArrowRightLeft,
  AtSign,
  Calendar,
  CalendarCheck2,
  CheckCircle2,
  Circle,
  Clock,
  Download,
  ExternalLink,
  FileText,
  Hash,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Paperclip,
  Pencil,
  Phone,
  PhoneCall,
  Send,
  Sparkles,
  Trash2,
  Tag,
  Type,
  UserCircle2,
  X,
} from 'lucide-react'
import { useAreaVisivel } from '@/hooks/useAreaVisivel'
import { Button } from '@/components/ui/Button'
import { Tabs } from '@/components/ui/Tabs'
import { EditableField } from '@/components/comercial/EditableField'
import { CurrencyField } from '@/components/comercial/CurrencyField'
import { RetornarField } from '@/components/comercial/RetornarField'
import { AgendamentoField } from '@/components/comercial/AgendamentoField'
import { LeadLabelCell } from '@/components/comercial/LeadLabelCell'
import { limiteDeDiasDoTipo } from '@/lib/diasDeContato'
import { formatarResposta } from '@/lib/respostaMeta'
import { RichTextEditor, type RichTextEditorHandle } from '@/components/comercial/RichTextEditor'
import { ClientDrawer } from '@/components/crm/ClientDrawerLazy'
import { api } from '@/services/api'
import { useOutsideClose } from '@/hooks/useOutsideClose'
import { useAuth } from '@/hooks/useAuth'
import { useLeadPages } from '@/hooks/useLeadPages'
import { useLeadBoards, useLeadRow } from '@/hooks/useLeadBoards'
import { useContracts } from '@/hooks/useContracts'
import { useLeadNotes } from '@/hooks/useLeadNotes'
import { useLeadEvents } from '@/hooks/useLeadEvents'
import { useLeadLabels } from '@/hooks/useLeadLabels'
import { useTeam, teamMemberLabel, type TeamMember } from '@/hooks/useTeam'
import { useDebouncedCallback } from '@/hooks/useDebouncedCallback'
import { CANAIS_DE_AGENDAMENTO, MINIMO_OUTRO, PREFIXO_AGENDADO_OUTRO, agendadoEhOutro, quadroDoStatus, rotuloDaOrigem, textoDoAgendadoOutro } from '@/lib/regraDoStatus'
import { leadBoardsService } from '@/services/leadBoards'
import { LeadOrigemBlock } from '@/components/comercial/LeadOrigemBlock'
import { desdeQuando } from '@/lib/marcaDoLead'
import { TelefoneOuGrupo } from '@/components/comercial/TelefoneOuGrupo'
import { vendasDoMesPorUltimo } from '@/lib/crmDoSuporte'
import { canonicalNoteLeadId, leadNotesService } from '@/services/leadNotes'
import { leadEventsService } from '@/services/leadEvents'
import { leadLabelsService } from '@/services/leadLabels'
import { cn, formatDateTimeShort, initials } from '@/lib/utils'
import { sanitizeHtml, stripHtml } from '@/lib/richText'
import { timeAgo } from '@/lib/time'
import type { LeadEvent, LeadNoteAttachment } from '@/types/leadBoard'

const MAX_FILE_BYTES = 5 * 1024 * 1024

/** Ids que representam a MESMA venda: a linha da aba Vendas e o lead de origem no CRM. */
function leadRowsDaVenda(leadRowId: string): string[] {
  return leadBoardsService.getRows().filter((r) => r.vendaOrigemId === leadRowId).map((r) => r.id)
}

export interface LeadDetailModalProps {
  leadRowId: string | null
  onClose: () => void
  /** Mostra o botão "Ver contrato" no cabeçalho. Só a aba Vendas liga isso: é lá que contrato é
   * assunto — no CRM o lead ainda nem chegou nessa etapa. */
  mostrarContrato?: boolean
  /** Ficha enxuta, pros CRMs de demanda (Ian e Mateus): sem tipo, dia de contato, ligação, SDR, dor, nº de
   * atendentes nem valores; telefone opcional; sem os botões "Ficha de cadastro" e "Acessar planos". */
  modoSimples?: boolean
  /** Ficha que não fecha (popup de resultado da reunião): sem X, ESC, clique fora nem Excluir; Grupo e Status
   * travados (a etapa é escolhida no `topo`). O `topo` vai entre o cabeçalho e os campos. */
  obrigatorio?: { topo: React.ReactNode }
}

type FichaStatus = {
  status: 'preenchida' | 'pendente' | 'nao_atrelada' | 'erro'
  clientId: string | null
}

/**
 * Caixa de editar uma atualização: cresce com o texto (de ~8 linhas até 60% da tela, aí rola), em
 * vez das 3 linhas fixas em que não dava pra ver nem digitar. Ctrl+Enter salva, Esc cancela.
 */
function AreaDeEdicao({ value, onChange, onSalvar, onCancelar }: {
  value: string; onChange: (v: string) => void; onSalvar: () => void; onCancelar: () => void
}) {
  const ref = React.useRef<HTMLTextAreaElement>(null)
  React.useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(Math.max(el.scrollHeight + 2, 200), window.innerHeight * 0.6)}px`
  }, [value])
  React.useEffect(() => {
    const el = ref.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])
  return (
    <textarea
      ref={ref}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onSalvar() }
        if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onCancelar() }
      }}
      className="block w-full resize-y rounded-lg border border-accent/40 bg-surface px-4 py-3 text-[15px] leading-relaxed text-foreground focus:border-accent focus:outline-none focus:ring-4 focus:ring-accent/15"
    />
  )
}

/**
 * Verde = essa venda já tem contrato gerado (clique abre ele na aba Contrato). Vermelho = ainda
 * não tem — o clique leva pra aba Contrato, onde ele é criado. Mesma lógica de cor da ficha, pra
 * bater o olho e saber o que falta sem abrir nada.
 */
function VerContratoButton({ contratoId, assinado }: { contratoId: string | null; assinado: boolean }) {
  const navigate = useNavigate()
  const title = contratoId
    ? assinado
      ? 'Contrato gerado e assinado — clique pra abrir'
      : 'Contrato gerado, ainda não assinado — clique pra abrir'
    : 'Nenhum contrato gerado pra essa venda — clique pra ir até a aba Contrato'

  return (
    <button
      type="button"
      title={title}
      onClick={() => navigate(contratoId ? `/gestao/contrato?contrato=${contratoId}` : '/gestao/contrato')}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors focus-ring',
        contratoId ? 'bg-success/10 text-success hover:bg-success/20' : 'bg-danger/10 text-danger hover:bg-danger/20',
      )}
    >
      <FileText className="h-3.5 w-3.5" />
      Ver contrato
    </button>
  )
}

/** Verde = cliente ligado a essa lead já preencheu a ficha (clique abre o cadastro dele). Vermelho
 * = pendente (cliente existe, sem ficha) ou não atrelada (nenhum cliente) — clique abre o
 * formulário público da ficha, pra mandar pro cliente. */
function FichaCadastroButton({ ficha, onOpenClient }: { ficha: FichaStatus | null; onOpenClient: (id: string) => void }) {
  const preenchida = ficha?.status === 'preenchida' && !!ficha.clientId
  const vermelha = ficha?.status === 'pendente' || ficha?.status === 'nao_atrelada'
  const title = !ficha
    ? 'Verificando a ficha de cadastro…'
    : preenchida
      ? 'Ficha preenchida — clique pra ver o cadastro do cliente'
      : ficha.status === 'pendente'
        ? 'Ficha pendente: o cliente está cadastrado mas ainda não preencheu a ficha. Clique pra abrir o formulário.'
        : ficha.status === 'nao_atrelada'
          ? 'Ficha não atrelada: nenhum cliente ligado a essa lead ainda. Clique pra abrir o formulário.'
          : 'Não deu pra verificar a ficha agora.'

  return (
    <button
      type="button"
      title={title}
      disabled={!ficha}
      onClick={() => {
        if (preenchida) onOpenClient(ficha!.clientId!)
        else window.open(`${window.location.origin}/ficha`, '_blank', 'noopener,noreferrer')
      }}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors focus-ring',
        preenchida
          ? 'bg-success/10 text-success hover:bg-success/20'
          : vermelha
            ? 'bg-danger/10 text-danger hover:bg-danger/20'
            : 'bg-elevate/[0.06] text-foreground/50 hover:bg-elevate/[0.1]',
      )}
    >
      {!ficha ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : preenchida ? (
        <CheckCircle2 className="h-3.5 w-3.5" />
      ) : (
        <AlertCircle className="h-3.5 w-3.5" />
      )}
      Ficha de cadastro
    </button>
  )
}

/** Casca do modal: guarda o cadastro do cliente aberto pelo botão "Ficha de cadastro", que abre
 * por cima da lead (fora do portal dela, pra não herdar a animação/camada do modal). */
export function LeadDetailModal({ leadRowId, onClose, mostrarContrato, modoSimples, obrigatorio }: LeadDetailModalProps) {
  const [fichaClientId, setFichaClientId] = React.useState<string | null>(null)
  React.useEffect(() => { if (!leadRowId) setFichaClientId(null) }, [leadRowId])
  // Enquanto a ficha está aberta, acompanha a área visível (teclado do iPhone) — ver useAreaVisivel.
  useAreaVisivel(!!leadRowId)

  return (
    <>
      <LeadDetailModalInner
        leadRowId={leadRowId}
        onClose={onClose}
        onOpenFichaClient={setFichaClientId}
        fichaDrawerOpen={!!fichaClientId}
        mostrarContrato={mostrarContrato}
        modoSimples={modoSimples}
        obrigatorio={obrigatorio}
      />
      <ClientDrawer clientId={fichaClientId} onClose={() => setFichaClientId(null)} />
    </>
  )
}

function LeadDetailModalInner({
  leadRowId, onClose, onOpenFichaClient, fichaDrawerOpen, mostrarContrato, modoSimples, obrigatorio,
}: LeadDetailModalProps & { onOpenFichaClient: (id: string) => void; fichaDrawerOpen: boolean }) {
  const row = useLeadRow(leadRowId)
  const boards = useLeadBoards()
  const board = boards.find((b) => b.id === row?.boardId)
  // CRM do Jean/João (aba de Demandas dentro do Pipeline): ficha do suporte — Grupo, Empresa, Telefone, Tipo, Status,
  // "Finalizar até" e as Atualizações. Nada do Comercial (origem, dia de contato, ligação, SDR, retorno, valores…).
  const pages = useLeadPages()
  const suporte = pages.find((p) => p.id === board?.page)?.noPipeline === true

  // Contrato dessa venda. O vínculo (contracts.venda_lead_id) tanto pode apontar pra linha da aba
  // Vendas quanto pro lead de origem no CRM — a modal pode ter sido aberta por qualquer um dos
  // dois, então procura pelos dois lados.
  const contratos = useContracts()
  const contratoDaVenda = React.useMemo(() => {
    if (!mostrarContrato || !row) return null
    const ids = new Set([row.id, row.vendaOrigemId].filter(Boolean) as string[])
    const copiaDaVenda = leadRowsDaVenda(row.id)
    for (const id of copiaDaVenda) ids.add(id)
    const achado = contratos.find((c) => c.vendaLeadId && ids.has(c.vendaLeadId))
    return achado ? { id: achado.id, assinado: achado.status === 'assinado' } : null
  }, [contratos, row, mostrarContrato])

  React.useEffect(() => {
    if (!leadRowId) return
    // Com o cadastro do cliente aberto por cima, o ESC é dele — não fecha a lead junto.
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !fichaDrawerOpen && !obrigatorio) onClose() }
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
    }
  }, [leadRowId, onClose, fichaDrawerOpen, obrigatorio])

  const [ficha, setFicha] = React.useState<FichaStatus | null>(null)
  React.useEffect(() => {
    if (!leadRowId || modoSimples || suporte) return
    let cancelled = false
    setFicha(null)
    api.get<FichaStatus>(`/api/lead-rows/${leadRowId}/ficha-status`)
      .then((res) => { if (!cancelled) setFicha(res) })
      .catch(() => { if (!cancelled) setFicha({ status: 'erro', clientId: null }) })
    return () => { cancelled = true }
  }, [leadRowId, modoSimples, suporte])

  if (!leadRowId || !row) return null

  return createPortal(
    // Mesma regra do Modal comum: a ficha ocupa a ÁREA VISÍVEL (encolhe com o teclado) e, no celular, é tela
    // cheia. Com `h-[calc(100dvh-1rem)]` o teclado do iPhone cobria o rodapé e o campo que estava sendo digitado.
    <div
      className="fixed inset-x-0 z-50 flex items-center justify-center animate-fade-in max-sm:p-0 sm:p-4"
      style={{ top: 'var(--topo-visivel, 0px)', height: 'var(--altura-visivel, 100dvh)' }}
    >
      <div className="absolute inset-0 bg-black/70 backdrop-blur-sm" onClick={obrigatorio ? undefined : onClose} />
      <div
        role="dialog"
        aria-modal="true"
        className="relative z-10 flex h-full w-full flex-col overflow-hidden border-line bg-card shadow-2xl animate-scale-in sm:h-[min(88vh,820px)] sm:w-[min(96vw,1100px)] sm:rounded-2xl sm:border"
      >
        {/* No celular: linha 1 = nome + "X" (o X nunca sai da tela), linha 2 = as ações numa faixa que rola
            de lado. Antes as ações ocupavam várias linhas e, com o teclado aberto numa tela de 375x330,
            o cabeçalho sozinho comia quase toda a altura e sobrava um dedo de conteúdo. */}
        <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 border-b border-line px-4 py-3 pt-safe-mais sm:flex-nowrap sm:gap-x-4 sm:px-6 sm:py-4">
          <div className="min-w-0 flex-1 basis-[calc(100%-3.5rem)] sm:basis-auto">
            <EditableField
              value={row.nome}
              onSave={(next) => leadBoardsService.updateRow(row.id, { nome: next })}
              placeholder="Nome do lead"
              className="w-full text-xl font-semibold text-foreground"
            />
            <p className="mt-1 text-xs text-foreground/40">
              in → {board?.name ?? '—'} Board
            </p>
          </div>
          {/* `shrink-0` aqui fazia a fileira manter a largura toda e vazar pela direita: "Excluir" saía pela
              metade e o "X" de fechar ficava fora da tela. No celular ela ocupa a linha inteira e quebra. */}
          {!obrigatorio && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar"
              // sm:order-last mantém o X no canto direito no desktop, como sempre foi; no celular ele
              // sobe pra primeira linha, ao lado do nome.
              className="toque-44 shrink-0 rounded-md p-2 text-foreground/50 hover:bg-elevate/[0.06] hover:text-foreground focus-ring sm:order-last sm:p-1"
            >
              <X className="h-5 w-5 sm:h-4 sm:w-4" />
            </button>
          )}
          {/* [&>*]:shrink-0 + nowrap: sem isso os botões apertam e o rótulo quebra em duas linhas
              ("Ficha de / cadastro"), dobrando a altura do cabeçalho. Assim a faixa rola de lado. */}
          <div className="flex w-full items-center gap-2 overflow-x-auto max-sm:pb-0.5 [&>*]:shrink-0 [&>*]:whitespace-nowrap sm:w-auto sm:shrink-0 sm:flex-wrap sm:justify-end sm:overflow-visible">
            {!modoSimples && !suporte && <FichaCadastroButton ficha={ficha} onOpenClient={onOpenFichaClient} />}
            {mostrarContrato && (
              <VerContratoButton contratoId={contratoDaVenda?.id ?? null} assinado={!!contratoDaVenda?.assinado} />
            )}
            {!modoSimples && !suporte && (
              <a
                href="https://gruponxdigital.com/planos"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 rounded-md bg-accent/10 px-2.5 py-1.5 text-xs font-medium text-accent transition-colors hover:bg-accent/20 focus-ring"
              >
                <ExternalLink className="h-3.5 w-3.5" />
                Acessar planos
              </a>
            )}
            {!mostrarContrato && !obrigatorio && (
              <button
                type="button"
                onClick={() => {
                  if (!window.confirm(`Excluir "${row.nome || 'este card'}"? Ele vai pra Lixeira e dá pra restaurar depois.`)) return
                  onClose()
                  void leadBoardsService.deleteRow(row.id)
                }}
                className="inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-medium text-danger transition-colors hover:bg-danger/10 focus-ring"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Excluir
              </button>
            )}
          </div>
        </div>

        {obrigatorio?.topo}

        {/* No celular empilha (campos em cima, atualizações embaixo) e a área inteira rola junto */}
        <div className="flex flex-1 flex-col overflow-y-auto md:flex-row md:overflow-hidden">
          <div className="w-full shrink-0 border-b border-line px-4 py-2 md:w-[320px] md:overflow-y-auto md:border-b-0 md:border-r">
            <FieldRow icon={<Circle className="h-3.5 w-3.5" style={{ color: board?.color }} fill={board?.color} />} label="Grupo">
              <select
                value={row.boardId}
                disabled={!!obrigatorio}
                onChange={(e) => leadBoardsService.updateRow(row.id, { boardId: e.target.value })}
                className="w-full rounded-md bg-elevate/[0.05] px-2 py-1.5 text-sm text-foreground outline-none"
              >
                {(suporte ? vendasDoMesPorUltimo(boards.filter((b) => b.page === board?.page)) : boards.filter((b) => b.page === board?.page)).map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </FieldRow>

            {!suporte && (
              <LeadOrigemBlock
                leadRowId={row.id}
                nicho={row.nicho}
                motivoDesqualificacao={row.motivoDesqualificacao}
                origem={row.origem}
                mostrarSemAnuncio={!modoSimples}
                onChange={(patch) => leadBoardsService.updateRow(row.id, patch)}
              />
            )}

            <FieldRow icon={<Type className="h-3.5 w-3.5" />} label="Empresa">
              <BoxedField value={row.empresa} onSave={(v) => leadBoardsService.updateRow(row.id, { empresa: v })} />
            </FieldRow>
            {!suporte && (
              <FieldRow icon={<Tag className="h-3.5 w-3.5" />} label="Tubarão">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => leadBoardsService.updateRow(row.id, { tubarao: !row.tubarao })}
                    title={row.tubarao ? 'Desmarcar como lead de Tubarão' : 'Marcar como lead de Tubarão'}
                    className={cn(
                      'rounded-md px-2 py-1 text-xs font-semibold transition-colors',
                      row.tubarao
                        ? 'bg-cyan-500/15 text-cyan-700 hover:bg-cyan-500/25 dark:text-cyan-300'
                        : 'bg-elevate/[0.06] text-foreground/55 hover:bg-elevate/[0.12]',
                    )}
                  >
                    {row.tubarao ? 'TUBARÃO' : 'Não é de Tubarão'}
                  </button>
                  {/* O que a Luiza está fazendo é só leitura: quem grava é o n8n. */}
                  {row.iaAtiva && (
                    <span
                      title={desdeQuando(row.iaAtualizadoEm) ? `Atualizado ${desdeQuando(row.iaAtualizadoEm)}` : undefined}
                      className="rounded-md bg-violet-500/15 px-2 py-1 text-xs font-semibold text-violet-700 dark:text-violet-300"
                    >
                      {row.iaStatus || 'com a Luiza'}
                    </span>
                  )}
                </div>
              </FieldRow>
            )}
            {!modoSimples && !suporte && (
              <>
                {!!row.ticketNx && (
                  <FieldRow icon={<Hash className="h-3.5 w-3.5" />} label="Ticket NX">
                    <BoxedField value={row.ticketNx} onSave={(v) => leadBoardsService.updateRow(row.id, { ticketNx: v.trim() })} />
                  </FieldRow>
                )}
              </>
            )}
            <FieldRow icon={<Phone className="h-3.5 w-3.5" />} label="Telefone" required={!modoSimples}>
              {suporte ? (
                <TelefoneOuGrupo
                  value={row.telefone}
                  onSave={(v) => leadBoardsService.updateRow(row.id, { telefone: v })}
                  campoClassName="rounded-md px-2 py-1.5"
                />
              ) : (
              <div className="flex items-center gap-1">
                <div className="min-w-0 flex-1">
                  <BoxedField value={row.telefone} onSave={(v) => leadBoardsService.updateRow(row.id, { telefone: v })} required={!modoSimples} />
                </div>
                <TelefoneAcoes telefone={row.telefone} />
              </div>
              )}
            </FieldRow>
            {!modoSimples && (
              <FieldRow icon={<Circle className="h-3.5 w-3.5" />} label="Tipo" required={suporte}>
                <LeadLabelCell field="tipo" value={row.tipo} onChange={(v) => leadBoardsService.updateRow(row.id, { tipo: v })} required={suporte} pageId={board?.page} />
              </FieldRow>
            )}
            {!modoSimples && !suporte && (
              <>
                <FieldRow icon={<Calendar className="h-3.5 w-3.5" />} label="Dia de contato" required>
                  <LeadLabelCell field="diaContato" value={row.diaContato} onChange={(v) => leadBoardsService.updateRow(row.id, { diaContato: v })} required pageId={board?.page} limite={limiteDeDiasDoTipo(row.tipo)} />
                </FieldRow>
                <FieldRow icon={<Hash className="h-3.5 w-3.5" />} label="Ligação">
                  <LeadLabelCell field="ligacao" value={row.ligacao} onChange={(v) => leadBoardsService.updateRow(row.id, { ligacao: v })} pageId={board?.page} />
                </FieldRow>
              </>
            )}
            <FieldRow icon={<Circle className="h-3.5 w-3.5" />} label="Status" required>
              <div className={cn(obrigatorio && 'pointer-events-none opacity-60')} aria-disabled={!!obrigatorio}>
              <LeadLabelCell
                field="status"
                value={row.status}
                onChange={(v) => {
                  // Mesma regra da lista: status vira o nome de um quadro (ex.: "Reunião
                  // agendada"), o lead pula pra lá sozinho — senão fica com o Status dizendo uma
                  // coisa e o Grupo (quadro) mostrando outra. Precisa ser um quadro da MESMA
                  // página — sem essa checagem, uma cópia arquivada com quadro de mesmo nome virava
                  // o alvo e o PATCH era rejeitado pelo servidor (não pode mover pra página arquivada).
                  const quadro = board ? quadroDoStatus(boards, board.page, v) : undefined
                  const target = quadro && quadro.id !== row.boardId ? quadro : undefined
                  leadBoardsService.updateRow(row.id, target ? { status: v, boardId: target.id } : { status: v })
                }}
                required
                pageId={board?.page}
              />
              </div>
            </FieldRow>
            {!modoSimples && !suporte && (
              <FieldRow icon={<UserCircle2 className="h-3.5 w-3.5" />} label="SDR">
                <LeadLabelCell field="sdr" value={row.sdr} onChange={(v) => leadBoardsService.updateRow(row.id, { sdr: v })} />
              </FieldRow>
            )}
            <FieldRow icon={<Calendar className="h-3.5 w-3.5" />} label={suporte ? 'Finalizar até' : 'Agendamento'} required={suporte}>
              <AgendamentoField
                value={row.agendamento}
                onChange={(next) => leadBoardsService.updateRow(row.id, { agendamento: next })}
                className="rounded-md bg-elevate/[0.05] px-2 py-1.5 text-sm text-foreground"
              />
            </FieldRow>
            {!modoSimples && !suporte && (
              <FieldRow icon={<PhoneCall className="h-3.5 w-3.5" />} label="Agendado por">
                <AgendadoPorField valor={row.agendadoPor} onChange={(v) => leadBoardsService.updateRow(row.id, { agendadoPor: v })} />
              </FieldRow>
            )}
            {!suporte && (
              <FieldRow icon={<Calendar className="h-3.5 w-3.5" />} label={modoSimples ? 'Finalizar' : 'Retornar'}>
                <RetornarField
                  value={row.retornar}
                  retornado={row.retornado}
                  onChange={(patch) => leadBoardsService.updateRow(row.id, patch)}
                  className="rounded-md bg-elevate/[0.05] px-2 py-1.5 text-sm text-foreground"
                />
              </FieldRow>
            )}
            {!modoSimples && !suporte && (
              <>
                <FieldRow icon={<Type className="h-3.5 w-3.5" />} label="Dor do cliente">
                  <BoxedField value={formatarResposta(row.dorCliente)} onSave={(v) => leadBoardsService.updateRow(row.id, { dorCliente: v })} />
                </FieldRow>
                <FieldRow icon={<Hash className="h-3.5 w-3.5" />} label="Nº atendentes">
                  <BoxedField value={formatarResposta(row.numeroAtendentes)} onSave={(v) => leadBoardsService.updateRow(row.id, { numeroAtendentes: v })} />
                </FieldRow>
                <FieldRow icon={<Hash className="h-3.5 w-3.5" />} label="Valor MRR">
                  <BoxedCurrencyField value={row.valorMrr} onSave={(v) => leadBoardsService.updateRow(row.id, { valorMrr: v })} />
                </FieldRow>
                <FieldRow icon={<Hash className="h-3.5 w-3.5" />} label="Valor Implementação">
                  <BoxedCurrencyField value={row.valorImplementacao} onSave={(v) => leadBoardsService.updateRow(row.id, { valorImplementacao: v })} />
                </FieldRow>
                {/* Obrigatória pra marcar como Vendido: já aparece em vermelho quando o card está em Vendido e falta. */}
                <FieldRow icon={<Type className="h-3.5 w-3.5" />} label="Fidelidade" required={/^vendido/i.test(row.status.trim())}>
                  <BoxedField value={row.fidelidade} required={/^vendido/i.test(row.status.trim())} onSave={(v) => leadBoardsService.updateRow(row.id, { fidelidade: v })} />
                </FieldRow>
              </>
            )}
            <FieldRow icon={<Clock className="h-3.5 w-3.5" />} label="Log de criação">
              <div className="rounded-md bg-elevate/[0.03] px-2 py-1.5 text-xs text-foreground/40">
                {formatDateTimeShort(row.createdAt)}
              </div>
            </FieldRow>
          </div>

          <UpdatesPane leadRowId={row.id} pageId={board?.page} />
        </div>
      </div>
    </div>,
    document.body,
  )
}

/** "Agendado por": a lista, e em "Outro" um campo pra escrever (mínimo 5 letras), salvo como "Outro: …". */
function AgendadoPorField({ valor, onChange }: { valor: string; onChange: (v: string) => void }) {
  const ehOutro = agendadoEhOutro(valor)
  const [texto, setTexto] = React.useState(ehOutro ? textoDoAgendadoOutro(valor) : '')
  React.useEffect(() => { setTexto(agendadoEhOutro(valor) ? textoDoAgendadoOutro(valor) : '') }, [valor])
  const naLista = (CANAIS_DE_AGENDAMENTO as readonly string[]).includes(valor)
  const curto = ehOutro && texto.trim().length < MINIMO_OUTRO
  return (
    <div>
      <select
        value={ehOutro ? 'Outro' : valor}
        onChange={(e) => onChange(e.target.value)}
        className={cn('w-full rounded-md bg-elevate/[0.05] px-2 py-1.5 text-sm outline-none', valor ? 'text-foreground' : 'text-foreground/40')}
      >
        <option value="">Selecionar…</option>
        {!naLista && !ehOutro && valor && <option value={valor}>{valor}</option>}
        {CANAIS_DE_AGENDAMENTO.map((c) => <option key={c} value={c}>{c}</option>)}
      </select>
      {ehOutro && (
        <input
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          onBlur={() => { const v = texto.trim(); if (v.length >= MINIMO_OUTRO) onChange(`${PREFIXO_AGENDADO_OUTRO}${v}`) }}
          placeholder="Por onde? (mínimo 5 letras)"
          className={cn('mt-1 w-full rounded-md bg-elevate/[0.05] px-2 py-1.5 text-sm text-foreground outline-none', curto && 'ring-1 ring-warning/50')}
        />
      )}
    </div>
  )
}

/** PDF anexado é tratado como PDF mesmo quando o navegador não informou o tipo (só pela extensão). */
function ehPdf(a: LeadNoteAttachment): boolean {
  return a.type === 'application/pdf' || /\.pdf$/i.test(a.name)
}

/**
 * Mostra o PDF anexado. O anexo vem como data: URL, e o Chrome não abre PDF assim dentro da página (fica em branco).
 * Aqui ele vira um endereço temporário (blob:) que abre no visualizador do navegador, com a opção de abrir numa aba.
 */
function PdfDoAnexo({ anexo }: { anexo: LeadNoteAttachment }) {
  const [url, setUrl] = React.useState<string | null>(null)
  React.useEffect(() => {
    let ativo = true
    let criada: string | null = null
    void fetch(anexo.dataUrl)
      .then((r) => r.blob())
      .then((b) => {
        criada = URL.createObjectURL(new Blob([b], { type: 'application/pdf' }))
        if (ativo) setUrl(criada)
        else URL.revokeObjectURL(criada)
      })
      .catch(() => toast.error('Não deu pra abrir esse PDF. Use "Baixar".'))
    return () => {
      ativo = false
      if (criada) URL.revokeObjectURL(criada)
    }
  }, [anexo.dataUrl])
  if (!url) {
    return <div className="grid h-[80vh] w-[90vw] place-items-center rounded-lg bg-white text-sm text-foreground/50">Abrindo PDF…</div>
  }
  return (
    <div className="flex flex-col items-end gap-2">
      <a href={url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1.5 text-xs text-white hover:bg-white/20">
        <ExternalLink className="h-3.5 w-3.5" /> Abrir em outra aba
      </a>
      <iframe src={url} title={anexo.name} className="h-[76vh] w-[90vw] rounded-lg bg-white" />
    </div>
  )
}

function FieldRow({ icon, label, required, children }: { icon: React.ReactNode; label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-2.5 border-b border-line/60 py-1.5">
      <span className="flex w-5 shrink-0 items-center justify-center text-foreground/60">{icon}</span>
      <span className="w-[104px] shrink-0 text-xs font-medium text-foreground">
        {label}
        {required && <span className="text-danger" title="Obrigatório"> *</span>}
      </span>
      <div className="min-w-0 flex-1">{children}</div>
    </div>
  )
}

function BoxedField({ value, onSave, type, required }: { value: string; onSave: (v: string) => void; type?: 'text' | 'date' | 'datetime-local'; required?: boolean }) {
  return (
    <EditableField
      value={value}
      type={type}
      placeholder={required ? 'Obrigatório' : undefined}
      onSave={onSave}
      className={cn(
        'rounded-md px-2 py-1.5 text-sm text-foreground',
        required && !value ? 'bg-danger/10 ring-1 ring-inset ring-danger/30' : 'bg-elevate/[0.05]',
      )}
    />
  )
}

function BoxedCurrencyField({ value, onSave }: { value: string; onSave: (v: string) => void }) {
  return (
    <CurrencyField
      value={value}
      onSave={onSave}
      className="rounded-md bg-elevate/[0.05] px-2 py-1.5 text-sm text-foreground"
    />
  )
}

export interface EventChip { label: string; color: string }
export interface EventDescription {
  icon: React.ReactNode
  text: string
  from?: EventChip
  to?: EventChip
}
export interface EventColorMaps {
  status: Record<string, string>
  diaContato: Record<string, string>
  sdr: Record<string, string>
  board: Record<string, string>
}

/** Traduz um evento automático (status/dia de contato/SDR/quadro/retornado/criação) pra texto +
 * etiquetas coloridas, usando as mesmas cores cadastradas em "Editar etiquetas" e nos quadros. */
export function describeEvent(e: LeadEvent, colors: EventColorMaps): EventDescription {
  const chip = (value: string | null, map: Record<string, string>): EventChip | undefined =>
    value ? { label: value, color: map[value] ?? '#9CA3AF' } : undefined

  switch (e.type) {
    case 'created':
      return { icon: <Sparkles className="h-3.5 w-3.5" />, text: 'Lead chegou' }
    case 'status':
      return {
        icon: <Circle className="h-3.5 w-3.5" />,
        text: e.fromValue ? 'Status' : 'Status definido como',
        from: chip(e.fromValue, colors.status),
        to: chip(e.toValue, colors.status),
      }
    case 'dia_contato':
      return {
        icon: <Calendar className="h-3.5 w-3.5" />,
        text: e.fromValue ? 'Dia de contato' : 'Dia de contato definido como',
        from: chip(e.fromValue, colors.diaContato),
        to: chip(e.toValue, colors.diaContato),
      }
    case 'sdr':
      return {
        icon: <UserCircle2 className="h-3.5 w-3.5" />,
        text: e.fromValue ? 'SDR' : 'SDR assumiu o lead',
        from: chip(e.fromValue, colors.sdr),
        to: chip(e.toValue, colors.sdr),
      }
    case 'board':
      return {
        icon: <ArrowRightLeft className="h-3.5 w-3.5" />,
        text: e.fromValue ? 'Movido de quadro' : 'Entrou no quadro',
        from: chip(e.fromValue, colors.board),
        to: chip(e.toValue, colors.board),
      }
    case 'retornado':
      return {
        icon: <CheckCircle2 className="h-3.5 w-3.5" />,
        text: '',
        to: e.toValue === 'true'
          ? { label: 'Marcado como retornado', color: '#15803D' }
          : { label: 'Desmarcado como retornado', color: '#9CA3AF' },
      }
    case 'tipo':
    case 'ligacao':
    case 'followup':
    case 'disparo': {
      // Colunas de etiqueta trocadas pela automação (API de integração). Sem mapa de cores próprio: etiqueta neutra.
      const nome = { tipo: 'Tipo', ligacao: 'Lig.', followup: 'Follow-up', disparo: 'Disparo' }[e.type]
      return {
        icon: <Circle className="h-3.5 w-3.5" />,
        text: e.fromValue ? nome : `${nome} definido como`,
        from: chip(e.fromValue, {}),
        to: chip(e.toValue, {}),
      }
    }
    case 'reuniao':
      return {
        icon: <CalendarCheck2 className="h-3.5 w-3.5" />,
        text: e.fromValue ? `Resultado da reunião de ${e.fromValue}` : 'Resultado da reunião',
        to: {
          label: e.toValue || 'registrado',
          color: /^Compareceu/.test(e.toValue ?? '') ? '#15803D' : /^Não compareceu/.test(e.toValue ?? '') ? '#DC2626' : '#2563EB',
        },
      }
    case 'retorno':
      return {
        icon: <PhoneCall className="h-3.5 w-3.5" />,
        text: 'Retorno da proposta',
        to: {
          label: e.toValue || 'registrado',
          color: /^Retornou/.test(e.toValue ?? '') ? '#15803D' : /^Sem resposta/.test(e.toValue ?? '') ? '#D97706'
            : /^Em reunião/.test(e.toValue ?? '') ? '#6B7280' : '#2563EB',
        },
      }
    case 'excluido':
      return {
        icon: <Trash2 className="h-3.5 w-3.5" />,
        text: 'Card excluído (foi pra Lixeira)',
        to: e.toValue ? { label: curtoNaLinha(e.toValue), color: '#DC2626' } : undefined,
      }
    case 'restaurado':
      return { icon: <CheckCircle2 className="h-3.5 w-3.5" />, text: '', to: { label: 'Card restaurado da Lixeira', color: '#15803D' } }
    case 'template_sent':
      return {
        icon: <Send className="h-3.5 w-3.5" />,
        text: 'Mensagem enviada no WhatsApp',
        to: { label: e.toValue || 'template', color: '#15803D' },
      }
    case 'template_failed':
      return {
        icon: <Send className="h-3.5 w-3.5" />,
        text: 'Falha ao enviar mensagem',
        to: { label: e.toValue || 'erro', color: '#DC2626' },
      }
    default: {
      // Campo editado (agendamento, valores, origem, nome…): "Campo: de → para".
      const campo = CAMPOS_EDITADOS[e.type as keyof typeof CAMPOS_EDITADOS]
      if (campo) {
        const chipDe = (v: string | null) => ({ label: v ? curtoNaLinha(campo.formatar(v)) : '(vazio)', color: '#9CA3AF' })
        return {
          icon: campo.icone,
          text: e.fromValue ? campo.rotulo : `${campo.rotulo} definido como`,
          from: e.fromValue ? chipDe(e.fromValue) : undefined,
          to: { ...chipDe(e.toValue), color: e.toValue ? '#2563EB' : '#9CA3AF' },
        }
      }
      return { icon: <Sparkles className="h-3.5 w-3.5" />, text: 'Atualização' }
    }
  }
}

/** Texto do chip na Linha do tempo: uma linha, curto. */
function curtoNaLinha(v: string): string {
  const t = v.replace(/\s+/g, ' ').trim()
  return t.length > 60 ? `${t.slice(0, 60)}…` : t
}

/** "2026-10-27T09:00" -> "27/10/2026 09:00" (o resto passa como está). */
function dataNaLinha(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(v)
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : v
}

/** Os campos editados que a Linha do tempo mostra (mesma lista do servidor, lib/linhaDoTempo.ts). */
const CAMPOS_EDITADOS: Record<string, { rotulo: string; icone: React.ReactNode; formatar: (v: string) => string }> = {
  agendamento: { rotulo: 'Agendamento', icone: <Calendar className="h-3.5 w-3.5" />, formatar: dataNaLinha },
  retornar: { rotulo: 'Retornar', icone: <Calendar className="h-3.5 w-3.5" />, formatar: dataNaLinha },
  valor_mrr: { rotulo: 'Valor MRR', icone: <Hash className="h-3.5 w-3.5" />, formatar: (v) => v },
  valor_implementacao: { rotulo: 'Valor implementação', icone: <Hash className="h-3.5 w-3.5" />, formatar: (v) => v },
  fidelidade: { rotulo: 'Fidelidade', icone: <Type className="h-3.5 w-3.5" />, formatar: (v) => v },
  numero_atendentes: { rotulo: 'Nº atendentes', icone: <Hash className="h-3.5 w-3.5" />, formatar: (v) => v },
  origem: { rotulo: 'Origem', icone: <Type className="h-3.5 w-3.5" />, formatar: (v) => rotuloDaOrigem(v) || v },
  nicho: { rotulo: 'Nicho', icone: <Type className="h-3.5 w-3.5" />, formatar: (v) => v },
  motivo_desqualificacao: { rotulo: 'Motivo', icone: <Type className="h-3.5 w-3.5" />, formatar: (v) => v },
  agendado_por: { rotulo: 'Agendado por', icone: <PhoneCall className="h-3.5 w-3.5" />, formatar: (v) => v },
  nome: { rotulo: 'Nome', icone: <Pencil className="h-3.5 w-3.5" />, formatar: (v) => v },
  empresa: { rotulo: 'Empresa', icone: <Pencil className="h-3.5 w-3.5" />, formatar: (v) => v },
  telefone: { rotulo: 'Telefone', icone: <Phone className="h-3.5 w-3.5" />, formatar: (v) => v },
  dor_cliente: { rotulo: 'Dor do cliente', icone: <Type className="h-3.5 w-3.5" />, formatar: formatarResposta },
  closer: { rotulo: 'Closer', icone: <UserCircle2 className="h-3.5 w-3.5" />, formatar: (v) => v },
}

function UpdatesPane({ leadRowId, pageId }: { leadRowId: string; pageId?: string }) {
  const { profile } = useAuth()
  const notes = useLeadNotes(leadRowId)
  // A cópia (CRM do closer, CRM IA LUIZA) não tem linha do tempo própria: mostra a da original, como as Atualizações.
  const idDoHistorico = canonicalNoteLeadId(leadRowId)
  const events = useLeadEvents(idDoHistorico)
  const statusLabels = useLeadLabels('status', pageId)
  const diaContatoLabels = useLeadLabels('diaContato', pageId)
  const sdrLabels = useLeadLabels('sdr')
  const allBoards = useLeadBoards()
  const team = useTeam()
  const [tab, setTab] = React.useState('updates')
  const [text, setText] = React.useState('')
  const [sending, setSending] = React.useState(false)
  const [pendingAttachments, setPendingAttachments] = React.useState<LeadNoteAttachment[]>([])
  const [mentionOpen, setMentionOpen] = React.useState(false)
  const [mentionSearch, setMentionSearch] = React.useState('')
  const [editingNoteId, setEditingNoteId] = React.useState<string | null>(null)
  const [editingText, setEditingText] = React.useState('')
  const [preview, setPreview] = React.useState<LeadNoteAttachment | null>(null)
  // Arquivo sendo arrastado do computador por cima da caixa de atualização.
  const [arrastando, setArrastando] = React.useState(false)

  const editorRef = React.useRef<RichTextEditorHandle>(null)
  const fileInputRef = React.useRef<HTMLInputElement>(null)
  const mentionBtnRef = React.useRef<HTMLButtonElement>(null)
  const mentionPopRef = React.useRef<HTMLDivElement>(null)
  useOutsideClose(mentionPopRef, mentionOpen, () => setMentionOpen(false))

  React.useEffect(() => { void leadNotesService.loadNotes(leadRowId) }, [leadRowId])
  React.useEffect(() => { void leadEventsService.loadEvents(idDoHistorico) }, [idDoHistorico])
  React.useEffect(() => { void leadLabelsService.ensureLoaded() }, [])

  // Rascunho local — o texto ainda não enviado fica salvo no navegador enquanto a pessoa digita,
  // pra não perder se fechar o card sem clicar em "Enviar atualização" (ex.: fechou sem querer,
  // trocou de aba). Some sozinho quando a atualização é enviada de verdade.
  const draftKey = `lead_note_draft:${leadRowId}`
  React.useEffect(() => {
    try {
      const saved = localStorage.getItem(draftKey)
      if (saved) setText(saved)
      // eslint-disable-next-line react-hooks/exhaustive-deps
    } catch { /* ignore */ }
  }, [leadRowId])
  const saveDraft = useDebouncedCallback((html: string) => {
    try {
      if (stripHtml(html).trim()) localStorage.setItem(draftKey, html)
      else localStorage.removeItem(draftKey)
    } catch { /* ignore */ }
  }, 400)

  const eventColors = React.useMemo<EventColorMaps>(() => ({
    status: Object.fromEntries(statusLabels.map((l) => [l.name, l.color])),
    diaContato: Object.fromEntries(diaContatoLabels.map((l) => [l.name, l.color])),
    sdr: Object.fromEntries(sdrLabels.map((l) => [l.name, l.color])),
    board: Object.fromEntries(allBoards.map((b) => [b.name, b.color])),
  }), [statusLabels, diaContatoLabels, sdrLabels, allBoards])

  const allAttachments = React.useMemo(
    () => notes.flatMap((n) => n.attachments.map((a) => ({ attachment: a, note: n }))),
    [notes],
  )

  // Linha do tempo automática: junta os eventos gravados pelo backend (chegada, mudança de
  // status/dia de contato/SDR/quadro, retornado) com as próprias atualizações, por ordem de hora.
  // Atualiza em tempo real — events/notes já são reativos via SSE (useLeadEvents/useLeadNotes).
  const timelineItems = React.useMemo(() => {
    const fromEvents = events.map((e) => {
      const desc = describeEvent(e, eventColors)
      return { id: e.id, at: e.createdAt, actor: e.actorName, ...desc }
    })
    const fromNotes = notes.map((n) => {
      const plain = stripHtml(n.content)
      return {
      id: `note-${n.id}`,
      at: n.createdAt,
      icon: <MessageSquare className="h-3.5 w-3.5" />,
      text: plain
        ? `Atualização: "${plain.length > 90 ? plain.slice(0, 90) + '…' : plain}"`
        : n.attachments.length > 0 ? 'Anexou um arquivo' : 'Atualização',
      from: undefined as EventChip | undefined,
      to: undefined as EventChip | undefined,
      actor: n.authorName,
      }
    })
    return [...fromEvents, ...fromNotes].sort((a, b) => b.at.localeCompare(a.at))
  }, [events, notes, eventColors])

  const filteredTeam = React.useMemo(
    () => team.filter((m) => teamMemberLabel(m).toLowerCase().includes(mentionSearch.toLowerCase())),
    [team, mentionSearch],
  )

  const insertMention = (m: TeamMember) => {
    const label = `@${teamMemberLabel(m)} `
    if (editorRef.current) {
      editorRef.current.insertTextAtCursor(label)
    } else {
      setText((t) => t + label)
    }
    setMentionOpen(false)
    setMentionSearch('')
  }

  const handleFiles = async (files: File[]) => {
    if (!files.length) return
    const next: LeadNoteAttachment[] = []
    for (const file of files) {
      if (file.size > MAX_FILE_BYTES) {
        toast.error(`"${file.name}" passa de 5MB`)
        continue
      }
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.onerror = reject
        reader.readAsDataURL(file)
      })
      next.push({
        id: crypto.randomUUID(),
        name: file.name || (file.type.startsWith('image/') ? 'print.png' : 'arquivo'),
        type: file.type,
        size: file.size,
        dataUrl,
      })
    }
    setPendingAttachments((prev) => [...prev, ...next])
  }

  const downloadAttachment = (a: LeadNoteAttachment) => {
    const link = document.createElement('a')
    link.href = a.dataUrl
    link.download = a.name
    document.body.appendChild(link)
    link.click()
    document.body.removeChild(link)
  }

  const hasText = stripHtml(text).length > 0

  const submit = async () => {
    if (!hasText && pendingAttachments.length === 0) return
    setSending(true)
    const authorName = profile?.name || profile?.email || 'Alguém'
    const note = await leadNotesService.addNote(leadRowId, text, authorName, pendingAttachments)
    setSending(false)
    if (note) {
      setText('')
      setPendingAttachments([])
      try { localStorage.removeItem(draftKey) } catch { /* ignore */ }
    }
  }

  return (
    <div className="flex flex-none flex-col md:flex-1 md:overflow-hidden">
      <Tabs
        value={tab}
        onChange={setTab}
        items={[
          { value: 'updates', label: 'Atualizações' },
          { value: 'files', label: 'Arquivos' },
          { value: 'timeline', label: 'Linha do tempo' },
        ]}
      />

      <div className="flex-1 overflow-y-auto p-4">
        {tab === 'updates' && (
          <>
            <div
              className={cn(
                'relative rounded-lg border p-3 transition-colors focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/15',
                arrastando ? 'border-accent bg-accent/[0.04] ring-4 ring-accent/15' : 'border-line',
              )}
              // Arrastar arquivos do computador (PDF, imagem, planilha) direto pra cá anexa, igual ao clipe.
              onDragOver={(e) => {
                if (!Array.from(e.dataTransfer.types).includes('Files')) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'copy'
                if (!arrastando) setArrastando(true)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setArrastando(false)
              }}
              onDrop={(e) => {
                if (!e.dataTransfer.files.length) return
                e.preventDefault()
                setArrastando(false)
                void handleFiles(Array.from(e.dataTransfer.files))
              }}
            >
              {arrastando && (
                <div className="pointer-events-none absolute inset-0 z-10 grid place-items-center rounded-lg bg-card/85 text-sm font-medium text-accent">
                  <span className="flex items-center gap-2"><Paperclip className="h-4 w-4" /> Solte pra anexar</span>
                </div>
              )}
              <RichTextEditor
                ref={editorRef}
                value={text}
                onChange={(html) => { setText(html); saveDraft(html) }}
                onPasteFiles={handleFiles}
                placeholder="Escreva uma atualização, cole um print (Ctrl+V), arraste um arquivo pra cá e mencione outros com @"
              />
              {pendingAttachments.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {pendingAttachments.map((a) => (
                    <div key={a.id} className="flex items-center gap-1.5 rounded-md border border-line bg-elevate/[0.03] px-2 py-1 text-xs text-foreground/70">
                      {a.type.startsWith('image/') ? <ImageIcon className="h-3.5 w-3.5" /> : <FileText className="h-3.5 w-3.5" />}
                      <span className="max-w-[120px] truncate">{a.name}</span>
                      <button
                        type="button"
                        onClick={() => setPendingAttachments((p) => p.filter((x) => x.id !== a.id))}
                        className="text-foreground/40 hover:text-danger"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  <div className="relative">
                    <button
                      ref={mentionBtnRef}
                      type="button"
                      onClick={() => setMentionOpen((o) => !o)}
                      title="Mencionar alguém"
                      className="grid h-7 w-7 place-items-center rounded text-foreground/50 hover:bg-elevate/[0.05] hover:text-foreground"
                    >
                      <AtSign className="h-4 w-4" />
                    </button>
                    {mentionOpen && (
                      <div
                        ref={mentionPopRef}
                        className="absolute left-0 top-full z-20 mt-1 w-56 rounded-lg border border-line bg-card p-2 shadow-xl"
                      >
                        <input
                          autoFocus
                          value={mentionSearch}
                          onChange={(e) => setMentionSearch(e.target.value)}
                          placeholder="Buscar pessoa…"
                          className="mb-1.5 w-full rounded-md border border-line bg-surface px-2 py-1 text-xs text-foreground outline-none focus:border-accent"
                        />
                        <div className="max-h-40 overflow-y-auto">
                          {filteredTeam.length === 0 ? (
                            <p className="px-1 py-1 text-xs text-foreground/40">Ninguém encontrado.</p>
                          ) : (
                            filteredTeam.map((m) => (
                              <button
                                key={m.id}
                                type="button"
                                onClick={() => insertMention(m)}
                                className="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left text-xs text-foreground/80 hover:bg-elevate/[0.05]"
                              >
                                <span className="grid h-5 w-5 shrink-0 place-items-center rounded-full bg-elevate/[0.06] text-[9px] font-medium">
                                  {initials(teamMemberLabel(m))}
                                </span>
                                <span className="truncate">{teamMemberLabel(m)}</span>
                              </button>
                            ))
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*,application/pdf,.doc,.docx,.xls,.xlsx"
                    multiple
                    className="hidden"
                    onChange={(e) => { void handleFiles(Array.from(e.target.files ?? [])); e.target.value = '' }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    title="Anexar imagem ou PDF"
                    className="grid h-7 w-7 place-items-center rounded text-foreground/50 hover:bg-elevate/[0.05] hover:text-foreground"
                  >
                    <Paperclip className="h-4 w-4" />
                  </button>
                </div>
                <div className="flex items-center gap-2">
                  {hasText && (
                    <span className="text-[11px] text-foreground/35">Rascunho salvo</span>
                  )}
                  <Button size="sm" onClick={submit} disabled={(!hasText && !pendingAttachments.length) || sending} loading={sending}>
                    Enviar atualização
                  </Button>
                </div>
              </div>
            </div>

            <div className="mt-4">
              {notes.length === 0 ? (
                <p className="text-xs text-foreground/40">Nenhuma atualização ainda.</p>
              ) : (
                <ul className="space-y-3">
                  {notes.map((n) => (
                    <li key={n.id} className="group rounded-lg border border-line bg-elevate/[0.02] p-3">
                      <div className="flex items-start gap-3">
                        <div className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-elevate/[0.04] text-[10px] font-medium text-foreground ring-1 ring-line">
                          {initials(n.authorName) || <UserCircle2 className="h-3.5 w-3.5" />}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-foreground">{n.authorName}</span>
                            <div className="flex items-center gap-1">
                              <span className="text-[10px] text-foreground/40" title={timeAgo(n.createdAt)}>
                                {formatDateTimeShort(n.createdAt)}
                              </span>
                              {editingNoteId !== n.id && (
                                <div className="flex items-center gap-0.5 sm:hidden sm:group-hover:flex">
                                  <button
                                    type="button"
                                    title="Editar"
                                    onClick={() => { setEditingNoteId(n.id); setEditingText(stripHtml(n.content)) }}
                                    className="grid h-5 w-5 place-items-center rounded text-foreground/35 transition-colors hover:text-accent"
                                  >
                                    <Pencil className="h-3 w-3" />
                                  </button>
                                  <button
                                    type="button"
                                    title="Excluir"
                                    onClick={() => {
                                      if (window.confirm('Excluir esta atualização?')) void leadNotesService.deleteNote(n.id)
                                    }}
                                    className="grid h-5 w-5 place-items-center rounded text-foreground/35 transition-colors hover:text-danger"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                          {editingNoteId === n.id ? (
                            <div className="mt-2 space-y-2">
                              <AreaDeEdicao
                                value={editingText}
                                onChange={setEditingText}
                                onSalvar={() => {
                                  if (!editingText.trim()) return
                                  leadNotesService.updateNote(n.id, editingText)
                                  setEditingNoteId(null)
                                }}
                                onCancelar={() => setEditingNoteId(null)}
                              />
                              <div className="flex items-center justify-end gap-2">
                                <span className="mr-auto text-[11px] text-foreground/40">Ctrl+Enter salva · Esc cancela</span>
                                <button
                                  type="button"
                                  onClick={() => setEditingNoteId(null)}
                                  className="px-2 py-1 text-xs text-foreground/50 transition-colors hover:text-foreground"
                                >
                                  Cancelar
                                </button>
                                <Button
                                  size="sm"
                                  onClick={() => {
                                    leadNotesService.updateNote(n.id, editingText)
                                    setEditingNoteId(null)
                                  }}
                                  disabled={!editingText.trim()}
                                >
                                  Salvar
                                </Button>
                              </div>
                            </div>
                          ) : (
                            stripHtml(n.content) && (
                              <div
                                className="mt-1 whitespace-pre-wrap text-sm text-foreground"
                                dangerouslySetInnerHTML={{ __html: sanitizeHtml(n.content) }}
                              />
                            )
                          )}
                          {n.attachments.length > 0 && (
                            <div className="mt-2 flex flex-wrap gap-2">
                              {n.attachments.map((a) => (
                                a.type.startsWith('image/') ? (
                                  <button
                                    key={a.id}
                                    type="button"
                                    onClick={() => setPreview(a)}
                                    className="block overflow-hidden rounded-lg ring-1 ring-line"
                                  >
                                    <img src={a.dataUrl} alt={a.name} className="max-h-72 max-w-full object-contain" />
                                  </button>
                                ) : (
                                  <button
                                    key={a.id}
                                    type="button"
                                    onClick={() => setPreview(a)}
                                    className="flex items-center gap-1.5 rounded-md border border-line bg-elevate/[0.03] px-2 py-1.5 text-xs text-foreground/70 hover:text-foreground"
                                  >
                                    <FileText className="h-3.5 w-3.5" /> {a.name}
                                  </button>
                                )
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}

        {tab === 'files' && (
          allAttachments.length === 0 ? (
            <p className="text-xs text-foreground/40">Nenhum arquivo anexado ainda.</p>
          ) : (
            <div className={cn('grid grid-cols-2 gap-3 sm:grid-cols-3')}>
              {allAttachments.map(({ attachment: a, note: n }) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setPreview(a)}
                  className="group rounded-lg border border-line p-2 text-center hover:border-accent/50"
                >
                  {a.type.startsWith('image/') ? (
                    <img src={a.dataUrl} alt={a.name} className="mb-1.5 h-20 w-full rounded object-cover" />
                  ) : (
                    <div className="mb-1.5 grid h-20 w-full place-items-center rounded bg-elevate/[0.04]">
                      <FileText className="h-6 w-6 text-foreground/40" />
                    </div>
                  )}
                  <p className="truncate text-[11px] text-foreground/70">{a.name}</p>
                  <p className="truncate text-[10px] text-foreground/35">{n.authorName}</p>
                </button>
              ))}
            </div>
          )
        )}

        {tab === 'timeline' && (
          timelineItems.length === 0 ? (
            <p className="text-xs text-foreground/40">Sem histórico ainda.</p>
          ) : (
            <ul className="relative ml-3 space-y-5 border-l border-line pl-5">
              {timelineItems.map((item) => (
                <li key={item.id} className="relative">
                  <span className="absolute -left-8 top-0.5 grid h-6 w-6 place-items-center rounded-full bg-accent/10 text-accent ring-4 ring-card">
                    {item.icon}
                  </span>
                  <p className="flex flex-wrap items-center gap-1.5 text-sm text-foreground">
                    {item.text && <span>{item.text}</span>}
                    {item.from && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[11px] font-medium text-white"
                        style={{ backgroundColor: item.from.color }}
                      >
                        {item.from.label}
                      </span>
                    )}
                    {item.from && item.to && <ArrowRight className="h-3 w-3 shrink-0 text-foreground/30" />}
                    {item.to && (
                      <span
                        className="rounded px-1.5 py-0.5 text-[11px] font-medium text-white"
                        style={{ backgroundColor: item.to.color }}
                      >
                        {item.to.label}
                      </span>
                    )}
                  </p>
                  <p className="mt-1 text-[11px] text-foreground/40">
                    {item.actor} · <span title={timeAgo(item.at)}>{formatDateTimeShort(item.at)}</span>
                  </p>
                </li>
              ))}
            </ul>
          )
        )}

      </div>

      {preview && createPortal(
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center bg-black/80 p-3 animate-fade-in sm:p-6"
          onClick={() => setPreview(null)}
        >
          <div
            className="flex max-h-full max-w-full flex-col items-center"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="mb-2 flex w-full max-w-full items-center justify-between gap-4">
              <span className="truncate text-sm text-white/90">{preview.name}</span>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadAttachment(preview)}
                  className="flex items-center gap-1.5 rounded-md bg-white/10 px-2.5 py-1.5 text-xs text-white hover:bg-white/20"
                >
                  <Download className="h-3.5 w-3.5" /> Baixar
                </button>
                <button
                  type="button"
                  onClick={() => setPreview(null)}
                  aria-label="Fechar"
                  className="grid h-8 w-8 place-items-center rounded-md bg-white/10 text-white hover:bg-white/20"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>
            {preview.type.startsWith('image/') ? (
              <img
                src={preview.dataUrl}
                alt={preview.name}
                className="max-h-[80vh] max-w-[90vw] rounded-lg object-contain"
              />
            ) : ehPdf(preview) ? (
              <PdfDoAnexo anexo={preview} />
            ) : (
              <div className="grid h-40 w-80 max-w-[90vw] place-items-center rounded-lg bg-white/10 p-4 text-center text-sm text-white/70">
                Pré-visualização não disponível pra esse tipo de arquivo. Clique em "Baixar" pra abrir.
              </div>
            )}
          </div>
        </div>,
        document.body,
      )}
    </div>
  )
}
