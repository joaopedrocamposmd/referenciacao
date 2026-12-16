'use strict';
const assert = require('assert');
const ORTO = require('./ortopedia.schema.js');
const E = require('./ortopedia.engine.js');

/* — integridade do schema — */
const ids = new Set();
ORTO.patologias.forEach(p => {
  assert(!ids.has(p.id), 'id duplicado: ' + p.id); ids.add(p.id);
  assert(p.transversal === true || ORTO.regioes.some(r => r.id === p.regiao), p.id + ': região inválida');
  ['nome','cardDesc','doenteTipo','prioridade','mcdt','tratamento','normalGate'].forEach(k =>
    assert(p[k] !== undefined, p.id + ' sem ' + k));
  assert(['padrao','criterios','sempre','mfr','agudo'].includes(p.normalGate), p.id + ': normalGate inválido');
  p.prioridade.forEach(c => assert(['su','mp15','p60','normal'].includes(c.nivel), p.id + '/' + c.value + ': nivel inválido'));
  if (p.normalGate === 'criterios')
    assert(p.prioridade.some(c => c.nivel === 'normal'), p.id + ': gate criterios sem chips nivel normal');
  const vals = new Set();
  [].concat(p.doenteTipo, p.prioridade, p.mcdt, p.tratamento).forEach(o => {
    // valores únicos DENTRO de cada campo; entre campos podem repetir (campos distintos)
  });
  ['doenteTipo','prioridade','mcdt','tratamento'].forEach(k => {
    const seen = new Set();
    p[k].forEach(o => { assert(!seen.has(o.value), p.id + '/' + k + ': valor duplicado ' + o.value); seen.add(o.value); });
  });
});

// doente tipo do protocolo alimenta a descrição do cartão (não é escolha múltipla)
ORTO.patologias.forEach(p => {
  if (p.doenteTipo && p.doenteTipo.length)
    assert.equal(p.cardDesc, p.doenteTipo.map(o => o.label).join(' · '), p.id + ': cardDesc não é o doente tipo');
});
const modsD = ORTO.buildModules();
assert(!modsD.find(m => m.id === 'quadro').fields.some(f => f.id.indexOf('ach_') === 0),
  'não deve existir campo de achados (doente tipo)');

// faixa etária típica: presente e coerente em todas
ORTO.patologias.forEach(p => {
  assert(p.faixa && p.faixa.min >= 0 && p.faixa.max <= 120 && p.faixa.min <= p.faixa.max, p.id + ': faixa inválida');
});
assert(ORTO.faixaMatch(ORTO.patologias.find(p => p.id === 'omartrose'), 70), 'omartrose devia incluir 70 anos');
assert(!ORTO.faixaMatch(ORTO.patologias.find(p => p.id === 'instabilidade_ombro'), 70), 'instabilidade não devia incluir 70');
assert(!ORTO.faixaMatch(ORTO.patologias.find(p => p.id === 'omartrose'), null), 'sem idade → sem match');

const st = (patId, extra) => {
  const p = ORTO.patologias.find(x => x.id === patId);
  const reg = p.regiao || 'joelho';   // transversais (prótese/neoformação) escolhem-se dentro de uma região qualquer
  return Object.assign({ regiao:reg, ['pat_' + reg]:patId, idade:55, sexo:'m' }, extra);
};
const pat = id => ORTO.patologias.find(x => x.id === id);

// 1. EMERGENTE→SU: tendinite calcificante hiperálgica
assert.equal(E.decide(st('tend_calc', { prio_tend_calc:['hiperalgica'] }), pat('tend_calc')).nivel, 'su');
// 2. MFR: tendinite calcificante sem critério emergente
assert.equal(E.decide(st('tend_calc', {}), pat('tend_calc')).nivel, 'mfr');
// 3. SU: coifa com rutura traumática aguda (protocolo revisto)
assert.equal(E.decide(st('coifa', { prio_coifa:['rutura_traum'] }), pat('coifa')).nivel, 'su');
// 4. P60: coifa jovem desportista
assert.equal(E.decide(st('coifa', { prio_coifa:['jovem_desp'] }), pat('coifa')).nivel, 'p60');
// 5. NORMAL: coifa com conservador ≥6m + AVD + motivado
assert.equal(E.decide(st('coifa', { tratdur:'ge6', crit_normal:['avd','motivado'] }), pat('coifa')).nivel, 'normal');
// 6. SEM CRITÉRIOS: coifa com 3–6m (mínimo 6) → falta cita a duração
const d6 = E.decide(st('coifa', { tratdur:'m3_6', crit_normal:['avd','motivado'] }), pat('coifa'));
assert.equal(d6.nivel, 'sem_criterios');
assert(d6.falta.some(f => f.indexOf('6') !== -1), 'falta deve citar mínimo 6 meses');
// 7. SEMPRE: displasia → mp15 sem chips
assert.equal(E.decide(st('displasia_anca', {}), pat('displasia_anca')).nivel, 'mp15');
// 8. incompleto: sem patologia
assert.equal(E.decide({ regiao:'ombro' }, null).nivel, 'incompleto');
// 9. cascata: SU ganha a P60 (lombar com défice súbito + evolução progressiva)
assert.equal(E.decide(st('lombar', { prio_lombar:['defice_neuro','progressiva'] }), pat('lombar')).nivel, 'su');
// 10. MCDT em falta sinalizados
const dm = E.decide(st('coifa', { tratdur:'ge6', crit_normal:['avd','motivado'], mcdt_coifa:['rx_ombro'] }), pat('coifa'));
assert(dm.mcdtEmFalta.length === 1 && dm.mcdtEmFalta[0].indexOf('Ecografia') !== -1, 'eco em falta');
// 11. aviso etário: displasia com idade adulta
assert(E.decide(st('displasia_anca', { idade:40 }), pat('displasia_anca')).avisos.some(a => /idade/i.test(a)));
// 12. texto de referenciação contém prioridade, patologia e lado
const s12 = st('coifa', { prio_coifa:['rutura_traum'], lado:'dto' });
const dec12 = E.decide(s12, pat('coifa'));
const txt = E.buildText(s12, pat('coifa'), dec12, ORTO);
assert(/EMERGENTE/i.test(txt.texto), 'texto sem prioridade');
assert(/coifa/i.test(txt.texto), 'texto sem patologia');
assert(/direito/i.test(txt.texto.toLowerCase()), 'texto sem lado');
// 13. sem critérios → texto de registo clínico com plano
const s13 = st('coifa', { tratdur:'lt3' });
const t13 = E.buildText(s13, pat('coifa'), E.decide(s13, pat('coifa')), ORTO);
assert.equal(t13.titulo, 'OMBRO — SEM CRITÉRIOS DE REFERENCIAÇÃO', '1.ª linha = região + decisão');
assert(/AVALIAÇÃO: sem critérios/.test(t13.texto), 'devia ser registo clínico (secção AVALIAÇÃO)');
assert(/PLANO/i.test(t13.texto), 'registo sem plano conservador');
// 14. gate criterios: dismetria só com chip >1,5 cm
assert.equal(E.decide(st('dismetria', {}), pat('dismetria')).nivel, 'sem_criterios');
assert.equal(E.decide(st('dismetria', { prio_dismetria:['maior15'] }), pat('dismetria')).nivel, 'normal');
// 15. exigeCrit: Dupuytren sem Hueston não é NORMAL; com Hueston + AVD + motivado é
const dDup1 = E.decide(st('dupuytren', { crit_normal:['avd','motivado'] }), pat('dupuytren'));
assert.equal(dDup1.nivel, 'sem_criterios');
assert(dDup1.falta.some(f => /hueston/i.test(f)), 'falta deve citar Hueston');
assert.equal(E.decide(st('dupuytren', { crit_normal:['avd','motivado','hueston'] }), pat('dupuytren')).nivel, 'normal');
// 16. prótese: sem motivado (requerMotivacao:false) — conservador + AVD chega
assert.equal(E.decide(st('dor_protese', { tratdur:'m3_6', crit_normal:['avd'] }), pat('dor_protese')).nivel, 'normal');
// 17b. MFR → título de referenciação a MFR
const s17b = st('capsulite', {});
const t17b = E.buildText(s17b, pat('capsulite'), E.decide(s17b, pat('capsulite')), ORTO);
assert.equal(t17b.titulo, 'OMBRO — ORIENTAR PARA MFR (NÃO ORTOPEDIA)', '1.ª linha = região + decisão (MFR)');
assert(/ORIENTAÇÃO: Iniciar fisioterapia urgente/.test(t17b.texto), 'texto MFR sem orientação');
// 17. onset em texto: duração 4 meses
const s17 = st('coifa', { prio_coifa:['rutura_traum'], evol_mode:'duration', evol_dur:4, evol_unit:'months' });
assert(/há 4 meses/.test(E.buildText(s17, pat('coifa'), E.decide(s17, pat('coifa')), ORTO).texto), 'evolução em falta no texto');

// 18. IMC com peso/altura no relatório (arredondado a 1 casa)
const s18 = st('gonalgia', { prio_gonalgia:['jovem_desp'], imc:27.68, imc_weight:80, imc_height:170 });
const t18 = E.buildText(s18, pat('gonalgia'), E.decide(s18, pat('gonalgia')), ORTO);
assert(/IMC: 27\.7 kg\/m² \(peso 80 kg, altura 170 cm\)/.test(t18.texto), 'linha de IMC errada: ' + t18.texto.match(/IMC.*/));

// 19. detalhes textuais no relatório (neoformação)
const s19 = st('neoformacao', { det_neoformacao_morfologia:'nódulo duro dorsal ~2 cm', det_neoformacao_crescimento:'estável há 2 anos' });
const t19 = E.buildText(s19, pat('neoformacao'), E.decide(s19, pat('neoformacao')), ORTO);
assert(/Aspeto morfológico da lesão: nódulo duro dorsal ~2 cm\./.test(t19.texto), 'detalhe morfologia em falta');
assert(/Ritmo de crescimento: estável há 2 anos\./.test(t19.texto), 'detalhe crescimento em falta');

// — folheto para o doente —
ORTO.patologias.forEach(p => assert(p.leigo && p.leigo.length > 10, p.id + ': sem explicação leiga'));
ORTO.patologias.forEach(p => (p.tratamento || []).forEach(t =>
  assert(ORTO.tratamentoLeigo[t.value], p.id + '/' + t.value + ': tratamento sem versão leiga')));
// 19b. funcionalidade e grau de incapacidade (item (2) da História Clínica) no relatório
const s19b = st('gonalgia', { func:'marcha limitada a 200 m; sobe escadas com apoio' });
const t19b = E.buildText(s19b, pat('gonalgia'), E.decide(s19b, pat('gonalgia')), ORTO);
assert(/QUADRO CLÍNICO — funcionalidade e grau de incapacidade: marcha limitada a 200 m; sobe escadas com apoio\./.test(t19b.texto),
  'linha de funcionalidade em falta: ' + (t19b.texto.match(/QUADRO.*/) || ''));

// 20. fasceíte sem critérios → plano conservador + exercícios do Anexo 1
const s20 = st('fasceite', { trat_fasceite:['aines'], tratdur:'lt3' });
const f20 = E.buildFolheto(s20, pat('fasceite'), E.decide(s20, pat('fasceite')), ORTO);
assert(/tratamento indicado é conservador/.test(f20.texto), 'intro conservador em falta');
assert(/EXERCÍCIOS DIÁRIOS/i.test(f20.texto) && /toalha/.test(f20.texto), 'exercícios do Anexo 1 em falta');
assert(/pelo menos 6 meses/.test(f20.texto), 'duração mínima em falta no folheto');
assert(/SINAIS DE ALARME/.test(f20.texto), 'sinais de alarme em falta');
// 21. displasia MP15 → intro "muito prioritário"; SU → só urgência, sem plano
const s21 = st('displasia_anca', {});
assert(/muito prioritário/.test(E.buildFolheto(s21, pat('displasia_anca'), E.decide(s21, pat('displasia_anca')), ORTO).texto));
const s21b = st('tend_calc', { prio_tend_calc:['hiperalgica'] });
const f21b = E.buildFolheto(s21b, pat('tend_calc'), E.decide(s21b, pat('tend_calc')), ORTO);
assert(/Serviço de Urgência/.test(f21b.texto) && !/Fisioterapia\./.test(f21b.texto), 'SU não deve ter plano conservador');
assert(!/SINAIS DE ALARME/.test(f21b.texto), 'SU não deve ter sinais de alarme no folheto');
assert(!/volte a marcar consulta/.test(f21b.texto), 'SU não deve ter nota de reavaliação');
// …mas fora do SU mantêm-se (fasceíte sem critérios, cenário 20)
assert(/SINAIS DE ALARME/.test(f20.texto) && /volte a marcar consulta/.test(f20.texto), 'fora do SU o folheto mantém alarmes e reavaliação');

// 22. EMERGENTE → texto sem "MCDT em falta (protocolo)"
const s22 = st('tend_calc', { prio_tend_calc:['hiperalgica'] }); // nenhum MCDT selecionado
const d22 = E.decide(s22, pat('tend_calc'));
assert.equal(d22.nivel, 'su');
assert(d22.mcdtEmFalta.length > 0, 'cenário devia ter MCDT em falta');
assert(!/MCDT em falta/.test(E.buildText(s22, pat('tend_calc'), d22, ORTO).texto), 'EMERGENTE não deve listar MCDT em falta');
// …mas nos restantes níveis continua a aparecer
const s22b = st('coifa', { prio_coifa:['jovem_desp'] });
assert(/MCDT em falta/.test(E.buildText(s22b, pat('coifa'), E.decide(s22b, pat('coifa')), ORTO).texto), 'P60 deve manter MCDT em falta');

// 23. transversais: últimas 2 opções de TODAS as regiões; 1.ª linha do texto = região escolhida
const mods = ORTO.buildModules();
const patFields = mods.find(m => m.id === 'patologia').fields;
ORTO.regioes.forEach(r => {
  const f = patFields.find(x => x.id === 'pat_' + r.id);
  assert(f, 'sem campo de patologia para ' + r.id);
  const vals = f.options.map(o => o.value);
  assert.deepEqual(vals.slice(-2), ['dor_protese', 'neoformacao'], r.id + ': transversais não são as 2 últimas');
});
const s23 = { regiao:'joelho', pat_joelho:'neoformacao', idade:70 };
const t23 = E.buildText(s23, pat('neoformacao'), E.decide(s23, pat('neoformacao')), ORTO);
assert(/^JOELHO — NORMAL/.test(t23.titulo), 'neoformação no joelho → 1.ª linha JOELHO — NORMAL: ' + t23.titulo);
assert(/MOTIVO: Neoformação/.test(t23.texto), 'motivo deve manter a patologia');

// 24. visibilidade condicional por IMC: perda ponderal só se IMC>25 (ou desconhecido)
const s24a = st('gonalgia', { imc:22, trat_gonalgia:['analg','perda_ponderal'], tratdur:'lt3' });
const d24a = E.decide(s24a, pat('gonalgia'));
const t24a = E.buildText(s24a, pat('gonalgia'), d24a, ORTO);
assert(!/Perda ponderal/.test(t24a.texto), 'IMC 22: perda ponderal não deve aparecer no texto (nem selecionada, nem no PLANO)');
const f24a = E.buildFolheto(s24a, pat('gonalgia'), d24a, ORTO);
assert(!/Perda de peso/.test(f24a.texto), 'IMC 22: folheto sem referência a excesso de peso');
const s24b = st('gonalgia', { imc:31, trat_gonalgia:['perda_ponderal'], tratdur:'lt3' });
const t24b = E.buildText(s24b, pat('gonalgia'), E.decide(s24b, pat('gonalgia')), ORTO);
assert(/Perda ponderal/.test(t24b.texto), 'IMC 31: perda ponderal deve aparecer');
const s24c = st('gonalgia', { tratdur:'lt3' }); // IMC desconhecido → PLANO inclui
assert(/Perda ponderal/.test(E.buildText(s24c, pat('gonalgia'), E.decide(s24c, pat('gonalgia')), ORTO).texto),
  'IMC desconhecido: perda ponderal mantém-se no plano');
// 25. visibilidade condicional por idade: critério "Varo > 3 anos" ignorado num doente de 2 anos
const s25 = st('varo_valgo', { idade:2, prio_varo_valgo:['varo3'] });
const d25 = E.decide(s25, pat('varo_valgo'));
assert.equal(d25.nivel, 'sem_criterios', '2 anos: varo3 invisível não pode dar NORMAL');
assert(!d25.falta.some(f => /Varo em criança/.test(f)), '2 anos: varo3 não deve constar do "em falta"');
assert.equal(E.decide(st('varo_valgo', { idade:5, prio_varo_valgo:['varo3'] }), pat('varo_valgo')).nivel, 'normal',
  '5 anos: varo3 visível dá NORMAL');

// 26. evolução < 3 meses → duração derivada 'lt3' (sem pergunta): texto mostra "< 3 meses" e falta a duração mínima
const s26 = st('gonalgia', { evol:8, trat_gonalgia:['analg'] });   // 8 semanas de evolução, AINEs feitos, sem tratdur
const d26 = E.decide(s26, pat('gonalgia'));
assert.equal(d26.nivel, 'sem_criterios');
assert(d26.falta.some(f => /duração mínima de 3 meses/.test(f)), 'evol 8sem: falta a duração mínima');
assert(/\(< 3 meses\)\./.test(E.buildText(s26, pat('gonalgia'), d26, ORTO).texto), 'texto deve mostrar duração derivada "< 3 meses"');
// sem tratamentos feitos, não inventa duração
const s26b = st('gonalgia', { evol:8 });
assert(/TRATAMENTO PRÉVIO: não efetuado\./.test(E.buildText(s26b, pat('gonalgia'), E.decide(s26b, pat('gonalgia')), ORTO).texto));
// 27. alarmes do folheto condicionais por região
const s27a = st('lombar', {});
assert(/dor de costas/.test(E.buildFolheto(s27a, pat('lombar'), E.decide(s27a, pat('lombar')), ORTO).texto),
  'coluna: alarme de esfíncteres deve aparecer');
const s27b = st('gonalgia', { tratdur:'lt3' });
assert(!/dor de costas/.test(E.buildFolheto(s27b, pat('gonalgia'), E.decide(s27b, pat('gonalgia')), ORTO).texto),
  'joelho: alarme de esfíncteres não deve aparecer');
const s27c = st('escoliose', {});
assert(/Na criança: recusa súbita/.test(E.buildFolheto(s27c, pat('escoliose'), E.decide(s27c, pat('escoliose')), ORTO).texto),
  'infantil: alarme pediátrico deve aparecer');

// 28. PROTOCOLO REVISTO (Critérios referenciação.docx)
// coifa: rutura traumática aguda passou a EMERGENTE
assert.equal(E.decide(st('coifa', { prio_coifa:['rutura_traum'] }), pat('coifa')).nivel, 'su',
  'coifa: rutura traumática deve ser SU no protocolo revisto');
// coluna: sem escalão de 15 dias; fratura em RX/TAC e cauda equina são SU
['cervical','lombar'].forEach(id => {
  const p = pat(id);
  assert(!p.prioridade.some(c => c.nivel === 'mp15'), id + ': não deve ter chips MP15');
  assert.equal(p.minConservadorMeses, 3, id + ': duração mínima passou a 3 meses');
  assert(p.prioridade.some(c => c.value === 'fratura_rx' && c.nivel === 'su'), id + ': falta fratura em RX/TAC (SU)');
});
assert(pat('lombar').prioridade.some(c => c.value === 'cauda_equina' && c.nivel === 'su'), 'lombar: falta cauda equina (SU)');
assert.equal(pat('lombar').nome, 'Dor lombar/dorsolombar');
assert.equal(E.decide(st('lombar', { prio_lombar:['cauda_equina'] }), pat('lombar')).nivel, 'su');
// fratura osteoporótica removida do protocolo
assert(!ORTO.patologias.some(p => p.id === 'fratura_osteop'), 'fratura osteoporótica deve sair do schema');
// patologias novas da anca
const cs = pat('coxalgia_subita'), dl = pat('dor_lateral_coxa');
// (protocolo 2026: passou a "referenciar sempre" → SU mesmo sem assinalar o critério)
assert(cs && cs.regiao === 'anca' && cs.normalGate === 'sempre' && cs.nivelSempre === 'su', 'lesão musculotendinosa: gate errado');
assert.equal(E.decide(st('coxalgia_subita', {}), cs).nivel, 'su', 'lesão musculotendinosa: sempre SU');
assert(dl && dl.regiao === 'anca' && dl.normalGate === 'padrao' && dl.minConservadorMeses === 3, 'dor lateral da coxa em falta/config errada');
assert.equal(E.decide(st('dor_lateral_coxa', { tratdur:'m3_6', crit_normal:['avd','motivado'] }), dl).nivel, 'normal');
// coxalgia do adulto jovem: achado "ressalto" saiu do doente tipo
assert(!pat('coxalgia_jovem').doenteTipo.some(o => o.value === 'ressalto'), 'ressalto deve sair do doente tipo');
// dismetria: nota de vigilância substitui "referenciar sempre"
assert(pat('dismetria').notas.some(n => /Vigilância se não cumprir/.test(n)), 'dismetria: nota revista em falta');

// 29. PROTOCOLO 2026 (Critérios referenciação CE Ortopedia 2026)
assert.equal(ORTO.patologias.length, 40, '40 patologias, como no documento');
// epifisiólise passou a EMERGENTE
assert.equal(E.decide(st('epifisiolise', { idade:12 }), pat('epifisiolise')).nivel, 'su', 'epifisiólise: SU');
// dedo em mola: patologia nova em punho e mão
const dm2 = pat('dedo_mola');
assert(dm2 && dm2.regiao === 'punho_mao' && dm2.minConservadorMeses === 3, 'dedo em mola em falta');
assert.equal(E.decide(st('dedo_mola', { prio_dedo_mola:['bloqueado'] }), dm2).nivel, 'su', 'dedo bloqueado → SU');
assert.equal(E.decide(st('dedo_mola', { tratdur:'m3_6', crit_normal:['avd','motivado'] }), dm2).nivel, 'normal');
// coluna: sem "súbito"; P60 sem "no último mês"
['cervical','lombar'].forEach(id => {
  assert(!pat(id).prioridade.some(c => /súbito|último mês/.test(c.label)), id + ': texto antigo nos critérios');
});
// trabalhador manual pesado só na coifa e na De Quervain
assert(/trabalhador manual pesado/.test(pat('coifa').prioridade.find(c => c.value === 'jovem_desp').label));
assert(/trabalhador manual pesado/.test(pat('dequervain').prioridade.find(c => c.value === 'jovem_desp').label));
assert(!/trabalhador manual/.test(pat('gonalgia').prioridade.find(c => c.value === 'jovem_desp').label));
// MFR: orientação específica da tendinite calcificante
assert(/apenas os utentes que tenham essa indicação por MFR/.test(E.decide(st('tend_calc', {}), pat('tend_calc')).motivo));
// MCDT condicionais: não entram em "em falta", aparecem à parte
const dC = E.decide(st('cervical', {}), pat('cervical'));
assert(dC.mcdtEmFalta.length === 1 && /Raio-X coluna cervical/.test(dC.mcdtEmFalta[0]), 'cervical: só o Rx em falta');
assert(dC.mcdtCondicionais.length === 1 && /TAC cervical se ausência de melhoria/.test(dC.mcdtCondicionais[0]), 'cervical: TAC condicional');
const tC = E.buildText(st('cervical', {}), pat('cervical'), dC, ORTO).texto;
assert(/MCDT em falta \(protocolo\): Raio-X/.test(tC) && !/MCDT em falta[^\n]*TAC/.test(tC), 'TAC não pode estar em falta');
assert(/MCDT condicionais \(protocolo\): TAC cervical/.test(tC), 'linha de condicionais em falta');
// "diagnóstico clínico" não é exame em falta
assert.equal(E.decide(st('dupuytren', {}), pat('dupuytren')).mcdtEmFalta.length, 0, 'dupuytren: nada em falta');
// SU: nem em falta nem condicionais
const tSU = E.buildText(st('cervical', { prio_cervical:['defice_neuro'] }), pat('cervical'), E.decide(st('cervical', { prio_cervical:['defice_neuro'] }), pat('cervical')), ORTO).texto;
assert(!/MCDT (em falta|condicionais)/.test(tSU), 'SU sem linhas de MCDT a pedir');
// talonete de gel (fasceíte) e crioterapia acrescentada
assert(pat('fasceite').tratamento.some(t => t.label === 'Talonete calcâneo de gel'));
['epicondilite','gonalgia','fasceite','aquiles'].forEach(id =>
  assert(pat(id).tratamento.some(t => t.value === 'crioterapia'), id + ': crioterapia em falta'));
// exercícios da fasceíte mantidos (conteúdo adicional, decisão de 2026-12-16), sem dizer que são do protocolo
assert(!/Anexo 1/.test(ORTO.anexo1.titulo), 'título dos exercícios não deve citar o Anexo 1');

// 30. CIRCUITO DE URGÊNCIA (a partir de 2026-12-21) e seguimento pós-artroplastia
const sSU = st('cervical', { prio_cervical:['defice_neuro'] });
const dSU = E.decide(sSU, pat('cervical'));
assert.equal(E.NIVEL[dSU.nivel].label, 'EMERGENTE (SU)');
const tSU2 = E.buildText(sSU, pat('cervical'), dSU, ORTO).texto;
assert(/CIRCUITO: Contacto telefónico prévio com o ortopedista de urgência/.test(tSU2), 'SU: falta a instrução do circuito');
assert(/Se não for possível o contacto, enviar ao SU/.test(tSU2), 'SU: falta a regra se o contacto falhar');
assert(!/Discutido com/.test(tSU2), 'sem discutido preenchido não há linha');
const sSU3 = Object.assign({}, sSU, { discutido:'ortopedista de urgência, 21/12, aceita no SU' });
assert(/Discutido com: ortopedista de urgência, 21\/12, aceita no SU\./.test(E.buildText(sSU3, pat('cervical'), dSU, ORTO).texto));
const sNorm = st('coifa', { tratdur:'ge6', crit_normal:['avd','motivado'], discutido:'x' });
assert(!/CIRCUITO|Discutido/.test(E.buildText(sNorm, pat('coifa'), E.decide(sNorm, pat('coifa')), ORTO).texto), 'circuito só no SU');
assert(/vai contactar o ortopedista de urgência/.test(E.buildFolheto(sSU, pat('cervical'), dSU, ORTO).texto), 'folheto SU');
// prótese: alterações radiográficas progressivas → PRIORITÁRIO
assert.equal(E.decide(st('dor_protese', { prio_dor_protese:['rx_progressiva'] }), pat('dor_protese')).nivel, 'p60');
assert(pat('dor_protese').notas.some(n => /separador «Seguimento após artroplastia»/.test(n)), 'nota da prótese remete para o separador');

console.log('OK — todos os testes passaram');
