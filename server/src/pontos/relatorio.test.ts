import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularDia, resumir, type ConfigColaborador } from './calculo.js';
import { horasDescontadas, relatorioHtml, semHorasExtras, type DadosDoRelatorio } from './relatorio.js';

const CFG: ConfigColaborador = {
  diasSemana: [1, 2, 3, 4, 5], minutosDia: 510, minutosSabado: 240, minutosDomingo: 0,
  entradaPrevista: '08:00', saidaPrevista: '18:00', intervaloMinutos: 90, intervaloInicio: '12:00', toleranciaMinutos: 10,
  salarioBaseCentavos: 0, divisorMensal: 220, valorHoraCentavos: 1136,
  pctExtraUtil: 50, pctExtraDomingoFeriado: 100, destinoExtra: 'pagamento', inicioControle: '2026-11-01',
  saldoNegativoDestino: 'dinheiro',
};
const dia = (data: string, batidas: string[]) =>
  calcularDia({ data, batidas, cfg: CFG, coberto: true, ultimoDiaLido: '2026-11-30', hoje: '2026-12-03' });
const rel = (): DadosDoRelatorio => {
  const dias = [
    dia('2026-11-23', ['08:00', '12:00', '13:30', '18:00']),
    dia('2026-11-24', ['08:00', '12:00', '13:30', '19:00']), // 1h extra
    dia('2026-11-30', ['08:05', '12:03', '13:30', '15:06']), // saiu 2h54 antes
  ];
  return { colaborador: 'Teste', inicio: '2026-11-23', fim: '2026-11-30', dias, resumo: resumir(dias), bancoAcumuladoMinutos: 0, valorHoraCentavos: 1136, cfg: CFG };
};

test('horas por trás do desconto em R$ voltam exatas (2h54 a R$ 11,36 = R$ 32,94)', () => {
  assert.equal(horasDescontadas(3294, 1136), 174);
  assert.equal(horasDescontadas(5566, 1136), 294);
  assert.equal(horasDescontadas(0, 1136), 0);
});

test('PDF mostra o total de horas descontadas', () => {
  const html = relatorioHtml(rel());
  assert.match(html, /Horas descontadas/);
  assert.match(html, /2h54 descontadas/);
});

test('versão sem hora extra: some a extra, o resto não muda', () => {
  const completo = rel();
  assert.equal(completo.resumo.extraMinutos, 60);
  assert.ok(completo.resumo.valorExtraCentavos > 0);
  const sem = semHorasExtras(completo);
  assert.equal(sem.resumo.extraMinutos, 0);
  assert.equal(sem.resumo.valorExtraCentavos, 0);
  assert.equal(sem.resumo.descontoCentavos, completo.resumo.descontoCentavos);
  assert.equal(sem.dias[1].status, 'normal');
  assert.equal(sem.dias[1].saldoMinutos, 0);
  assert.equal(sem.dias[1].trabalhadoMinutos, 510);
  const html = relatorioHtml(sem);
  assert.match(html, /Versão sem horas extras/);
  assert.doesNotMatch(html, /Horas extras a pagar/);
  assert.doesNotMatch(html, /<th>Extra<\/th>/);
  assert.match(relatorioHtml(completo), /Horas extras a pagar/);
});
