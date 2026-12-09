/**
 * Nova demanda do suporte (pedido de 23/11): a demanda é de um cliente que já existe (escolhido por busca) ou de "Outro" (descrito à mão),
 * e a demanda criada vira uma nota na aba "Notas internas" daquele cliente.
 */

const semAcento = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const soDigitos = (s: string) => s.replace(/\D/g, '')

/** O mínimo que a busca precisa saber de um cliente (o Client do Pipeline tem tudo isso). */
export interface ClienteBuscavel {
  id: string
  name: string
  company?: string
  email?: string
  supportEmail?: string
  phone?: string
  cnpj?: string
  tenantName?: string
  fichaCadastro?: { cnpj?: string }
  briefingData?: { razaoSocial?: string; nomeFantasia?: string; cnpj?: string }
}

const palavrasDe = (texto: string) => texto.split(/[^a-z0-9]+/).filter(Boolean)

/**
 * Busca da empresa (nome, razão social, nome fantasia, e-mail, CNPJ ou telefone, com ou sem pontuação; nome abreviado também):
 *  - várias palavras valem juntas, em qualquer ordem ("auto tubarao" acha "Auto Center Tubarão");
 *  - cada palavra casa o começo de uma palavra do nome ("alex fag" acha "Fabio Alexandre Fagundes") ou um pedaço dele;
 *  - as iniciais também ("afd" acha "Auto Fabio Domingos", com 3+ letras).
 * Quem COMEÇA com o que foi digitado vem primeiro. Menos de 2 caracteres não busca nada (evita despejar a lista inteira).
 */
export function buscarClientes<T extends ClienteBuscavel>(clientes: T[], termo: string, limite = 8): T[] {
  const t = semAcento(termo).trim().replace(/\s+/g, ' ')
  const d = soDigitos(termo)
  if (t.length < 2) return []
  const tokens = t.split(' ')
  const achados: { c: T; nota: number }[] = []
  for (const c of clientes) {
    const textos = [c.name, c.company, c.briefingData?.razaoSocial, c.briefingData?.nomeFantasia, c.tenantName, c.email, c.supportEmail]
      .map((x) => semAcento(x ?? '')).filter(Boolean)
    const numeros = [c.phone, c.cnpj, c.fichaCadastro?.cnpj, c.briefingData?.cnpj].map((x) => soDigitos(x ?? '')).filter(Boolean)
    let nota = -1
    if (textos.some((x) => x.startsWith(t))) nota = 3
    else if (textos.some((x) => { const w = palavrasDe(x); return tokens.every((k) => w.some((p) => p.startsWith(k))) })) nota = 2
    else if (textos.some((x) => tokens.every((k) => x.includes(k)))) nota = 1
    else if (tokens.length === 1 && /^[a-z]{3,8}$/.test(t) && textos.some((x) => palavrasDe(x).map((p) => p[0]).join('').startsWith(t))) nota = 0
    // Número só conta se foram digitados dígitos suficientes (3+), senão "1" casaria com todo mundo.
    if (d.length >= 3 && numeros.some((n) => n.includes(d))) nota = Math.max(nota, numeros.some((n) => n.startsWith(d)) ? 3 : 2)
    if (nota >= 0) achados.push({ c, nota })
  }
  return achados
    .sort((a, b) => b.nota - a.nota || a.c.name.localeCompare(b.c.name, 'pt-BR'))
    .slice(0, limite)
    .map((a) => a.c)
}

const FILEIRAS = ['qwertyuiop', 'asdfghjkl', 'zxcvbnm', 'abcdefghijklmnopqrstuvwxyz', '0123456789']
const VOGAIS = /[aeiouáéíóúâêôãõàü]/i

/**
 * "Outro": o que é essa demanda. Devolve '' se a descrição vale, ou o motivo de não valer. Pede pelo menos 3 letras e recusa o que
 * parece digitado sem pensar: só número, letra repetida ("aaaa"), palavra repetida ("oi oi"), teclas em sequência ("asdf", "qwer"),
 * palavra sem vogal ("kjhgf") e bloco repetido ("asdasd").
 */
export function descricaoDeOutroOk(texto: string): string {
  const t = texto.trim().replace(/\s+/g, ' ')
  const letras = (t.match(/\p{L}/gu) ?? []).length
  if (letras < 3) return 'Descreva com pelo menos 3 letras (não vale só número ou símbolo).'
  const baixo = semAcento(t)
  if (/(\p{L})\1{2,}/u.test(baixo)) return 'Escreva uma descrição de verdade: tem letras repetidas demais.'
  const palavras = t.split(/[^\p{L}]+/u).filter(Boolean)
  if (palavras.length >= 2 && new Set(palavras.map((p) => semAcento(p))).size === 1) return 'Escreva uma descrição de verdade: a mesma palavra repetida não vale.'
  const seq = baixo.replace(/[^a-z0-9]/g, '')
  for (const f of FILEIRAS) {
    const inv = [...f].reverse().join('')
    for (let i = 0; i + 4 <= f.length; i++) {
      if (seq.includes(f.slice(i, i + 4)) || seq.includes(inv.slice(i, i + 4))) return 'Escreva uma descrição de verdade: letras em sequência do teclado não valem.'
    }
  }
  for (const p of palavras) {
    const b = semAcento(p)
    if (!VOGAIS.test(p) && (p.length >= 4 || (p.length === 3 && p !== p.toUpperCase()))) return `"${p}" não parece uma palavra. Escreva uma descrição de verdade.`
    if (b.length >= 6 && /^(.{2,3})\1+$/.test(b)) return `"${p}" não parece uma palavra. Escreva uma descrição de verdade.`
  }
  return ''
}

/** "2026-11-25T17:00" ou "2026-11-25" -> "25/11/2026 às 17:00" / "25/11/2026". */
export function finalizarPorExtenso(valor: string): string {
  const m = valor.match(/^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?/)
  if (!m) return valor.trim()
  return `${m[3]}/${m[2]}/${m[1]}${m[4] ? ` às ${m[4]}:${m[5]}` : ''}`
}

/** As 3 categorias da demanda do suporte, na ordem em que aparecem. SUPORTE não tem Tipo embaixo; as duas de configuração escolhem um dos Tipos. */
export const CATEGORIAS_DA_DEMANDA = ['SUPORTE', 'CONFIGURAÇÃO NOVA', 'CONFIGURAÇÃO NOVO CLIENTE'] as const
export type CategoriaDaDemanda = (typeof CATEGORIAS_DA_DEMANDA)[number]

/** Categoria de configuração (a que pede o Tipo: API OFICIAL, IA BÁSICA…). */
export const ehCategoriaDeConfiguracao = (c: string): boolean => c === 'CONFIGURAÇÃO NOVA' || c === 'CONFIGURAÇÃO NOVO CLIENTE'

/** A nota que aparece em "Notas internas" do cliente quando uma demanda é criada pra ele. */
export function textoDaNotaDeDemanda(d: { criador: string; telefone: string; pelaGrupo: boolean; categoria: string; tipo: string; finalizar: string; demanda: string }): string {
  const contato = d.pelaGrupo ? 'Grupo do WhatsApp' : d.telefone.trim() || 'não informado'
  const config = ehCategoriaDeConfiguracao(d.categoria)
  const linhas = [
    `📌 DEMANDA CRIADA — ${config && d.tipo ? `${d.categoria} · ${d.tipo}` : d.categoria || d.tipo}`,
    `Criada por: ${d.criador || 'Alguém'}`,
    `Veio por: ${contato}`,
    `Categoria: ${d.categoria || d.tipo}`,
    ...(config && d.tipo ? [`Tipo: ${d.tipo}`] : []),
    `Finalizar até: ${finalizarPorExtenso(d.finalizar)}`,
  ]
  const texto = d.demanda.trim()
  if (texto) linhas.push(`O que fazer: ${texto}`)
  return linhas.join('\n')
}

/** Tipo "SUPORTE" (antes "SUPORTE COMUM"): atendimento do dia a dia — não é entrega, não gera comissão e não entra em "entregas feitas". */
export function ehTipoSuporte(tipo: string | null | undefined): boolean {
  const t = (tipo ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '')
  return t === 'suporte' || t === 'suportecomum'
}

// ── Reunião marcada junto com a demanda (pedido de 09/12): opcional; vai pra agenda compartilhada com link do Meet ──

export const DURACOES_DA_REUNIAO = [30, 60, 90, 120] as const

/** Início e fim da reunião no horário de Brasília (sem horário de verão desde 2019). null = data/hora inválida. */
export function inicioEFimDaReuniao(data: string, hora: string, minutos: number): { start: string; end: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !/^\d{2}:\d{2}$/.test(hora) || !(minutos > 0)) return null
  const start = `${data}T${hora}:00-03:00`
  const t = Date.parse(start)
  if (Number.isNaN(t)) return null
  return { start, end: new Date(t + minutos * 60_000).toISOString() }
}

/** Subtipo da reunião de suporte na agenda: configuração de cliente novo = entrega; IA = ia; o resto = alinhamento. */
export function subtipoDaReuniao(categoria: string, tipo: string): 'entrega' | 'ia' | 'alinhamento' {
  if (categoria === 'CONFIGURAÇÃO NOVO CLIENTE') return 'entrega'
  if (/\bIA\b/i.test(tipo)) return 'ia'
  return 'alinhamento'
}

/** Mensagem curta pro cliente com a data combinada e o link da reunião. */
export function mensagemDaReuniao(d: { nome: string; start: string; meetLink?: string | null }): string {
  const tz = 'America/Sao_Paulo'
  const quando = new Date(d.start)
  const semana = quando.toLocaleDateString('pt-BR', { weekday: 'long', timeZone: tz })
  const dia = quando.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: tz })
  const hora = quando.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: tz })
  const primeiro = d.nome.trim().split(/\s+/)[0] ?? ''
  return [
    `Olá${primeiro ? `, ${primeiro}` : ''}! Combinado: nossa reunião ficou para ${semana}, dia ${dia}, às ${hora}.`,
    d.meetLink ? `Link da reunião: ${d.meetLink}` : '',
  ].filter(Boolean).join('\n')
}
