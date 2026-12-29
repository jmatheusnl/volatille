import {
  BedrockRuntimeClient,
  InvokeModelCommand,
} from '@aws-sdk/client-bedrock-runtime';

export const DEFAULT_EMBEDDING_MODEL_ID = 'cohere.embed-multilingual-v3';

export function getNumberEnv(name: string, fallback: number): number {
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

export function cosineSimilarity(a: number[], b: number[]): number {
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

export async function embedSearchQuery(
  bedrock: BedrockRuntimeClient,
  query: string,
  modelId = process.env.EMBEDDING_MODEL_ID || DEFAULT_EMBEDDING_MODEL_ID,
): Promise<number[]> {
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
