import * as React from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/Button'
import { Input } from '@/components/ui/Input'
import { Modal } from '@/components/ui/Modal'
import { Select } from '@/components/ui/Select'
import { AgendamentoField } from '@/components/comercial/AgendamentoField'
import { agendaApi, type CalendarEvent } from '@/api/agenda'
import { useAuth } from '@/hooks/useAuth'
import { useClients } from '@/hooks/useClients'
import { useLeadBoards } from '@/hooks/useLeadBoards'
import { useLeadLabels } from '@/hooks/useLeadLabels'
import { useLeadPages } from '@/hooks/useLeadPages'
import { mesmoStatus } from '@/lib/regraDoStatus'
import { cn } from '@/lib/utils'
import { leadBoardsService } from '@/services/leadBoards'
import { leadLabelsService } from '@/services/leadLabels'
import { leadNotesService } from '@/services/leadNotes'
import { db } from '@/services/db'
import {
  CATEGORIAS_DA_DEMANDA, DURACOES_DA_REUNIAO, buscarClientes, descricaoDeOutroOk, ehCategoriaDeConfiguracao, ehTipoSuporte,
  inicioEFimDaReuniao, mensagemDaReuniao, subtipoDaReuniao, textoDaNotaDeDemanda,
} from '@/lib/demandaDoCliente'
import type { Client } from '@/types/client'
import type { LeadBoard } from '@/types/leadBoard'

/** Telefone com DDD (10+ dígitos) ou "grupo" — quando a demanda chegou pelo grupo do WhatsApp, não por um número. */
export function telefoneDaDemandaOk(v: string): boolean {
  const t = v.trim()
  return /^grupo$/i.test(t) || t.replace(/\D/g, '').length >= 10
}

const escaparHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/** Os CRMs do time do suporte (Jean, João): abas de Demandas que vivem dentro do Pipeline. */
export function useCrmsDoSuporte() {
  const pages = useLeadPages()
  return React.useMemo(() => pages.filter((p) => p.section === 'demandas' && p.noPipeline), [pages])
}

/**
 * Card novo no CRM do Jean/João (aba de Demandas dentro do Pipeline). Em vez da linha vazia na tabela, um formulário
 * curto que só cria com Telefone, Tipo e "Finalizar até" preenchidos — vale pros cards novos; os que já existem
 * continuam como estão (e aparecem em "Sem info" se faltar algo).
 *
 * Sem `board` (botão "Nova tarefa" do Pipeline): a pessoa escolhe o responsável (o CRM do Jean ou do João) e o card
 * nasce no primeiro quadro dele ("Demandas pendentes"). Aí dá pra puxar o cliente do Pipeline (nome, empresa e
 * telefone). "O que fazer" vira a primeira Atualização do card.
 */
export function NovaDemandaModal({ board: quadroFixo, onClose, onCriada, clientes }: {
  board: LeadBoard | null
  onClose: () => void
  onCriada?: (id: string, board: LeadBoard) => void
  clientes?: Client[]
}) {
  // As etiquetas só carregam quando alguém pede (os quadros fechados ainda não pediram).
  React.useEffect(() => { void leadLabelsService.ensureLoaded() }, [])
  const { profile } = useAuth()
  const crms = useCrmsDoSuporte()
  const todosQuadros = useLeadBoards()
  const [crmId, setCrmId] = React.useState('')
  const board = quadroFixo ?? (crmId
    ? todosQuadros.filter((b) => b.page === crmId && !b.isVendas && !b.isContrato).sort((a, b) => a.position - b.position)[0] ?? null
    : null)
  const pagina = board?.page ?? crmId
  const tipos = useLeadLabels('tipo', pagina)
  const status = useLeadLabels('status', pagina)
  // A demanda é de um cliente que já existe (escolhido por busca) ou de "Outro" (descrito à mão).
  const todosClientes = useClients()
  const listaDeClientes = clientes ?? todosClientes
  const [clienteId, setClienteId] = React.useState('')
  const [modoCliente, setModoCliente] = React.useState<'cliente' | 'outro'>('cliente')
  const [busca, setBusca] = React.useState('')
  const [outro, setOutro] = React.useState('')
  const clienteEscolhido = listaDeClientes.find((x) => x.id === clienteId)
  const achados = React.useMemo(
    () => (clienteEscolhido ? [] : buscarClientes(listaDeClientes, busca)),
    [listaDeClientes, busca, clienteEscolhido],
  )
  const motivoOutro = modoCliente === 'outro' ? descricaoDeOutroOk(outro) : ''
  const [nome, setNome] = React.useState('')
  const [empresa, setEmpresa] = React.useState('')
  const [telefone, setTelefone] = React.useState('')
  // O cliente chamou num número ou no grupo do WhatsApp: um dos dois.
  const [peloGrupo, setPeloGrupo] = React.useState(false)
  // Tipo em dois níveis: a categoria (SUPORTE, CONFIGURAÇÃO NOVA ou CONFIGURAÇÃO NOVO CLIENTE) e, só nas de configuração, o Tipo de
  // sempre (API OFICIAL, IA BÁSICA…). SUPORTE fica só como SUPORTE.
  const [categoria, setCategoria] = React.useState('')
  const [tipoDeConfig, setTipoDeConfig] = React.useState('')
  const ehConfig = ehCategoriaDeConfiguracao(categoria)
  const tiposDeConfig = React.useMemo(() => tipos.filter((t) => !ehTipoSuporte(t.name)), [tipos])
  const tipo = categoria === 'SUPORTE' ? 'SUPORTE' : ehConfig ? tipoDeConfig : ''
  const [finalizar, setFinalizar] = React.useState('')
  const [demanda, setDemanda] = React.useState('')
  const [tentou, setTentou] = React.useState(false)
  const [criando, setCriando] = React.useState(false)
  // Reunião com o cliente (opcional): vai pra agenda compartilhada (a mesma da tela Agenda), com link do Meet, e no fim
  // sai a mensagem curta pra mandar pro cliente.
  const paginas = useLeadPages()
  const [agendar, setAgendar] = React.useState(false)
  const [dataReuniao, setDataReuniao] = React.useState('')
  const [horaReuniao, setHoraReuniao] = React.useState('')
  const [duracao, setDuracao] = React.useState(60)
  const [livres, setLivres] = React.useState<string[] | null>(null)
  const [erroLivres, setErroLivres] = React.useState('')
  const [marcada, setMarcada] = React.useState<{ event: CalendarEvent; mensagem: string; rowId: string } | null>(null)
  const reuniao = agendar ? inicioEFimDaReuniao(dataReuniao, horaReuniao, duracao) : null

  // Horários livres da agenda no dia escolhido — atalho; dá pra digitar outro horário.
  React.useEffect(() => {
    if (!agendar || !/^\d{4}-\d{2}-\d{2}$/.test(dataReuniao)) { setLivres(null); setErroLivres(''); return }
    let vivo = true
    agendaApi.getFreeSlots(dataReuniao, duracao)
      .then((r) => {
        if (!vivo) return
        setErroLivres('')
        setLivres(r.slots.map((x) => new Date(x.start).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })))
      })
      .catch((e) => { if (vivo) { setLivres(null); setErroLivres((e as Error).message) } })
    return () => { vivo = false }
  }, [agendar, dataReuniao, duracao])

  // Trocou de responsável: o Tipo é de cada CRM, então escolhe de novo se ele não existir no outro.
  React.useEffect(() => {
    if (tipoDeConfig && tipos.length && !tipos.some((t) => t.name === tipoDeConfig)) setTipoDeConfig('')
  }, [tipos, tipoDeConfig])

  const escolherCliente = (id: string) => {
    setClienteId(id)
    setBusca('')
    const c = listaDeClientes.find((x) => x.id === id)
    if (!c) return
    setNome(c.name ?? '')
    // A empresa da demanda é a do cliente (se ele não tem "empresa" cadastrada, vale o nome).
    setEmpresa(c.company?.trim() || c.name || '')
    if (c.phone?.trim()) { setTelefone(c.phone); setPeloGrupo(false) }
  }

  const falta = !quadroFixo && !crmId ? 'Escolha o responsável.'
    : !board ? 'O CRM escolhido não tem quadro pra receber a demanda.'
    : modoCliente === 'cliente' && !clienteEscolhido ? 'Escolha a empresa pela busca, ou marque "Outro" e descreva.'
    : modoCliente === 'outro' && !empresa.trim() ? 'Preencha a empresa.'
    : modoCliente === 'outro' && motivoOutro ? motivoOutro
    : !nome.trim() ? 'Escreva o nome.'
    : !peloGrupo && !telefoneDaDemandaOk(telefone) ? 'Telefone: o número com DDD, ou marque "Grupo" se a demanda veio pelo grupo.'
    : !categoria ? 'Escolha o tipo: Suporte, Configuração nova ou Configuração novo cliente.'
    : ehConfig && !tipoDeConfig ? 'Escolha o tipo da configuração (API OFICIAL, IA BÁSICA…).'
    : !/^\d{4}-\d{2}-\d{2}/.test(finalizar) ? 'Escolha a data de "Finalizar até".'
    : demanda.trim().length < 3 ? 'Escreva o que fazer.'
    : agendar && !reuniao ? 'Reunião: escolha o dia e o horário (ou desmarque "Marcar reunião").'
    : agendar && reuniao && Date.parse(reuniao.start) < Date.now() ? 'Reunião: o horário já passou.'
    : ''

  const criar = async () => {
    setTentou(true)
    if (falta || !board || criando) return
    setCriando(true)
    const dados = {
      nome: nome.trim(),
      empresa: modoCliente === 'cliente' && clienteEscolhido ? (clienteEscolhido.company?.trim() || clienteEscolhido.name) : empresa.trim(),
      telefone: peloGrupo || /^grupo$/i.test(telefone.trim()) ? 'grupo' : telefone.trim(),
      tipo,
      categoria,
      agendamento: finalizar,
      // O Status acompanha o quadro em que o card nasce (é por ele que o card muda de quadro depois).
      status: status.find((l) => mesmoStatus(l.name, board.name))?.name ?? '',
    }
    const texto = demanda.trim()
    const quem = profile?.name || profile?.email || 'Alguém'
    // "Outro": a descrição vai na primeira Atualização do card, pra ficar registrado de quem/o que é.
    const linhas = [
      ...(modoCliente === 'outro' ? [`Cliente: Outro — ${outro.trim().replace(/\s+/g, ' ')}`] : []),
      ...(texto ? texto.split(/\n+/) : []),
    ]
    try {
      // Com Atualização pra escrever, espera o card existir no banco pra ela poder se ligar a ele.
      const row = linhas.length
        ? await leadBoardsService.createRowAwaited(board.id, dados)
        : leadBoardsService.createRow(board.id, dados)
      if (linhas.length) {
        const html = linhas.map((l) => `<p>${escaparHtml(l)}</p>`).join('')
        await leadNotesService.addNote(row.id, html, quem)
      }
      // Reunião: marca na agenda. Se a agenda falhar, o card já existe — avisa e segue.
      if (agendar && reuniao) {
        try {
          const { event } = await agendaApi.createMeeting({
            tipo: 'suporte',
            subtipo: subtipoDaReuniao(categoria, tipo),
            clienteId: modoCliente === 'cliente' && clienteEscolhido ? clienteEscolhido.id : null,
            clienteNome: dados.empresa || dados.nome,
            responsavel: paginas.find((p) => p.id === board.page)?.responsavel?.trim() || quem,
            start: reuniao.start,
            end: reuniao.end,
            obs: texto,
          })
          const mensagem = mensagemDaReuniao({ nome: dados.nome, start: event.start, meetLink: event.meetLink })
          const quando = new Date(event.start).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' })
          await leadNotesService.addNote(row.id, `<p>Reunião marcada na agenda: ${escaparHtml(quando)}${event.meetLink ? ` · ${escaparHtml(event.meetLink)}` : ''}</p>`, quem)
          setMarcada({ event, mensagem, rowId: row.id })
          setCriando(false)
          return
        } catch (err) {
          toast.error('Demanda criada, mas não deu pra marcar na agenda: ' + (err as Error).message)
        }
      }
      // Cliente que já existe: a demanda criada também aparece em "Notas internas" dele (quem criou, número ou grupo, tipo, prazo e o que fazer).
      if (modoCliente === 'cliente' && clienteEscolhido) {
        db.addInternalNote(clienteEscolhido.id, textoDaNotaDeDemanda({
          criador: quem, telefone: dados.telefone, pelaGrupo: dados.telefone === 'grupo', categoria, tipo, finalizar, demanda: texto,
        }), quem)
      }
      onCriada?.(row.id, board)
      onClose()
    } catch (err) {
      toast.error('Falha ao criar a demanda: ' + (err as Error).message)
      setCriando(false)
    }
  }

  if (marcada && board) {
    const fechar = () => { onCriada?.(marcada.rowId, board); onClose() }
    const quando = new Date(marcada.event.start).toLocaleString('pt-BR', { weekday: 'long', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })
    return (
      <Modal
        open
        onClose={fechar}
        title="Demanda criada e reunião marcada"
        size="sm"
        footer={<Button onClick={fechar}>Fechar</Button>}
      >
        <div className="space-y-3 text-sm">
          <p className="text-foreground/75">Na agenda: <span className="font-medium text-foreground">{quando}</span></p>
          {marcada.event.meetLink ? (
            <div className="flex items-center gap-2">
              <a href={marcada.event.meetLink} target="_blank" rel="noreferrer" className="min-w-0 truncate text-accent hover:underline">{marcada.event.meetLink}</a>
              <Button size="sm" variant="secondary" onClick={() => { void navigator.clipboard.writeText(marcada.event.meetLink!).then(() => toast.success('Link copiado')) }}>Copiar link</Button>
            </div>
          ) : (
            <p className="text-xs text-warning">A agenda não devolveu link do Meet.</p>
          )}
          <div>
            <p className="mb-1.5 text-xs font-medium text-foreground/70">Mensagem pro cliente</p>
            <textarea
              readOnly
              value={marcada.mensagem}
              rows={4}
              className="w-full resize-none rounded-lg border border-line bg-surface px-2.5 py-2 text-sm text-foreground outline-none"
            />
            <Button size="sm" className="mt-1.5" onClick={() => { void navigator.clipboard.writeText(marcada.mensagem).then(() => toast.success('Mensagem copiada')) }}>
              Copiar mensagem
            </Button>
          </div>
        </div>
      </Modal>
    )
  }

  return (
    <Modal
      open
      onClose={onClose}
      title={quadroFixo ? `Nova demanda — ${quadroFixo.name}` : 'Nova tarefa'}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancelar</Button>
          <Button onClick={() => void criar()} disabled={criando}>{criando ? 'Criando…' : 'Criar'}</Button>
        </>
      }
    >
      <div className="space-y-3">
        {!quadroFixo && (
          <div>
            <p className="mb-1.5 text-xs font-medium text-foreground/70">Responsável *</p>
            <div className="flex flex-wrap gap-1.5">
              {crms.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setCrmId(p.id)}
                  className={cn(
                    'rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors',
                    crmId === p.id ? 'border-accent/40 bg-accent/10 text-accent' : 'border-line text-foreground/60 hover:bg-elevate/[0.04]',
                  )}
                >
                  {p.name}
                </button>
              ))}
              {!crms.length && <p className="text-xs text-foreground/50">Nenhum CRM do suporte disponível.</p>}
            </div>
            {board && <p className="mt-1 text-xs text-foreground/45">Entra no CRM dele, em “{board.name}”.</p>}
          </div>
        )}
        <div>
          <p className="mb-1.5 text-xs font-medium text-foreground/70">Empresa *</p>
          <div className="mb-2 inline-flex overflow-hidden rounded-lg border border-line text-xs font-medium">
            {([['cliente', 'Cliente'], ['outro', 'Outro']] as const).map(([v, r]) => (
              <button
                key={v}
                type="button"
                onClick={() => { if (v !== modoCliente) { setModoCliente(v); if (v === 'outro') setEmpresa('') } }}
                className={v === modoCliente ? 'bg-accent/10 px-3 py-1.5 text-accent' : 'px-3 py-1.5 text-foreground/55 hover:bg-elevate/[0.04]'}
              >
                {r}
              </button>
            ))}
          </div>
          {modoCliente === 'cliente' ? (
            clienteEscolhido ? (
              <div className="rounded-lg border border-accent/30 bg-accent/[0.06] px-3 py-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="min-w-0 truncate font-medium text-foreground">
                    {clienteEscolhido.company?.trim() || clienteEscolhido.name}
                    {clienteEscolhido.company?.trim() && clienteEscolhido.company.trim() !== clienteEscolhido.name && (
                      <span className="font-normal text-foreground/55"> — {clienteEscolhido.name}</span>
                    )}
                  </span>
                  <button type="button" onClick={() => setClienteId('')} className="shrink-0 text-xs text-foreground/50 hover:text-danger">Trocar</button>
                </div>
                <dl className="mt-1.5 space-y-0.5 text-xs">
                  <div className="flex gap-1.5">
                    <dt className="shrink-0 text-foreground/45">E-mail de suporte (acesso):</dt>
                    <dd className={cn('min-w-0 break-all font-medium', clienteEscolhido.supportEmail?.trim() ? 'text-foreground/85' : 'text-warning')}>
                      {clienteEscolhido.supportEmail?.trim() || 'não cadastrado'}
                    </dd>
                  </div>
                  <div className="flex gap-1.5">
                    <dt className="shrink-0 text-foreground/45">E-mail do cliente:</dt>
                    <dd className="min-w-0 break-all text-foreground/75">{clienteEscolhido.email?.trim() || 'não cadastrado'}</dd>
                  </div>
                </dl>
              </div>
            ) : (
              <div>
                <Input
                  aria-label="Buscar cliente"
                  value={busca}
                  onChange={(e) => setBusca(e.target.value)}
                  placeholder="Buscar a empresa por nome, nome abreviado, CNPJ ou telefone…"
                  autoComplete="off"
                />
                {busca.trim().length >= 2 && (
                  achados.length ? (
                    <ul className="mt-1.5 max-h-44 overflow-y-auto rounded-lg border border-line bg-card">
                      {achados.map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onClick={() => escolherCliente(c.id)}
                            className="block w-full px-3 py-2 text-left text-sm hover:bg-elevate/[0.05]"
                          >
                            <span className="block truncate font-medium text-foreground">{c.name}</span>
                            <span className="block truncate text-xs text-foreground/50">
                              {[c.company?.trim() && c.company.trim() !== c.name ? c.company : '', c.phone, c.cnpj || c.fichaCadastro?.cnpj, c.supportEmail].filter(Boolean).join(' · ')}
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1.5 text-xs text-foreground/50">Nenhum cliente encontrado. Se não for cliente, marque “Outro”.</p>
                  )
                )}
              </div>
            )
          ) : (
            <div>
              <Input
                aria-label="Descreva o que é"
                value={outro}
                onChange={(e) => setOutro(e.target.value)}
                placeholder="Descreva quem ou o que é (ex.: parceiro, lead novo)…"
                autoComplete="off"
              />
              <p className={cn('mt-1 text-xs', outro.trim() && motivoOutro ? 'text-danger' : 'text-foreground/45')}>
                {outro.trim() && motivoOutro ? motivoOutro : 'Mínimo de 3 letras, com palavras de verdade.'}
              </p>
            </div>
          )}
        </div>
        <Input label="Nome *" value={nome} onChange={(e) => setNome(e.target.value)} autoFocus={!!quadroFixo} />
        {modoCliente === 'outro' && <Input label="Empresa *" value={empresa} onChange={(e) => setEmpresa(e.target.value)} />}
        <div>
          <p className="mb-1.5 text-xs font-medium text-foreground/70">Telefone *</p>
          <div className="mb-2 inline-flex overflow-hidden rounded-lg border border-line text-xs font-medium">
            {([['numero', 'Número'], ['grupo', 'Grupo']] as const).map(([v, r]) => (
              <button
                key={v}
                type="button"
                onClick={() => setPeloGrupo(v === 'grupo')}
                className={(v === 'grupo') === peloGrupo ? 'bg-accent/10 px-3 py-1.5 text-accent' : 'px-3 py-1.5 text-foreground/55 hover:bg-elevate/[0.04]'}
              >
                {r}
              </button>
            ))}
          </div>
          {!peloGrupo && (
            <Input aria-label="Telefone" value={telefone} onChange={(e) => setTelefone(e.target.value)} placeholder="Número com DDD" />
          )}
          {peloGrupo && <p className="text-xs text-foreground/50">A demanda veio pelo grupo do WhatsApp.</p>}
        </div>
        <Select
          label="Tipo *"
          value={categoria}
          onChange={(e) => { setCategoria(e.target.value); setTipoDeConfig('') }}
          disabled={!pagina}
          options={[{ value: '', label: pagina ? 'Escolha o tipo…' : 'Escolha o responsável antes' }, ...CATEGORIAS_DA_DEMANDA.map((c) => ({ value: c, label: c }))]}
        />
        {ehConfig && (
          <Select
            label="Tipo da configuração *"
            value={tipoDeConfig}
            onChange={(e) => setTipoDeConfig(e.target.value)}
            options={[{ value: '', label: 'Escolha o tipo da configuração…' }, ...tiposDeConfig.map((t) => ({ value: t.name, label: t.name }))]}
          />
        )}
        <div>
          <p className="mb-1.5 text-xs font-medium text-foreground/70">Finalizar até *</p>
          <div className="rounded-lg border border-line">
            <AgendamentoField value={finalizar} onChange={setFinalizar} className="w-full px-2.5 py-2 text-sm" />
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-xs font-medium text-foreground/70">O que fazer *</p>
          <textarea
            aria-label="O que fazer"
            value={demanda}
            onChange={(e) => setDemanda(e.target.value)}
            rows={3}
            placeholder="A demanda, do jeito que o cliente pediu. Vira a primeira Atualização do card."
            className="w-full resize-y rounded-lg border border-line bg-surface px-2.5 py-2 text-sm text-foreground outline-none placeholder:text-foreground/35 focus:border-accent/50"
          />
        </div>
        <div className="rounded-lg border border-line p-2.5">
          <label className="flex items-center gap-2 text-sm font-medium text-foreground/80">
            <input type="checkbox" checked={agendar} onChange={(e) => setAgendar(e.target.checked)} className="h-4 w-4 accent-[#4F8EF7]" />
            Marcar reunião na agenda (opcional)
          </label>
          {agendar && (
            <div className="mt-2.5 space-y-2">
              <div className="grid grid-cols-[1fr_auto_auto] gap-2">
                <input
                  type="date"
                  aria-label="Dia da reunião"
                  value={dataReuniao}
                  onChange={(e) => setDataReuniao(e.target.value)}
                  className="rounded-lg border border-line bg-surface px-2.5 py-2 text-sm text-foreground outline-none focus:border-accent/50"
                />
                <input
                  type="time"
                  aria-label="Horário da reunião"
                  value={horaReuniao}
                  onChange={(e) => setHoraReuniao(e.target.value)}
                  className="rounded-lg border border-line bg-surface px-2.5 py-2 text-sm text-foreground outline-none focus:border-accent/50"
                />
                <select
                  aria-label="Duração"
                  value={duracao}
                  onChange={(e) => setDuracao(Number(e.target.value))}
                  className="rounded-lg border border-line bg-surface px-2 py-2 text-sm text-foreground outline-none"
                >
                  {DURACOES_DA_REUNIAO.map((m) => <option key={m} value={m}>{m < 60 ? `${m} min` : `${m / 60}h`.replace('.5h', 'h30')}</option>)}
                </select>
              </div>
              {livres && (
                livres.length ? (
                  <div className="flex flex-wrap gap-1">
                    <span className="mr-1 self-center text-[11px] text-foreground/45">Livres:</span>
                    {livres.slice(0, 12).map((h) => (
                      <button
                        key={h}
                        type="button"
                        onClick={() => setHoraReuniao(h)}
                        className={cn('rounded-md border px-1.5 py-0.5 text-[11px]', h === horaReuniao ? 'border-accent/50 bg-accent/10 text-accent' : 'border-line text-foreground/60 hover:bg-elevate/[0.05]')}
                      >
                        {h}
                      </button>
                    ))}
                  </div>
                ) : <p className="text-[11px] text-foreground/45">Sem horário livre nesse dia no horário comercial.</p>
              )}
              {erroLivres && <p className="text-[11px] text-warning">Não deu pra ver os horários livres: {erroLivres}</p>}
              <p className="text-[11px] text-foreground/45">Vai pra agenda compartilhada com link do Meet. Depois de criar, sai a mensagem pronta pra mandar pro cliente.</p>
            </div>
          )}
        </div>
        {tentou && falta && <p className="text-xs text-danger">{falta}</p>}
      </div>
    </Modal>
  )
}
