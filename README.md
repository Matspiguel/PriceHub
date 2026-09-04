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
- [ ] Componentizar os filtros/telas repetidas entre abas
- [ ] Versionamento de schema para as migrações de dados salvos
- [ ] Autenticação real (Firebase Auth) + regras do Firestore travadas
