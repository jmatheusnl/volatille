import { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';
import embeddingsData from '../../../scripts/embeddings-cohere.json';
import { forbiddenOriginResponse, hasValidOriginHeader } from '../shared/origin-verify';
import type { OriginHeadersEvent } from '../shared/origin-verify';
import {
  cosineSimilarity,
  embedSearchQuery,
  getNumberEnv,
} from './embeddings-utils';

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
    const queryEmbedding = await embedSearchQuery(bedrock, query);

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
