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
