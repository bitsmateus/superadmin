/**
 * Já juntou o CRM TUBARAO dentro do CRM LUIS ATUALIZADO? A execução da junção grava uma linha em
 * `crm_tubarao_juncao` (na mesma transação), e é ela que liga o atalho da API de integração.
 *
 * Antes da junção o CRM TUBARAO é uma aba de verdade: a Luiza (n8n) lê e grava nela pelo id `crm-outbound`, e
 * traduzir esse id pro CRM LUIS ATUALIZADO pararia o Tubarão. Depois da junção a aba é arquivada e o id deixa de
 * existir — aí o atalho entra pra nenhum fluxo do n8n quebrar enquanto ele não é ajustado.
 */
import { queryOne } from '../db.js';
import { normalizaNome } from './normalizaNome.js';

/** Id da aba que vai ser juntada, e o destino dela. */
export const PAGINA_TUBARAO_ANTIGA = 'crm-outbound';
export const PAGINA_DO_TUBARAO_AGORA = 'crm-arthur';

export async function tubaraoJuntado(): Promise<boolean> {
  return !!(await queryOne('SELECT 1 AS ok FROM crm_tubarao_juncao'));
}

/**
 * O pedido de quadro da API aponta pro CRM TUBARAO? Aceita o id antigo e o nome, do jeito que o n8n escrever
 * ("crm-outbound", "CRM TUBARAO", "CRM Tubarão"). Função pura: quem decide se o atalho vale é `tubaraoJuntado`.
 */
export function pedeOTubarao(pedido: unknown): boolean {
  if (typeof pedido !== 'string') return false;
  const p = normalizaNome(pedido);
  return p === 'crmoutbound' || p === 'crmtubarao';
}

/**
 * Abas que um pedido de quadro da API pode alcançar. O CRM TUBARAO novo (10/12) só entra quando o pedido é o id
 * exato dele: o nome "CRM TUBARAO" (e "crm-outbound", "tubarao"...) continua resolvendo como sempre — pro CRM LUIS
 * com a marca de Tubarão depois da junção —, então nenhum fluxo do n8n muda de destino sozinho. Função pura.
 */
export function quadrosQueOPedidoAlcanca<Q extends { id: string }>(quadros: Q[], pedido: unknown, paginaNova: string): Q[] {
  if (typeof pedido === 'string' && pedido.trim() === paginaNova) return quadros;
  return quadros.filter((q) => q.id !== paginaNova);
}
