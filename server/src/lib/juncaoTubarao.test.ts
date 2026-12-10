import test from 'node:test';
import assert from 'node:assert/strict';
import { pedeOTubarao } from './juncaoTubarao.js';

test('pedeOTubarao: id antigo e nome, do jeito que o n8n escrever', () => {
  assert.ok(pedeOTubarao('crm-outbound'));
  assert.ok(pedeOTubarao('CRM TUBARAO'));
  assert.ok(pedeOTubarao('CRM Tubarão'));
  assert.ok(pedeOTubarao('crm tubarao'));
});

test('pedeOTubarao: não confunde com as outras abas nem com texto solto', () => {
  assert.equal(pedeOTubarao('crm-arthur'), false);
  assert.equal(pedeOTubarao('crm-ia-luiza'), false);
  // "Tubarão" sozinho é a cidade (aparece no contrato): só o nome da aba conta.
  assert.equal(pedeOTubarao('tubarao'), false);
  assert.equal(pedeOTubarao(''), false);
  assert.equal(pedeOTubarao(null), false);
  assert.equal(pedeOTubarao(undefined), false);
  assert.equal(pedeOTubarao(42), false);
});

test('quadrosQueOPedidoAlcanca: o CRM TUBARAO novo só pelo id exato; pelo nome tudo segue como antes', async () => {
  const { quadrosQueOPedidoAlcanca } = await import('./juncaoTubarao.js');
  const { resolverQuadro } = await import('./integracaoCards.js');
  const NOVA = 'crm-tubarao-novo';
  const quadros = [
    { id: 'crm-arthur', name: 'CRM LUIS' },
    { id: 'crm-ia-luiza', name: 'CRM IA LUIZA' },
    { id: NOVA, name: 'CRM TUBARAO' },
  ];
  const resolve = (p: string) => resolverQuadro(quadrosQueOPedidoAlcanca(quadros, p, NOVA), p);
  // Pedidos que o n8n já faz não caem na aba nova (sem ela, "CRM TUBARAO" não acha nada e o atalho da junção entra).
  for (const p of ['CRM TUBARAO', 'crm tubarao', 'CRM Tubarão', 'crm-outbound', 'tubarao', 'crm-tubarao']) {
    assert.notEqual(resolve(p).id, NOVA, p);
  }
  assert.equal(resolve('CRM LUIS').id, 'crm-arthur');
  assert.equal(resolve('crm-ia-luiza').id, 'crm-ia-luiza');
  // Pelo id exato, a aba nova é alcançada.
  assert.equal(resolve(NOVA).id, NOVA);
  assert.equal(resolve(` ${NOVA} `).id, NOVA);
});
