# AGENTS.md — Volatille

Contexto para agentes de IA neste repositório. Leia antes de propor ou alterar código.
Em caso de divergência entre arquivos, confira o código em `src/` e `infra/` e avise.

## 1. O desafio

**Desafio 1 — Commerce serverless na AWS** (Bootcamp, individual): publicar a loja
headless na AWS com serviços serverless, back-end orientado a eventos e
infraestrutura em AWS CDK.

Entregáveis obrigatórios:

1. Link do repositório no GitHub
2. URL pública da loja
3. Diagrama de arquitetura (componentes e como se comunicam)
4. README para entender, executar e implantar o projeto

Prazo: **04/12/2026, 23h59**. Prefira sempre a solução mais simples e explicável.

Prioridade se faltar tempo: CDK, eventos, URL, diagrama e README. Ajustes visuais e
deploy automático podem esperar.

## 2. O projeto

Volatille é uma loja de difusores de ambiente ("Aromas que acolhem"), feita em
Vite + React + TypeScript. Rotas: `/` (vitrine) e `/como-fiz`.

Não pode quebrar:

- `public/products.json` é a fonte de verdade do catálogo (até 25 produtos).
- Nenhum produto hardcoded em componente, HTML ou Lambda.
- Busca e filtros da vitrine continuam funcionando.
- Layout responsivo. Sem dark mode.
- Identidade visual atual da marca.

## 3. Estado atual

Atualize esta seção ao fim de cada etapa.

- [x] AWS CLI, perfil e CDK bootstrap em `sa-east-1`
- [x] Remoção do GitHub Pages e do workflow antigo de deploy
- [x] Projeto CDK em `infra/`
- [x] Site em S3 + CloudFront publicado e testado pela URL
- [x] Serviço product
- [x] Serviço basket
- [x] Checkout orientado a eventos e serviço ordering
- [x] Deploy automático
- [x] Diagrama, página `/como-fiz` e README

## 4. Arquitetura alvo

Navegador → CloudFront → S3 (site) ou HTTP API (`/api/*`) → Lambda → DynamoDB.

- Uma stack da aplicação, com um construct por serviço.
- Uma stack separada só para o acesso do GitHub (OIDC).
- Cada serviço tem sua HTTP API e sua tabela DynamoDB sob demanda.
- Um serviço não lê a tabela de outro.
- Mesmo domínio para site e API (sem CORS).

### product

- `GET /api/products` e `GET /api/products/{id}`. Sem escrita pela API.
- Carga inicial da tabela a partir de `public/products.json`, feita pelo CDK.
  Mudança no catálogo exige novo deploy.
- Uma Lambda de consulta de preços, invocada pelo basket.
- No front, `useProducts` passa a chamar `/api/products`, mantendo o mesmo formato
  de `src/types/Product.ts` e a validação em runtime.

### basket

- `GET`, `PUT` e `DELETE /api/basket/{id}`; `POST /api/basket/{id}/checkout`.
- `id` é um UUID gerado no navegador e guardado no `localStorage`.
- Guarda somente `productId` e `quantity`, com TTL de 30 dias.
- Valida produto existente e quantidade inteira positiva.
- No front, `useCart` carrega e salva a sacola pela API. Não salvar a sacola vazia
  por cima antes de o carregamento terminar.

### Checkout (evento)

1. basket lê a sacola e recusa se estiver vazia.
2. basket consulta os preços no product. Nunca confiar em preço vindo do navegador.
3. basket gera o `orderId` e publica `CheckoutRequested` em um barramento próprio do
   EventBridge.
4. Confere `FailedEntryCount` na resposta. Se falhar, mantém a sacola e retorna erro.
5. Só então esvazia a sacola e responde `202` com o `orderId`.

Evento: `source: "volatille.basket"`, `detail-type: "CheckoutRequested"`, `detail`
baseado em `OrderPayload` (`src/types/Order.ts`), sem o campo `status`.

### ordering

- Regra do EventBridge → fila SQS com DLQ → Lambda consumidora.
- Grava com escrita condicional por `orderId`, para não duplicar pedido.
- `GET /api/orders/{id}`: `404` enquanto o pedido não foi processado.
- `CartModal` bloqueia clique duplo, mostra "processando" e consulta o pedido até
  confirmar, com limite de tentativas.

### CloudFront

- Bucket privado com OAC.
- Comportamentos `/api/products*`, `/api/basket*` e `/api/orders*`, sem cache,
  aceitando os métodos necessários e sem repassar o header `Host`.
- CloudFront Function que reescreve rotas para `index.html`, **somente** no
  comportamento do site. Não usar custom error responses 403/404, pois mascarariam
  erros da API.

## 5. Infraestrutura e custo

- Tudo criado por CDK, nada manual no console.
- Região `sa-east-1`. Perfil local da AWS: `formacao`.
- Lambdas em TypeScript, Node.js 22, ARM64, pouca memória, empacotadas com
  `esbuild` (sem Docker).
- Logs com retenção de 7 dias.
- Permissões mínimas por Lambda (`grant*` do CDK).
- Tabelas e buckets com `RemovalPolicy.DESTROY`, para o `cdk destroy` limpar tudo.
- Sem VPC, NAT Gateway ou concorrência provisionada.

## 6. Estrutura

```text
public/            products.json e imagens
src/               front-end (components, hooks, types, utils)
infra/bin/         entrada do CDK
infra/lib/         stacks e constructs
infra/lambda/      código das Lambdas, uma pasta por serviço
```

## 7. Vídeo e página `/como-fiz`

- O vídeo é o do YouTube: `VITE_VIDEO_MODE=youtube` e `VITE_YOUTUBE_VIDEO_ID` em
  `.env.production`.
- Nunca commitar arquivos `.mp4`.
- A página deve mostrar o Desafio 1 em cima (com o diagrama novo) e o conteúdo do
  bootcamp e o vídeo embaixo.

## 8. Desenvolvimento local e validação

- O proxy do Vite encaminha `/api` para a URL do CloudFront.
- Na raiz: `npm run dev`, `npm run lint`, `npm run build`.
- Em `infra/`: `npx cdk synth`, `npx cdk diff --profile formacao`.
- Deploy: `npm run build` na raiz e depois `npx cdk deploy --profile formacao` em
  `infra/` (o site é enviado a partir de `../dist`).

Uma tarefa só está concluída com `lint`, `build` e `synth` sem erros.

## 9. Deploy automático (etapa 5)

- GitHub Actions em push na `main` e por `workflow_dispatch`: build e `cdk deploy`.
- Autenticação por OIDC, com role restrita a este repositório e à `main`. Sem access
  keys. Se o provedor OIDC do GitHub já existir na conta, reaproveitar.
- Publicar somente na conta AWS da empresa.

## 10. README (etapa 6)

Visão geral, URL pública, arquitetura com o diagrama (imagem dentro do repositório),
fluxo do evento, como rodar localmente, `cdk deploy` e `cdk destroy`.
Não reaproveitar URLs ou instruções do projeto anterior sem conferir.

## 11. Código

- Textos da interface em português; identificadores em inglês.
- Componentes funcionais e hooks, um componente por arquivo, CSS ao lado.
- Sem gerenciador de estado externo.
- Dependências novas só com necessidade real.
- Comentários curtos explicando o porquê.

## 12. Regras para o agente

- Trabalhar na branch `desafio-1`, **uma etapa por vez**.
- Antes de uma mudança grande, apresentar o plano e esperar aprovação.
- **Não executar** `git commit`, `git push`, `cdk deploy` ou `cdk destroy`.
- Nunca gravar chaves, tokens ou Account ID no repositório.
- Ao terminar, explicar o que mudou e por quê, em linguagem simples.
- Sugerir mensagem de commit em Conventional Commits.
- Se este arquivo divergir do código, avisar antes de seguir.
