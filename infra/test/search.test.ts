const mockBedrockSend = jest.fn();

jest.mock('@aws-sdk/client-bedrock-runtime', () => {
  const actual = jest.requireActual('@aws-sdk/client-bedrock-runtime');
  return {
    ...actual,
    BedrockRuntimeClient: jest.fn(() => ({
      send: (...args: unknown[]) => mockBedrockSend(...args),
    })),
  };
});

import embeddingsData from '../../scripts/embeddings-cohere.json';
import { handler as searchHandler } from '../lambda/assistant/search';

const ORIGIN_SECRET = 'test-origin-secret';

function makeEmbeddingResponse(vector: number[]) {
  return {
    body: new TextEncoder().encode(JSON.stringify({ embeddings: [vector] })),
  };
}

describe('Assistant Search Lambda (GET /api/search)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ORIGIN_VERIFY_SECRET = ORIGIN_SECRET;
    delete process.env.MIN_SIMILARITY;
    delete process.env.MAX_RESULTS;
  });

  test('recusa chamadas sem cabeçalho secreto com 403', async () => {
    const response = await searchHandler({
      headers: {},
      queryStringParameters: { q: 'lavanda' },
    });

    expect(response.statusCode).toBe(403);
    expect(mockBedrockSend).not.toHaveBeenCalled();
  });

  test('recusa consulta vazia ou acima de 200 caracteres com 400', async () => {
    const empty = await searchHandler({
      headers: { 'x-origin-verify': ORIGIN_SECRET },
      queryStringParameters: { q: '   ' },
    });
    expect(empty.statusCode).toBe(400);

    const tooLong = await searchHandler({
      headers: { 'x-origin-verify': ORIGIN_SECRET },
      queryStringParameters: { q: 'a'.repeat(201) },
    });
    expect(tooLong.statusCode).toBe(400);
    expect(mockBedrockSend).not.toHaveBeenCalled();
  });

  test('retorna produtos ordenados por similaridade acima do limiar', async () => {
    const targetProduct = embeddingsData.products.find(
      (product) => product.id === 'alecrim-e-lavanda-30ml',
    );
    expect(targetProduct).toBeDefined();

    mockBedrockSend.mockResolvedValueOnce(
      makeEmbeddingResponse(targetProduct!.embedding),
    );

    const response = await searchHandler({
      headers: { 'x-origin-verify': ORIGIN_SECRET },
      queryStringParameters: { q: 'algo para relaxar antes de dormir' },
    });

    expect(response.statusCode).toBe(200);
    const parsed = JSON.parse(response.body) as {
      query: string;
      results: Array<{ id: string; score: number }>;
    };

    expect(parsed.query).toBe('algo para relaxar antes de dormir');
    expect(parsed.results.length).toBeGreaterThan(0);
    expect(parsed.results[0].id).toBe('alecrim-e-lavanda-30ml');
    expect(parsed.results[0].score).toBeCloseTo(1, 3);
    expect(mockBedrockSend).toHaveBeenCalledTimes(1);
  });

  test('retorna 502 quando o Bedrock falha', async () => {
    mockBedrockSend.mockRejectedValueOnce(new Error('Bedrock indisponível'));

    const response = await searchHandler({
      headers: { 'x-origin-verify': ORIGIN_SECRET },
      queryStringParameters: { q: 'lavanda' },
    });

    expect(response.statusCode).toBe(502);
  });
});
