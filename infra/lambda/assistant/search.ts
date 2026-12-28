import {
  BedrockRuntimeClient,
  InvokeModelCommand,
} from '@aws-sdk/client-bedrock-runtime';
import embeddingsData from '../../../scripts/embeddings-cohere.json';
import { forbiddenOriginResponse, hasValidOriginHeader } from '../shared/origin-verify';
import type { OriginHeadersEvent } from '../shared/origin-verify';

type SearchEvent = OriginHeadersEvent & {
  queryStringParameters?: Record<string, string | undefined>;
};

type ProductEmbeddingRecord = {
  id: string;
  scent: string;
  size: string;
  price: number;
  embedding: number[];
};

const MAX_QUERY_LENGTH = 200;
const DEFAULT_MODEL_ID = 'cohere.embed-multilingual-v3';
const DEFAULT_MIN_SIMILARITY = 0.38;
const DEFAULT_MAX_RESULTS = 4;

const bedrock = new BedrockRuntimeClient({
  region: process.env.AWS_REGION || 'sa-east-1',
});

const catalogEmbeddings = embeddingsData.products as ProductEmbeddingRecord[];

function json(statusCode: number, body: unknown) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function getNumberEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) {
    return fallback;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function parseCohereEmbedding(payload: unknown): number[] {
  if (typeof payload !== 'object' || payload === null) {
    throw new Error('Resposta inválida do modelo de embeddings.');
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

  throw new Error('Vetor de embedding ausente na resposta do Cohere.');
}

function cosineSimilarity(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) {
    return 0;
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
  return denominator === 0 ? 0 : dot / denominator;
}

async function embedQuery(query: string): Promise<number[]> {
  const modelId = process.env.EMBEDDING_MODEL_ID || DEFAULT_MODEL_ID;
  const body = JSON.stringify({
    texts: [query],
    input_type: 'search_query',
    truncate: 'END',
  });

  const response = await bedrock.send(
    new InvokeModelCommand({
      modelId,
      contentType: 'application/json',
      accept: 'application/json',
      body: new TextEncoder().encode(body),
    }),
  );

  const decoded = new TextDecoder().decode(response.body);
  const parsed: unknown = JSON.parse(decoded);
  const vector = parseCohereEmbedding(parsed);

  if (vector.length === 0) {
    throw new Error('Embedding vazio retornado pelo Bedrock.');
  }

  return vector;
}

export async function handler(event: SearchEvent) {
  if (!hasValidOriginHeader(event)) {
    return forbiddenOriginResponse();
  }

  const rawQuery = event.queryStringParameters?.q ?? '';
  const query = rawQuery.trim();

  if (query.length === 0) {
    return json(400, { message: 'Informe um termo de busca no parâmetro q.' });
  }

  if (query.length > MAX_QUERY_LENGTH) {
    return json(400, {
      message: `A busca deve ter no máximo ${MAX_QUERY_LENGTH} caracteres.`,
    });
  }

  const minSimilarity = getNumberEnv('MIN_SIMILARITY', DEFAULT_MIN_SIMILARITY);
  const maxResults = Math.max(
    1,
    Math.floor(getNumberEnv('MAX_RESULTS', DEFAULT_MAX_RESULTS)),
  );

  try {
    const queryEmbedding = await embedQuery(query);

    const results = catalogEmbeddings
      .map((product) => ({
        id: product.id,
        scent: product.scent,
        size: product.size,
        price: product.price,
        score: Number(cosineSimilarity(queryEmbedding, product.embedding).toFixed(4)),
      }))
      .filter((item) => item.score >= minSimilarity)
      .sort((a, b) => b.score - a.score)
      .slice(0, maxResults);

    return json(200, {
      query,
      results,
    });
  } catch (error) {
    console.error('Erro na busca semântica:', error);
    return json(502, {
      message: 'Não foi possível realizar a busca semântica no momento.',
    });
  }
}
