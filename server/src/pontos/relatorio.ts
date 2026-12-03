import { formatarMinutos, resumir, somarDias, DATA_ESCALA_5X2, type ConfigColaborador, type DiaCalculado, type ResumoPeriodo } from './calculo.js';

/** Relatório do colaborador no período, pro fechamento da folha (CSV e HTML pro PDF). */

const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
export const ROTULO_STATUS: Record<string, string> = {
  normal: 'Normal', atraso: 'Atraso', extra: 'Extra', manha_sem_batida: 'Manhã sem batida', tarde_sem_batida: 'Tarde sem batida',
  em_andamento: 'Em andamento', incompleto: 'Sem saída', falta: 'Falta', justificada: 'Justificada', feriado: 'Feriado',
  folga: 'Folga', fora_controle: 'Fora do controle', abonado: 'Abonado', sem_registro: 'Sem registro',
};
const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dataBr = (d: string) => d.split('-').reverse().join('/');
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
/** Situação do dia. "Atraso" vira o que foi de fato: atraso, saída antecipada ou os dois. */
const status = (d: DiaCalculado) => {
  let rotulo = ROTULO_STATUS[d.status] ?? d.status;
  if (d.status === 'atraso') {
    rotulo = d.atrasoMinutos > 0 && d.saidaAntecipadaMinutos > 0 ? 'Atraso e saída antecipada'
      : d.saidaAntecipadaMinutos > 0 && !d.atrasoMinutos ? 'Saída antecipada' : 'Atraso';
  }
  return rotulo + (d.justificativa && d.justificativa !== 'Justificada' ? ` (${d.justificativa})` : '');
};

export interface DadosDoRelatorio {
  colaborador: string;
  inicio: string;
  fim: string;
  dias: DiaCalculado[];
  resumo: ResumoPeriodo;
  bancoAcumuladoMinutos: number;
  valorHoraCentavos: number;
  /** Cadastro do colaborador (jornada, tolerância, % de extra): entra na nota pra contabilidade. */
  cfg?: ConfigColaborador;
  /** Versão "sem hora extra" do PDF (ver semHorasExtras): some tudo de hora extra. */
  semExtra?: boolean;
}

/**
 * Versão do espelho SEM hora extra (escolhida na hora de baixar o PDF): o tempo além do horário não entra — o dia com
 * extra fica como dia normal (saldo, trabalhadas e banco sem a extra, nada a pagar) e o resumo é refeito. Atraso,
 * saída antecipada, faltas e descontos não mudam.
 */
export function semHorasExtras(r: DadosDoRelatorio): DadosDoRelatorio {
  let extraNoBanco = 0;
  const dias = r.dias.map((d) => {
    if (d.extraMinutos <= 0) return d;
    const noBanco = d.extraDestino === 'banco' ? d.extraMinutos : 0;
    extraNoBanco += noBanco;
    return {
      ...d,
      trabalhadoMinutos: Math.max(0, d.trabalhadoMinutos - d.extraMinutos),
      saldoBrutoMinutos: d.saldoBrutoMinutos - d.extraMinutos,
      saldoMinutos: d.saldoMinutos - d.extraMinutos,
      bancoMinutos: d.bancoMinutos - noBanco,
      extraMinutos: 0,
      valorExtraCentavos: 0,
      status: d.status === 'extra' ? 'normal' as const : d.status,
      avisos: d.avisos.filter((a) => !/hora extra/i.test(a)),
    };
  });
  return { ...r, dias, resumo: resumir(dias), bancoAcumuladoMinutos: r.bancoAcumuladoMinutos - extraNoBanco, semExtra: true };
}

/** Observações do dia, em texto: o que o sistema considerou ou o que foi lançado à mão (desconto, abono, atestado…). */
export function observacoesDoDia(d: DiaCalculado): string {
  return d.avisos.join(' ');
}

/** Por que o dia mexeu no banco de horas (texto curto). */
export function porQueBanco(d: DiaCalculado, cfg?: ConfigColaborador): string {
  const partes: string[] = [];
  if (d.bancoMinutos > 0) partes.push(d.extraMinutos ? 'hora extra pro banco' : 'saldo positivo');
  if (d.bancoMinutos < 0) {
    if (d.status === 'manha_sem_batida') partes.push('manhã sem batida');
    else if (d.status === 'tarde_sem_batida') partes.push('tarde sem batida');
    else if (d.status === 'falta') partes.push('falta mandada pro banco (sem desconto em R$)');
    else if (d.status === 'folga') partes.push('compensação (folga)');
    else {
      const deOnde = deOndeVeioOSaldo(d, cfg);
      partes.push(deOnde || 'trabalhou menos que o previsto');
    }
  }
  if (d.avisos.some((a) => a.startsWith('Desconto manual') && a.includes('do banco de horas'))) partes.push('desconto manual do banco');
  return partes.join('; ');
}

const minutosDe = (hora: string | null | undefined): number | null => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hora ?? '').trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * De onde veio o atraso/saída antecipada do dia, cada parte com o horário: "chegou 1h48 depois (09:48)",
 * "voltou do almoço 0h20 depois (13:50)", "saiu 0h55 antes (17:05)". Sem o cadastro de horários, só os totais.
 */
export function deOndeVeioOSaldo(d: DiaCalculado, cfg?: ConfigColaborador): string {
  const b = d.batidas.map(minutosDe);
  const ent = minutosDe(cfg?.entradaPrevista);
  const sai = minutosDe(cfg?.saidaPrevista);
  const alm = minutosDe(cfg?.intervaloInicio ?? null);
  const volta = alm != null && cfg?.intervaloMinutos ? alm + cfg.intervaloMinutos : null;
  if (!cfg || ent == null || sai == null || b.some((x) => x == null) || !b.length) {
    return [
      d.atrasoMinutos > 0 ? `atraso de ${formatarMinutos(d.atrasoMinutos)}` : '',
      d.saidaAntecipadaMinutos > 0 ? `saída antecipada de ${formatarMinutos(d.saidaAntecipadaMinutos)}` : '',
    ].filter(Boolean).join(', ');
  }
  const p = b as number[];
  const partes: string[] = [];
  const quatro = p.length >= 4 && alm != null && volta != null;
  if (p[0] > ent) partes.push(`chegou ${formatarMinutos(p[0] - ent)} depois (${d.batidas[0]})`);
  if (quatro && p[1] < alm!) partes.push(`saiu pro almoço ${formatarMinutos(alm! - p[1])} antes (${d.batidas[1]})`);
  if (quatro && p[2] > volta!) partes.push(`voltou do almoço ${formatarMinutos(p[2] - volta!)} depois (${d.batidas[2]})`);
  const ultima = p[p.length - 1];
  if (ultima < sai) partes.push(`saiu ${formatarMinutos(sai - ultima)} antes (${d.batidas[d.batidas.length - 1]})`);
  return partes.join(', ');
}

/** Quantos minutos um desconto em R$ representa: cada dia é cobrado como round(min × valor/h ÷ 60), então volta exato. */
export function horasDescontadas(centavos: number, valorHoraCentavos: number): number {
  return centavos > 0 && valorHoraCentavos > 0 ? Math.round((centavos * 60) / valorHoraCentavos) : 0;
}

/** Por que o dia teve desconto em R$ (texto curto). */
export function porQueDesconto(d: DiaCalculado, cfg?: ConfigColaborador): string {
  const partes: string[] = [];
  const manual = d.avisos.filter((a) => a.startsWith('Desconto manual') && a.includes('salário'));
  if (d.status === 'falta' && d.faltaMinutos > 0) partes.push(`falta: ${formatarMinutos(d.faltaMinutos)} não trabalhadas`);
  else if (d.status === 'manha_sem_batida' && d.descontoCentavos > 0 && !manual.length) partes.push('manhã sem batida descontada');
  else if (d.status === 'tarde_sem_batida' && d.descontoCentavos > 0 && !manual.length) partes.push('tarde sem batida descontada');
  else if (d.ajustes.includes('descontar_saldo')) partes.push(`saldo negativo do dia (${formatarMinutos(d.saldoMinutos)}) convertido em desconto`);
  // Com desconto manual no dia, o das batidas continua valendo (o manual só cobra o que passar dele, ver calcularDia).
  else if (d.status === 'atraso' && d.descontoCentavos > 0 && d.saldoMinutos < 0) {
    partes.push(`${deOndeVeioOSaldo(d, cfg) || 'atraso/saída antecipada'}: ${formatarMinutos(-d.saldoMinutos)} descontadas`);
  }
  for (const m of manual) partes.push(m.replace(/\.$/, ''));
  if (d.dsrCentavos > 0) partes.push(`DSR ${brl(d.dsrCentavos)} (${d.dsrDias === 2 ? 'sábado e domingo' : 'domingo'}) pela falta na semana`);
  return partes.join('; ');
}

/** CSV com ; (abre direto no Excel em português) e BOM UTF-8. */
export function relatorioCsv(r: DadosDoRelatorio): string {
  const cel = (v: string | number) => {
    const s = String(v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const linhas: (string | number)[][] = [
    ['Colaborador', r.colaborador],
    ['Período', `${dataBr(r.inicio)} a ${dataBr(r.fim)}`],
    [],
    ['Data', 'Dia', 'Batidas', 'Trabalhadas', 'Previstas', 'Atraso bruto', 'Saída antecipada bruta', 'Saldo do dia', 'Banco de horas', 'Hora extra', 'Destino extra', 'Falta', 'Desconto das horas (R$)', 'DSR descontado (R$)', 'Extra (R$)', 'Status', 'Ajustes', 'Observações'],
    ...r.dias.map((d) => [
      dataBr(d.data), DIAS[d.diaSemana], d.batidas.join(' '), formatarMinutos(d.trabalhadoMinutos), formatarMinutos(d.previstoMinutos),
      formatarMinutos(d.atrasoMinutos), formatarMinutos(d.saidaAntecipadaMinutos), formatarMinutos(d.saldoMinutos), formatarMinutos(d.bancoMinutos),
      formatarMinutos(d.extraMinutos), d.extraMinutos ? (d.extraDestino === 'banco' ? 'Banco de horas' : 'Pagamento') : '',
      formatarMinutos(d.faltaMinutos), (d.descontoCentavos / 100).toFixed(2).replace('.', ','), (d.dsrCentavos / 100).toFixed(2).replace('.', ','),
      (d.valorExtraCentavos / 100).toFixed(2).replace('.', ','), status(d), d.ajustes.join(', '), observacoesDoDia(d),
    ]),
    [],
    ['Previstas', formatarMinutos(r.resumo.previstoMinutos)],
    ['Total trabalhado', formatarMinutos(r.resumo.trabalhadoMinutos)],
    ['Horas extras', formatarMinutos(r.resumo.extraMinutos)],
    ['  para banco de horas', formatarMinutos(r.resumo.extraBancoMinutos)],
    ['  para pagamento', formatarMinutos(r.resumo.extraPagamentoMinutos)],
    ['Atraso bruto (informativo)', formatarMinutos(r.resumo.atrasoMinutos)],
    ['Saída antecipada bruta (informativo)', formatarMinutos(r.resumo.saidaAntecipadaMinutos)],
    ['Faltas', r.resumo.faltas],
    ['Ausências justificadas', r.resumo.justificadas],
    ['Banco de horas do período', formatarMinutos(r.resumo.bancoMinutos)],
    ['Banco de horas acumulado', formatarMinutos(r.bancoAcumuladoMinutos)],
    ['Valor/hora', brl(r.valorHoraCentavos)],
    ['Desconto (horas + DSR)', brl(r.resumo.descontoCentavos)],
    ['Do desconto, DSR', brl(r.resumo.descontoDsrCentavos)],
    ['Horas extras a pagar', brl(r.resumo.valorExtraCentavos)],
  ];
  return '﻿' + linhas.map((l) => l.map(cel).join(';')).join('\r\n');
}

/**
 * HTML (A4 deitado) pro PDF do fechamento — pensado pra mandar à contabilidade: resumo, "como chegamos nos números"
 * (os dias que formam o banco e o desconto), as regras numa nota curta e o espelho dia a dia.
 */
export function relatorioHtml(r: DadosDoRelatorio): string {
  const res = r.resumo;
  const h = (m: number) => formatarMinutos(m);
  const traco = (m: number) => (m ? h(m) : '—');
  const cfg = r.cfg;
  const bancoAnterior = r.bancoAcumuladoMinutos - res.bancoMinutos;
  // Quem não usa banco de horas (atraso vira desconto em R$ e hora extra é paga) e não tem nada nele: o banco some do
  // PDF inteiro — cartões, quadro, coluna e regra — pra contabilidade não procurar algo que não existe.
  const usaBanco = !(cfg && cfg.saldoNegativoDestino !== 'banco' && (cfg.destinoExtra === 'pagamento' || r.semExtra)
    && res.bancoMinutos === 0 && r.bancoAcumuladoMinutos === 0 && res.extraBancoMinutos === 0);
  // Versão sem hora extra: some o cartão, o quadro, a coluna e a regra de hora extra.
  const comExtra_ = !r.semExtra;

  // Dias antes do início do controle de ponto: viram uma linha só, pra não poluir o espelho.
  const fora = r.dias.filter((d) => d.status === 'fora_controle');
  const dias = r.dias.filter((d) => d.status !== 'fora_controle');
  const doBanco = dias.filter((d) => d.bancoMinutos !== 0);
  const doDesconto = dias.filter((d) => d.descontoCentavos + d.dsrCentavos > 0);
  const comExtra = dias.filter((d) => d.extraMinutos > 0);

  const card = (t: string, v: string, nota = '', tom = '') =>
    `<div class="card ${tom}"><span>${t}</span><b>${v}</b>${nota ? `<i>${nota}</i>` : ''}</div>`;

  const linhasDoDia = dias.map((d) => {
    const desconto = d.descontoCentavos + d.dsrCentavos;
    // Situação + o motivo do desconto que não vem de lançamento manual (falta, saldo convertido, DSR) + os avisos do dia
    // (o desconto manual já está nos avisos: não repete).
    const motivo = porQueDesconto(d, cfg).split('; ').filter((x) => x && !x.startsWith('Desconto manual')).join('; ')
    const deOnde = d.status === 'atraso' ? deOndeVeioOSaldo(d, cfg) : ''
    const situacao = deOnde && !motivo.includes(deOnde) ? `${status(d)}: ${deOnde}` : status(d);
    const obs = [situacao, motivo, observacoesDoDia(d)].filter(Boolean).join(' · ');
    return `
    <tr class="${d.status}">
      <td>${dataBr(d.data)}</td><td>${DIAS[d.diaSemana]}</td><td class="bat">${esc(d.batidas.join(' ')) || '—'}</td>
      <td>${traco(d.previstoMinutos)}</td><td>${traco(d.trabalhadoMinutos)}</td>
      <td>${traco(d.atrasoMinutos)}</td><td>${traco(d.saidaAntecipadaMinutos)}</td>
      <td class="${d.saldoMinutos < 0 ? 'neg' : d.saldoMinutos > 0 ? 'pos' : ''}">${traco(d.saldoMinutos)}</td>
      ${usaBanco ? `<td class="${d.bancoMinutos < 0 ? 'neg' : d.bancoMinutos > 0 ? 'pos' : ''}">${traco(d.bancoMinutos)}</td>` : ''}
      ${comExtra_ ? `<td>${d.extraMinutos ? `${h(d.extraMinutos)} ${d.extraDestino === 'banco' ? '(banco)' : `(pag. ${brl(d.valorExtraCentavos)})`}` : '—'}</td>` : ''}
      <td class="${desconto ? 'neg' : ''}">${desconto ? `${brl(desconto)}${d.descontoCentavos ? `<br><small>${h(horasDescontadas(d.descontoCentavos, r.valorHoraCentavos))}${d.dsrCentavos ? ' + DSR' : ''}</small>` : ''}` : '—'}</td>
      <td class="obs">${esc(obs)}</td>
    </tr>`;
  }).join('');

  const listaBanco = doBanco.length
    ? `<table class="mini"><thead><tr><th>Data</th><th>Banco</th><th>Por quê</th></tr></thead><tbody>${doBanco.map((d) =>
      `<tr><td>${dataBr(d.data)}</td><td class="${d.bancoMinutos < 0 ? 'neg' : 'pos'}">${h(d.bancoMinutos)}</td><td>${esc(porQueBanco(d, cfg))}</td></tr>`).join('')}
      <tr class="total"><td>Total</td><td class="${res.bancoMinutos < 0 ? 'neg' : 'pos'}">${h(res.bancoMinutos)}</td><td></td></tr></tbody></table>`
    : '<p class="nada">Nenhum dia mexeu no banco de horas no período.</p>';

  // Horas por trás de cada desconto em R$ (o DSR é à parte: é dia de descanso, não hora).
  const horasDoDia = (d: DiaCalculado) => horasDescontadas(d.descontoCentavos, r.valorHoraCentavos);
  const totalHorasDescontadas = doDesconto.reduce((s, d) => s + horasDoDia(d), 0);
  const listaDesconto = doDesconto.length
    ? `<table class="mini"><thead><tr><th>Data</th><th>Horas</th><th>Valor</th><th>Por quê</th></tr></thead><tbody>${doDesconto.map((d) =>
      `<tr><td>${dataBr(d.data)}</td><td class="neg">${traco(horasDoDia(d))}${d.dsrCentavos ? ' + DSR' : ''}</td><td class="neg">${brl(d.descontoCentavos + d.dsrCentavos)}</td><td>${esc(porQueDesconto(d, cfg) || status(d))}</td></tr>`).join('')}
      <tr class="total"><td>Total</td><td class="neg">${h(totalHorasDescontadas)}${res.descontoDsrCentavos ? ' + DSR' : ''}</td><td class="neg">${brl(res.descontoCentavos)}</td><td></td></tr></tbody></table>`
    : '<p class="nada">Nenhum desconto em R$ no período.</p>';

  const listaExtra = comExtra.length
    ? `<table class="mini"><thead><tr><th>Data</th><th>Extra</th><th>Destino</th></tr></thead><tbody>${comExtra.map((d) =>
      `<tr><td>${dataBr(d.data)}</td><td class="pos">${h(d.extraMinutos)}</td><td>${d.extraDestino === 'banco' ? 'banco de horas' : `pagamento: ${brl(d.valorExtraCentavos)} (+${d.pctExtra}%)`}</td></tr>`).join('')}
      <tr class="total"><td>Total</td><td class="pos">${h(res.extraMinutos)}</td><td>${h(res.extraPagamentoMinutos)} pagas (${brl(res.valorExtraCentavos)})${usaBanco ? ` · ${h(res.extraBancoMinutos)} no banco` : ''}</td></tr></tbody></table>`
    : '<p class="nada">Nenhuma hora extra no período.</p>';

  const jornada = cfg
    ? `${cfg.entradaPrevista} às ${cfg.saidaPrevista}${cfg.intervaloInicio && cfg.intervaloMinutos ? `, almoço de ${cfg.intervaloMinutos} min a partir das ${cfg.intervaloInicio} (não conta como trabalho)` : ''}`
    : '';
  const dsrRegra = `1 dia (domingo) até ${dataBr(somarDias(DATA_ESCALA_5X2, -1))}; 2 dias (sábado e domingo) a partir de ${dataBr(DATA_ESCALA_5X2)}, com a escala 5x2`;

  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Ponto ${esc(r.colaborador)}</title>
<style>
  @page { size: A4 landscape; margin: 10mm; }
  * { box-sizing: border-box; }
  :root { color-scheme: light; }
  html, body { background: #fff; }
  body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 9.5px; margin: 0; }
  h1 { font-size: 17px; margin: 0; } h2 { font-size: 12px; margin: 14px 0 6px; padding-bottom: 3px; border-bottom: 2px solid #111; }
  p.sub { color: #555; margin: 2px 0 10px; }
  .cards { display: grid; grid-template-columns: repeat(6, 1fr); gap: 6px; }
  .card { border: 1px solid #ddd; border-radius: 6px; padding: 6px 8px; }
  .card span { display: block; color: #666; font-size: 8.5px; text-transform: uppercase; letter-spacing: .02em; }
  .card b { font-size: 13px; display: block; margin-top: 1px; } .card i { display: block; color: #777; font-style: normal; font-size: 8.5px; margin-top: 1px; }
  .card.neg b { color: #b91c1c; } .card.pos b { color: #15803d; }
  .grid3 { display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 12px; } .grid2 { display: grid; grid-template-columns: 1fr 1fr; gap: 12px; }
  .bloco h3 { font-size: 10.5px; margin: 0 0 4px; } .bloco p { margin: 0 0 4px; color: #333; }
  table { width: 100%; border-collapse: collapse; }
  th, td { border-bottom: 1px solid #e5e5e5; padding: 3px 4px; text-align: left; vertical-align: top; }
  th { background: #f4f6fa; font-size: 8.5px; text-transform: uppercase; color: #555; }
  table.mini td, table.mini th { font-size: 9px; } tr.total td { font-weight: bold; border-top: 1px solid #999; }
  td.neg { color: #b91c1c; } td.pos { color: #15803d; } td.bat { white-space: nowrap; } td.obs { color: #555; font-size: 8.5px; }
  tr.falta td { background: #fef2f2; } tr.atraso td, tr.manha_sem_batida td, tr.tarde_sem_batida td { background: #fffbeb; }
  tr.folga td, tr.feriado td, tr.justificada td { color: #777; }
  p.nada { color: #777; margin: 0; }
  .nota { border: 1px solid #c7d2fe; background: #f5f7ff; border-radius: 6px; padding: 8px 10px; }
  .nota ol { margin: 4px 0 0 16px; padding: 0; } .nota li { margin: 2px 0; }
  .assin { margin-top: 26px; display: flex; gap: 40px; } .assin div { flex: 1; border-top: 1px solid #333; padding-top: 4px; text-align: center; }
  .quebra { page-break-before: always; }
</style></head><body>
<h1>Espelho de ponto — ${esc(r.colaborador)}</h1>
<p class="sub">Período: ${dataBr(r.inicio)} a ${dataBr(r.fim)} · Grupo NX Digital${r.semExtra ? ' · <b>Versão sem horas extras</b> (o tempo além do horário não entra)' : ''}${fora.length ? ` · ${dataBr(fora[0].data)} a ${dataBr(fora[fora.length - 1].data)} antes do início do controle de ponto (não conta)` : ''}</p>

<h2>1. Resumo</h2>
<div class="cards">
  ${card('Horas previstas', h(res.previstoMinutos))}
  ${card('Horas trabalhadas', h(res.trabalhadoMinutos))}
  ${!comExtra_ ? '' : card('Horas extras', h(res.extraMinutos), usaBanco ? `${h(res.extraPagamentoMinutos)} pagas · ${h(res.extraBancoMinutos)} no banco` : 'todas pagas em folha', res.extraMinutos ? 'pos' : '')}
  ${card('Atraso bruto', h(res.atrasoMinutos), 'informativo (inclui a tolerância)')}
  ${card('Saída antecipada bruta', h(res.saidaAntecipadaMinutos), 'informativo (inclui a tolerância)')}
  ${card('Faltas · Ausências justificadas', `${res.faltas} · ${res.justificadas}`)}
  ${usaBanco ? card('Banco de horas do período', h(res.bancoMinutos), 'em horas, a compensar', res.bancoMinutos < 0 ? 'neg' : res.bancoMinutos > 0 ? 'pos' : '') : card('Saldo do mês', h(res.saldoMinutos), 'trabalhadas − previstas, depois da tolerância', res.saldoMinutos < 0 ? 'neg' : res.saldoMinutos > 0 ? 'pos' : '')}
  ${usaBanco ? card('Banco acumulado', h(r.bancoAcumuladoMinutos), `antes do período: ${h(bancoAnterior)}`, r.bancoAcumuladoMinutos < 0 ? 'neg' : r.bancoAcumuladoMinutos > 0 ? 'pos' : '') : card('Banco de horas', 'não usa', comExtra_ ? 'atraso = desconto · extra = pagamento' : 'atraso = desconto')}
  ${card('Valor da hora', brl(r.valorHoraCentavos))}
  ${card('Desconto em R$', brl(res.descontoCentavos), `${h(totalHorasDescontadas)} descontadas${res.descontoDsrCentavos ? ` + DSR ${brl(res.descontoDsrCentavos)}` : ''}`, res.descontoCentavos ? 'neg' : '')}
  ${card('Horas descontadas', h(totalHorasDescontadas), `× ${brl(r.valorHoraCentavos)} a hora = ${brl(res.descontoCentavos - res.descontoDsrCentavos)}`, totalHorasDescontadas ? 'neg' : '')}
  ${comExtra_ ? card('Horas extras a pagar', brl(res.valorExtraCentavos), '', res.valorExtraCentavos ? 'pos' : '') : ''}
  ${card('Para a folha', `${res.descontoCentavos ? `−${brl(res.descontoCentavos)}` : 'sem desconto'}${res.valorExtraCentavos ? ` · +${brl(res.valorExtraCentavos)}` : ''}`, comExtra_ ? 'desconto · extras' : 'desconto')}
</div>

<h2>2. Como chegamos nos números</h2>
<div class="${usaBanco ? 'grid3' : 'grid2'}">
  ${usaBanco ? `<div class="bloco">
    <h3>Banco de horas: ${h(res.bancoMinutos)}</h3>
    <p>É a soma dos dias abaixo. Fica em <b>horas</b> para compensar; não é descontado em R$.</p>
    ${listaBanco}
  </div>` : ''}
  <div class="bloco">
    <h3>Desconto em R$: ${brl(res.descontoCentavos)} (${h(totalHorasDescontadas)} descontadas${res.descontoDsrCentavos ? ' + DSR' : ''})</h3>
    <p>Horas descontadas × valor da hora (${brl(r.valorHoraCentavos)})${res.descontoDsrCentavos ? ', mais o DSR das semanas com falta' : ''}${cfg?.saldoNegativoDestino !== 'banco' ? '. Inclui atraso e saída antecipada além da tolerância' : ''}. Não está no banco de horas (não desconta duas vezes).</p>
    ${listaDesconto}
  </div>
  <div class="bloco">
    ${comExtra_ ? `<h3>Horas extras: ${h(res.extraMinutos)}</h3>
    <p>O que passou do horário. ${usaBanco ? 'As pagas vão para a folha com o adicional; as do banco somam no banco de horas.' : 'Todas vão para a folha, com o adicional.'}</p>
    ${listaExtra}` : '<h3>Atraso e saída antecipada brutos</h3>'}
    <p style="margin-top:6px"><b>Atraso bruto (${h(res.atrasoMinutos)}) e saída antecipada (${h(res.saidaAntecipadaMinutos)})</b> são só informativos (somam até os minutos dentro da tolerância). O que passou da tolerância já está no ${cfg?.saldoNegativoDestino === 'banco' ? 'banco de horas' : 'desconto em R$'}. Não descontar de novo.</p>
  </div>
</div>

<h2>3. Para a contabilidade</h2>
<div class="nota">
  <b>Regras usadas neste espelho:</b>
  <ol>
    ${jornada ? `<li><b>Jornada prevista:</b> ${esc(jornada)}.</li>` : ''}
    <li><b>Tolerância:</b> ${cfg ? cfg.toleranciaMinutos : 10} min por período (manhã e tarde). Até isso vale zero; passou, conta o tempo inteiro.</li>
    <li><b>Saldo do dia</b> = horas trabalhadas − horas previstas, depois da tolerância.</li>
    ${cfg?.saldoNegativoDestino === 'banco'
      ? '<li><b>Atraso e saída antecipada</b> (além da tolerância) ficam no <b>banco de horas</b>, para compensar. Só viram R$ se forem convertidos (aparece na coluna Desconto).</li>'
      : '<li><b>Atraso e saída antecipada</b> (além da tolerância) são <b>descontados em R$</b>: minutos × valor da hora. Não entram no banco de horas (não descontam duas vezes).</li>'}
    ${usaBanco ? '<li><b>Banco de horas:</b> o que ficou em horas para compensar (hora extra mandada para o banco, ou lançamentos no banco).</li>' : `<li><b>Banco de horas:</b> não é usado. Atraso e saída antecipada são descontados em R$${comExtra_ ? ' e a hora extra é paga em folha no mesmo mês' : ''}.</li>`}
    <li><b>Desconto em R$:</b> horas não trabalhadas × valor da hora${cfg && !cfg.valorHoraCentavos && cfg.divisorMensal ? ` (salário ÷ ${cfg.divisorMensal})` : ''}. Falta também desconta o DSR: ${esc(dsrRegra)}; uma vez por semana.</li>
    ${comExtra_ ? `<li><b>Hora extra:</b> ${cfg ? `+${cfg.pctExtraUtil}% em dia útil e +${cfg.pctExtraDomingoFeriado}% em domingo/feriado` : 'com o adicional cadastrado'}. ${usaBanco ? 'Vai para pagamento ou para o banco, conforme a coluna Extra.' : 'Paga em folha no mesmo mês.'}</li>` : '<li><b>Hora extra:</b> não entra nesta versão do espelho.</li>'}
    <li><b>Atraso bruto e saída antecipada brutos</b> (resumo) somam todos os minutos, inclusive os dentro da tolerância: são só informação. O que vale é o Saldo e o Desconto. Abonos, atestados e descontos lançados à mão aparecem na coluna Observações.</li>
  </ol>
</div>

<h2 class="quebra">4. Espelho dia a dia</h2>
<table><thead><tr>
  <th>Data</th><th>Dia</th><th>Batidas</th><th>Prev.</th><th>Trab.</th><th>Atraso</th><th>Saída antec.</th>
  <th>Saldo</th>${usaBanco ? '<th>Banco</th>' : ''}${comExtra_ ? '<th>Extra</th>' : ''}<th>Desconto</th><th>Situação / observações</th>
</tr></thead>
<tbody>${linhasDoDia}
  <tr class="total"><td colspan="3">Total</td><td>${h(res.previstoMinutos)}</td><td>${h(res.trabalhadoMinutos)}</td><td>${h(res.atrasoMinutos)}</td>
  <td>${h(res.saidaAntecipadaMinutos)}</td><td>${h(res.saldoMinutos)}</td>${usaBanco ? `<td>${h(res.bancoMinutos)}</td>` : ''}${comExtra_ ? `<td>${h(res.extraMinutos)}</td>` : ''}
  <td>${brl(res.descontoCentavos)}<br><small>${h(totalHorasDescontadas)}${res.descontoDsrCentavos ? ' + DSR' : ''}</small></td><td></td></tr>
</tbody></table>
<div class="assin"><div>Colaborador</div><div>Empresa</div></div>
</body></html>`;
}
