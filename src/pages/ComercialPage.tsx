import * as React from 'react'
import { Navigate, useLocation, useParams } from 'react-router-dom'
import { Loader2 } from 'lucide-react'
import { LeadBoardsView } from '@/components/comercial/LeadBoardsView'
import { VendasView } from '@/components/comercial/VendasView'
import { ContratoView } from '@/components/comercial/ContratoView'
import { NotasView } from '@/components/comercial/NotasView'
import { AbasJuntasView } from '@/components/comercial/AbasJuntasView'
import { ABAS_JUNTAS, abaDeFora } from '@/lib/abasJuntas'
import { useLeadPages, useLeadPagesBooted } from '@/hooks/useLeadPages'
import { useLeadBoards } from '@/hooks/useLeadBoards'
import { PipelineSectionTabs } from '@/components/support/PipelineSectionTabs'
import { abaDoSlug, slugDaAba } from '@/lib/enderecoDaAba'

/** Abas que viraram o CRM unificado (ver server/src/lib/regrasDaConsolidacao.ts, ABAS_SUBSTITUIDAS). */
const ABA_UNIFICADA = 'crm-arthur'
const ABAS_SUBSTITUIDAS = new Set(['crm-luis-2', 'crm-luis-closer'])

/** Tela do Comercial E de Demandas pra uma aba dinâmica (Novos Leads, CRM NX Luis, CRM NX
 * Arthur, ou qualquer outra que um admin tenha criado/duplicado — ver lead_pages.section). Uma
 * rota só por menu (/comercial/:pageId e /demandas/:pageId) — não são páginas fixas no código. */
export function ComercialPage() {
  // O pedaço da URL pode ser o apelido da aba (/comercial/crm-luis = aba crm-arthur, ver lib/enderecoDaAba.ts).
  const { pageId: slug } = useParams<{ pageId: string }>()
  const location = useLocation()
  // /pipeline/crm/:id = aba de Demandas que mora no Pipeline do Suporte (lead_pages.no_pipeline).
  const noPipeline = location.pathname.startsWith('/pipeline/crm')
  const basePath = noPipeline ? '/pipeline/crm' : location.pathname.startsWith('/demandas') ? '/demandas' : '/comercial'
  const section = basePath === '/comercial' ? 'comercial' : 'demandas'
  const booted = useLeadPagesBooted()
  const pages = useLeadPages()
  const boards = useLeadBoards()
  const idsAtivos = pages.map((p) => p.id)
  const pageId = abaDoSlug(slug ?? '', idsAtivos)
  // A aba que contém o quadro de vendas não é um CRM: ela é o fechado do período (nome, MRR,
  // implementação e totais), então renderiza outra tela. Casa pelo quadro marcado, não pelo nome
  // da aba — assim renomear "Vendas" não quebra nada.
  const isVendasPage = boards.some((b) => b.page === pageId && b.isVendas)
  // Mesma ideia da aba de Vendas: aba com um quadro marcado como is_contrato vira a tela de
  // geração de contrato (formulário por CNPJ + texto editável), não o quadro genérico.
  const isContratoPage = boards.some((b) => b.page === pageId && b.isContrato)
  // Aba marcada is_notas (flag da própria lead_page, não de um quadro — pensada pra abas sem
  // nenhum quadro) vira um bloco de notas simples em vez do quadro genérico.
  const isNotasPage = pages.some((p) => p.id === pageId && p.isNotas)

  if (!booted) {
    return (
      <div className="grid min-h-dvh place-items-center text-sm text-foreground/50">
        <span className="inline-flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          Carregando…
        </span>
      </div>
    )
  }

  const aba = pages.find((p) => p.id === pageId)
  // Aba que mora no Pipeline abre lá (link antigo de /demandas); e /pipeline/crm só abre as que moram lá.
  if (aba && !noPipeline && aba.noPipeline) return <Navigate to={`/pipeline/crm/${aba.id}`} replace />
  if (aba && noPipeline && !aba.noPipeline) return <Navigate to={`/demandas/${aba.id}`} replace />
  if (!aba && noPipeline) return <Navigate to="/pipeline" replace />
  const exists = !!aba
  // CRM LUIS e CRM LUIS CLOSER foram pro CRM LUIS ATUALIZADO (consolidação): arquivadas, o endereço antigo (e o
  // ?lead= dos links antigos) abre lá. Desarquivadas, abrem normal.
  if (!exists && section === 'comercial' && ABAS_SUBSTITUIDAS.has(pageId as string)) {
    return <Navigate to={`/comercial/${slugDaAba(ABA_UNIFICADA, idsAtivos)}${location.search}`} replace />
  }
  if (!exists) {
    // Aba não existe (ou foi arquivada) — manda pra primeira disponível do MESMO menu (Comercial
    // e Demandas compartilham essa tela, mas não as abas uma da outra).
    const fallback = pages.find((p) => p.section === section)
    return <Navigate to={fallback ? `${basePath}/${fallback.id}` : '/'} replace />
  }

  // Endereço antigo da aba que ganhou apelido (/comercial/crm-arthur): vai pro novo, com o ?lead= junto.
  if (section === 'comercial' && slug !== slugDaAba(pageId, idsAtivos)) {
    return <Navigate to={`${basePath}/${slugDaAba(pageId, idsAtivos)}${location.search}`} replace />
  }

  // Aba que vive dentro de outra (CRM IA LUIZA dentro do CRM ARTHUR): o endereço antigo abre a aba lá dentro.
  // Quem não enxerga a de fora continua abrindo esta sozinha.
  const fora = abaDeFora(pageId as string)
  if (fora && pages.some((p) => p.id === fora)) {
    return <Navigate to={`${basePath}/${slugDaAba(fora, idsAtivos)}?quadro=${pageId}`} replace />
  }

  if (isVendasPage) return <VendasView pageId={pageId as string} />
  if (isContratoPage) return <ContratoView pageId={pageId as string} />
  if (isNotasPage) return <NotasView pageId={pageId as string} />

  if (ABAS_JUNTAS[pageId as string]) return <AbasJuntasView pageId={pageId as string} />

  if (noPipeline) {
    return (
      <>
        <PipelineSectionTabs />
        <LeadBoardsView page={pageId as string} />
      </>
    )
  }
  return <LeadBoardsView page={pageId as string} />
}
