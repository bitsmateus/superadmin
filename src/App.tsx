import * as React from 'react'
import { Routes, Route, Navigate } from 'react-router-dom'
import { Layout } from './components/layout/Layout'
import { PageFallback } from './components/layout/PageFallback'
import { ProtectedRoute } from './routes/ProtectedRoute'
import { LoginPage } from './pages/LoginPage'

// Lazy-load das rotas internas pra reduzir o bundle inicial. Briefing
// público também fica em chunk próprio (visitante anônimo não baixa o CRM).
const DashboardPage = React.lazy(() =>
  import('./pages/DashboardPage').then((m) => ({ default: m.DashboardPage })),
)
const InicioPage = React.lazy(() =>
  import('./pages/InicioPage').then((m) => ({ default: m.InicioPage })),
)
const TenantsPage = React.lazy(() =>
  import('./pages/TenantsPage').then((m) => ({ default: m.TenantsPage })),
)
const TenantDetailPage = React.lazy(() =>
  import('./pages/TenantDetailPage').then((m) => ({ default: m.TenantDetailPage })),
)
const UsersPage = React.lazy(() =>
  import('./pages/UsersPage').then((m) => ({ default: m.UsersPage })),
)
const SettingsPage = React.lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage })),
)
const ClientsPage = React.lazy(() =>
  import('./pages/ClientsPage').then((m) => ({ default: m.ClientsPage })),
)
const PipelinePage = React.lazy(() =>
  import('./pages/PipelinePage').then((m) => ({ default: m.PipelinePage })),
)
const ArchivedClientsPage = React.lazy(() =>
  import('./pages/ArchivedClientsPage').then((m) => ({ default: m.ArchivedClientsPage })),
)
const MonitorAtendimentoPage = React.lazy(() =>
  import('./pages/MonitorAtendimentoPage').then((m) => ({ default: m.MonitorAtendimentoPage })),
)
const CanaisPage = React.lazy(() =>
  import('./pages/CanaisPage').then((m) => ({ default: m.CanaisPage })),
)
const ComercialPage = React.lazy(() =>
  import('./pages/ComercialPage').then((m) => ({ default: m.ComercialPage })),
)
// Cópias do menu Suporte ("Duplicar"): abrem a tela do item de origem com a visão salva delas.
const SupportViewPage = React.lazy(() =>
  import('./pages/SupportViewPage').then((m) => ({ default: m.SupportViewPage })),
)
const ComercialDashboardPage = React.lazy(() =>
  import('./pages/ComercialDashboardPage').then((m) => ({ default: m.ComercialDashboardPage })),
)
const PainelMensalPage = React.lazy(() =>
  import('./pages/PainelMensalPage').then((m) => ({ default: m.PainelMensalPage })),
)
const FinancePage = React.lazy(() =>
  import('./pages/FinancePage').then((m) => ({ default: m.FinancePage })),
)
const FinanceiroVendasPage = React.lazy(() =>
  import('./pages/FinanceiroVendasPage').then((m) => ({ default: m.FinanceiroVendasPage })),
)
const FinanceiroContratoPage = React.lazy(() =>
  import('./pages/FinanceiroContratoPage').then((m) => ({ default: m.FinanceiroContratoPage })),
)
const FinanceiroPontosPage = React.lazy(() =>
  import('./pages/FinanceiroPontosPage').then((m) => ({ default: m.FinanceiroPontosPage })),
)
const ClientesNxDigitalPage = React.lazy(() =>
  import('./pages/ClientesNxDigitalPage').then((m) => ({ default: m.ClientesNxDigitalPage })),
)
const SocialMediaPage = React.lazy(() =>
  import('./pages/SocialMediaPage').then((m) => ({ default: m.SocialMediaPage })),
)
const SocialMediaClientePage = React.lazy(() =>
  import('./pages/SocialMediaClientePage').then((m) => ({ default: m.SocialMediaClientePage })),
)
const TrafegoNxPage = React.lazy(() =>
  import('./pages/TrafegoNxPage').then((m) => ({ default: m.TrafegoNxPage })),
)
const DemandasNxPage = React.lazy(() =>
  import('./pages/DemandasNxPage').then((m) => ({ default: m.DemandasNxPage })),
)
const DemandasSocialPage = React.lazy(() =>
  import('./pages/DemandasSocialPage').then((m) => ({ default: m.DemandasSocialPage })),
)
const ClienteNxDetalhePage = React.lazy(() =>
  import('./pages/ClienteNxDetalhePage').then((m) => ({ default: m.ClienteNxDetalhePage })),
)
const DemoStudioPage = React.lazy(() =>
  import('./pages/DemoStudioPage').then((m) => ({ default: m.DemoStudioPage })),
)
const DemoExemplosPage = React.lazy(() =>
  import('./pages/DemoExemplosPage').then((m) => ({ default: m.DemoExemplosPage })),
)
const DemoListPage = React.lazy(() =>
  import('./pages/DemoListPage').then((m) => ({ default: m.DemoListPage })),
)
const DemoEditorPage = React.lazy(() =>
  import('./pages/DemoEditorPage').then((m) => ({ default: m.DemoEditorPage })),
)
const DemoOverviewPage = React.lazy(() =>
  import('./pages/DemoAnalyticsPages').then((m) => ({ default: m.DemoOverviewPage })),
)
const DemoAnalyticsPage = React.lazy(() =>
  import('./pages/DemoAnalyticsPages').then((m) => ({ default: m.DemoAnalyticsPage })),
)
const DemoSessionPage = React.lazy(() =>
  import('./pages/DemoAnalyticsPages').then((m) => ({ default: m.DemoSessionPage })),
)
const DemoPreviewPage = React.lazy(() =>
  import('./pages/DemoPreviewPage').then((m) => ({ default: m.DemoPreviewPage })),
)
// Player do Demo Studio: chunk próprio e leve (o lead que abre o link não baixa o painel).
const DemoPublicPage = React.lazy(() =>
  import('./pages/DemoPublicPage').then((m) => ({ default: m.DemoPublicPage })),
)
const DemoLinkPage = React.lazy(() =>
  import('./pages/DemoPublicPage').then((m) => ({ default: m.DemoLinkPage })),
)
const DemoLeadsPage = React.lazy(() =>
  import('./pages/DemoCrmPages').then((m) => ({ default: m.DemoLeadsPage })),
)
const DemoLeadPage = React.lazy(() =>
  import('./pages/DemoCrmPages').then((m) => ({ default: m.DemoLeadPage })),
)
const DemoLinksPage = React.lazy(() =>
  import('./pages/DemoCrmPages').then((m) => ({ default: m.DemoLinksPage })),
)
const DemoSettingsPage = React.lazy(() =>
  import('./pages/DemoCrmPages').then((m) => ({ default: m.DemoSettingsPage })),
)
const DemoPreviewFramePage = React.lazy(() =>
  import('./pages/DemoPublicPage').then((m) => ({ default: m.DemoPreviewFramePage })),
)
const TrafegoPage = React.lazy(() =>
  import('./pages/TrafegoPage').then((m) => ({ default: m.TrafegoPage })),
)
const TicketsPage = React.lazy(() =>
  import('./pages/TicketsPage').then((m) => ({ default: m.TicketsPage })),
)
const TemplatesPage = React.lazy(() =>
  import('./pages/TemplatesPage').then((m) => ({ default: m.TemplatesPage })),
)
const KnowledgeBasePage = React.lazy(() =>
  import('./pages/KnowledgeBasePage').then((m) => ({ default: m.KnowledgeBasePage })),
)
const NpsPage = React.lazy(() =>
  import('./pages/NpsPage').then((m) => ({ default: m.NpsPage })),
)
const FollowUpsPage = React.lazy(() =>
  import('./pages/FollowUpsPage').then((m) => ({ default: m.FollowUpsPage })),
)
const CommandCenterPage = React.lazy(() =>
  import('./pages/CommandCenterPage').then((m) => ({ default: m.CommandCenterPage })),
)
const TeamPerformancePage = React.lazy(() =>
  import('./pages/TeamPerformancePage').then((m) => ({ default: m.TeamPerformancePage })),
)
const ChurnRiskPage = React.lazy(() =>
  import('./pages/ChurnRiskPage').then((m) => ({ default: m.ChurnRiskPage })),
)
const AgendaPage = React.lazy(() =>
  import('./pages/AgendaPage').then((m) => ({ default: m.AgendaPage })),
)
const RelatoriosPage = React.lazy(() =>
  import('./pages/RelatoriosPage').then((m) => ({ default: m.RelatoriosPage })),
)
const EntregasSuportePage = React.lazy(() =>
  import('./pages/EntregasSuportePage').then((m) => ({ default: m.EntregasSuportePage })),
)
const SupportWorkspacePage = React.lazy(() =>
  import('./pages/SupportWorkspacePage').then((m) => ({ default: m.SupportWorkspacePage })),
)
const ComunicadosPage = React.lazy(() =>
  import('./pages/ComunicadosPage').then((m) => ({ default: m.ComunicadosPage })),
)
const NovidadesPublicPage = React.lazy(() =>
  import('./pages/NovidadesPublicPage').then((m) => ({ default: m.NovidadesPublicPage })),
)
const AuditLogPage = React.lazy(() =>
  import('./pages/AuditLogPage').then((m) => ({ default: m.AuditLogPage })),
)
// Conferência do CRM TUBARAO (só leitura, só admin) — pedido de 13/11.
const ConsolidacaoCrmPage = React.lazy(() =>
  import('./pages/ConsolidacaoCrmPage').then((m) => ({ default: m.ConsolidacaoCrmPage })),
)
const TubaraoDiagnosticoPage = React.lazy(() =>
  import('./pages/TubaraoDiagnosticoPage').then((m) => ({ default: m.TubaraoDiagnosticoPage })),
)
const NpsPublicPage = React.lazy(() =>
  import('./pages/NpsPublicPage').then((m) => ({ default: m.NpsPublicPage })),
)
const BriefingPublicPage = React.lazy(() =>
  import('./pages/BriefingPublicPage').then((m) => ({
    default: m.BriefingPublicPage,
  })),
)
const PendenciasPublicPage = React.lazy(() =>
  import('./pages/PendenciasPublicPage').then((m) => ({
    default: m.PendenciasPublicPage,
  })),
)
const RelatorioPublicoPage = React.lazy(() =>
  import('./pages/RelatorioPublicoPage').then((m) => ({ default: m.RelatorioPublicoPage })),
)
const PortalClientePage = React.lazy(() =>
  import('./pages/PortalClientePage').then((m) => ({ default: m.PortalClientePage })),
)
const PlaquinhasPage = React.lazy(() => import('./pages/PlaquinhasPage').then((m) => ({ default: m.PlaquinhasPage })))
const BriefingNxPublicPage = React.lazy(() =>
  import('./pages/BriefingNxPublicPage').then((m) => ({ default: m.BriefingNxPublicPage })),
)
const FichaPublicPage = React.lazy(() =>
  import('./pages/FichaPublicPage').then((m) => ({ default: m.FichaPublicPage })),
)
const SupportPublicPage = React.lazy(() =>
  import('./pages/SupportPublicPage').then((m) => ({
    default: m.SupportPublicPage,
  })),
)
const TemplateRequestPublicPage = React.lazy(() =>
  import('./pages/TemplateRequestPublicPage').then((m) => ({
    default: m.TemplateRequestPublicPage,
  })),
)
const LaundryPortalPage = React.lazy(() =>
  import('./pages/LaundryPortalPage').then((m) => ({
    default: m.LaundryPortalPage,
  })),
)
// Gerador de cartazes do Mercado Nunes — página pública própria, fora do CRM/tenant.
const MercadoNunesPage = React.lazy(() =>
  import('./pages/MercadoNunesPage').then((m) => ({
    default: m.MercadoNunesPage,
  })),
)
// Rateio do boi — mesma família do gerador de cartazes, mas com login próprio (mostra custo/margem).
const AcouguePage = React.lazy(() =>
  import('./pages/AcouguePage').then((m) => ({
    default: m.AcouguePage,
  })),
)
// Tabloide automático do Mercado Nunes — mesmo login do açougue.
const TabloidePage = React.lazy(() =>
  import('./pages/TabloidePage').then((m) => ({
    default: m.TabloidePage,
  })),
)

// Enge Services — avisos de garantia por e-mail, com login próprio (como o açougue).
const EngeEnvioPage = React.lazy(() =>
  import('./pages/EngeEnvioPage').then((m) => ({
    default: m.EngeEnvioPage,
  })),
)
const EngeCientePage = React.lazy(() =>
  import('./pages/EngeCientePage').then((m) => ({
    default: m.EngeCientePage,
  })),
)

export default function App() {
  return (
    <React.Suspense fallback={<PageFallback />}>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/briefing/:token" element={<BriefingPublicPage />} />
        <Route path="/briefing-nx/:token" element={<BriefingNxPublicPage />} />
        <Route path="/template/:token" element={<TemplateRequestPublicPage />} />
        <Route path="/laundry/:token" element={<LaundryPortalPage />} />
        <Route path="/mercadonunes" element={<MercadoNunesPage />} />
        <Route path="/mercadonunes/acougue" element={<AcouguePage />} />
        <Route path="/mercadonunes/plaquinhas" element={<PlaquinhasPage />} />
        {/* :aba = montar (sem nada) | catalogo | historico | templates — mesma tela, a aba fica na URL. */}
        <Route path="/mercadonunes/tabloide/:aba?" element={<TabloidePage />} />
        <Route path="/engeenvio" element={<EngeEnvioPage />} />
        <Route path="/engeenvio/ciente/:token" element={<EngeCientePage />} />
        <Route path="/pendencias/:token" element={<PendenciasPublicPage />} />
        <Route path="/ficha" element={<FichaPublicPage />} />
        {/* /dashboard/<nome> é o endereço que se compartilha; /relatorio e /r continuam valendo
            pros links que já foram enviados. */}
        <Route path="/dashboard/:token" element={<RelatorioPublicoPage />} />
        <Route path="/relatorio/:token" element={<RelatorioPublicoPage />} />
        <Route path="/r/:token" element={<RelatorioPublicoPage />} />
        <Route path="/suporte" element={<SupportPublicPage />} />
        <Route path="/nps/:token" element={<NpsPublicPage />} />
        {/* As novidades moram no site de ajuda — este caminho só redireciona pra lá. */}
        <Route path="/novidades" element={<NovidadesPublicPage />} />
        {/* Portal do cliente de tráfego (módulo Clientes NX Digital) — só relatórios publicados. */}
        <Route path="/cliente/:token" element={<PortalClientePage />} />
        {/* Demo Studio — player público (sem login) e o iframe da pré-visualização do rascunho (com login). */}
        <Route path="/d/:slug" element={<DemoPublicPage />} />
        <Route path="/e/:slug" element={<DemoPublicPage embed />} />
        <Route path="/l/:code" element={<DemoLinkPage />} />
        <Route path="/demo-studio/preview/:id" element={<ProtectedRoute><DemoPreviewFramePage /></ProtectedRoute>} />

        <Route
          element={
            <ProtectedRoute>
              <Layout />
            </ProtectedRoute>
          }
        >
          {/* Tela inicial de todo mundo (atalhos, recentes, demandas da pessoa). O Dashboard do Suporte tem rota própria. */}
          <Route index element={<InicioPage />} />
          <Route path="/dashboard-suporte" element={<DashboardPage />} />
          <Route path="/pipeline" element={<PipelinePage />} />
          <Route path="/pipeline/crm/:pageId" element={<ComercialPage />} />
          <Route path="/canais" element={<CanaisPage />} />
          <Route path="/atendimento" element={<MonitorAtendimentoPage />} />
          <Route path="/comunicados" element={<ComunicadosPage />} />
          <Route path="/comercial" element={<Navigate to="/comercial/novos_leads" replace />} />
          <Route path="/comercial-dashboard" element={<ComercialDashboardPage />} />
          <Route path="/comercial-dashboard-mensal" element={<PainelMensalPage />} />
          {/* Compat com os links antigos (hifenizados) das 3 abas de sempre. */}
          <Route path="/comercial/novos-leads" element={<Navigate to="/comercial/novos_leads" replace />} />
          <Route path="/comercial/crm-nx-luis" element={<Navigate to="/comercial/crm_luis" replace />} />
          <Route path="/comercial/crm-nx-arthur" element={<Navigate to="/comercial/crm_arthur" replace />} />
          {/* Vendas e Contrato saíram de "Comercial" e viraram subpáginas de "Gestão" (antes "Financeiro": os endereços antigos redirecionam). */}
          <Route path="/comercial/vendas" element={<Navigate to="/gestao/vendas" replace />} />
          <Route path="/comercial/contrato" element={<Navigate to="/gestao/contrato" replace />} />
          <Route path="/comercial/:pageId" element={<ComercialPage />} />
          {/* Demandas: mesma tela/estrutura do Comercial (lead_pages/lead_boards), outro menu —
              cada aba é um "pipe" por cliente (ver lead_pages.section em ComercialPage.tsx). */}
          <Route path="/demandas" element={<ComercialPage />} />
          <Route path="/demandas/:pageId" element={<ComercialPage />} />
          <Route path="/gestao/vendas" element={<FinanceiroVendasPage />} />
          <Route path="/gestao/contrato" element={<FinanceiroContratoPage />} />
          <Route path="/gestao/pontos" element={<FinanceiroPontosPage />} />
          {/* Endereços antigos (/financeiro...) seguem funcionando: redirecionam pra /gestao. */}
          <Route path="/financeiro/vendas" element={<Navigate to="/gestao/vendas" replace />} />
          <Route path="/financeiro/contrato" element={<Navigate to="/gestao/contrato" replace />} />
          <Route path="/financeiro/pontos" element={<Navigate to="/gestao/pontos" replace />} />
          {/* Gestão Interna virou parte de Vendas — mesma tela, mesmo período, só num lugar. */}
          <Route path="/financeiro/gestao-interna" element={<Navigate to="/gestao/vendas" replace />} />
          <Route path="/gestao/gestao-interna" element={<Navigate to="/gestao/vendas" replace />} />
          {/* Clientes NX Digital — módulo de gestão dos clientes de tráfego (tabelas gc_*). */}
          {/* A raiz só redireciona: assim a trava por aba (ProtectedRoute) vale pra ela também. */}
          <Route path="/clientesnxdigital" element={<Navigate to="/clientesnxdigital/clientes" replace />} />
          <Route path="/clientesnxdigital/clientes" element={<ClientesNxDigitalPage />} />
          <Route path="/clientesnxdigital/clientes/:id" element={<ClienteNxDetalhePage />} />
          <Route path="/clientesnxdigital/demandas" element={<DemandasNxPage />} />
          <Route path="/clientesnxdigital/demandassocial" element={<DemandasSocialPage />} />
          <Route path="/clientesnxdigital/socialmedia" element={<SocialMediaPage />} />
          <Route path="/clientesnxdigital/socialmedia/:id" element={<SocialMediaClientePage />} />
          <Route path="/clientesnxdigital/trafego" element={<TrafegoNxPage />} />
          {/* A tela Estratégias saiu: quem tem o link antigo volta pra lista. */}
          <Route path="/clientesnxdigital/estrategias" element={<Navigate to="/clientesnxdigital/clientes" replace />} />
          {/* Demo Studio — demos interativas por link (tabelas ds_*, docs/demo-studio/). */}
          <Route path="/demo-studio" element={<DemoOverviewPage />} />
          <Route path="/demo-studio/demos/:id/analytics" element={<DemoAnalyticsPage />} />
          <Route path="/demo-studio/sessoes/:id" element={<DemoSessionPage />} />
          <Route path="/demo-studio/demos" element={<DemoListPage />} />
          <Route path="/demo-studio/demos/:id" element={<DemoEditorPage />} />
          <Route path="/demo-studio/demos/:id/preview" element={<DemoPreviewPage />} />
          <Route path="/demo-studio/exemplos" element={<DemoExemplosPage />} />
          <Route path="/demo-studio/leads" element={<DemoLeadsPage />} />
          <Route path="/demo-studio/leads/:id" element={<DemoLeadPage />} />
          <Route path="/demo-studio/links" element={<DemoLinksPage />} />
          <Route path="/demo-studio/demos/:id/links" element={<DemoLinksPage />} />
          <Route path="/demo-studio/configuracoes" element={<DemoSettingsPage />} />
          <Route path="/tarefas" element={<SupportWorkspacePage />} />
          {/* Uma cópia do menu Suporte tem rota só dela — ver SupportViewPage. */}
          <Route path="/visao/:pageId" element={<SupportViewPage />} />
          <Route path="/clients" element={<ClientsPage />} />
          <Route path="/arquivados" element={<ArchivedClientsPage />} />
          <Route path="/tenants" element={<TenantsPage />} />
          <Route path="/tenants/:serverId/:id" element={<TenantDetailPage />} />
          <Route path="/gestao" element={<FinancePage />} />
          <Route path="/financeiro" element={<Navigate to="/gestao" replace />} />
          <Route path="/trafego" element={<TrafegoPage />} />
          <Route path="/tickets" element={<TicketsPage />} />
          <Route path="/tickets/:id" element={<TicketsPage />} />
          <Route path="/templates" element={<TemplatesPage />} />
          <Route path="/kb" element={<KnowledgeBasePage />} />
          <Route path="/nps" element={<NpsPage />} />
          <Route path="/followups" element={<FollowUpsPage />} />
          <Route path="/entregas-suporte" element={<EntregasSuportePage />} />
          <Route path="/comando" element={<CommandCenterPage />} />
          <Route path="/equipe" element={<TeamPerformancePage />} />
          <Route path="/risco-churn" element={<ChurnRiskPage />} />
          <Route path="/agenda" element={<AgendaPage />} />
          <Route path="/relatorios" element={<RelatoriosPage />} />
          <Route path="/auditoria" element={<AuditLogPage />} />
          <Route path="/admin/tubarao" element={<TubaraoDiagnosticoPage />} />
          <Route path="/admin/consolidar-crm" element={<ConsolidacaoCrmPage />} />
          <Route path="/users" element={<UsersPage />} />
          <Route path="/settings" element={<SettingsPage />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </React.Suspense>
  )
}
