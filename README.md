# Painel de Precificação — Pastelaria

## Estrutura

```
index.html              → o app em si (abrir/hospedar este arquivo)
app/pricing-engine.js    → motor de cálculo (custo, preço, Simples Nacional, ponto de equilíbrio)
tests/pricing-engine.test.js → testes automatizados do motor de cálculo
```

Antes, tudo isso morava dentro de um único arquivo `.html` gigante. Agora o
motor de cálculo tem vida própria em `app/pricing-engine.js`, e os testes
automatizados rodam direto contra ele — sem precisar de uma cópia separada
só pra testar.

## Publicar (Cloudflare Pages)

Suba esta pasta inteira (os 3 itens acima, mantendo a mesma estrutura de
subpastas) — não só o `index.html` sozinho, porque ele depende do
`app/pricing-engine.js` pra funcionar.

## Rodar os testes

Precisa de Node.js 18+ instalado:

```bash
cd tests
node --test pricing-engine.test.js
```

## Próximos passos de arquitetura (em andamento)

- [x] Separar o motor de cálculo do resto do app
- [x] Componentizar os filtros repetidos entre abas (Insumos, Produtos, Vendas, Resumo agora usam o mesmo `filtroSelectHtml`/`wireFiltroSelect`)
- [x] Componentizar as partes repetidas das tabelas (aviso de "nada encontrado" e coluna de ações editar/excluir, via `emptyStateHtml`/`acoesLinhaHtml`/`wireAcoesLinha`)
- [ ] Versionamento de schema para as migrações de dados salvos
- [ ] Autenticação real (Firebase Auth) + regras do Firestore travadas — planejado junto com o multi-tenant

## Integração financeira (novo — em construção)

Objetivo maior: Custos fixos → Compras e pagamentos → Conciliação → Insumos → Precificação → Sugestão de venda → Controle de vendas → DRE.

- [x] Etapa 1 — Compras nativas do Painel + importação única do histórico
- [x] Categorias de insumo livres e configuráveis, com marcação "embalagem" por categoria
- [x] Menu lateral reorganizado em grupos clicáveis (acordeão)
- [x] Dashboard de Compras (ranking, curva ABC, custo teórico vs. real)
- [x] Fornecedores + Contas a Pagar (à vista / a prazo, com parcelas)
- [x] Contas a Receber (lançamento manual por canal)
- [x] Conciliação (comparação sistema vs. banco)
- [x] DRE (baseado no último mês informado)
- [x] Alerta de variação de preço em compras
- [x] Método de pagamento como filtro (Compras, Contas a Pagar/Receber) + detalhamento na Conciliação
- [x] Categorias de Contas a Pagar gerenciáveis (⚙ Categorias)
- [x] Filtros de data/fornecedor/método na aba Compras
- [x] Mês de referência real (calendário) selecionável no DRE

## Grupos "Compras" e "Financeiro" (separados)

- **Compras** (grupo próprio): Resumo de Compras, Compras, Ler Nota (Foto)
- **Financeiro**: Contas a Pagar, Contas a Receber, Conciliação, DRE, Custos Fixos & Var.

- [x] **Ler Nota (Foto)** — portado do Controle de Compras: tira foto da nota fiscal, a IA (Claude) lê os itens e devolve pra revisão antes de confirmar. Chave da API Anthropic salva junto com os dados do Painel (BYOK — cada foto lida consome créditos da conta Anthropic do usuário).
- [x] Lista de Compras — lista em branco preenchida durante a compra, com total rodando, valor opcional por item (pode completar depois), comparação com o valor conferido no caixa, e confirmação que gera uma compra por item.
- [x] **Resumo de Gastos** — visão que junta insumo e não-insumo (lê de Contas a Pagar), com ranking por categoria/fornecedor e curva ABC dos dois.
- [ ] Ligar Contas a Receber automaticamente às vendas importadas (hoje é lançamento manual)
- [ ] Automação: gerar Contas a Pagar dos custos fixos recorrentes automaticamente (hoje é manual)
- [ ] Firebase Auth de verdade (planejado junto com o multi-tenant)
- [ ] Versionamento de schema

