/**
 * Filtro da tela de Clientes pelo que foi marcado na configuração do briefing (conexão,
 * automação e canais) — usado pra separar público de disparo (ex.: "quem tem API Oficial e IA").
 */
import type { BriefingChannel, Client } from '../types/client'

export type GrupoConfig = 'conexao' | 'automacao' | 'canal'

export type TagConfig =
  | 'api_oficial'
  | 'api_comum'
  | 'chatbot'
  | 'ia'
  | 'ia_avancada'
  | 'site'
  | `canal:${BriefingChannel}`

export const GRUPOS_CONFIG: {
  grupo: GrupoConfig
  label: string
  opcoes: { tag: TagConfig; label: string }[]
}[] = [
  {
    grupo: 'conexao',
    label: 'Conexão',
    opcoes: [
      { tag: 'api_oficial', label: 'API Oficial' },
      { tag: 'api_comum', label: 'API Comum' },
    ],
  },
  {
    grupo: 'automacao',
    label: 'Automação',
    opcoes: [
      { tag: 'chatbot', label: 'Chatbot' },
      { tag: 'ia', label: 'IA' },
      { tag: 'ia_avancada', label: 'IA Avançada' },
      { tag: 'site', label: 'Site' },
    ],
  },
  {
    grupo: 'canal',
    label: 'Canais',
    opcoes: [
      { tag: 'canal:whatsapp', label: 'WhatsApp' },
      { tag: 'canal:instagram', label: 'Instagram' },
      { tag: 'canal:messenger', label: 'Messenger' },
      { tag: 'canal:wavoip', label: 'WaVoip' },
      { tag: 'canal:olx', label: 'OLX' },
      { tag: 'canal:mercadolivre', label: 'Mercado Livre' },
      { tag: 'canal:email', label: 'E-mail' },
    ],
  },
]

type ClienteFiltravel = Pick<Client, 'briefingConfig' | 'briefingData' | 'hasApiOficial' | 'hasIa'>

export function tagsDoCliente(c: ClienteFiltravel): Set<TagConfig> {
  const cfg = c.briefingConfig
  const conexoes = cfg?.connectionTypes ?? []
  const automacoes = cfg?.automationTypes ?? []
  const tags = new Set<TagConfig>()

  if (c.hasApiOficial || conexoes.includes('api_oficial')) tags.add('api_oficial')
  if (conexoes.includes('api_comum')) tags.add('api_comum')
  for (const canal of cfg?.channels ?? []) tags.add(`canal:${canal}`)

  if (automacoes.length > 0) {
    if (automacoes.includes('chatbot')) tags.add('chatbot')
    if (automacoes.includes('ia_basica') || automacoes.includes('ia_avancada')) tags.add('ia')
    if (automacoes.includes('ia_avancada')) tags.add('ia_avancada')
    if (automacoes.includes('site')) tags.add('site')
  } else {
    // Cadastro antigo, sem automação na configuração: vale o que o briefing e a marcação interna
    // dizem. Com automação configurada o `hasIa` é ignorado, porque ele também liga em "só site".
    if (c.hasIa || c.briefingData?.useAI) tags.add('ia')
    if (c.briefingData?.chatbotFlow) tags.add('chatbot')
  }
  return tags
}

/** Dentro do mesmo grupo vale "qualquer um"; entre grupos diferentes, precisa atender a todos. */
export function atendeFiltroConfig(tags: Set<TagConfig>, selecionadas: ReadonlySet<TagConfig>): boolean {
  return GRUPOS_CONFIG.every(({ opcoes }) => {
    const doGrupo = opcoes.filter((o) => selecionadas.has(o.tag))
    return doGrupo.length === 0 || doGrupo.some((o) => tags.has(o.tag))
  })
}

/** Quantos clientes cada opção traria, respeitando o que está marcado nos OUTROS grupos. */
export function contarPorTag(
  listaDeTags: Set<TagConfig>[],
  selecionadas: ReadonlySet<TagConfig>,
): Map<TagConfig, number> {
  const contagem = new Map<TagConfig, number>()
  for (const { opcoes } of GRUPOS_CONFIG) {
    const outras = new Set(selecionadas)
    for (const o of opcoes) outras.delete(o.tag)
    const base = listaDeTags.filter((tags) => atendeFiltroConfig(tags, outras))
    for (const o of opcoes) contagem.set(o.tag, base.filter((tags) => tags.has(o.tag)).length)
  }
  return contagem
}
