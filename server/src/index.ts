import { recarregarQuadrosDoFinanceiro } from './lib/financeiro.js';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import jwt from '@fastify/jwt';
import { startRealtimeListener, onDbChange, runMigrations, queryOne, pool } from './db.js';
import { isOriginAllowed } from './lib/corsOrigin.js';
import { broadcast } from './sse.js';
import { authRoutes } from './routes/auth.js';
import { clientRoutes } from './routes/clients.js';
import { clientCancellationRoutes } from './routes/clientCancellations.js';
import { gestaoClientesRoutes, gestaoClientesPublicRoutes } from './routes/gestaoClientes.js';
import { gcBriefingPublicoRoutes } from './routes/gcBriefingPublico.js';
import { asaasRoutes } from './routes/asaas.js';
import { relatorioComercialRoutes } from './routes/relatorioComercial.js';
import { trafegoRoutes } from './routes/trafego.js';
import { gcTrafegoRoutes } from './routes/gcTrafego.js';
import { gcIaRoutes } from './routes/gcIa.js';
import { gcAprovacaoPublicaRoutes } from './routes/gcAprovacaoPublica.js';
import { settingsRoutes } from './routes/settings.js';
import { ticketRoutes } from './routes/tickets.js';
import { analyticsRoutes } from './routes/analytics.js';
import { publicRoutes } from './routes/public.js';
import { sseRoutes } from './routes/sse.js';
import { proxyRoutes } from './routes/proxy.js';
import { canaisRoutes } from './routes/canais.js';
import { channelsRoutes } from './routes/channels.js';
import { automationRoutes } from './routes/automation.js';
import { chatbotFlowRoutes } from './routes/chatbotFlow.js';
import { leadBoardRoutes, juntarEspelhosRepetidos } from './routes/leadBoards.js';
import { integracaoRoutes } from './routes/integracao.js';
import { avisarAgendamentosDaEstreia } from './jobs/avisoAgendamento.js';
import { avisarAssinadosSemAviso } from './lib/avisoContratoAssinado.js';
import { startClientesNoCrm } from './jobs/clientesNoCrm.js';
import { leadPageRoutes } from './routes/leadPages.js';
import { commercialMonthRoutes } from './routes/commercialMonths.js';
import { contractRoutes } from './routes/contracts.js';
import { commissionRoutes } from './routes/commissions.js';
import { pontosRoutes } from './pontos/rotas.js';
import { migrarPontos } from './pontos/migracao.js';
import { comissaoSuporteRoutes } from './routes/comissaoSuporte.js';
import { entregasSuporteRoutes } from './routes/entregasSuporte.js';
import { tubaraoDiagnosticoRoutes } from './routes/tubaraoDiagnostico.js';
import { consolidacaoCrmRoutes } from './routes/consolidacaoCrm.js';
import { startComissaoSuporteSync } from './lib/comissaoSuporte.js';
import { acertarLeadsTubarao } from './lib/acertoTubarao.js';
import { cnpjRoutes } from './routes/cnpj.js';
import { leadLabelRoutes } from './routes/leadLabels.js';
import { supportColumnRoutes } from './routes/supportColumns.js';
import { supportPageRoutes } from './routes/supportPages.js';
import { userPageAccessRoutes } from './routes/userPageAccess.js';
import { webhookRoutes } from './routes/webhooks.js';
import { pageNoteRoutes } from './routes/pageNotes.js';
import { pushRoutes } from './routes/push.js';
import { briefingTemplateRoutes } from './routes/briefingTemplate.js';
import { templateRequestRoutes } from './routes/templateRequests.js';
import { massCampaignRoutes } from './routes/massCampaigns.js';
import { acougueRoutes } from './routes/acougue.js';
import { mercadoNunesRoutes } from './routes/mercadoNunes.js';
import { mercadoNunesTabloideRoutes } from './routes/mercadoNunesTabloide.js';
import { mercadoNunesPlaquinhasRoutes } from './routes/mercadoNunesPlaquinhas.js';
import { pulseRoutes } from './routes/pulses.js';
import { churnRiskRoutes } from './routes/churnRisk.js';
import { agendaRoutes } from './routes/agenda.js';
import { engeEnvioRoutes } from './routes/engeEnvio.js';
import { reunioesRoutes } from './routes/reunioes.js';
import { rotinaRoutes } from './routes/rotina.js';
import { notificacoesRoutes } from './routes/notificacoes.js';
import { retornosRoutes } from './routes/retornos.js';
import { ligacoes3cRoutes } from './routes/ligacoes3c.js';
import { startDailyDigest } from './jobs/dailyDigest.js';
import { startFollowUpDigest } from './jobs/followUpDigest.js';
import { startChannelAlerts } from './jobs/channelAlerts.js';
import { startTenantUsersSync } from './jobs/syncTenantUsers.js';
import { startMassCampaignDispatch } from './jobs/massCampaignDispatch.js';
import { startAutentiqueSync } from './jobs/autentiqueSync.js';
import { startPulseSweep } from './jobs/pulseSweep.js';
import { startPulseDispatch } from './jobs/pulseDispatch.js';
import { startAsaasSync } from './jobs/asaasSync.js';
import { startRecorraiSync } from './jobs/recorraiSync.js';
import { startMetaInsightsSync } from './jobs/metaInsightsSync.js';
import { startGcTrafegoSync } from './jobs/gcTrafegoSync.js';
import { startGcRelatorioSemanal } from './jobs/gcRelatorioSemanal.js';
import { startGcSocialAgendamentos } from './jobs/gcSocialAgendamentos.js';
import { startTrafficDailyReport } from './jobs/trafficDailyReport.js';
import { startLeadsDailyReport } from './jobs/leadsDailyReport.js';
import { startTrafficAiReview } from './jobs/trafficAiReview.js';
import { startDemandasAiDiario } from './jobs/demandasAiDiario.js';
import { startEngeEnvioDispatch } from './jobs/engeEnvioDispatch.js';
import { startReuniaoWebhook } from './jobs/reuniaoWebhook.js';
import { startLeadAvisosPush } from './jobs/leadAvisosPush.js';
import { comunicadosRoutes } from './routes/comunicados.js';
import { monitorAtendimentoRoutes } from './routes/monitorAtendimento.js';
import { demoStudioRoutes } from './routes/demoStudio.js';
import { restaurarArquivosDoSeed, semearTourNx } from './lib/demoStudio/seed.js';
import { criarEstruturaDemoStudio } from './db/demoStudio.js';
import { garantirCamposDoCardDaIntegracao } from './db.js';
import { startComunicadosDisparo } from './lib/comunicados.js';
import { startComunicadosSemanal } from './jobs/comunicadosSemanal.js';
import { startMonitorAtendimento } from './jobs/monitorAtendimento.js';
import { startDemoStudioLimpeza } from './jobs/demoStudioLimpeza.js';
import { startDemoStudioWebhooks } from './lib/demoStudio/webhooks.js';

async function main() {
  // Default do Fastify é 1MB — pequeno demais pra anexos em base64 (contrato em PDF, prints de
  // Atualizações do lead). 20MB de corpo dá espaço pra um PDF de ~14MB (base64 soma ~33%).
  // O log de cada requisição NÃO pode carregar segredo na URL: o EventSource (GET /api/events?token=<jwt>)
  // manda o JWT de sessão na query, e o serializer padrão gravava a URL inteira nos logs. Aqui qualquer
  // parâmetro sensível da query vira [REDACTED] antes de ir pro log (a rota continua lendo o token normal).
  const SENSIVEIS = /([?&](?:token|access_token|auth|jwt|key|secret|password|senha)=)[^&]*/gi;
  const app = Fastify({
    logger: {
      serializers: {
        req(req) {
          return {
            method: req.method,
            url: typeof req.url === 'string' ? req.url.replace(SENSIVEIS, '$1[REDACTED]') : req.url,
            hostname: req.hostname,
            remoteAddress: req.ip,
            remotePort: req.socket?.remotePort,
          };
        },
      },
    },
    bodyLimit: 20 * 1024 * 1024,
  });

  const JWT_SECRET = process.env.JWT_SECRET;
  if (!JWT_SECRET) throw new Error('JWT_SECRET env var is required');

  await app.register(cors, {
    origin: (origin, callback) => {
      // Requisições sem Origin (health checks/server-to-server) continuam válidas.
      callback(null, isOriginAllowed(origin));
    },
    credentials: true,
  });

  await app.register(jwt, { secret: JWT_SECRET });

  app.decorate('authenticate', async function (req: import('fastify').FastifyRequest, reply: import('fastify').FastifyReply) {
    try {
      await req.jwtVerify();
    } catch (err) {
      reply.status(401).send({ message: 'Token inválido ou expirado' });
      return;
    }
    // "Deslogar" alguém em Equipe marca profiles.session_invalidated_at — qualquer token emitido
    // antes disso (iat, em segundos) já não vale mais, mesmo sem ter expirado de verdade ainda.
    // Token do açougue (/mercadonunes/acougue) tem login próprio e NÃO vale no painel — sem isso um
    // acesso de açougue passaria por aqui (o sub dele não existe em profiles, então a checagem
    // abaixo não pegaria) e entraria nas rotas internas.
    if ((req.user as { scope?: string }).scope) {
      reply.status(403).send({ message: 'Token sem acesso ao painel' });
      return;
    }
    const { sub, iat } = req.user as { sub: string; iat?: number };
    if (sub && iat) {
      const profile = await queryOne<{ session_invalidated_at: string | null; suspended_at: string | null }>(
        'SELECT session_invalidated_at, suspended_at FROM profiles WHERE id = $1',
        [sub]
      );
      if (profile?.suspended_at) {
        reply.status(401).send({ message: 'Usuário suspenso' });
        return;
      }
      if (profile?.session_invalidated_at && new Date(profile.session_invalidated_at).getTime() > iat * 1000) {
        reply.status(401).send({ message: 'Sessão encerrada por um administrador' });
        return;
      }
    }
  });

  await app.register(authRoutes);
  await app.register(clientRoutes);
  await app.register(clientCancellationRoutes);
  await app.register(gestaoClientesRoutes);
  await app.register(gestaoClientesPublicRoutes);
  await app.register(gcBriefingPublicoRoutes);
  await app.register(asaasRoutes);
  await app.register(relatorioComercialRoutes);
  await app.register(trafegoRoutes);
  await app.register(gcTrafegoRoutes);
  await app.register(gcIaRoutes);
  await app.register(gcAprovacaoPublicaRoutes);
  await app.register(settingsRoutes);
  await app.register(ticketRoutes);
  await app.register(analyticsRoutes);
  await app.register(publicRoutes);
  await app.register(sseRoutes);
  await app.register(proxyRoutes);
  await app.register(canaisRoutes);
  await app.register(channelsRoutes);
  await app.register(automationRoutes);
  await app.register(chatbotFlowRoutes);
  await app.register(leadBoardRoutes);
  await app.register(integracaoRoutes);
  await app.register(leadPageRoutes);
  await app.register(commercialMonthRoutes);
  await app.register(contractRoutes);
  await app.register(commissionRoutes);
  await app.register(pontosRoutes);
  await app.register(comissaoSuporteRoutes);
  await app.register(entregasSuporteRoutes);
  await app.register(tubaraoDiagnosticoRoutes);
  await app.register(consolidacaoCrmRoutes);
  await app.register(cnpjRoutes);
  await app.register(leadLabelRoutes);
  await app.register(supportColumnRoutes);
  await app.register(supportPageRoutes);
  await app.register(userPageAccessRoutes);
  await app.register(webhookRoutes);
  await app.register(pageNoteRoutes);
  await app.register(pushRoutes);
  await app.register(briefingTemplateRoutes);
  await app.register(templateRequestRoutes);
  await app.register(massCampaignRoutes);
  await app.register(mercadoNunesRoutes);
  await app.register(mercadoNunesTabloideRoutes);
  await app.register(mercadoNunesPlaquinhasRoutes);
  await app.register(acougueRoutes);
  await app.register(pulseRoutes);
  await app.register(churnRiskRoutes);
  await app.register(agendaRoutes);
  await app.register(engeEnvioRoutes);
  await app.register(reunioesRoutes);
  await app.register(notificacoesRoutes);
  await app.register(retornosRoutes);
  await app.register(ligacoes3cRoutes);
  await app.register(rotinaRoutes);
  await app.register(comunicadosRoutes);
  await app.register(demoStudioRoutes);
  await app.register(monitorAtendimentoRoutes);

  app.get('/health', async () => ({ status: 'ok' }));

  // Quadros de Vendas/Contrato (os leads deles não vão em tempo real pra quem não é do Financeiro).
  await recarregarQuadrosDoFinanceiro();
  onDbChange((table, type, data) => {
    if (table === 'lead_boards') void recarregarQuadrosDoFinanceiro();
    broadcast(table, type, data);
  });

  const PORT = parseInt(process.env.PORT ?? '3001');

  // Uma migração com erro NUNCA pode derrubar o servidor inteiro — sem isso, uma única instrução
  // ruim (banco já num estado que não bate com o que o código espera, etc.) travava o boot e
  // process.exit(1) tirava a API do ar até alguém notar e corrigir. Loga e segue: a imensa maioria
  // das migrações já são idempotentes (IF NOT EXISTS), então uma falha isolada não impede o resto.
  try {
    await runMigrations();
  } catch (err) {
    console.error('runMigrations falhou — subindo o servidor mesmo assim:', err);
  }
  // Pelo mesmo motivo do Demo Studio, as colunas que a API de integração lê em TODA resposta ficam fora do
  // runMigrations: uma migração de outro módulo que falhe antes delas deixaria a API respondendo 500 em tudo, e a
  // Luiza (n8n) pararia de ler e gravar. Idempotente (ADD COLUMN IF NOT EXISTS).
  try {
    await garantirCamposDoCardDaIntegracao();
  } catch (err) {
    console.error('[integracao] colunas do card falharam — a API de integração pode responder 500:', err);
  }
  // Demo Studio (tabelas ds_*) fica FORA do runMigrations: só depende de `profiles`, então uma migração de
  // outro módulo que falhe antes não pode deixar o módulo sem tabela. Depois, o template "NX Systems — Tour
  // completo" (uma vez por banco). Falha aqui também não derruba o servidor.
  try {
    await criarEstruturaDemoStudio(pool);
    await semearTourNx();
    await restaurarArquivosDoSeed();
  } catch (err) {
    console.error('[demo-studio] estrutura/seed falhou:', err);
  }
  // Financeiro > Pontos (tabelas ponto_*): instalado na subida (pedido de 16/11). Só cria/ajusta tabelas ponto_* e é
  // idempotente; falha aqui não derruba o servidor (as rotas do Pontos respondem "rode a migração").
  try {
    await migrarPontos(pool);
  } catch (err) {
    console.error('[pontos] migração falhou:', err);
  }
  await startRealtimeListener();
  startDailyDigest();
  startFollowUpDigest();
  startChannelAlerts();
  startTenantUsersSync();
  startMassCampaignDispatch();
  startAutentiqueSync();
  startAsaasSync();
  startRecorraiSync();
  startMetaInsightsSync();
  startGcTrafegoSync();
  startGcRelatorioSemanal();
  startGcSocialAgendamentos();
  startTrafficDailyReport();
  startLeadsDailyReport();
  startTrafficAiReview();
  startDemandasAiDiario();
  startPulseSweep();
  startPulseDispatch();
  startEngeEnvioDispatch();
  startReuniaoWebhook();
  startLeadAvisosPush();
  startComissaoSuporteSync();
  // Acerto dos leads de Tubarão (13/11): uma vez só, depois das migrações.
  void acertarLeadsTubarao().catch((err) => console.error('[acerto-tubarao] falhou', err));
  startComunicadosDisparo();
  startComunicadosSemanal();
  startMonitorAtendimento();
  startDemoStudioLimpeza();
  startDemoStudioWebhooks();
  // Uma vez por subida: o mesmo lead em mais de um card aberto do CRM LUIS CLOSER vira um card só.
  setTimeout(() => {
    juntarEspelhosRepetidos()
      .then((n) => { if (n) console.log(`[espelho] ${n} card(s) repetido(s) do closer juntado(s)`); })
      .catch((err) => console.error('[espelho] erro ao juntar cards repetidos do closer:', err));
  }, 10_000);
  // Os agendamentos de antes do "Agendou ✅" existir (desde o dia em que ele entrou) saem uma vez no grupo LEADS.
  setTimeout(() => void avisarAgendamentosDaEstreia(), 20_000);
  // Contrato assinado que ainda não saiu no grupo SUPORTE GERAL (envio que falhou, ou o da estreia do aviso).
  setTimeout(() => void avisarAssinadosSemAviso(), 25_000);
  // Cliente do Pipeline do Jean/João: card no CRM dele (e anda junto com a etapa e o responsável).
  startClientesNoCrm();
  await app.listen({ port: PORT, host: '0.0.0.0' });
  console.log(`Server running on port ${PORT}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
