// Testes automatizados do motor de cálculo (custo, precificação, Simples
// Nacional, ponto de equilíbrio, custo de colaborador) — rodando direto
// contra o arquivo real usado pelo painel.html (app/pricing-engine.js),
// não uma cópia à parte. Se alguém mudar uma fórmula lá, esses testes
// refletem a mudança automaticamente.
//
//   node --test tests/pricing-engine.test.js
//
const test = require('node:test');
const assert = require('node:assert/strict');
const engine = require('../app/pricing-engine');

// O motor real lê os dados de uma variável global `state` (o mesmo jeito que
// funciona dentro do navegador, onde várias <script> tags compartilham o
// mesmo escopo global). Cada teste monta o `state` mínimo que precisa antes
// de chamar as funções.
function resetState(overrides){
  global.state = Object.assign({
    insumos: [],
    bases: [],
    produtos: [],
    canaisVenda: [{id:'salao', nome:'Salão', principal:true, taxas:[]}],
    custoFixo: {
      pessoalModo:'manual', pessoal:[], despesasGerais:[], parcelas:[],
      variaveis:[], faturamentoMeses:[], simplesNacional:{ativo:false, anexo:'I', rbt12:0},
    },
  }, overrides);
}

// ---------------------------------------------------------------------------
test('fatorConversao: converte Quilo->Grama e Litro->ML por 1000, senão 1', () => {
  assert.equal(engine.fatorConversao('QUILO', 'Grama'), 1000);
  assert.equal(engine.fatorConversao('LITRO', 'ML'), 1000);
  assert.equal(engine.fatorConversao('UNIDADE', 'Unidade'), 1);
});

test('mediaFaturamento: ignora meses vazios/zerados (como AVERAGEIF)', () => {
  assert.equal(engine.mediaFaturamento([10000, 0, 20000, null]), 15000);
  assert.equal(engine.mediaFaturamento([]), 0);
});

// ---------------------------------------------------------------------------
test('custoItens: soma custoMedida x quantidade de cada linha', () => {
  resetState({ insumos: [
    { id: 'ins-queijo', custoMedida: 0.05 },
    { id: 'ins-pao', custoMedida: 2 },
  ]});
  const { total, temAlerta } = engine.custoItens([
    { tipo: 'insumo', refId: 'ins-queijo', qtde: 100 },
    { tipo: 'insumo', refId: 'ins-pao', qtde: 1 },
  ]);
  assert.equal(total, 100 * 0.05 + 1 * 2);
  assert.equal(temAlerta, false);
});

test('custoItens: marca temAlerta quando o insumo referenciado não existe mais', () => {
  resetState({ insumos: [] });
  const { total, temAlerta } = engine.custoItens([{ tipo: 'insumo', refId: 'sumiu', qtde: 10 }]);
  assert.equal(total, 0);
  assert.equal(temAlerta, true);
});

test('custoProduto: soma itens + embalagem + outros, dividido pelo rendimento', () => {
  resetState({ insumos: [
    { id: 'ins-queijo', custoMedida: 0.05 },
    { id: 'ins-saco', custoMedida: 0.3 },
  ]});
  const produto = {
    id: 'prod1', rendimentoQtde: 2,
    itens: [{ tipo: 'insumo', refId: 'ins-queijo', qtde: 100 }],
    itensEmbalagem: [{ tipo: 'insumo', refId: 'ins-saco', qtde: 2 }],
    outros: 1,
  };
  const r = engine.custoProduto(produto);
  assert.equal(r.custoTotal, 6.6); // 5 (queijo) + 0.6 (2 sacos) + 1 (outros)
  assert.equal(r.custoPorUnidade, 3.3);
});

test('custoProduto: propaga custo de um combo que usa outro produto como item', () => {
  resetState({
    insumos: [{ id: 'ins-queijo', custoMedida: 0.05 }, { id: 'ins-pao', custoMedida: 2 }],
    produtos: [{ id: 'pastel-base', rendimentoQtde: 1, itens: [{ tipo: 'insumo', refId: 'ins-queijo', qtde: 50 }], itensEmbalagem: [], outros: 0 }],
  });
  const combo = {
    id: 'combo1', rendimentoQtde: 1,
    itens: [{ tipo: 'produto', refId: 'pastel-base', qtde: 2 }, { tipo: 'insumo', refId: 'ins-pao', qtde: 1 }],
    itensEmbalagem: [], outros: 0,
  };
  assert.equal(engine.custoProduto(combo).custoTotal, 2 * 2.5 + 1 * 2); // 7
});

test('custoProduto: combo que referencia a si mesmo não trava em loop infinito', () => {
  const p = { id: 'auto-ref', rendimentoQtde: 1, itens: [], itensEmbalagem: [], outros: 0 };
  p.itens.push({ tipo: 'produto', refId: 'auto-ref', qtde: 1 });
  resetState({ produtos: [p] });
  assert.equal(engine.custoProduto(p).temAlerta, true);
});

// ---------------------------------------------------------------------------
test('calcularPerdaBase: detecta quando o rendimento declarado é bem menor que os insumos usados', () => {
  resetState({ insumos: [{ id: 'ins-farinha', medida: 'Grama', custoMedida: 0.005 }] });
  const base = { rendimentoQtde: 0.8, rendimentoUnidade: 'QUILO', itens: [{ insumoId: 'ins-farinha', qtde: 1000 }] };
  const perda = engine.calcularPerdaBase(base);
  assert.ok(perda.perdaPct > 0.15);
});

// ---------------------------------------------------------------------------
test('custoColaborador: CLT com 13º, férias e FGTS', () => {
  const c = { salario: 3000, valeTransporte: 200, recebe13: true, recebeFerias: true, clt: true, outrosEncargosPct: 0 };
  const esperado = 3000 + 200 + (3000 / 12) + (3000 * (4 / 3) / 12) + (3000 * 0.08);
  assert.ok(Math.abs(engine.custoColaborador(c) - esperado) < 0.01);
});

// ---------------------------------------------------------------------------
test('pontoEquilibrio: custo fixo dividido por (1 - % custo variável), lido do state', () => {
  resetState({
    custoFixo: {
      pessoalModo:'manual', pessoal:[{valor:10000}], despesasGerais:[], parcelas:[],
      variaveis:[{tipo:'percentual', valor:0.4}], faturamentoMeses:[20000],
      simplesNacional:{ativo:false},
    },
  });
  // custo fixo = 10000; % variável = 40% -> ponto de equilíbrio = 10000/0.6
  assert.ok(Math.abs(engine.pontoEquilibrio() - (10000/0.6)) < 0.01);
});

// ---------------------------------------------------------------------------
test('calcularAliquotaSimples: Anexo I, RBT12 R$500.000 -> ~6,73% efetivo (3ª faixa)', () => {
  const r = engine.calcularAliquotaSimples('I', 500000);
  assert.equal(r.faixaNum, 3);
  assert.ok(Math.abs(r.aliqEfetiva - 0.0673) < 0.001);
});

test('calcularAliquotaSimples: acima de R$4,8 milhões sinaliza excedeLimite', () => {
  assert.equal(engine.calcularAliquotaSimples('I', 5000000).excedeLimite, true);
});

// ---------------------------------------------------------------------------
test('precificarCanal: soma taxa do canal + custo fixo + margem de lucro no preço sugerido', () => {
  resetState({
    insumos: [{ id: 'ins-queijo', custoMedida: 1 }],
    canaisVenda: [{ id:'ifood', nome:'iFood', principal:true, taxas:[{nome:'Comissão', valor:0.27}] }],
    custoFixo: { pessoalModo:'manual', pessoal:[], despesasGerais:[], parcelas:[], variaveis:[], faturamentoMeses:[], simplesNacional:{ativo:false} },
  });
  const produto = { id:'p1', rendimentoQtde:1, itens:[{tipo:'insumo', refId:'ins-queijo', qtde:10}], itensEmbalagem:[], outros:0, pricing:{lucroPct:0.2, precosPraticados:{}} };
  const r = engine.precificarCanal(produto, 'ifood');
  // custo=10; soma% = 27% (comissão) + 0% (sem custo fixo, faturamento=0) + 20% (lucro) = 47%
  assert.ok(Math.abs(r.somaPct - 0.47) < 0.0001);
  assert.ok(Math.abs(r.precoSugerido - (10/(1-0.47))) < 0.01);
});
