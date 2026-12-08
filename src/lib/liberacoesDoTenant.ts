/**
 * "Liberações" do tenant no NX: quais canais o cliente pode conectar (allowedChannels) e quais menus ele enxerga
 * (menuVisibility). Na criação já vem o padrão (LIBERACOES_PADRAO) marcado e o suporte ajusta pro cliente.
 *
 * Os códigos são os mesmos que o NX guarda no tenant (Editar Tenant → Canais Permitidos / menus). allowedChannels é
 * uma lista de códigos; menuVisibility é uma lista com UM objeto { [menu]: true|false }.
 */

export interface LiberacoesTenant {
  canais: string[]
  menus: string[]
  /** true quando o painel aplicou no NX e conferiu lendo de volta; false = o suporte aplica à mão. */
  aplicadoNaNx?: boolean
  atualizadoEm?: string
}

export interface ItemDeLiberacao {
  codigo: string
  rotulo: string
}

/** Na ordem da tela "Canais Permitidos" do NX. */
export const CANAIS_NX: ItemDeLiberacao[] = [
  { codigo: 'waba', rotulo: 'WhatsApp Oficial (WABA)' },
  { codigo: 'baileys', rotulo: 'WhatsApp Baileys (QRCode)' },
  { codigo: 'whatsapp', rotulo: 'WhatsApp WebJs (QRCode)' },
  { codigo: 'meow', rotulo: 'WhatsApp Meow (QRCode)' },
  { codigo: 'evo', rotulo: 'WhatsApp Evolution 2 (QRCode)' },
  { codigo: 'evogo', rotulo: 'WhatsApp Evolution Go (QRCode)' },
  { codigo: 'zapi', rotulo: 'Z-API (QRCode)' },
  { codigo: 'zapo', rotulo: 'Zapo (QRCode)' },
  { codigo: 'uazapi', rotulo: 'Uazapi (QRCode)' },
  { codigo: 'telegram', rotulo: 'Telegram' },
  { codigo: 'hub', rotulo: 'Hub Notificame' },
  { codigo: 'webchat', rotulo: 'WebChat' },
  { codigo: 'mercadolivre', rotulo: 'Mercado Livre' },
  { codigo: 'olx', rotulo: 'OLX' },
  { codigo: 'linkedin', rotulo: 'LinkedIn' },
  { codigo: 'youtube', rotulo: 'YouTube' },
  { codigo: 'tiktok', rotulo: 'TikTok' },
  { codigo: 'woocommerce', rotulo: 'WooCommerce' },
  { codigo: 'nuvemshop', rotulo: 'Nuvemshop' },
  { codigo: 'webmail', rotulo: 'WebMail' },
  { codigo: 'email', rotulo: 'Email (IMAP/SMTP)' },
  { codigo: 'waba_oauth', rotulo: 'WhatsApp Oficial' },
  { codigo: 'dialog360', rotulo: 'Dialog360 (BSP)' },
  { codigo: 'gupshup', rotulo: 'Gupshup (BSP)' },
  { codigo: 'instagram_oauth', rotulo: 'Instagram Oficial' },
  { codigo: 'facebook_oauth', rotulo: 'Facebook Oficial' },
]

/** Menus do sistema do cliente (chaves do menuVisibility do NX). */
export const MENUS_NX: ItemDeLiberacao[] = [
  { codigo: 'atendimento', rotulo: 'Atendimentos' },
  { codigo: 'chat-privado', rotulo: 'Chat privado' },
  { codigo: 'contatos', rotulo: 'Contatos' },
  { codigo: 'campanhas', rotulo: 'Campanhas' },
  { codigo: 'email-marketing', rotulo: 'E-mail marketing' },
  { codigo: 'massa', rotulo: 'Envio em massa' },
  { codigo: 'galeria', rotulo: 'Galeria' },
  { codigo: 'mensagens-rapidas', rotulo: 'Mensagens rápidas' },
  { codigo: 'google-calendar', rotulo: 'Google Agenda' },
  { codigo: 'grupo', rotulo: 'Grupos' },
  { codigo: 'facebook-comentarios', rotulo: 'Comentários do Facebook' },
  { codigo: 'instagram-comentarios', rotulo: 'Comentários do Instagram' },
  { codigo: 'tiktok-comentarios', rotulo: 'Comentários do TikTok' },
  { codigo: 'youtube-comentarios', rotulo: 'Comentários do YouTube' },
  { codigo: 'chat-interno-rc', rotulo: 'Chat interno' },
  { codigo: 'funil', rotulo: 'Funil' },
  { codigo: 'kanban', rotulo: 'Kanban' },
  { codigo: 'tarefas', rotulo: 'Tarefas' },
  { codigo: 'agenda', rotulo: 'Agenda' },
  { codigo: 'sessoes', rotulo: 'Canais (sessões)' },
  { codigo: 'equipes', rotulo: 'Equipes' },
  { codigo: 'usuarios', rotulo: 'Usuários' },
  { codigo: 'agendamentos', rotulo: 'Agendamentos' },
  { codigo: 'agentes-ia', rotulo: 'Agentes de IA' },
  { codigo: 'aniversarios', rotulo: 'Aniversários' },
  { codigo: 'chat-flow', rotulo: 'ChatFlow' },
  { codigo: 'creditos-ia', rotulo: 'Créditos de IA' },
  { codigo: 'instagram-automacao', rotulo: 'Automação do Instagram' },
  { codigo: 'etiquetas', rotulo: 'Etiquetas' },
  { codigo: 'fechamento', rotulo: 'Fechamento' },
  { codigo: 'motivos-pausa', rotulo: 'Motivos de pausa' },
  { codigo: 'filas', rotulo: 'Filas' },
  { codigo: 'horarioAtendimento', rotulo: 'Horário de atendimento' },
  { codigo: 'notas', rotulo: 'Notas' },
  { codigo: 'woocommerce', rotulo: 'WooCommerce' },
  { codigo: 'nuvemshop', rotulo: 'Nuvemshop' },
  { codigo: 'catalogo', rotulo: 'Catálogo' },
  { codigo: 'cobrancas', rotulo: 'Cobranças' },
  { codigo: 'agendamento-publico', rotulo: 'Agendamento público' },
  { codigo: 'formularios', rotulo: 'Formulários' },
  { codigo: 'avaliacoes', rotulo: 'Avaliações' },
  { codigo: 'logligacao', rotulo: 'Log de ligações' },
  { codigo: 'painel-atendimentos', rotulo: 'Painel de atendimentos' },
  { codigo: 'protocolos', rotulo: 'Protocolos' },
  { codigo: 'relatorios', rotulo: 'Relatórios' },
  { codigo: 'wavoip', rotulo: 'Wavoip (ligações)' },
  { codigo: 'api-service', rotulo: 'API' },
  { codigo: 'aplicativos', rotulo: 'Aplicativos' },
  { codigo: 'audit-log', rotulo: 'Log de auditoria' },
  { codigo: 'configuracoes', rotulo: 'Configurações' },
  { codigo: 'integracoes-meta', rotulo: 'Integrações Meta' },
]

export const LIBERACOES_VAZIAS: LiberacoesTenant = { canais: [], menus: [] }

/** Menus que NÃO vêm marcados por padrão (o resto vem). */
const MENUS_FORA_DO_PADRAO = new Set(['tiktok-comentarios', 'youtube-comentarios', 'woocommerce', 'nuvemshop', 'wavoip'])

/** O que já vem marcado ao provisionar um cliente novo — o suporte ajusta caso a caso. */
export const LIBERACOES_PADRAO: LiberacoesTenant = {
  canais: ['waba', 'evo', 'uazapi'],
  menus: MENUS_NX.map((m) => m.codigo).filter((c) => !MENUS_FORA_DO_PADRAO.has(c)),
}

/** Tem algo marcado? Grupo sem nada marcado = o painel não mexe nele no NX. */
export function temLiberacoes(l: LiberacoesTenant | null | undefined): boolean {
  return Boolean(l && (l.canais.length > 0 || l.menus.length > 0))
}

function objetoDeMenus(valor: unknown): Record<string, unknown> {
  const primeiro = Array.isArray(valor) ? valor[0] : valor
  return primeiro && typeof primeiro === 'object' && !Array.isArray(primeiro) ? { ...(primeiro as Record<string, unknown>) } : {}
}

/**
 * O que mandar pro NX. Só vai o grupo que tem algo marcado.
 * - Canais: exatamente os marcados (o que não está marcado fica bloqueado).
 * - Menus: parte do que o tenant já tem e liga/desliga só os menus desta lista — um menu que o painel não conhece
 *   (versão nova do NX) fica como está, pra não sumir nada que o suporte nem viu.
 */
export function camposDeLiberacao(
  atual: Record<string, unknown> | null | undefined,
  l: LiberacoesTenant,
): { allowedChannels?: string[]; menuVisibility?: Record<string, unknown>[] } {
  const out: { allowedChannels?: string[]; menuVisibility?: Record<string, unknown>[] } = {}
  if (l.canais.length > 0) {
    const marcados = new Set(l.canais)
    out.allowedChannels = CANAIS_NX.filter((c) => marcados.has(c.codigo)).map((c) => c.codigo)
  }
  if (l.menus.length > 0) {
    const marcados = new Set(l.menus)
    const menus = objetoDeMenus(atual?.menuVisibility)
    for (const m of MENUS_NX) menus[m.codigo] = marcados.has(m.codigo)
    out.menuVisibility = [menus]
  }
  return out
}

/** O tenant lido do NX está com as liberações pedidas? Sem os campos na leitura = não dá pra conferir (false). */
export function liberacoesConferem(lido: Record<string, unknown> | null | undefined, l: LiberacoesTenant): boolean {
  if (!lido) return false
  if (l.canais.length > 0) {
    const canais = lido.allowedChannels
    if (!Array.isArray(canais)) return false
    const tem = new Set(canais.map(String))
    const marcados = new Set(l.canais)
    if (CANAIS_NX.some((c) => tem.has(c.codigo) !== marcados.has(c.codigo))) return false
  }
  if (l.menus.length > 0) {
    if (!Array.isArray(lido.menuVisibility) && typeof lido.menuVisibility !== 'object') return false
    const menus = objetoDeMenus(lido.menuVisibility)
    const marcados = new Set(l.menus)
    // Menu ausente no objeto conta como visível (o NX mostra o que não está desligado).
    if (MENUS_NX.some((m) => (menus[m.codigo] !== false) !== marcados.has(m.codigo))) return false
  }
  return true
}

/** Lista pro suporte aplicar à mão no NX (Editar Tenant). */
export function textoDasLiberacoes(l: LiberacoesTenant): string {
  const rotulos = (itens: ItemDeLiberacao[], codigos: string[]) => {
    const marcados = new Set(codigos)
    return itens.filter((i) => marcados.has(i.codigo)).map((i) => i.rotulo)
  }
  const linhas: string[] = []
  if (l.canais.length > 0) linhas.push(`Canais permitidos (só estes): ${rotulos(CANAIS_NX, l.canais).join(', ')}`)
  if (l.menus.length > 0) linhas.push(`Menus liberados (só estes): ${rotulos(MENUS_NX, l.menus).join(', ')}`)
  return linhas.join('\n')
}
