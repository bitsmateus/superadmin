/**
 * Abas do Comercial que aparecem juntas na mesma tela: o CRM IA LUIZA é uma aba dentro do CRM ARTHUR
 * (/comercial/crm-arthur?quadro=crm-ia-luiza). Quem tem acesso à aba de fora vê e opera as de dentro,
 * sem precisar marcar cada uma na Equipe. Espelho do front em src/lib/abasJuntas.ts.
 */
export const ABAS_JUNTAS: Record<string, string[]> = {
  'crm-arthur': ['crm-ia-luiza', 'crm-outbound', 'crm-tubarao-novo'],
};

/**
 * CRM TUBARAO novo (pedido de 10/12): terceira aba da tela do CRM LUIS, com os mesmos quadros e etiquetas dele e
 * nascida sem nenhum lead. O id é outro de propósito: `crm-outbound` é o CRM TUBARAO antigo, já juntado no CRM LUIS,
 * e o n8n ainda pede por ele (ver lib/juncaoTubarao.ts).
 */
export const PAGINA_CRM_TUBARAO = 'crm-tubarao-novo';

/** A allowlist de abas com as abas de dentro das que já estão liberadas (sem repetir). */
export function comAbasJuntas(pageIds: string[]): string[] {
  const out = new Set(pageIds);
  for (const id of pageIds) for (const junta of ABAS_JUNTAS[id] ?? []) out.add(junta);
  return [...out];
}

/** true se as duas abas são a mesma tela (uma dentro da outra): entre elas não há cópia de card. */
export function saoAbasJuntas(a: string, b: string): boolean {
  return (ABAS_JUNTAS[a] ?? []).includes(b) || (ABAS_JUNTAS[b] ?? []).includes(a);
}

/** A aba de fora que mostra esta por dentro (crm-ia-luiza -> crm-arthur), ou undefined. */
export function abaDeFora(pageId: string): string | undefined {
  return Object.keys(ABAS_JUNTAS).find((fora) => ABAS_JUNTAS[fora].includes(pageId));
}
