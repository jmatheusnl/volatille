import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BedrockRuntimeClient,
  InvokeModelCommand,
} from '@aws-sdk/client-bedrock-runtime';
import type { Product } from '../src/types/Product.ts';

type SearchQuery =
  | {
      id: number;
      query: string;
      type: 'aroma';
      expected: string[];
    }
  | {
      id: number;
      query: string;
      type: 'tamanho';
      expectedSize: string;
    }
  | {
      id: number;
      query: string;
      type: 'fora-do-escopo';
      expected: string[];
    };

type EmbeddingProvider = 'cohere' | 'titan';

type ModelConfig = {
  key: EmbeddingProvider;
  name: string;
  modelId: string;
  outputFile: string;
};

type ProductEmbeddingRecord = {
  id: string;
  scent: string;
  size: string;
  price: number;
  text: string;
  embedding: number[];
};

type ProductEmbeddingsFile = {
  modelKey: EmbeddingProvider;
  modelName: string;
  modelId: string;
  region: string;
  generatedAt: string;
  dimensions: number;
  products: ProductEmbeddingRecord[];
};

type RankedMatch = {
  id: string;
  scent: string;
  size: string;
  score: number;
};

type QueryEvaluation = {
  id: number;
  query: string;
  type: SearchQuery['type'];
  expected: string;
  hitTop1: boolean;
  hitTop3: boolean;
  firstExpectedRank: number | null;
  top1Score: number;
  latencyMs: number;
  top3: RankedMatch[];
};

type ModelEvaluationSummary = {
  modelKey: EmbeddingProvider;
  modelName: string;
  modelId: string;
  dimensions: number;
  aromaHitsTop3: number;
  aromaTotal: number;
  sizeHitsTop3: number;
  sizeTotal: number;
  inScopeHitsTop1: number;
  inScopeHitsTop3: number;
  inScopeTotal: number;
  avgLatencyMs: number;
  minInScopeTop1Score: number;
  avgInScopeTop1Score: number;
  maxOutOfScopeTop1Score: number;
  queries: QueryEvaluation[];
};

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');
const CATALOG_PATH = join(ROOT_DIR, 'public', 'products.json');
const QUERIES_PATH = join(__dirname, 'search-queries.json');
const COMPARISON_OUTPUT_PATH = join(__dirname, 'embeddings-comparison.json');

const REGION = process.env.AWS_REGION || 'sa-east-1';
const COHERE_MAX_TEXT_LENGTH = 2048;

const CANDIDATE_MODELS: ModelConfig[] = [
  {
    key: 'cohere',
    name: 'Cohere Embed Multilingual v3',
    modelId: process.env.COHERE_EMBED_MODEL_ID || 'cohere.embed-multilingual-v3',
    outputFile: join(__dirname, 'embeddings-cohere.json'),
  },
  {
    key: 'titan',
    name: 'Titan Text Embeddings V2',
    modelId: process.env.TITAN_EMBED_MODEL_ID || 'amazon.titan-embed-text-v2:0',
    outputFile: join(__dirname, 'embeddings-titan.json'),
  },
];

function buildProductDocument(product: Product): string {
  const faqQuestions = product.faqs.map((faq) => faq.question).join(' | ');

  return [
    `Produto: Difusor de ambiente ${product.scent} (${product.size})`,
    `Aroma: ${product.scent}`,
    `Tamanho: ${product.size}`,
    `Preço: R$ ${product.price.toFixed(2).replace('.', ',')}`,
    `Categorias: ${product.categories.join(', ')}`,
    `Descrição: ${product.description}`,
    `Descrição detalhada: ${product.longDescription}`,
    `Perfil olfativo: ${product.olfactoryNotes.join(', ')}`,
    `Ambientes indicados: ${product.recommendedSpaces.join(', ')}`,
    `Ocasiões de uso: ${product.occasions.join(', ')}`,
    `Palavras-chave: ${product.keywords.join(', ')}`,
    `Perguntas frequentes: ${faqQuestions}`,
  ].join('\n');
}

function parseCohereEmbedding(payload: unknown): number[] {
  if (typeof payload !== 'object' || payload === null) {
    throw new Error('Resposta inválida do Cohere Embed.');
  }

  const record = payload as Record<string, unknown>;
  const embeddings = record.embeddings;

  if (Array.isArray(embeddings) && Array.isArray(embeddings[0])) {
    return embeddings[0] as number[];
  }

  if (typeof embeddings === 'object' && embeddings !== null) {
    const floatEmbeddings = (embeddings as Record<string, unknown>).float;
    if (Array.isArray(floatEmbeddings) && Array.isArray(floatEmbeddings[0])) {
      return floatEmbeddings[0] as number[];
    }
  }

  throw new Error('Campo "embeddings" ausente ou inválido na resposta do Cohere.');
}

function parseTitanEmbedding(payload: unknown): number[] {
  if (typeof payload !== 'object' || payload === null) {
    throw new Error('Resposta inválida do Titan Text Embeddings V2.');
  }

  const record = payload as Record<string, unknown>;
  if (!Array.isArray(record.embedding)) {
    throw new Error('Campo "embedding" ausente ou inválido na resposta do Titan.');
  }

  return record.embedding as number[];
}

async function generateEmbedding(
  client: BedrockRuntimeClient,
  model: ModelConfig,
  text: string,
  inputType: 'search_document' | 'search_query',
): Promise<{ embedding: number[]; latencyMs: number }> {
  const payloadText =
    model.key === 'cohere' && text.length > COHERE_MAX_TEXT_LENGTH
      ? text.slice(0, COHERE_MAX_TEXT_LENGTH)
      : text;

  const body =
    model.key === 'cohere'
      ? JSON.stringify({
          texts: [payloadText],
          input_type: inputType,
          truncate: 'END',
        })
      : JSON.stringify({
          inputText: payloadText,
          normalize: true,
        });

  const startedAt = performance.now();
  const response = await client.send(
    new InvokeModelCommand({
      modelId: model.modelId,
      contentType: 'application/json',
      accept: 'application/json',
      body: new TextEncoder().encode(body),
    }),
  );
  const latencyMs = performance.now() - startedAt;

  const decoded = new TextDecoder().decode(response.body);
  const parsed: unknown = JSON.parse(decoded);

  const embedding =
    model.key === 'cohere'
      ? parseCohereEmbedding(parsed)
      : parseTitanEmbedding(parsed);

  if (embedding.length === 0) {
    throw new Error(`Embedding vazio retornado por ${model.modelId}.`);
  }

  return { embedding, latencyMs };
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length) {
    throw new Error(
      `Dimensões incompatíveis na similaridade de cosseno: ${a.length} vs ${b.length}.`,
    );
  }

  let dot = 0;
  let normA = 0;
  let normB = 0;

  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }

  const denominator = Math.sqrt(normA) * Math.sqrt(normB);
  if (denominator === 0) {
    return 0;
  }

  return dot / denominator;
}

function isExpectedMatch(query: SearchQuery, item: RankedMatch): boolean {
  if (query.type === 'aroma') {
    return query.expected.includes(item.scent);
  }
  if (query.type === 'tamanho') {
    return item.size === query.expectedSize;
  }
  return false;
}

function formatExpectedLabel(query: SearchQuery): string {
  if (query.type === 'aroma') {
    return query.expected.join(' | ');
  }
  if (query.type === 'tamanho') {
    return query.expectedSize;
  }
  return 'fora-do-escopo';
}

async function evaluateModel(
  client: BedrockRuntimeClient,
  model: ModelConfig,
  products: Product[],
  queries: SearchQuery[],
): Promise<ModelEvaluationSummary> {
  console.log(`\n=== Modelo: ${model.name} (${model.modelId}) ===`);

  const productRecords: ProductEmbeddingRecord[] = [];
  for (const product of products) {
    const text = buildProductDocument(product);
    const { embedding } = await generateEmbedding(
      client,
      model,
      text,
      'search_document',
    );
    productRecords.push({
      id: product.id,
      scent: product.scent,
      size: product.size,
      price: product.price,
      text,
      embedding,
    });
  }

  const dimensions = productRecords[0]?.embedding.length ?? 0;
  const outputPayload: ProductEmbeddingsFile = {
    modelKey: model.key,
    modelName: model.name,
    modelId: model.modelId,
    region: REGION,
    generatedAt: new Date().toISOString(),
    dimensions,
    products: productRecords,
  };

  mkdirSync(dirname(model.outputFile), { recursive: true });
  writeFileSync(model.outputFile, `${JSON.stringify(outputPayload, null, 2)}\n`, 'utf8');
  console.log(`Embeddings dos produtos salvos em: ${model.outputFile}`);

  const queryEvaluations: QueryEvaluation[] = [];

  for (const query of queries) {
    const { embedding: queryEmbedding, latencyMs } = await generateEmbedding(
      client,
      model,
      query.query,
      'search_query',
    );

    const ranked: RankedMatch[] = productRecords
      .map((item) => ({
        id: item.id,
        scent: item.scent,
        size: item.size,
        score: cosineSimilarity(queryEmbedding, item.embedding),
      }))
      .sort((a, b) => b.score - a.score);

    const top3 = ranked.slice(0, 3);
    const firstMatchIndex = ranked.findIndex((item) => isExpectedMatch(query, item));
    const firstExpectedRank = firstMatchIndex >= 0 ? firstMatchIndex + 1 : null;
    const hitTop1 = firstExpectedRank === 1;
    const hitTop3 = firstExpectedRank !== null && firstExpectedRank <= 3;

    queryEvaluations.push({
      id: query.id,
      query: query.query,
      type: query.type,
      expected: formatExpectedLabel(query),
      hitTop1,
      hitTop3,
      firstExpectedRank,
      top1Score: top3[0]?.score ?? 0,
      latencyMs: Math.round(latencyMs),
      top3,
    });

    const status =
      query.type === 'fora-do-escopo'
        ? `MAX=${(top3[0]?.score ?? 0).toFixed(4)}`
        : hitTop3
          ? `OK (rank ${firstExpectedRank})`
          : `FALHA (rank ${firstExpectedRank ?? '-'})`;

    console.log(
      `[${String(query.id).padStart(2, '0')}] ${status} | "${query.query}" -> ${top3
        .map((m) => `${m.id} (${m.score.toFixed(3)})`)
        .join(', ')}`,
    );
  }

  const aromaQueries = queryEvaluations.filter((q) => q.type === 'aroma');
  const sizeQueries = queryEvaluations.filter((q) => q.type === 'tamanho');
  const inScopeQueries = queryEvaluations.filter((q) => q.type !== 'fora-do-escopo');
  const outOfScopeQueries = queryEvaluations.filter((q) => q.type === 'fora-do-escopo');

  const inScopeTop1Scores = inScopeQueries.map((q) => q.top1Score);
  const outOfScopeTop1Scores = outOfScopeQueries.map((q) => q.top1Score);

  const avgLatencyMs =
    queryEvaluations.reduce((sum, q) => sum + q.latencyMs, 0) /
    Math.max(1, queryEvaluations.length);

  const avgInScopeTop1Score =
    inScopeTop1Scores.reduce((sum, s) => sum + s, 0) /
    Math.max(1, inScopeTop1Scores.length);

  return {
    modelKey: model.key,
    modelName: model.name,
    modelId: model.modelId,
    dimensions,
    aromaHitsTop3: aromaQueries.filter((q) => q.hitTop3).length,
    aromaTotal: aromaQueries.length,
    sizeHitsTop3: sizeQueries.filter((q) => q.hitTop3).length,
    sizeTotal: sizeQueries.length,
    inScopeHitsTop1: inScopeQueries.filter((q) => q.hitTop1).length,
    inScopeHitsTop3: inScopeQueries.filter((q) => q.hitTop3).length,
    inScopeTotal: inScopeQueries.length,
    avgLatencyMs: Math.round(avgLatencyMs),
    minInScopeTop1Score:
      inScopeTop1Scores.length > 0 ? Math.min(...inScopeTop1Scores) : 0,
    avgInScopeTop1Score,
    maxOutOfScopeTop1Score:
      outOfScopeTop1Scores.length > 0 ? Math.max(...outOfScopeTop1Scores) : 0,
    queries: queryEvaluations,
  };
}

function chooseBestModel(summaries: ModelEvaluationSummary[]): ModelEvaluationSummary {
  const sorted = [...summaries].sort((a, b) => {
    if (b.inScopeHitsTop3 !== a.inScopeHitsTop3) {
      return b.inScopeHitsTop3 - a.inScopeHitsTop3;
    }
    if (b.inScopeHitsTop1 !== a.inScopeHitsTop1) {
      return b.inScopeHitsTop1 - a.inScopeHitsTop1;
    }
    const separationA = a.minInScopeTop1Score - a.maxOutOfScopeTop1Score;
    const separationB = b.minInScopeTop1Score - b.maxOutOfScopeTop1Score;
    if (separationB !== separationA) {
      return separationB - separationA;
    }
    return a.avgLatencyMs - b.avgLatencyMs;
  });

  return sorted[0];
}

function printComparisonSummary(
  summaries: ModelEvaluationSummary[],
  recommended: ModelEvaluationSummary,
): void {
  console.log('\n=== Resumo Comparativo ===');
  for (const s of summaries) {
    console.log(
      [
        `- ${s.modelName} (${s.modelId})`,
        `  Dimensões: ${s.dimensions}`,
        `  Acertos Top-3 (aroma): ${s.aromaHitsTop3}/${s.aromaTotal}`,
        `  Acertos Top-3 (tamanho): ${s.sizeHitsTop3}/${s.sizeTotal}`,
        `  Acertos Top-3 (total no escopo): ${s.inScopeHitsTop3}/${s.inScopeTotal}`,
        `  Acertos Top-1 (total no escopo): ${s.inScopeHitsTop1}/${s.inScopeTotal}`,
        `  Score Top-1 no escopo (mín / méd): ${s.minInScopeTop1Score.toFixed(4)} / ${s.avgInScopeTop1Score.toFixed(4)}`,
        `  Score Top-1 fora do escopo (máx): ${s.maxOutOfScopeTop1Score.toFixed(4)}`,
        `  Latência média por consulta: ${s.avgLatencyMs} ms`,
      ].join('\n'),
    );
  }

  const suggestedThreshold = Number(
    (
      (recommended.minInScopeTop1Score + recommended.maxOutOfScopeTop1Score) /
      2
    ).toFixed(3),
  );

  console.log(
    `\nModelo recomendado pelos critérios de recuperação: ${recommended.modelName} (${recommended.modelId})`,
  );
  console.log(
    `Limiar sugerido de similaridade (ponto médio entre mín. no escopo e máx. fora do escopo): ${suggestedThreshold}`,
  );
}

async function main() {
  const products = JSON.parse(readFileSync(CATALOG_PATH, 'utf8')) as Product[];
  const queries = JSON.parse(readFileSync(QUERIES_PATH, 'utf8')) as SearchQuery[];

  console.log(
    `Avaliando ${products.length} produtos e ${queries.length} consultas na região ${REGION}...`,
  );

  const client = new BedrockRuntimeClient({ region: REGION });
  const summaries: ModelEvaluationSummary[] = [];

  for (const model of CANDIDATE_MODELS) {
    const summary = await evaluateModel(client, model, products, queries);
    summaries.push(summary);
  }

  const recommended = chooseBestModel(summaries);
  printComparisonSummary(summaries, recommended);

  const report = {
    generatedAt: new Date().toISOString(),
    region: REGION,
    productCount: products.length,
    queryCount: queries.length,
    recommendedModel: {
      modelKey: recommended.modelKey,
      modelName: recommended.modelName,
      modelId: recommended.modelId,
      outputFile:
        CANDIDATE_MODELS.find((m) => m.key === recommended.modelKey)?.outputFile ??
        null,
    },
    summaries,
  };

  writeFileSync(
    COMPARISON_OUTPUT_PATH,
    `${JSON.stringify(report, null, 2)}\n`,
    'utf8',
  );
  console.log(`\nRelatório comparativo salvo em: ${COMPARISON_OUTPUT_PATH}`);
}

main().catch((error: unknown) => {
  console.error('Erro ao gerar e comparar embeddings:', error);
  process.exit(1);
});
