// ============================================================================
// pricing-engine.js
//
// Motor de cálculo do Painel de Precificação: custo de insumo -> ficha
// técnica -> produto, preço sugerido por canal de venda, ponto de
// equilíbrio, custo de colaborador e Simples Nacional.
//
// Este arquivo não manipula tela (DOM) nem Firebase — só lê o objeto
// `state` (definido em app.js) e devolve números. Isso é o que permite
// os testes automatizados em /tests rodarem direto contra este arquivo,
// sem precisar carregar o app inteiro no navegador.
//
// Carregado antes de app.js no painel.html (<script src="app/pricing-engine.js">),
// então as funções abaixo já existem quando app.js começa a usá-las.
// ============================================================================

// Average of the informed months only (ignores empty/zero months) — mirrors
// the original spreadsheet's AVERAGEIF(">0") behaviour.
function mediaFaturamento(meses){
  const informados = (meses||[]).filter(v=>v>0);
  if(informados.length===0) return 0;
  return informados.reduce((s,v)=>s+v,0)/informados.length;
}

// Converte a unidade de compra (Quilo/Litro/Unidade) pra unidade de uso
// (Grama/ML/Unidade) — ex: comprou 1 Quilo, usa em Gramas na receita, então
// o fator é 1000.
function fatorConversao(unidCompra, medida){
  const u = (unidCompra||'').toUpperCase();
  const m = (medida||'').toUpperCase();
  if(u==='QUILO' && m==='GRAMA') return 1000;
  if(u==='LITRO' && m==='ML') return 1000;
  return 1;
}

// ===================== LOOKUPS =====================
function getInsumo(id){ return state.insumos.find(i=>i.id===id); }
function getBase(id){ return state.bases.find(b=>b.id===id); }
function getProduto(id){ return state.produtos.find(p=>p.id===id); }

// ===================== CALCULATION ENGINE =====================
// Cost of a list of {tipo:'insumo'|'produto', refId, qtde} lines.
// `visited` guards against a combo referencing itself (directly or indirectly).
function custoItens(itens, visited){
  visited = visited || new Set();
  let total = 0;
  let temAlerta = false;
  itens.forEach(it=>{
    if(it.tipo==='produto'){
      const ref = getProduto(it.refId);
      if(!ref || visited.has(ref.id)){ temAlerta = true; return; }
      const sub = custoProduto(ref, visited);
      if(sub.temAlerta) temAlerta = true;
      total += sub.custoPorUnidade * (it.qtde||0);
    }else{
      // Bases (fichas técnicas) still store their lines as {insumoId, qtde};
      // produto lines use {tipo, refId, qtde}. Accept either shape here.
      const ins = getInsumo(it.refId || it.insumoId);
      if(!ins){ temAlerta = true; return; }
      if(ins.naoCadastrado) temAlerta = true;
      total += (ins.custoMedida||0) * (it.qtde||0);
    }
  });
  return { total, temAlerta };
}

function custoBase(base){
  const { total, temAlerta } = custoItens(base.itens);
  const rend = base.rendimentoQtde || 1;
  return { custoTotal: total, custoPorUnidade: rend ? total/rend : 0, temAlerta };
}

// % de perda no preparo: compara o rendimento da receita com a soma dos
// insumos usados na mesma medida (peso ou volume). Só soma insumos cuja
// medida bate com a do rendimento — não dá pra comparar grama com unidade.
function medidaEsperadaRendimento(rendimentoUnidade){
  const u = (rendimentoUnidade||'').toUpperCase();
  if(u==='QUILO') return 'Grama';
  if(u==='LITRO') return 'ML';
  return 'Unidade';
}
function calcularPerdaBase(base){
  const medidaEsperada = medidaEsperadaRendimento(base.rendimentoUnidade);
  let totalCompativel = 0;
  let algumCompativel = false;
  base.itens.forEach(it=>{
    const ins = getInsumo(it.insumoId || it.refId);
    if(ins && ins.medida===medidaEsperada){
      totalCompativel += (it.qtde||0);
      algumCompativel = true;
    }
  });
  if(!algumCompativel || totalCompativel<=0) return null;
  const fator = fatorConversao(base.rendimentoUnidade, medidaEsperada);
  const rendimentoNaMedida = (base.rendimentoQtde||0) * fator;
  const perdaPct = 1 - (rendimentoNaMedida/totalCompativel);
  return { perdaPct, totalCompativel, rendimentoNaMedida, medida: medidaEsperada };
}

function custoProduto(produto, visited){
  visited = visited || new Set();
  visited.add(produto.id);
  const { total, temAlerta } = custoItens(produto.itens, visited);
  // Embalagens vinculadas (sacos, caixas, guardanapo...) somam ao custo do
  // produto do mesmo jeito que os ingredientes — só ficam numa lista separada
  // na tela para não misturar com a ficha técnica de preparo.
  const embalagem = custoItens(produto.itensEmbalagem||[], visited);
  const custoTotal = total + embalagem.total + (produto.outros||0);
  const rend = produto.rendimentoQtde || 1;
  return { custoTotal, custoPorUnidade: rend ? custoTotal/rend : custoTotal, temAlerta: temAlerta||embalagem.temAlerta };
}

// Recompute every base's linked insumo custoMedida (2 passes to allow base-of-base refs)
function recalcBases(){
  for(let pass=0; pass<2; pass++){
    state.bases.forEach(base=>{
      const { custoPorUnidade } = custoBase(base); // cost per rendimento unit (kg/litro/unidade)
      const medida = medidaFromUnidade(base.rendimentoUnidade);
      const fator = fatorConversao(base.rendimentoUnidade, medida);
      // custoPorUnidade is priced per QUILO/LITRO/UNIDADE (the rendimento unit),
      // but insumos are consumed in Grama/ML/Unidade — convert so the two agree
      // (e.g. R$/kg ÷ 1000 = R$/g), or a base with a kg rendimento would look
      // 1000x more expensive than it really is everywhere it's used as an insumo.
      const custoPorMedida = fator ? custoPorUnidade/fator : custoPorUnidade;
      let ins = state.insumos.find(i=>i.recipeId===base.id);
      if(!ins){
        ins = {
          id: uid('ins'), nome: base.nome, tipo:'Preparado',
          precoCompra:0, quantoVem:1, unidQuantoVem:base.rendimentoUnidade,
          medida,
          custoMedida: custoPorMedida, recipeId: base.id
        };
        state.insumos.push(ins);
      }else{
        ins.nome = base.nome;
        ins.custoMedida = custoPorMedida;
        ins.medida = medida;
      }
    });
  }
}

function medidaFromUnidade(u){
  if(!u) return 'Unidade';
  const s = u.toUpperCase();
  if(s.includes('QUILO')||s.includes('KG')||s.includes('GRAMA')) return 'Grama';
  if(s.includes('LITRO')||s.includes('ML')) return 'ML';
  return 'Unidade';
}

// ---- Helpers over the itemized Custo Fixo model ----
function somaLinhas(lines){ return (lines||[]).reduce((s,l)=>s+(parseFloat(l.valor)||0),0); }

// Monthly cost of one colaborador: base pay + benefits + provisioned 13º/férias
// (paid once a year, so spread 1/12 into the monthly figure) + CLT charges
// (FGTS 8% is the standard rate; "outros encargos %" is left for the user's
// accountant to fill in, since INSS patronal etc. depends on the tax regime).
function custoColaborador(c){
  const salario = c.salario||0;
  const base = salario + (c.valeTransporte||0) + (c.outrosBeneficios||0);
  const decimo = c.recebe13 ? salario/12 : 0;
  const ferias = c.recebeFerias ? salario*(4/3)/12 : 0;
  const fgts = c.clt ? salario*0.08 : 0;
  const outrosEncargos = c.clt ? salario*(c.outrosEncargosPct||0) : 0;
  return base + decimo + ferias + fgts + outrosEncargos;
}

function totalColaboradoresAtivos(){
  return state.colaboradores.filter(c=>c.status!=='Desligado').reduce((s,c)=>s+custoColaborador(c),0);
}

// "Pessoal" total respects the mode chosen in Custos Fixos: either the
// free-form manual lines, or the sum of active colaboradores.
function totalPessoal(){
  return state.custoFixo.pessoalModo==='automatico' ? totalColaboradoresAtivos() : somaLinhas(state.custoFixo.pessoal);
}

function tempoDeEmpresa(dataAdmissao, dataFim){
  if(!dataAdmissao) return '—';
  const inicio = new Date(dataAdmissao+'T00:00:00');
  const fim = dataFim ? new Date(dataFim+'T00:00:00') : new Date();
  if(isNaN(inicio.getTime())) return '—';
  let meses = (fim.getFullYear()-inicio.getFullYear())*12 + (fim.getMonth()-inicio.getMonth());
  if(fim.getDate() < inicio.getDate()) meses--;
  if(meses<0) return '—';
  const anos = Math.floor(meses/12);
  const restoMeses = meses%12;
  if(anos===0) return `${restoMeses} ${restoMeses===1?'mês':'meses'}`;
  if(restoMeses===0) return `${anos} ${anos===1?'ano':'anos'}`;
  return `${anos} ${anos===1?'ano':'anos'} e ${restoMeses} ${restoMeses===1?'mês':'meses'}`;
}

function totalCustosFixos(){
  const cf = state.custoFixo;
  return totalPessoal()+somaLinhas(cf.despesasGerais)+somaLinhas(cf.parcelas);
}

// ---- Simples Nacional: cálculo automático da alíquota efetiva ----
// Tabelas vigentes (2026) dos Anexos I (Comércio) e III (Serviços), conforme
// a Resolução CGSN nº 140/2018. Pastelarias, lanchonetes e restaurantes com
// preparo próprio e venda direta ao consumidor se enquadram, via de regra,
// no Anexo I — mas o enquadramento correto depende do CNAE, então deixamos
// o Anexo III disponível também, para quem o contador orientar diferente.
const TABELA_SIMPLES_ANEXO_I = [
  {ate:180000,    aliq:0.0400, pd:0},
  {ate:360000,    aliq:0.0730, pd:5940},
  {ate:720000,    aliq:0.0950, pd:13860},
  {ate:1800000,   aliq:0.1070, pd:22500},
  {ate:3600000,   aliq:0.1430, pd:87300},
  {ate:4800000,   aliq:0.1900, pd:378000},
];
const TABELA_SIMPLES_ANEXO_III = [
  {ate:180000,    aliq:0.0600, pd:0},
  {ate:360000,    aliq:0.1120, pd:9360},
  {ate:720000,    aliq:0.1350, pd:17640},
  {ate:1800000,   aliq:0.1600, pd:35640},
  {ate:3600000,   aliq:0.2100, pd:125640},
  {ate:4800000,   aliq:0.3300, pd:648000},
];
// RBT12 = receita bruta acumulada nos últimos 12 meses. Fórmula oficial:
// alíquota efetiva = (RBT12 × alíquota nominal da faixa − parcela a deduzir) / RBT12
function calcularAliquotaSimples(anexo, rbt12){
  if(!rbt12 || rbt12<=0) return null;
  if(rbt12 > 4800000) return {excedeLimite:true};
  const tabela = anexo==='III' ? TABELA_SIMPLES_ANEXO_III : TABELA_SIMPLES_ANEXO_I;
  const idx = tabela.findIndex(f=>rbt12<=f.ate);
  const faixa = tabela[idx>=0?idx:tabela.length-1];
  const aliqEfetiva = Math.max((rbt12*faixa.aliq - faixa.pd)/rbt12, 0);
  return {faixaNum:idx+1, aliqNominal:faixa.aliq, pd:faixa.pd, aliqEfetiva};
}
// % efetivo do Simples a somar aos custos variáveis, só quando o cálculo
// automático estiver ligado (senão o usuário controla isso manualmente,
// como uma linha comum em "Custos variáveis").
function simplesNacionalPct(){
  const sn = state.custoFixo.simplesNacional;
  if(!sn || !sn.ativo) return 0;
  const r = calcularAliquotaSimples(sn.anexo, sn.rbt12);
  return (r && !r.excedeLimite) ? r.aliqEfetiva : 0;
}

// Sum of % based variable cost lines (CMV, taxa de cartão, comissão, impostos, perdas...)
// Usado só pro ponto de equilíbrio — não entra na fórmula de preço de cada
// produto. Se algo aqui deveria pesar no preço de venda (ex: comissão de um
// canal específico), cadastre como taxa daquele canal em Canais de Venda —
// é o que a fórmula de precificação realmente usa.
function totalCustosVariaveisPct(){
  const cf = state.custoFixo;
  const manual = (cf.variaveis||[]).filter(v=>v.tipo==='percentual').reduce((s,v)=>s+(parseFloat(v.valor)||0),0);
  return manual + simplesNacionalPct();
}
function totalCustosVariaveisValor(){
  const cf = state.custoFixo;
  return (cf.variaveis||[]).filter(v=>v.tipo==='valor').reduce((s,v)=>s+(parseFloat(v.valor)||0),0);
}

// Global % custo fixo derived from Custo Fixo tab
function custoFixoPct(){
  const cf = state.custoFixo;
  const fat = mediaFaturamento(cf.faturamentoMeses);
  return fat > 0 ? totalCustosFixos()/fat : 0;
}

function pontoEquilibrio(){
  const totalFixo = totalCustosFixos();
  const outros = totalCustosVariaveisPct();
  const denom = 1 - outros;
  return denom > 0 ? totalFixo/denom : 0;
}

// Full pricing calc for a produto, for a given sales channel ('salao' | 'ifood').
// ===================== CANAIS DE VENDA =====================
function getCanal(id){ return state.canaisVenda.find(c=>c.id===id); }
function getCanalPrincipal(){ return state.canaisVenda.find(c=>c.principal) || state.canaisVenda[0]; }
function somaTaxasCanal(canal){ return canal ? (canal.taxas||[]).reduce((s,t)=>s+(parseFloat(t.valor)||0),0) : 0; }

// Full pricing calc for a produto, for one sales channel. Each channel carries
// its own list of named fees (cartão, comissão etc.) — a fee that doesn't
// apply to a channel (e.g. card fee on iFood) simply isn't in that channel's list.
function precificarCanal(produto, canalId, overrides){
  const canal = getCanal(canalId);
  const p = Object.assign({}, produto.pricing, overrides||{});
  const { custoTotal } = custoProduto(produto);
  const cfPct = p.incluirCustoFixo===false ? 0 : custoFixoPct();
  const taxasCanalPct = somaTaxasCanal(canal);
  const somaPct = taxasCanalPct+cfPct+(p.lucroPct||0);
  const margemBruta = somaPct < 1 ? 1/(1-somaPct) : null;
  const precoSugerido = margemBruta ? custoTotal*margemBruta : null;
  const lucroSugeridoRS = precoSugerido!=null ? precoSugerido*(p.lucroPct||0) : null;
  const precoPraticado = (p.precosPraticados && p.precosPraticados[canalId]) || 0;
  const custosPctSemLucro = taxasCanalPct+cfPct;
  const lucroPraticadoRS = precoPraticado>0 ? (precoPraticado - custoTotal - precoPraticado*custosPctSemLucro) : null;
  const lucroPraticadoPct = (precoPraticado>0 && lucroPraticadoRS!=null) ? lucroPraticadoRS/precoPraticado : null;
  const precoZeroLucro = custosPctSemLucro < 1 ? custoTotal/(1-custosPctSemLucro) : null;
  return {
    canalId, canalNome: canal?canal.nome:'—', taxasCanalPct, custoTotal, cfPct, somaPct, margemBruta, precoSugerido, lucroSugeridoRS,
    precoPraticado, lucroPraticadoRS, lucroPraticadoPct, precoZeroLucro
  };
}

// Every active channel at once, keyed by canal id.
function precificar(produto, overrides){
  const out = {};
  state.canaisVenda.forEach(canal=>{ out[canal.id] = precificarCanal(produto, canal.id, overrides); });
  return out;
}
// The "reference" channel used for rankings, the menu-engineering matrix, and
// Prime Cost — defaults to whichever channel is marked principal (Salão).
function precificarPrincipal(produto, overrides){
  return precificarCanal(produto, getCanalPrincipal().id, overrides);
}

// ============================================================================
// Isso não afeta o navegador (lá `module` não existe, então esse bloco nunca
// roda) — mas permite que os testes automatizados em /tests façam
// `require('../app/pricing-engine.js')` e chamem essas mesmas funções direto,
// sem precisar de uma cópia separada só pra teste.
// ============================================================================
if(typeof module !== 'undefined' && module.exports){
  module.exports = {
    mediaFaturamento, fatorConversao,
    getInsumo, getBase, getProduto,
    custoItens, custoBase, medidaEsperadaRendimento, calcularPerdaBase, custoProduto, recalcBases,
    medidaFromUnidade, somaLinhas, custoColaborador, totalColaboradoresAtivos, totalPessoal,
    tempoDeEmpresa, totalCustosFixos,
    TABELA_SIMPLES_ANEXO_I, TABELA_SIMPLES_ANEXO_III, calcularAliquotaSimples, simplesNacionalPct,
    totalCustosVariaveisPct, totalCustosVariaveisValor, custoFixoPct, pontoEquilibrio,
    getCanal, getCanalPrincipal, somaTaxasCanal, precificarCanal, precificar, precificarPrincipal,
  };
}
