# Volatille 🌷

**Aromas que acolhem.** Loja headless de difusores de ambiente, publicada na AWS com
arquitetura serverless, back-end orientado a eventos e infraestrutura em AWS CDK.

Entrega do **Desafio 1 — Commerce serverless na AWS** (Bootcamp).

- **Loja:** https://d3rcanwvhy5dbx.cloudfront.net
- **Repositório:** https://github.com/jmatheusnl/volatille

## Arquitetura

![Arquitetura da Volatille na AWS](docs/arquitetura.png)

O CloudFront é a única URL pública divulgada: entrega o site a partir de um bucket S3
privado (OAC) e encaminha `/api/*` para três HTTP APIs. Como site e API usam o mesmo
domínio, o navegador não precisa de CORS.

| Serviço | Rotas | Responsabilidade |
|---|---|---|
| product | `GET /api/products`, `GET /api/products/{id}` | Catálogo e preços |
| basket | `GET`, `PUT`, `DELETE /api/basket/{id}`, `POST /api/basket/{id}/checkout` | Sacola e início do checkout |
| ordering | `GET /api/orders/{id}` | Processamento e consulta de pedidos |

Cada serviço tem sua própria tabela DynamoDB. O basket não lê a tabela de produtos:
ele invoca a Lambda de preços do product.

## Fluxo do checkout (orientado a eventos)

1. O front espera o último salvamento da sacola e chama o checkout.
2. A Lambda do basket lê a sacola e consulta preço, aroma e tamanho no product. Preços
   enviados pelo navegador não são usados.
3. Publica `CheckoutRequested` (origem `volatille.basket`) em um barramento próprio do
   EventBridge e confere se o evento foi aceito.
4. Esvazia a sacola e responde `202` com o `orderId`.
5. Uma regra do EventBridge envia o evento para a fila SQS.
6. A Lambda do ordering grava o pedido com escrita condicional, para não duplicar.
   Mensagens que falham 3 vezes vão para a DLQ.
7. O front consulta `GET /api/orders/{id}` até o pedido aparecer como confirmado.

O basket não depende de o ordering estar disponível: a fila guarda o pedido até ele
ser processado.

## Escolhas para manter o custo baixo

HTTP API, DynamoDB sob demanda, Lambdas Node.js 22 em ARM64 com 128 MB, logs das
Lambdas de serviço por 7 dias, sem VPC, NAT Gateway ou concorrência provisionada.

## Estrutura

```text
public/           products.json (fonte do catálogo) e imagens
src/              front-end React + TypeScript
infra/bin/        entrada do CDK
infra/lib/        stacks (InfraStack, GithubOidcStack) e constructs por serviço
infra/lambda/     código das Lambdas por serviço
docs/             diagrama de arquitetura
.github/          workflow de deploy automático (GitHub Actions + OIDC)
```

## Rodando localmente

Requisitos: Node.js 22 ou 24 e npm.

```bash
npm install
npm run dev
```

O Vite encaminha `/api` para o CloudFront publicado (`vite.config.ts`). Os dados
usados localmente são os reais da AWS. Para usar outra implantação, troque o `target`.

## Implantação

Requisitos: AWS CLI v2 e um perfil com permissão na conta.

```bash
aws sso login --profile SEU_PERFIL

# na raiz: gera o site em dist/
npm install
npm run build

cd infra
npm install
npx cdk bootstrap --profile SEU_PERFIL   # só na primeira vez na conta/região
npx cdk deploy InfraStack --profile SEU_PERFIL
```

A região é `sa-east-1` (`infra/bin/infra.ts`). Ao final, o CDK mostra a URL em
`InfraStack.SiteUrl`.

### Deploy automático (GitHub Actions + OIDC)

O workflow em `.github/workflows/deploy.yml` executa o build do front-end e
`npx cdk deploy InfraStack` automaticamente a cada `push` na `main` (ou via
`workflow_dispatch`), autenticando na AWS via OIDC sem chaves estáticas.

Para configurar na primeira vez, publique a stack de OIDC da sua máquina:

```bash
cd infra
npx cdk deploy GithubOidcStack --profile SEU_PERFIL
```

Cadastre o output `DeployRoleArn` no secret `AWS_DEPLOY_ROLE_ARN` do repositório
no GitHub (e opcionalmente `AWS_ACCOUNT_ID` para validar a conta de destino).

## Catálogo

O `public/products.json` é carregado no DynamoDB durante o `cdk deploy`. Para alterar
produtos, edite o arquivo (e as imagens), gere o build e implante novamente.
Limites: até 25 produtos, e remover um item do JSON não o apaga da tabela.

## Removendo os recursos

```bash
cd infra
npx cdk destroy --profile SEU_PERFIL
```

Apaga a stack, incluindo tabelas e arquivos do site. Os dados são perdidos. Os recursos
do bootstrap do CDK e alguns grupos de logs auxiliares podem permanecer.

## Limitações conhecidas

- Sem autenticação e sem pagamento real: os pedidos são demonstrativos.
- Quem tiver o UUID de uma sacola ou pedido consegue consultá-lo.
- As HTTP APIs também respondem pelo endereço próprio, fora do CloudFront.
- Publicar o evento e esvaziar a sacola não é uma operação atômica: se a limpeza
  falhar, uma nova tentativa pode gerar outro pedido.

## Autor

**José Matheus Nogueira Luciano** ·
[GitHub](https://github.com/jmatheusnl) ·
[LinkedIn](https://www.linkedin.com/in/jmatheusnl/)
