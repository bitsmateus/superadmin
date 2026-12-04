import * as React from 'react'
import { toast } from 'sonner'
import {
  mercadoNunesLayoutsApi,
  mercadoNunesPastasApi,
  type MercadoNunesLayout,
  type MercadoNunesPasta,
} from '@/api/mercadoNunes'
import { urlDoMascote } from '@/api/mercadoNunesTabloide'
import { EscolherMascote } from '@/components/tabloide/EscolherMascote'
import { PosicaoPreco } from '@/components/tabloide/PosicaoPreco'

/**
 * Gerador de cartazes de oferta A4 do Mercado Nunes (/mercadonunes) — página pública, sem login e
 * fora do CRM: o mercado só digita produto/preço/peso e imprime a folha, que é o que eles fazem
 * todo dia. Nada disso passa pelo tenant; usa só a estrutura do app (rota pública, igual
 * /laundry/:token e /briefing/:token).
 *
 * O cartaz é montado em HTML com medidas de A4 de verdade (210x297mm) e impresso pelo próprio
 * navegador (@page size A4) — sem biblioteca de PDF: o que aparece na prévia é exatamente o que
 * sai na impressora, e "Salvar como PDF" do navegador já resolve quando eles querem o arquivo.
 */

// A4 a 96dpi — o cartaz é montado nessas medidas em px e o container fica em mm, então a prévia na
// tela e a folha impressa batem exatamente.
export const A4_W = 794
export const A4_H = 1123

const LOGO_SRC = '/assets/mercadonunes-logo.jpg'

export interface Tema {
  id: string
  nome: string
  faixaBg: string
  faixaTexto: string
  borda: string
  preco: string
  destaque: string
}

export const TEMAS: Tema[] = [
  { id: 'laranja', nome: 'Laranja', faixaBg: '#E7110D', faixaTexto: '#FFD200', borda: '#E7110D', preco: '#E7110D', destaque: '#FFD200' },
  // Cor amostrada direto do arquivo da logo (public/assets/mercadonunes-logo.jpg) — o laranja do
  // selo/badge, diferente do "Laranja" acima (que é mais avermelhado).
  { id: 'laranja-logo', nome: 'Laranja da logo', faixaBg: '#F6902F', faixaTexto: '#FFFFFF', borda: '#F6902F', preco: '#F6902F', destaque: '#F6902F' },
  { id: 'amarelo', nome: 'Amarelo', faixaBg: '#FFD200', faixaTexto: '#ED1C24', borda: '#FFD200', preco: '#ED1C24', destaque: '#ED1C24' },
  { id: 'azul', nome: 'Azul', faixaBg: '#0B5FBF', faixaTexto: '#FFD200', borda: '#0B5FBF', preco: '#0B5FBF', destaque: '#FFD200' },
  { id: 'verde', nome: 'Verde', faixaBg: '#1B8A3A', faixaTexto: '#FFD200', borda: '#1B8A3A', preco: '#1B8A3A', destaque: '#FFD200' },
  { id: 'preto', nome: 'Preto', faixaBg: '#111111', faixaTexto: '#FFD200', borda: '#111111', preco: '#111111', destaque: '#FFD200' },
]

// A família "TT Masters" completa é paga (licença comercial da TypeType). Mas "Masters Black" é o
// corte que a própria TypeType libera de graça (licença SIL OFL 1.1, uso comercial liberado) — é
// esse arquivo que está em public/fonts/, self-hosted, sem depender de CDN nenhum. É a fonte de
// verdade, não uma aproximação.
export const FONTES = [
  { id: "'MastersBlack', system-ui", nome: 'Masters Black (fonte oficial, grátis)' },
  { id: "'Titan One', system-ui", nome: 'Titan One' },
  { id: "'Baloo 2', system-ui", nome: 'Baloo 2' },
  { id: "'Luckiest Guy', system-ui", nome: 'Luckiest Guy' },
  { id: "'Bowlby One SC', system-ui", nome: 'Bowlby One SC' },
  { id: "'Anton', system-ui", nome: 'Anton (mais estreita)' },
  { id: "'Archivo Black', system-ui", nome: 'Archivo Black' },
]

export interface Cartaz {
  id: string
  produto: string
  subtitulo: string // opcional — vazio = mostra só o título, igual antes
  peso: string
  preco: string
  precoDe: string
  unidade: string
  textoFaixa: string
  mostrarFaixa: boolean
  mostrarDePor: boolean
  mostrarLogo: boolean
  logoEsquerda?: boolean // logo no canto esquerdo e avulso/caixa na mesma linha, à direita
  mostrarBolinhaPreco: boolean
  minUnidades: string // "a partir de X unidades" — vazio = não mostra
  mostrarPrecoAvulsoCaixa: boolean
  precoAvulso: string
  caixaQtd: string
  caixaPreco: string
  precoLitro: string
  precoQuilo: string
  temaId: string
  fonte: string
  // Afinação manual de tamanho (-6 a +6; o preço vai até +15) de cada peça do cartaz — o nome já encolhe sozinho
  // conforme o texto cresce, mas dá pra ajustar tudo na mão também.
  ajusteNome: number
  ajusteSubtitulo: number
  ajusteFaixa: number
  ajustePreco: number
  ajustePeso: number
  // Mascote do Nunes (biblioteca de mascotes, mesmo do tabloide). Vazio = sem mascote.
  mascoteId?: string
  mascoteLado?: 'esquerda' | 'direita'
  mascoteTamanho?: number
  /** Centro do mascote em % da arte; -1/vazio = automático pelo lado. */
  mascoteX?: number
  mascoteY?: number
  /** Deslocamento do preço a partir do lugar normal, em pixels da folha. 0/vazio = no lugar. */
  precoX?: number
  precoY?: number
}

export const CARTAZ_PADRAO: Cartaz = {
  id: '',
  produto: 'GRANOLA SHAMBALA',
  subtitulo: 'TRADICIONAL',
  peso: '800 G',
  preco: '22,99',
  precoDe: '27,80',
  unidade: '',
  textoFaixa: 'OFERTA',
  mostrarFaixa: true,
  mostrarDePor: true,
  mostrarLogo: true,
  logoEsquerda: false,
  mostrarBolinhaPreco: false,
  minUnidades: '',
  mostrarPrecoAvulsoCaixa: false,
  precoAvulso: '',
  caixaQtd: '12',
  caixaPreco: '',
  precoLitro: '',
  precoQuilo: '',
  temaId: 'laranja',
  fonte: FONTES[0].id,
  ajusteNome: 0,
  ajusteSubtitulo: 0,
  ajusteFaixa: 0,
  ajustePreco: 0,
  ajustePeso: 0,
}

export interface Modelo {
  nome: string
  descricao: string
  patch: Partial<Cartaz>
}

export const MODELOS: Modelo[] = [
  {
    nome: 'Oferta de/por',
    descricao: 'Faixa OFERTA + preço antigo riscado',
    patch: { mostrarFaixa: true, textoFaixa: 'OFERTA', mostrarDePor: true, temaId: 'laranja' },
  },
  {
    nome: 'Oferta simples',
    descricao: 'Faixa OFERTA, só o preço novo',
    patch: { mostrarFaixa: true, textoFaixa: 'OFERTA', mostrarDePor: false, temaId: 'laranja' },
  },
  {
    nome: 'Sem faixa',
    descricao: 'Só produto e preço, bem limpo',
    patch: { mostrarFaixa: false, mostrarDePor: false, temaId: 'laranja' },
  },
  {
    nome: 'Super oferta',
    descricao: 'Faixa amarela chamativa com de/por',
    patch: { mostrarFaixa: true, textoFaixa: 'SUPER OFERTA', mostrarDePor: true, temaId: 'amarelo' },
  },
]

/** minúsculo + sem acento, pra busca não se importar com "Café" vs "cafe" nem maiúsculas. */
function normaliza(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
}

/** Quebra o preço em "22" + "99" — o cartaz mostra os centavos menores, em cima. */
function partesDoPreco(preco: string): { inteiro: string; centavos: string } {
  const limpo = (preco || '').replace(/[^\d.,]/g, '').replace(/\./g, ',')
  const [inteiro = '0', centavos = ''] = limpo.split(',')
  return { inteiro: inteiro || '0', centavos: centavos.padEnd(2, '0').slice(0, 2) }
}

/** Tamanho de um texto (título ou subtítulo): encolhe conforme o texto cresce, pra nunca estourar
 *  a folha, e ainda aceita o ajuste manual (-3 a +3) do slider por cima. */
function tamanhoTexto(texto: string, ajuste: number, baseMax: number): number {
  const linhas = texto.split('\n')
  const maiorLinha = Math.max(1, ...linhas.map((l) => l.trim().length))
  const totalLinhas = Math.max(1, linhas.length, Math.ceil(texto.length / Math.max(1, maiorLinha)))
  let base = baseMax
  if (maiorLinha > 10) base = baseMax * (96 / 108)
  if (maiorLinha > 13) base = baseMax * (84 / 108)
  if (maiorLinha > 16) base = baseMax * (72 / 108)
  if (maiorLinha > 20) base = baseMax * (60 / 108)
  if (maiorLinha > 26) base = baseMax * (50 / 108)
  if (totalLinhas >= 4) base *= 0.82
  return Math.round(base * (1 + ajuste * 0.08))
}

/** Aplica um ajuste manual (-6 a +6) a um tamanho base — cada passo é 10%. */
function escalar(basePx: number, ajuste: number): number {
  return Math.round(basePx * (1 + ajuste * 0.1))
}

/** Lê o peso/volume digitado ("800 G", "150g", "500 ML", "1,5 KG"...) e devolve a quantidade
 *  normalizada. null quando não reconhece nenhuma unidade. */
function parsePeso(peso: string): { valor: number; unidade: 'g' | 'kg' | 'ml' | 'l' } | null {
  const m = peso.trim().match(/([\d]+(?:[.,]\d+)?)\s*(kg|g|ml|l)\b/i)
  if (!m) return null
  const valor = Number(m[1].replace(',', '.'))
  if (!valor) return null
  return { valor, unidade: m[2].toLowerCase() as 'g' | 'kg' | 'ml' | 'l' }
}

function parsePrecoNumero(preco: string): number | null {
  const n = Number(preco.trim().replace(/[^\d,.-]/g, '').replace(',', '.'))
  return Number.isFinite(n) && n > 0 ? n : null
}

/** Calcula sozinho o preço por kg (peso em G/KG) ou por litro (volume em ML/L) a partir do peso e
 *  do preço já digitados — pra não precisar fazer conta na mão pra saber que 150g por 4,99 dá
 *  33,27/kg. */
function calcularPrecoPorUnidade(peso: string, preco: string): { valor: string; tipo: 'kg' | 'l' } | null {
  const p = parsePeso(peso)
  const pr = parsePrecoNumero(preco)
  if (!p || !pr) return null
  if (p.unidade === 'g' || p.unidade === 'kg') {
    const kg = p.unidade === 'kg' ? p.valor : p.valor / 1000
    if (!kg) return null
    return { valor: (pr / kg).toFixed(2).replace('.', ','), tipo: 'kg' }
  }
  const l = p.unidade === 'l' ? p.valor : p.valor / 1000
  if (!l) return null
  return { valor: (pr / l).toFixed(2).replace('.', ','), tipo: 'l' }
}

// ── O cartaz A4 ─────────────────────────────────────────────────────────────

export function CartazA4({ dados }: { dados: Cartaz }) {
  const tema = TEMAS.find((t) => t.id === dados.temaId) ?? TEMAS[0]
  const { inteiro, centavos } = partesDoPreco(dados.preco)
  const sombra = (px: number) => `${px}px ${px}px 0 #000`
  const fonteNome = tamanhoTexto(dados.produto, dados.ajusteNome, 108)
  const fonteSubtitulo = tamanhoTexto(dados.subtitulo, dados.ajusteSubtitulo, 90)
  const fonteFaixa = escalar(dados.textoFaixa.length > 8 ? 78 : 116, dados.ajusteFaixa)
  const fontePeso = escalar(64, dados.ajustePeso)
  const fontePrecoInteiro = escalar(250, dados.ajustePreco)
  const fontePrecoCentavos = escalar(150, dados.ajustePreco)

  // O preço mantém sempre o tamanho definido pelo slider (base 250px, +10% por passo, até +15) — não
  // encolhe mais sozinho quando entram unidade, fundo amarelo, "a partir de" etc. Se passar do espaço,
  // quem manda é o operador (diminui no slider).

  const blocoAvulso = dados.mostrarPrecoAvulsoCaixa && (
    <div
      style={{
        textAlign: 'right',
        color: '#000',
        fontSize: '28px',
        lineHeight: 1.35,
        textTransform: 'uppercase',
        marginTop: dados.logoEsquerda ? 0 : '18px',
      }}
    >
      {dados.precoAvulso.trim() && <div>{dados.precoAvulso.trim()} avulsa</div>}
      {dados.caixaPreco.trim() && (
        <div>
          Cx{dados.caixaQtd.trim() || '12'} = {dados.caixaPreco.trim()}
        </div>
      )}
      {dados.precoLitro.trim() && <div>R$ {dados.precoLitro.trim()} por litro</div>}
      {dados.precoQuilo.trim() && <div>R$ {dados.precoQuilo.trim()} por kg</div>}
    </div>
  )

  const logo = dados.mostrarLogo && (
    <img
      src={LOGO_SRC}
      alt="Nunes Supermercado"
      style={{ height: '86px', objectFit: 'contain' }}
      onError={(e) => {
        ;(e.currentTarget as HTMLImageElement).style.display = 'none'
      }}
    />
  )

  return (
    <div
      className="cartaz-a4"
      style={{
        width: `${A4_W}px`,
        height: `${A4_H}px`,
        background: '#fff',
        boxSizing: 'border-box',
        padding: '26px',
        display: 'flex',
        flexDirection: 'column',
        gap: '18px',
        fontFamily: dados.fonte,
        overflow: 'hidden',
        position: 'relative',
      }}
    >
      {/* Mascote (biblioteca de mascotes, PNG sem fundo) no canto de baixo, por cima de tudo. */}
      {dados.mascoteId && (
        <img
          src={urlDoMascote(dados.mascoteId)}
          alt=""
          style={{
            position: 'absolute',
            zIndex: 5,
            ...((dados.mascoteX ?? -1) >= 0 && (dados.mascoteY ?? -1) >= 0
              ? { left: `${dados.mascoteX}%`, top: `${dados.mascoteY}%`, transform: 'translate(-50%, -50%)' }
              : { bottom: 34, [dados.mascoteLado === 'esquerda' ? 'left' : 'right']: 14 }),
            height: Math.round(330 * (1 + 0.1 * Math.max(-6, Math.min(8, dados.mascoteTamanho ?? 0)))),
            maxWidth: '48%',
            objectFit: 'contain',
            filter: 'drop-shadow(0 8px 14px rgba(0,0,0,.25))',
            pointerEvents: 'none',
          }}
        />
      )}
      {dados.mostrarFaixa && (
        <div
          style={{
            background: tema.faixaBg,
            borderRadius: '30px',
            height: '158px',
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <span
            style={{
              color: tema.faixaTexto,
              fontSize: `${fonteFaixa}px`,
              lineHeight: 1,
              letterSpacing: '2px',
              textTransform: 'uppercase',
              textShadow: sombra(7),
              padding: '0 24px',
              textAlign: 'center',
            }}
          >
            {dados.textoFaixa}
          </span>
        </div>
      )}

      <div
        style={{
          flex: 1,
          border: `4px solid ${tema.borda}`,
          borderRadius: '10px',
          padding: '30px 34px',
          display: 'flex',
          flexDirection: 'column',
          minHeight: 0,
        }}
      >
        {/* Título do produto */}
        <div
          style={{
            fontSize: `${fonteNome}px`,
            lineHeight: 0.94,
            color: '#000',
            textTransform: 'uppercase',
            textAlign: 'center',
            textShadow: '4px 4px 0 rgba(0,0,0,0.25)',
            whiteSpace: 'pre-wrap',
            wordBreak: 'break-word',
            paddingTop: '6px',
          }}
        >
          {dados.produto}
        </div>

        {/* Subtítulo (opcional) */}
        {dados.subtitulo.trim() && (
          <div
            style={{
              fontSize: `${fonteSubtitulo}px`,
              lineHeight: 0.94,
              color: '#000',
              textTransform: 'uppercase',
              textAlign: 'center',
              textShadow: '3px 3px 0 rgba(0,0,0,0.25)',
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              marginTop: '4px',
            }}
          >
            {dados.subtitulo}
          </div>
        )}

        {/* Linha de/por + peso */}
        <div
          style={{
            display: 'flex',
            alignItems: 'flex-end',
            justifyContent: 'space-between',
            gap: '16px',
            marginTop: '26px',
            minHeight: '96px',
          }}
        >
          <div style={{ color: '#000', fontSize: '46px', lineHeight: 1.05, textTransform: 'uppercase' }}>
            {dados.mostrarDePor && dados.precoDe.trim() && (
              <>
                <div>
                  DE: <span style={{ textDecoration: 'line-through' }}>{dados.precoDe}</span>
                </div>
                <div>POR:</div>
              </>
            )}
          </div>
          {dados.peso.trim() && (
            <div style={{ textAlign: 'right' }}>
              <div
                style={{
                  color: tema.destaque,
                  fontSize: `${fontePeso}px`,
                  lineHeight: 1,
                  textTransform: 'uppercase',
                  textShadow: sombra(5),
                  whiteSpace: 'nowrap',
                }}
              >
                {dados.peso}
              </div>
              {dados.minUnidades.trim() && (
                <div
                  style={{
                    color: '#000',
                    fontSize: '26px',
                    lineHeight: 1.2,
                    textTransform: 'uppercase',
                    whiteSpace: 'nowrap',
                    marginTop: '2px',
                  }}
                >
                  A partir de {dados.minUnidades.trim()} un
                </div>
              )}
            </div>
          )}
        </div>

        {/* Preço gigante — a "bolinha" amarela é um fundo orgânico atrás dos números. O line-height
            apertado (0.86) deixa vírgula/centavos coladinhos; o tamanho vem só do slider
            (sem encolher sozinho). */}
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            minHeight: 0,
            marginTop: '40px',
            marginBottom: '16px',
          }}
        >
          <div
            style={{
              position: 'relative',
              zIndex: 2,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              // Só desloca o desenho (preço + bolinha); o resto da folha não sai do lugar.
              transform: `translate(${dados.precoX ?? 0}px, ${dados.precoY ?? 0}px)`,
            }}
          >
            {dados.mostrarBolinhaPreco && (
              <div
                aria-hidden
                style={{
                  position: 'absolute',
                  inset: '-4% -14%',
                  background: '#FFD200',
                  borderRadius: '48% 52% 45% 55% / 55% 45% 58% 42%',
                  transform: 'rotate(-3deg)',
                  zIndex: 0,
                }}
              />
            )}
            <div
              style={{
                position: 'relative',
                zIndex: 1,
                display: 'flex',
                alignItems: 'flex-start',
                color: tema.preco,
                textShadow: sombra(9),
                lineHeight: 0.86,
              }}
            >
              <span style={{ fontSize: `${fontePrecoInteiro}px` }}>{inteiro}</span>
              <span style={{ fontSize: `${fontePrecoInteiro}px`, alignSelf: 'flex-end', margin: '0 -6px 0 -10px' }}>,</span>
              <span style={{ fontSize: `${fontePrecoCentavos}px`, marginTop: '10px' }}>{centavos}</span>
            </div>
          </div>
        </div>

        {/* Unidade (ex.: CADA / KG / UN) — embaixo do preço, alinhada à direita. */}
        {dados.unidade.trim() && (
          <div
            style={{
              textAlign: 'right',
              color: '#000',
              fontSize: '40px',
              textTransform: 'uppercase',
              marginTop: '-4px',
            }}
          >
            {dados.unidade}
          </div>
        )}

        {/* Rodapé. Padrão: avulso/caixa à direita e a logo centralizada embaixo. Com "logo à
            esquerda": a logo vai pro canto e o avulso/caixa desce pra mesma linha, à direita —
            libera altura pro preço. */}
        {dados.logoEsquerda && dados.mostrarLogo ? (
          <div
            style={{
              display: 'flex',
              alignItems: 'flex-end',
              justifyContent: 'space-between',
              gap: '16px',
              marginTop: 'auto',
              paddingTop: '14px',
            }}
          >
            {logo}
            {blocoAvulso}
          </div>
        ) : (
          <>
            {blocoAvulso}
            {dados.mostrarLogo && (
              <div style={{ display: 'flex', justifyContent: 'center', marginTop: 'auto', paddingTop: '14px' }}>
                {logo}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

// ── Página ──────────────────────────────────────────────────────────────────

const STORAGE_KEY = 'mercadonunes.fila.v1'

export function MercadoNunesPage() {
  const [cartaz, setCartaz] = React.useState<Cartaz>(() => {
    // Veio do açougue (/mercadonunes/acougue) pelo botão de plaquinha de um corte: já abre com o
    // nome e o preço novo preenchidos, pra só imprimir.
    const q = new URLSearchParams(window.location.search)
    const produto = q.get('produto')?.trim()
    const preco = q.get('preco')?.trim()
    return {
      ...CARTAZ_PADRAO,
      id: 'atual',
      ...(produto ? { produto: produto.toUpperCase() } : {}),
      ...(preco ? { preco } : {}),
    }
  })
  const [fila, setFila] = React.useState<Cartaz[]>(() => {
    try {
      const cru = localStorage.getItem(STORAGE_KEY)
      return cru ? (JSON.parse(cru) as Cartaz[]) : []
    } catch {
      return []
    }
  })
  // Layouts salvos no banco (server/routes/mercadoNunes.ts) — compartilhado entre todo mundo que
  // usa a página, não fica só no navegador de quem salvou.
  const [layouts, setLayouts] = React.useState<MercadoNunesLayout[]>([])
  const [carregandoLayouts, setCarregandoLayouts] = React.useState(true)
  const [nomeNovoLayout, setNomeNovoLayout] = React.useState('')
  const [salvandoLayout, setSalvandoLayout] = React.useState(false)
  const [paraImprimir, setParaImprimir] = React.useState<Cartaz[]>([])
  const [escala, setEscala] = React.useState(0.55)

  // Menu "Layouts" (Criar / Modelos salvos, organizados em pastas) — some do resto da página; a
  // listinha simples que já existia continua no lugar de sempre, só com os SEM pasta.
  const [menuLayoutsAberto, setMenuLayoutsAberto] = React.useState(false)
  const [abaMenuLayouts, setAbaMenuLayouts] = React.useState<'criar' | 'salvos'>('salvos')
  const [pastaNovoLayout, setPastaNovoLayout] = React.useState('')
  const [movendoId, setMovendoId] = React.useState<string | null>(null)
  const [pastaDestino, setPastaDestino] = React.useState('')

  // Busca em "Modelos salvos" (por nome de pasta ou de layout) + quais pastas estão abertas —
  // toda pasta nasce minimizada; abre na mão (clicando) ou sozinha quando a busca acha algo nela.
  const [buscaLayouts, setBuscaLayouts] = React.useState('')
  const [pastasAbertas, setPastasAbertas] = React.useState<Set<string>>(new Set())
  const togglePasta = (nome: string) =>
    setPastasAbertas((atual) => {
      const novo = new Set(atual)
      if (novo.has(nome)) novo.delete(nome)
      else novo.add(nome)
      return novo
    })

  // Cadastro de pastas — criadas num campo próprio (não "adivinhadas" a partir de layouts), pra
  // já aparecerem como opção no seletor antes mesmo de qualquer layout ser movido pra dentro.
  const [pastasCadastradas, setPastasCadastradas] = React.useState<MercadoNunesPasta[]>([])
  const [novaPastaNome, setNovaPastaNome] = React.useState('')
  const [criandoPasta, setCriandoPasta] = React.useState(false)
  const [criarPastaAberto, setCriarPastaAberto] = React.useState(false)
  const [editandoPasta, setEditandoPasta] = React.useState<string | null>(null) // nome atual da pasta em edição
  const [renomearPastaValor, setRenomearPastaValor] = React.useState('')
  const [renomeandoPasta, setRenomeandoPasta] = React.useState(false)
  const [excluindoPasta, setExcluindoPasta] = React.useState<string | null>(null)

  // União com o que já está em uso nos layouts — rede de segurança pra nunca "esconder" uma
  // pasta que algum layout ainda referencia (ex.: cadastro apagado depois, ou dado antigo).
  const pastas = React.useMemo(() => {
    const doCadastro = pastasCadastradas.map((p) => p.nome)
    const dosLayouts = layouts.map((l) => l.pasta).filter((p): p is string => !!(p && p.trim()))
    return Array.from(new Set([...doCadastro, ...dosLayouts])).sort((a, b) =>
      a.localeCompare(b, 'pt-BR', { sensitivity: 'base' }),
    )
  }, [pastasCadastradas, layouts])
  const layoutsSemPasta = React.useMemo(() => layouts.filter((l) => !l.pasta), [layouts])

  // Busca: acha por nome da pasta OU por nome do layout/produto dentro dela. Pasta sem nenhum
  // resultado nem aparece; pasta com resultado abre sozinha, mesmo que o usuário não tenha clicado.
  const buscaNormalizada = React.useMemo(() => normaliza(buscaLayouts.trim()), [buscaLayouts])
  const buscaAtiva = buscaNormalizada.length > 0
  const layoutsPorPasta = React.useCallback((pasta: string) => layouts.filter((l) => l.pasta === pasta), [layouts])
  const pastaTemResultado = React.useCallback(
    (pasta: string) =>
      normaliza(pasta).includes(buscaNormalizada) ||
      layoutsPorPasta(pasta).some((l) => normaliza(l.nome).includes(buscaNormalizada)),
    [buscaNormalizada, layoutsPorPasta],
  )
  const pastasVisiveis = React.useMemo(
    () => (buscaAtiva ? pastas.filter(pastaTemResultado) : pastas),
    [pastas, buscaAtiva, pastaTemResultado],
  )
  const layoutsSemPastaVisiveis = React.useMemo(
    () =>
      buscaAtiva ? layoutsSemPasta.filter((l) => normaliza(l.nome).includes(buscaNormalizada)) : layoutsSemPasta,
    [layoutsSemPasta, buscaAtiva, buscaNormalizada],
  )
  // Abre sozinha toda pasta com resultado da busca — some com o texto, mas não fecha de novo
  // sozinha (fica aberta até o usuário clicar e fechar, sem gerar surpresa).
  React.useEffect(() => {
    if (!buscaAtiva) return
    setPastasAbertas((atual) => {
      const comResultado = pastas.filter(pastaTemResultado)
      if (comResultado.every((p) => atual.has(p))) return atual
      const novo = new Set(atual)
      comResultado.forEach((p) => novo.add(p))
      return novo
    })
  }, [buscaAtiva, pastas, pastaTemResultado])

  const carregarLayouts = React.useCallback(() => {
    mercadoNunesLayoutsApi
      .list()
      .then((d) => setLayouts(Array.isArray(d?.layouts) ? d.layouts : []))
      .catch(() => toast.error('Falha ao carregar os layouts salvos.'))
      .finally(() => setCarregandoLayouts(false))
  }, [])

  React.useEffect(() => {
    carregarLayouts()
  }, [carregarLayouts])

  React.useEffect(() => {
    mercadoNunesPastasApi
      .list()
      .then((d) => setPastasCadastradas(Array.isArray(d?.pastas) ? d.pastas : []))
      .catch(() => toast.error('Falha ao carregar as pastas.'))
  }, [])

  // Fecha o menu e limpa o rascunho de pasta — sem isso, escolher uma pasta no menu e fechar sem
  // salvar deixava a seleção "grudada" pro próximo "Salvar atual" da listinha da página principal.
  const fecharMenuLayouts = () => {
    setMenuLayoutsAberto(false)
    setPastaNovoLayout('')
    setCriarPastaAberto(false)
    setNovaPastaNome('')
    setBuscaLayouts('')
  }

  const criarPasta = async () => {
    const nome = novaPastaNome.trim()
    if (!nome) return
    setCriandoPasta(true)
    try {
      const criada = await mercadoNunesPastasApi.create(nome)
      setPastasCadastradas((cur) => (cur.some((p) => p.nome === criada.nome) ? cur : [...cur, criada]))
      setPastaNovoLayout(criada.nome) // já deixa selecionada pro layout que está sendo criado
      setNovaPastaNome('')
      setCriarPastaAberto(false)
      toast.success(`Pasta "${criada.nome}" criada!`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Falha ao criar a pasta')
    } finally {
      setCriandoPasta(false)
    }
  }

  const renomearPasta = async () => {
    if (!editandoPasta) return
    const nomeNovo = renomearPastaValor.trim()
    if (!nomeNovo || nomeNovo === editandoPasta) {
      setEditandoPasta(null)
      return
    }
    const pasta = pastasCadastradas.find((p) => p.nome === editandoPasta)
    if (!pasta) return
    setRenomeandoPasta(true)
    try {
      await mercadoNunesPastasApi.renomear(pasta.id, nomeNovo)
      // Atualiza tudo que já está na tela na hora — cadastro, layouts que estavam nela, pasta
      // aberta/em busca — em vez de esperar um recarregamento pra refletir o nome novo.
      setPastasCadastradas((cur) => cur.map((p) => (p.id === pasta.id ? { ...p, nome: nomeNovo } : p)))
      setLayouts((cur) => cur.map((l) => (l.pasta === editandoPasta ? { ...l, pasta: nomeNovo } : l)))
      setPastasAbertas((cur) => {
        if (!cur.has(editandoPasta!)) return cur
        const novo = new Set(cur)
        novo.delete(editandoPasta!)
        novo.add(nomeNovo)
        return novo
      })
      toast.success(`Pasta renomeada pra "${nomeNovo}"`)
      setEditandoPasta(null)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Falha ao renomear a pasta')
    } finally {
      setRenomeandoPasta(false)
    }
  }

  const excluirPasta = async (nome: string) => {
    const pasta = pastasCadastradas.find((p) => p.nome === nome)
    if (!pasta) return
    const qtd = layoutsPorPasta(nome).length
    const aviso =
      qtd > 0
        ? `Excluir a pasta "${nome}"? Os ${qtd} layout(s) dentro dela não serão apagados — só voltam pra "Sem pasta".`
        : `Excluir a pasta "${nome}"?`
    if (!window.confirm(aviso)) return
    setExcluindoPasta(nome)
    try {
      await mercadoNunesPastasApi.remove(pasta.id)
      setPastasCadastradas((cur) => cur.filter((p) => p.id !== pasta.id))
      setLayouts((cur) => cur.map((l) => (l.pasta === nome ? { ...l, pasta: null } : l)))
      setPastasAbertas((cur) => {
        if (!cur.has(nome)) return cur
        const novo = new Set(cur)
        novo.delete(nome)
        return novo
      })
      toast.success(`Pasta "${nome}" excluída`)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Falha ao excluir a pasta')
    } finally {
      setExcluindoPasta(null)
    }
  }

  // Fontes do Google só nesta página (não pesam o resto do app).
  React.useEffect(() => {
    const link = document.createElement('link')
    link.rel = 'stylesheet'
    link.href =
      'https://fonts.googleapis.com/css2?family=Titan+One&family=Baloo+2:wght@800&family=Luckiest+Guy&family=Bowlby+One+SC&family=Anton&family=Archivo+Black&display=swap'
    document.head.appendChild(link)
    return () => {
      document.head.removeChild(link)
    }
  }, [])

  React.useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(fila))
    } catch {
      /* modo anônimo / storage cheio — a fila só não persiste */
    }
  }, [fila])

  const salvarLayoutAtual = async () => {
    const nome = nomeNovoLayout.trim()
    if (!nome) return
    // Cópia completa do cartaz — texto, preço, tudo — menos o id (interno, não faz sentido salvar
    // nem restaurar). "Aplicar" deve devolver a tela exatamente como estava quando salvou.
    const { id: _id, ...patch } = cartaz
    setSalvandoLayout(true)
    try {
      // pastaNovoLayout só tem valor quando salva pelo menu "Layouts" → Criar (tem o campo de
      // pasta); salvando pela listinha da página principal, fica vazio = sem pasta, como sempre.
      const criado = await mercadoNunesLayoutsApi.create(nome, patch, pastaNovoLayout.trim() || null)
      setLayouts((cur) => [...cur, criado])
      setNomeNovoLayout('')
      setPastaNovoLayout('')
      toast.success('Layout salvo!')
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Falha ao salvar o layout')
    } finally {
      setSalvandoLayout(false)
    }
  }

  const moverLayout = async (id: string, pasta: string) => {
    const destino = pasta.trim() || null
    const antes = layouts
    setLayouts((cur) => cur.map((l) => (l.id === id ? { ...l, pasta: destino } : l)))
    try {
      await mercadoNunesLayoutsApi.mover(id, destino)
      toast.success(destino ? `Movido pra "${destino}"` : 'Removido da pasta')
    } catch (err) {
      setLayouts(antes)
      toast.error(err instanceof Error ? err.message : 'Falha ao mover o layout')
    } finally {
      setMovendoId(null)
      setPastaDestino('')
    }
  }

  const removerLayout = async (id: string) => {
    const antes = layouts
    setLayouts((cur) => cur.filter((x) => x.id !== id))
    try {
      await mercadoNunesLayoutsApi.remove(id)
    } catch (err) {
      setLayouts(antes)
      toast.error(err instanceof Error ? err.message : 'Falha ao excluir o layout')
    }
  }

  // Uma linha de layout (nome + Aplicar/Mover/Excluir) — reaproveitada na listinha da página
  // principal e dentro do menu "Layouts" (tanto nas pastas quanto em "Sem pasta"), sempre a
  // mesma aparência e o mesmo jeito de mover pra pasta.
  const renderLayoutRow = (l: MercadoNunesLayout) => {
    const emEdicao = movendoId === l.id
    return (
      <div key={l.id} style={{ border: '1px solid #EDE7DF', borderRadius: 8, padding: '6px 8px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <span style={{ flex: 1, fontSize: 13, fontWeight: 600, color: '#2A2622', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
            {l.nome}
          </span>
          <button type="button" className="mn-botao-mini" onClick={() => setCartaz((c) => ({ ...c, precoX: 0, precoY: 0, ...(l.patch as Partial<Cartaz>) }))} style={botaoMini}>
            Aplicar
          </button>
          <button
            type="button"
            className="mn-botao-mini"
            onClick={() => {
              setMovendoId(emEdicao ? null : l.id)
              setPastaDestino(l.pasta ?? '')
            }}
            style={botaoMini}
          >
            {l.pasta ? 'Mudar pasta' : 'Mover'}
          </button>
          <button
            type="button"
            className="mn-botao-mini"
            onClick={() => removerLayout(l.id)}
            style={{ ...botaoMini, color: '#C0392B', borderColor: '#F0C9C4' }}
          >
            Excluir
          </button>
        </div>
        {emEdicao && (
          <div style={{ display: 'flex', gap: 6, marginTop: 6 }}>
            <select
              value={pastaDestino}
              onChange={(e) => setPastaDestino(e.target.value)}
              autoFocus
              style={{ ...inputEstilo, flex: 1, padding: '6px 8px', fontSize: 13 }}
            >
              <option value="">— Sem pasta —</option>
              {pastas.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
            <button type="button" className="mn-botao-mini" onClick={() => moverLayout(l.id, pastaDestino)} style={botaoMini}>
              OK
            </button>
            <button
              type="button"
              className="mn-botao-mini"
              onClick={() => {
                setMovendoId(null)
                setPastaDestino('')
              }}
              style={botaoMini}
            >
              Cancelar
            </button>
          </div>
        )}
      </div>
    )
  }

  // Prévia sempre cabendo na coluna, em qualquer tela.
  React.useEffect(() => {
    const ajustar = () => {
      // screen.width segura o caso em que algo alarga a página no celular: innerWidth cresce junto e a
      // prévia, calculada em cima dele, alargava ainda mais (rolagem pro lado).
      const largura = Math.min(Math.min(window.innerWidth, window.screen.width || Infinity) - 48, 620)
      // No desktop a prévia é fixa na tela (120px do topo + legenda): a folha inteira precisa caber na altura
      // visível, senão o rodapé some e só dá pra ver diminuindo o zoom do navegador.
      const alturaLivre = window.innerWidth > 900 ? window.innerHeight - 120 - 44 : Infinity
      setEscala(Math.max(0.2, Math.min(0.62, Math.max(0.28, largura / A4_W), alturaLivre / A4_H)))
    }
    ajustar()
    window.addEventListener('resize', ajustar)
    return () => window.removeEventListener('resize', ajustar)
  }, [])

  // Impressão: monta a área escondida, manda imprimir e limpa quando termina.
  React.useEffect(() => {
    if (!paraImprimir.length) return
    const limpar = () => setParaImprimir([])
    window.addEventListener('afterprint', limpar, { once: true })
    const t = setTimeout(() => window.print(), 250) // dá tempo das fontes/logo entrarem
    return () => {
      clearTimeout(t)
      window.removeEventListener('afterprint', limpar)
    }
  }, [paraImprimir])

  const set = <K extends keyof Cartaz>(campo: K, valor: Cartaz[K]) =>
    setCartaz((c) => ({ ...c, [campo]: valor }))

  const aplicarModelo = (m: Modelo) => setCartaz((c) => ({ ...c, ...m.patch }))

  // Calcula sozinho a partir do peso ("800 G", "500 ML"...) e do preço já digitados — em vez de
  // fazer conta na mão pra saber quanto dá o kg ou o litro.
  const recalcularPrecoPorUnidade = () => {
    const resultado = calcularPrecoPorUnidade(cartaz.peso, cartaz.preco)
    if (!resultado) {
      toast.error('Preencha o peso (com G, KG, ML ou L) e o preço pra calcular sozinho.')
      return
    }
    if (resultado.tipo === 'kg') set('precoQuilo', resultado.valor)
    else set('precoLitro', resultado.valor)
    toast.success(`Calculado: R$ ${resultado.valor} por ${resultado.tipo === 'kg' ? 'kg' : 'litro'}`)
  }


  const adicionarNaFila = () => {
    setFila((f) => [...f, { ...cartaz, id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}` }])
  }

  return (
    <div className="mercadonunes nunes-app">
      <style>{estiloFontesLocais}</style>
      <style>{estiloResponsivo}</style>
      <style>{estiloImpressao}</style>

      {/* Cabeçalho com a logo */}
      <header className="tela mn-header nunes-header">
        <div style={{ maxWidth: 1180, margin: '0 auto', display: 'flex', alignItems: 'center', gap: 14 }}>
          <img
            src={LOGO_SRC}
            alt="Nunes Supermercado"
            style={{ height: 54, objectFit: 'contain' }}
            onError={(e) => {
              ;(e.currentTarget as HTMLImageElement).style.display = 'none'
            }}
          />
          <div style={{ flex: 1 }}>
            <h1 style={{ fontSize: 20, fontWeight: 800, color: '#C1503F', margin: 0 }}>Cartazes de oferta</h1>
            <p style={{ fontSize: 13, color: '#7A716A', margin: 0 }}>
              Preencha, veja a prévia e imprima em folha A4.
            </p>
          </div>
          <a href="/mercadonunes/acougue" style={{ ...botaoSecundario, whiteSpace: 'nowrap', textDecoration: 'none' }}>
            🥩 Açougue
          </a>
          <a href="/mercadonunes/tabloide" style={{ ...botaoSecundario, whiteSpace: 'nowrap', textDecoration: 'none' }}>
            🗞️ Tabloide
          </a>
          <a href="/mercadonunes/plaquinhas" style={{ ...botaoSecundario, whiteSpace: 'nowrap', textDecoration: 'none' }}>
            🏷️ Plaquinhas em massa
          </a>
          <button
            type="button"
            onClick={() => setMenuLayoutsAberto(true)}
            style={{ ...botaoSecundario, whiteSpace: 'nowrap' }}
          >
            📁 Layouts
          </button>
        </div>
      </header>

      <main className="tela mn-main" style={{ maxWidth: 1180, margin: '0 auto', alignItems: 'start' }}>
        {/* ── Coluna de edição ── */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card titulo="Modelos prontos">
            <div className="mn-2col" style={{ gap: 8 }}>
              {MODELOS.map((m) => (
                <button
                  key={m.nome}
                  type="button"
                  onClick={() => aplicarModelo(m)}
                  style={{
                    textAlign: 'left',
                    border: '1px solid #DED8D0',
                    borderRadius: 16,
                    background: 'rgba(255,255,255,0.7)',
                    padding: '10px 12px',
                    cursor: 'pointer',
                  }}
                >
                  <div style={{ fontSize: 13, fontWeight: 700, color: '#2A2622' }}>{m.nome}</div>
                  <div style={{ fontSize: 11, color: '#7A716A', lineHeight: 1.25 }}>{m.descricao}</div>
                </button>
              ))}
            </div>
          </Card>

          <Card titulo="Produto">
            <Campo label="Título" dica="Enter quebra linha. Já sai em maiúsculas.">
              <textarea
                value={cartaz.produto}
                onChange={(e) => set('produto', e.target.value)}
                rows={2}
                style={{ ...inputEstilo, resize: 'vertical', lineHeight: 1.3 }}
              />
            </Campo>
            <Campo label="Subtítulo (opcional)" dica="Uma segunda linha, com tamanho próprio — ex.: a marca embaixo do tipo do produto.">
              <textarea
                value={cartaz.subtitulo}
                onChange={(e) => set('subtitulo', e.target.value)}
                rows={2}
                style={{ ...inputEstilo, resize: 'vertical', lineHeight: 1.3 }}
              />
            </Campo>
            <div className="mn-2col">
              <Campo label="Peso / tamanho">
                <input value={cartaz.peso} onChange={(e) => set('peso', e.target.value)} placeholder="800 G" style={inputEstilo} />
              </Campo>
              <Campo label="Unidade (opcional)" dica="Ex.: CADA, KG, UN">
                <input value={cartaz.unidade} onChange={(e) => set('unidade', e.target.value)} placeholder="CADA" style={inputEstilo} />
              </Campo>
            </div>
            <Campo label="A partir de quantas unidades? (opcional)" dica='Aparece embaixo do peso, ex.: "A partir de 6un".'>
              <input value={cartaz.minUnidades} onChange={(e) => set('minUnidades', e.target.value)} placeholder="6" style={inputEstilo} />
            </Campo>
          </Card>

          <Card titulo="Tamanho das escritas" dica="Ajusta cada peça do cartaz na mão, além do que já encolhe sozinho.">
            <SliderAjuste label="Título" valor={cartaz.ajusteNome} onChange={(v) => set('ajusteNome', v)} />
            <SliderAjuste label="Subtítulo" valor={cartaz.ajusteSubtitulo} onChange={(v) => set('ajusteSubtitulo', v)} />
            <SliderAjuste label="Faixa (topo)" valor={cartaz.ajusteFaixa} onChange={(v) => set('ajusteFaixa', v)} />
            <SliderAjuste label="Peso / tamanho" valor={cartaz.ajustePeso} onChange={(v) => set('ajustePeso', v)} />
            <SliderAjuste label="Preço" valor={cartaz.ajustePreco} max={15} onChange={(v) => set('ajustePreco', v)} />
          </Card>

          <Card titulo="Preço">
            <div className="mn-2col">
              <Campo label="Preço (por)">
                <input value={cartaz.preco} onChange={(e) => set('preco', e.target.value)} placeholder="22,99" style={inputEstilo} />
              </Campo>
              <Campo label="Preço antigo (de)">
                <input
                  value={cartaz.precoDe}
                  onChange={(e) => set('precoDe', e.target.value)}
                  placeholder="27,80"
                  disabled={!cartaz.mostrarDePor}
                  style={{ ...inputEstilo, opacity: cartaz.mostrarDePor ? 1 : 0.5 }}
                />
              </Campo>
            </div>
            <Checkbox
              checked={cartaz.mostrarDePor}
              onChange={(v) => set('mostrarDePor', v)}
              label='Mostrar "DE / POR" (preço antigo riscado)'
            />
          </Card>

          <Card titulo="Preço avulso e caixa" dica="O bloco pequeno com avulso, caixa e valor por litro/kg.">
            <Checkbox
              checked={cartaz.mostrarPrecoAvulsoCaixa}
              onChange={(v) => {
                set('mostrarPrecoAvulsoCaixa', v)
                // Ao ligar o bloco, já calcula sozinho se o peso e o preço estiverem preenchidos e
                // os campos de por-kg/por-litro ainda estiverem vazios — sem sobrescrever nada que
                // já tenha sido digitado ou vindo de um layout salvo.
                if (v && !cartaz.precoQuilo.trim() && !cartaz.precoLitro.trim()) {
                  const resultado = calcularPrecoPorUnidade(cartaz.peso, cartaz.preco)
                  if (resultado) {
                    if (resultado.tipo === 'kg') set('precoQuilo', resultado.valor)
                    else set('precoLitro', resultado.valor)
                  }
                }
              }}
              label="Mostrar esse bloco no cartaz"
            />
            <Campo label="Preço avulso">
              <input
                value={cartaz.precoAvulso}
                onChange={(e) => set('precoAvulso', e.target.value)}
                placeholder="3,79"
                disabled={!cartaz.mostrarPrecoAvulsoCaixa}
                style={{ ...inputEstilo, opacity: cartaz.mostrarPrecoAvulsoCaixa ? 1 : 0.5 }}
              />
            </Campo>
            <div className="mn-2col">
              <Campo label="Unidades na caixa">
                <input
                  value={cartaz.caixaQtd}
                  onChange={(e) => set('caixaQtd', e.target.value)}
                  placeholder="12"
                  disabled={!cartaz.mostrarPrecoAvulsoCaixa}
                  style={{ ...inputEstilo, opacity: cartaz.mostrarPrecoAvulsoCaixa ? 1 : 0.5 }}
                />
              </Campo>
              <Campo label="Preço da caixa">
                <input
                  value={cartaz.caixaPreco}
                  onChange={(e) => set('caixaPreco', e.target.value)}
                  placeholder="40,68"
                  disabled={!cartaz.mostrarPrecoAvulsoCaixa}
                  style={{ ...inputEstilo, opacity: cartaz.mostrarPrecoAvulsoCaixa ? 1 : 0.5 }}
                />
              </Campo>
            </div>
            <div className="mn-2col">
              <Campo label="Valor por litro">
                <input
                  value={cartaz.precoLitro}
                  onChange={(e) => set('precoLitro', e.target.value)}
                  placeholder="9,68"
                  disabled={!cartaz.mostrarPrecoAvulsoCaixa}
                  style={{ ...inputEstilo, opacity: cartaz.mostrarPrecoAvulsoCaixa ? 1 : 0.5 }}
                />
              </Campo>
              <Campo label="Valor por kg">
                <input
                  value={cartaz.precoQuilo}
                  onChange={(e) => set('precoQuilo', e.target.value)}
                  placeholder="33,27"
                  disabled={!cartaz.mostrarPrecoAvulsoCaixa}
                  style={{ ...inputEstilo, opacity: cartaz.mostrarPrecoAvulsoCaixa ? 1 : 0.5 }}
                />
              </Campo>
            </div>
            <button
              type="button"
              onClick={recalcularPrecoPorUnidade}
              disabled={!cartaz.mostrarPrecoAvulsoCaixa}
              className="text-xs font-medium text-[#C1503F] hover:underline disabled:opacity-40"
              style={{ textAlign: 'left', background: 'none', border: 'none', padding: 0, cursor: 'pointer' }}
            >
              ↻ Calcular a partir do peso e do preço
            </button>
            <p style={{ fontSize: 11, color: '#9A928B', margin: 0 }}>
              Calcula sozinho a partir do peso (com G, KG, ML ou L — ex.: "150 G") e do preço já digitados. Preenche
              automático ao ligar o bloco acima; clique aqui pra recalcular sempre que mudar o peso ou o preço.
            </p>
          </Card>

          <Card titulo="Aparência">
            <Checkbox checked={cartaz.mostrarFaixa} onChange={(v) => set('mostrarFaixa', v)} label="Mostrar faixa no topo" />
            <Campo label="Texto da faixa">
              <input
                value={cartaz.textoFaixa}
                onChange={(e) => set('textoFaixa', e.target.value)}
                placeholder="OFERTA"
                disabled={!cartaz.mostrarFaixa}
                style={{ ...inputEstilo, opacity: cartaz.mostrarFaixa ? 1 : 0.5 }}
              />
            </Campo>
            <Campo label="Cor">
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {TEMAS.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    title={t.nome}
                    onClick={() => set('temaId', t.id)}
                    style={{
                      width: 44,
                      height: 44,
                      flexShrink: 0,
                      borderRadius: 9,
                      cursor: 'pointer',
                      background: t.faixaBg,
                      border: cartaz.temaId === t.id ? '3px solid #2A2622' : '1px solid #DED8D0',
                    }}
                  />
                ))}
              </div>
            </Campo>
            <Campo label="Fonte" dica="Escolha a que ficar igual à do Canva.">
              <select value={cartaz.fonte} onChange={(e) => set('fonte', e.target.value)} style={inputEstilo}>
                {FONTES.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.nome}
                  </option>
                ))}
              </select>
            </Campo>
            <Checkbox checked={cartaz.mostrarLogo} onChange={(v) => set('mostrarLogo', v)} label="Mostrar a logo no cartaz" />
            <Checkbox
              checked={!!cartaz.logoEsquerda}
              onChange={(v) => set('logoEsquerda', v)}
              label="Logo à esquerda (avulso/caixa descem pra mesma linha)"
            />
            <Checkbox
              checked={cartaz.mostrarBolinhaPreco}
              onChange={(v) => set('mostrarBolinhaPreco', v)}
              label="Fundo amarelo (bolinha) atrás do preço"
            />
          </Card>

          <Card titulo="Posição do preço" dica="Mova o preço para os lados, para cima ou para baixo.">
            <PosicaoPreco valor={cartaz} onMuda={(v) => setCartaz((c) => ({ ...c, ...v }))} />
          </Card>

          <Card titulo="Mascote" dica="Suba o PNG já sem fundo uma vez; ele fica guardado pra plaquinhas e tabloides.">
            <EscolherMascote valor={cartaz} onMuda={(v) => setCartaz((c) => ({ ...c, ...v }))} />
          </Card>

          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button type="button" onClick={() => setParaImprimir([cartaz])} style={botaoPrimario}>
              Imprimir este cartaz
            </button>
            <button type="button" onClick={adicionarNaFila} style={botaoSecundario}>
              + Adicionar à fila
            </button>
          </div>

          {fila.length > 0 && (
            <Card titulo={`Fila de impressão (${fila.length})`}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
                {fila.map((c) => (
                  <div
                    key={c.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      border: '1px solid #EDE7DF',
                      borderRadius: 8,
                      padding: '6px 8px',
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ fontSize: 12, fontWeight: 700, color: '#2A2622', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {c.produto.replace(/\n/g, ' ')}
                      </div>
                      <div style={{ fontSize: 11, color: '#7A716A' }}>
                        R$ {c.preco} {c.peso ? `· ${c.peso}` : ''}
                      </div>
                    </div>
                    <button type="button" className="mn-botao-mini" onClick={() => setCartaz({ ...c, id: 'atual' })} style={botaoMini}>
                      Editar
                    </button>
                    <button
                      type="button"
                      className="mn-botao-mini"
                      onClick={() => setFila((f) => f.filter((x) => x.id !== c.id))}
                      style={{ ...botaoMini, color: '#C0392B', borderColor: '#F0C9C4' }}
                    >
                      Remover
                    </button>
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 10, marginTop: 12, flexWrap: 'wrap' }}>
                <button type="button" onClick={() => setParaImprimir(fila)} style={botaoPrimario}>
                  Imprimir fila ({fila.length} folhas)
                </button>
                <button type="button" onClick={() => setFila([])} style={botaoSecundario}>
                  Limpar fila
                </button>
              </div>
            </Card>
          )}

          {/* Só o botão "Layouts" (o mesmo do cabeçalho): a lista de layouts e as pastas ficam dentro do
              menu, não mais na tela principal. */}
          <button
            type="button"
            onClick={() => setMenuLayoutsAberto(true)}
            style={{ ...botaoSecundario, whiteSpace: 'nowrap', alignSelf: 'flex-start' }}
          >
            📁 Layouts
          </button>
        </div>

        {/* ── Prévia: position:fixed de verdade (não sticky) — fica sempre no mesmo lugar da tela,
            não importa o quanto role a coluna de edição ao lado (ela é bem mais alta, principalmente
            com muitos layouts salvos). No celular vira uma coluna só e a prévia sobe pra cima da
            lista de campos, sem ficar fixa (tela estreita demais pra sobrepor). ── */}
        <div className="mn-preview-col">
          <p style={{ fontSize: 12, color: '#7A716A', marginBottom: 8 }}>
            Prévia — folha A4 (210 × 297 mm)
          </p>
          <div
            style={{
              width: A4_W * escala,
              height: A4_H * escala,
              overflow: 'hidden',
              borderRadius: 6,
              boxShadow: '0 8px 30px rgba(0,0,0,0.18)',
              background: '#fff',
            }}
          >
            <div style={{ transform: `scale(${escala})`, transformOrigin: 'top left' }}>
              <CartazA4 dados={cartaz} />
            </div>
          </div>
        </div>
      </main>

      {/* Menu "Layouts": Criar (salva o cartaz atual, já com pasta) e Modelos salvos (tudo
          organizado por pasta, mais uma seção "Sem pasta" igual à listinha da página principal). */}
      {menuLayoutsAberto && (
        <div
          role="dialog"
          aria-modal="true"
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(20,16,12,0.45)',
            display: 'flex',
            alignItems: 'flex-start',
            justifyContent: 'center',
            padding: '40px 16px',
            zIndex: 50,
            overflowY: 'auto',
          }}
          onClick={fecharMenuLayouts}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              background: '#F4F1EC',
              borderRadius: 22,
              width: '100%',
              maxWidth: 640,
              maxHeight: '85vh',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
              boxShadow: '0 20px 60px rgba(0,0,0,0.35)',
            }}
          >
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '16px 20px',
                borderBottom: '1px solid #E7E1D9',
                background: '#fff',
              }}
            >
              <h2 style={{ fontSize: 16, fontWeight: 800, color: '#C1503F', margin: 0 }}>Layouts</h2>
              <button
                type="button"
                onClick={fecharMenuLayouts}
                style={{ ...botaoMini, fontSize: 15, padding: '4px 10px' }}
              >
                ✕
              </button>
            </div>

            <div style={{ display: 'flex', gap: 8, padding: '12px 20px 0' }}>
              <button
                type="button"
                onClick={() => setAbaMenuLayouts('salvos')}
                style={{ ...(abaMenuLayouts === 'salvos' ? botaoPrimario : botaoSecundario), flex: 1 }}
              >
                Modelos salvos
              </button>
              <button
                type="button"
                onClick={() => setAbaMenuLayouts('criar')}
                style={{ ...(abaMenuLayouts === 'criar' ? botaoPrimario : botaoSecundario), flex: 1 }}
              >
                Criar
              </button>
            </div>

            <div style={{ padding: 20, overflowY: 'auto' }}>
              {abaMenuLayouts === 'criar' ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <p style={{ fontSize: 12, color: '#7A716A', margin: 0 }}>
                    Salva o cartaz que está aberto agora — já dentro de uma pasta, se quiser.
                  </p>
                  <Campo label="Nome do layout">
                    <input
                      value={nomeNovoLayout}
                      onChange={(e) => setNomeNovoLayout(e.target.value)}
                      placeholder="Ex.: Suco Del Valle 450ml"
                      style={inputEstilo}
                    />
                  </Campo>
                  <Campo label="Pasta (opcional)" dica="Selecione uma pasta já criada, ou crie uma nova abaixo.">
                    <select
                      value={pastaNovoLayout}
                      onChange={(e) => setPastaNovoLayout(e.target.value)}
                      style={inputEstilo}
                    >
                      <option value="">— Sem pasta —</option>
                      {pastas.map((p) => (
                        <option key={p} value={p}>
                          {p}
                        </option>
                      ))}
                    </select>
                  </Campo>

                  {/* Campo próprio pra criar pasta — não é preciso ter um layout pronto: cria a
                      pasta na hora e ela já fica selecionada logo acima. */}
                  {criarPastaAberto ? (
                    <div style={{ display: 'flex', gap: 6 }}>
                      <input
                        value={novaPastaNome}
                        onChange={(e) => setNovaPastaNome(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && criarPasta()}
                        placeholder="Nome da nova pasta — ex.: Bebidas"
                        autoFocus
                        style={{ ...inputEstilo, flex: 1 }}
                      />
                      <button
                        type="button"
                        onClick={criarPasta}
                        disabled={!novaPastaNome.trim() || criandoPasta}
                        style={{ ...botaoSecundario, whiteSpace: 'nowrap', opacity: novaPastaNome.trim() && !criandoPasta ? 1 : 0.5 }}
                      >
                        {criandoPasta ? 'Criando…' : 'Criar pasta'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCriarPastaAberto(false)
                          setNovaPastaNome('')
                        }}
                        style={botaoSecundario}
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setCriarPastaAberto(true)}
                      style={{ ...botaoSecundario, textAlign: 'left', width: 'fit-content' }}
                    >
                      + Criar nova pasta
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={salvarLayoutAtual}
                    disabled={!nomeNovoLayout.trim() || salvandoLayout}
                    style={{ ...botaoPrimario, opacity: nomeNovoLayout.trim() && !salvandoLayout ? 1 : 0.5 }}
                  >
                    {salvandoLayout ? 'Salvando…' : 'Salvar layout atual'}
                  </button>
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  {layouts.length > 0 && (
                    <input
                      value={buscaLayouts}
                      onChange={(e) => setBuscaLayouts(e.target.value)}
                      placeholder="Buscar por pasta ou por nome do layout…"
                      style={inputEstilo}
                    />
                  )}
                  {carregandoLayouts ? (
                    <p style={{ fontSize: 12, color: '#9A928B', margin: 0 }}>Carregando layouts…</p>
                  ) : layouts.length === 0 ? (
                    <p style={{ fontSize: 12, color: '#9A928B', margin: 0 }}>Nenhum layout salvo ainda.</p>
                  ) : buscaAtiva && pastasVisiveis.length === 0 && layoutsSemPastaVisiveis.length === 0 ? (
                    <p style={{ fontSize: 12, color: '#9A928B', margin: 0 }}>
                      Nada encontrado pra "{buscaLayouts.trim()}".
                    </p>
                  ) : (
                    <>
                      {pastasVisiveis.map((pasta) => {
                        const layoutsDaPasta = layoutsPorPasta(pasta)
                        const aberta = pastasAbertas.has(pasta)
                        const cadastrada = pastasCadastradas.some((p) => p.nome === pasta)
                        const emEdicao = editandoPasta === pasta
                        return (
                          <div key={pasta}>
                            {emEdicao ? (
                              <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                                <input
                                  value={renomearPastaValor}
                                  onChange={(e) => setRenomearPastaValor(e.target.value)}
                                  onKeyDown={(e) => e.key === 'Enter' && renomearPasta()}
                                  autoFocus
                                  style={{ ...inputEstilo, flex: 1, padding: '6px 8px', fontSize: 13 }}
                                />
                                <button
                                  type="button"
                                  className="mn-botao-mini"
                                  onClick={renomearPasta}
                                  disabled={!renomearPastaValor.trim() || renomeandoPasta}
                                  style={{ ...botaoMini, opacity: renomearPastaValor.trim() && !renomeandoPasta ? 1 : 0.5 }}
                                >
                                  {renomeandoPasta ? 'Salvando…' : 'OK'}
                                </button>
                                <button type="button" className="mn-botao-mini" onClick={() => setEditandoPasta(null)} style={botaoMini}>
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <div style={{ display: 'flex', alignItems: 'center', gap: 4, marginBottom: 8 }}>
                                <button
                                  type="button"
                                  onClick={() => togglePasta(pasta)}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 8,
                                    flex: 1,
                                    minWidth: 0,
                                    background: 'none',
                                    border: 'none',
                                    padding: 0,
                                    cursor: 'pointer',
                                    textAlign: 'left',
                                  }}
                                >
                                  <span style={{ fontSize: 10, color: '#C1503F', transform: aberta ? 'rotate(90deg)' : 'none', transition: 'transform 0.15s' }}>
                                    ▶
                                  </span>
                                  <span
                                    style={{
                                      fontSize: 12,
                                      fontWeight: 800,
                                      textTransform: 'uppercase',
                                      letterSpacing: 0.6,
                                      color: '#C1503F',
                                      overflow: 'hidden',
                                      textOverflow: 'ellipsis',
                                      whiteSpace: 'nowrap',
                                    }}
                                  >
                                    📁 {pasta}
                                  </span>
                                  <span style={{ fontSize: 11, color: '#9A928B', fontWeight: 600, flexShrink: 0 }}>
                                    ({layoutsDaPasta.length})
                                  </span>
                                </button>
                                {cadastrada && (
                                  <>
                                    <button
                                      type="button"
                                      className="mn-botao-mini"
                                      onClick={() => {
                                        setEditandoPasta(pasta)
                                        setRenomearPastaValor(pasta)
                                      }}
                                      title="Renomear pasta"
                                      style={{ ...botaoMini, flexShrink: 0, padding: '4px 7px' }}
                                    >
                                      ✏️
                                    </button>
                                    <button
                                      type="button"
                                      className="mn-botao-mini"
                                      onClick={() => excluirPasta(pasta)}
                                      disabled={excluindoPasta === pasta}
                                      title="Excluir pasta"
                                      style={{
                                        ...botaoMini,
                                        flexShrink: 0,
                                        padding: '4px 7px',
                                        color: '#C0392B',
                                        borderColor: '#F0C9C4',
                                        opacity: excluindoPasta === pasta ? 0.5 : 1,
                                      }}
                                    >
                                      🗑️
                                    </button>
                                  </>
                                )}
                              </div>
                            )}
                            {aberta && !emEdicao && (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 4 }}>
                                {layoutsDaPasta.map(renderLayoutRow)}
                              </div>
                            )}
                          </div>
                        )
                      })}
                      {layoutsSemPastaVisiveis.length > 0 && (
                        <div>
                          <h3
                            style={{
                              fontSize: 12,
                              fontWeight: 800,
                              textTransform: 'uppercase',
                              letterSpacing: 0.6,
                              color: '#9A928B',
                              margin: '0 0 8px',
                            }}
                          >
                            Sem pasta
                          </h3>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            {layoutsSemPastaVisiveis.map(renderLayoutRow)}
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Área de impressão — some da tela, aparece só no papel (uma folha por cartaz) */}
      <div className="area-impressao">
        {paraImprimir.map((c) => (
          <CartazA4 key={c.id || 'atual'} dados={c} />
        ))}
      </div>
    </div>
  )
}

// ── Estilos ─────────────────────────────────────────────────────────────────

// Fontes self-hosted (public/fonts/) — cortes gratuitos da TypeType (licença SIL OFL 1.1, ver
// public/fonts/LICENSE-masters.txt), sem depender de CDN externo.
export const estiloFontesLocais = `
@font-face { font-family: 'MastersBlack'; src: url('/fonts/masters-black.otf') format('opentype'); font-display: swap; }
@font-face { font-family: 'MastersBirds'; src: url('/fonts/masters-birds.otf') format('opentype'); font-display: swap; }
@font-face { font-family: 'MastersRoughThin'; src: url('/fonts/masters-rough-thin.otf') format('opentype'); font-display: swap; }
`

// Layout responsivo — o resto da página usa style inline (não Tailwind), então as poucas coisas
// que PRECISAM mudar por tamanho de tela (virar 1 coluna, tirar o "sticky", aumentar áreas de
// toque) ficam concentradas aqui, fora do inline, pra dar pra usar media query de verdade.
const estiloResponsivo = `
.mercadonunes .mn-header { padding: 14px 20px; }
.mercadonunes .mn-main { display: grid; grid-template-columns: minmax(300px, 400px) 1fr; gap: 20px; padding: 20px; }
/* position:fixed (não sticky) — a prévia trava num ponto fixo da TELA, não da coluna. Sticky some
   quando a coluna ao lado é mais curta que a tela e "acaba" antes da rolagem terminar (foi o que
   aconteceu com muitos layouts salvos, ou rolando o formulário: a placa sumia). Fixed nunca some. */
.mercadonunes .mn-preview-col {
  position: fixed;
  /* ~100px = altura do cabeçalho de vidro (.mn-header, com a margem de 12px) + 20px de respiro — sem isso a prévia fixa cobria o
     próprio cabeçalho (logo, título e botão "Layouts") por trás dela. */
  top: 120px;
  right: max(20px, calc((100vw - 1180px) / 2));
  z-index: 5;
}

@media (max-width: 900px) {
  .mercadonunes .mn-header { padding: 12px 14px; }
  .mercadonunes .mn-main { grid-template-columns: 1fr; gap: 14px; padding: 14px; }
  .mercadonunes .mn-preview-col { position: static; order: -1; right: auto; }
  .mercadonunes .mn-preview-col > div:first-child,
  .mercadonunes .mn-preview-col > div:last-child { margin-left: auto; margin-right: auto; }
}

@media (max-width: 420px) {
  .mercadonunes .mn-2col { grid-template-columns: 1fr; }
}

/* Áreas de toque maiores no celular: caixa de seleção, controle deslizante e botõezinhos de
   lista (Editar/Excluir/Aplicar) ficam pequenos demais pra tocar com o dedo no tamanho padrão. */
@media (max-width: 900px) {
  .mercadonunes input[type='checkbox'] { width: 20px; height: 20px; }
  .mercadonunes input[type='range'] { height: 28px; }
  .mercadonunes .mn-botao-mini { padding: 8px 12px !important; font-size: 13px !important; }
}

.mercadonunes input[type='checkbox'] { accent-color: #C1503F; }
`

const estiloImpressao = `
/* Fora da tela mas com layout (não display:none): o preço se auto-ajusta medindo o espaço, e isso
   precisa já estar calculado quando o navegador abre a impressão. */
.mercadonunes .area-impressao { position: fixed; left: -10000px; top: 0; visibility: hidden; pointer-events: none; }
.mercadonunes * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
@media print {
  @page { size: A4 portrait; margin: 0; }
  body > *:not(#root) { display: none !important; }
  .mercadonunes .tela { display: none !important; }
  .mercadonunes .area-impressao { position: static !important; visibility: visible !important; display: block !important; }
  .mercadonunes .cartaz-a4 { page-break-after: always; break-after: page; }
  .mercadonunes .cartaz-a4:last-child { page-break-after: auto; break-after: auto; }
}
`

export const inputEstilo: React.CSSProperties = {
  width: '100%',
  boxSizing: 'border-box',
  border: '1px solid #DED8D0',
  borderRadius: 8,
  padding: '10px',
  // 16px (não 14) porque o Safari do iPhone dá zoom automático ao focar um campo com fonte menor
  // que essa — isso deixava o teclado abrindo com a tela toda "pulando" pra dentro.
  fontSize: 16,
  color: '#2A2622',
  background: '#fff',
  outline: 'none',
  fontFamily: 'inherit',
}

export const botaoPrimario: React.CSSProperties = {
  boxShadow: '0 10px 24px -12px rgba(193, 80, 63, 0.6)',
  background: '#C1503F',
  color: '#fff',
  border: 'none',
  borderRadius: 999,
  padding: '12px 20px',
  fontSize: 14,
  fontWeight: 700,
  cursor: 'pointer',
}

export const botaoSecundario: React.CSSProperties = {
  background: '#fff',
  color: '#2A2622',
  border: '1px solid #DED8D0',
  borderRadius: 999,
  padding: '12px 20px',
  fontSize: 14,
  fontWeight: 600,
  cursor: 'pointer',
}

export const botaoMini: React.CSSProperties = {
  background: '#fff',
  color: '#5B534D',
  border: '1px solid #DED8D0',
  borderRadius: 999,
  padding: '4px 10px',
  fontSize: 11,
  cursor: 'pointer',
}

function Card({ titulo, dica, children }: { titulo: string; dica?: string; children: React.ReactNode }) {
  return (
    <section className="nunes-card" style={{ padding: 16 }}>
      <h2 style={{ fontSize: 12, fontWeight: 800, textTransform: 'uppercase', letterSpacing: 0.6, color: '#C1503F', margin: '0 0 4px' }}>
        {titulo}
      </h2>
      {dica && <p style={{ fontSize: 11, color: '#9A928B', margin: '0 0 10px' }}>{dica}</p>}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: dica ? 0 : 10 }}>{children}</div>
    </section>
  )
}

function SliderAjuste({ label, valor, onChange, min = -6, max = 6 }: { label: string; valor: number; onChange: (v: number) => void; min?: number; max?: number }) {
  return (
    <label style={{ display: 'block' }}>
      <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#5B534D', marginBottom: 4 }}>{label}</span>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <input
          type="range"
          min={min}
          max={max}
          step={1}
          value={valor}
          onChange={(e) => onChange(Number(e.target.value))}
          style={{ flex: 1 }}
        />
        <span style={{ fontSize: 12, color: '#7A716A', width: 32, textAlign: 'right' }}>
          {valor > 0 ? `+${valor}` : valor}
        </span>
      </div>
    </label>
  )
}

function Campo({ label, dica, children }: { label: string; dica?: string; children: React.ReactNode }) {
  return (
    <label style={{ display: 'block' }}>
      <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: '#5B534D', marginBottom: 4 }}>{label}</span>
      {dica && <span style={{ display: 'block', fontSize: 11, color: '#9A928B', marginBottom: 4 }}>{dica}</span>}
      {children}
    </label>
  )
}

function Checkbox({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: '#2A2622', cursor: 'pointer', padding: '3px 0' }}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ flexShrink: 0 }} />
      {label}
    </label>
  )
}
