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

import knowledgeBaseData from '../../scripts/knowledge-base-embeddings.json';
import { handler as chatHandler } from '../lambda/assistant/chat';

const ORIGIN_SECRET = 'test-origin-secret';

function makeEmbeddingResponse(vector: number[]) {
  return {
    body: new TextEncoder().encode(JSON.stringify({ embeddings: [vector] })),
  };
}

describe('Assistant Chat Lambda (POST /api/chat)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.ORIGIN_VERIFY_SECRET = ORIGIN_SECRET;
    delete process.env.CHAT_MODEL_ID;
    delete process.env.MAX_TOKENS;
  });

  test('recusa chamadas sem cabeçalho secreto com 403', async () => {
    const response = await chatHandler({
      headers: {},
      body: JSON.stringify({ message: 'Olá' }),
    });

    expect(response.statusCode).toBe(403);
    expect(mockBedrockSend).not.toHaveBeenCalled();
  });

  test('recusa payload inválido, mensagem vazia ou acima de 500 caracteres com 400', async () => {
    const invalidJson = await chatHandler({
      headers: { 'x-origin-verify': ORIGIN_SECRET },
      body: '{invalid',
    });
    expect(invalidJson.statusCode).toBe(400);

    const emptyMsg = await chatHandler({
      headers: { 'x-origin-verify': ORIGIN_SECRET },
      body: JSON.stringify({ message: '   ' }),
    });
    expect(emptyMsg.statusCode).toBe(400);

    const longMsg = await chatHandler({
      headers: { 'x-origin-verify': ORIGIN_SECRET },
      body: JSON.stringify({ message: 'a'.repeat(501) }),
    });
    expect(longMsg.statusCode).toBe(400);

    const invalidHistory = await chatHandler({
      headers: { 'x-origin-verify': ORIGIN_SECRET },
      body: JSON.stringify({ message: 'Qual aroma?', history: 'nao-lista' }),
    });
    expect(invalidHistory.statusCode).toBe(400);
    expect(mockBedrockSend).not.toHaveBeenCalled();
  });

  test('recupera contexto, sanitiza histórico, ignora reasoningContent e retorna links de produto', async () => {
    const productChunk = knowledgeBaseData.chunks.find(
      (chunk) => chunk.id === 'product-alecrim-e-lavanda-30ml',
    );
    expect(productChunk).toBeDefined();

    mockBedrockSend
      .mockResolvedValueOnce(makeEmbeddingResponse(productChunk!.embedding))
      .mockResolvedValueOnce({
        output: {
          message: {
            content: [
              { reasoningContent: { reasoningText: { text: 'pensando...' } } },
              { text: 'Recomendamos o Difusor Alecrim & Lavanda 30ml para relaxar.' },
            ],
          },
        },
      });

    const history = [
      { role: 'assistant', content: 'Saudação inicial que deve ser ignorada' },
      { role: 'user', content: 'Pergunta 1' },
      { role: 'assistant', content: 'Resposta 1' },
      { role: 'user', content: 'Pergunta 2' },
      { role: 'assistant', content: 'Resposta 2' },
      { role: 'user', content: 'Pergunta 3' },
      { role: 'assistant', content: 'Resposta 3' },
      { role: 'user', content: 'Pergunta 4 sem resposta ainda' },
    ];

    const response = await chatHandler({
      headers: { 'x-origin-verify': ORIGIN_SECRET },
      body: JSON.stringify({
        message: 'Qual difusor ajuda a relaxar?',
        history,
      }),
    });

    expect(response.statusCode).toBe(200);
    const parsed = JSON.parse(response.body) as {
      reply: string;
      products: Array<{ id: string; title: string; url: string }>;
      modelId: string;
    };

    expect(parsed.reply).toBe(
      'Recomendamos o Difusor Alecrim & Lavanda 30ml para relaxar.',
    );
    expect(parsed.modelId).toBe('global.anthropic.claude-haiku-4-5-20251001-v1:0');
    expect(parsed.products).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'alecrim-e-lavanda-30ml',
          url: '/produto/alecrim-e-lavanda-30ml',
        }),
      ]),
    );

    expect(mockBedrockSend).toHaveBeenCalledTimes(2);
    const converseInput = mockBedrockSend.mock.calls[1][0].input;
    expect(converseInput.inferenceConfig.maxTokens).toBe(700);
    // Últimas 6 mensagens do histórico (user/assistant alternando) + 1 mensagem atual
    expect(converseInput.messages).toHaveLength(5);
    expect(converseInput.messages[0].role).toBe('user');
    expect(converseInput.messages[converseInput.messages.length - 1].role).toBe('user');
    expect(
      converseInput.messages[converseInput.messages.length - 1].content[0].text,
    ).toContain('<contexto>');
  });

  test('omite links de produtos quando a resposta recusa ou não cita o produto', async () => {
    const productChunk = knowledgeBaseData.chunks.find(
      (chunk) => chunk.id === 'product-alecrim-e-lavanda-100ml',
    );
    expect(productChunk).toBeDefined();

    mockBedrockSend
      .mockResolvedValueOnce(makeEmbeddingResponse(productChunk!.embedding))
      .mockResolvedValueOnce({
        output: {
          message: {
            content: [{ text: 'Não tenho essa informação no momento.' }],
          },
        },
      });

    const response = await chatHandler({
      headers: { 'x-origin-verify': ORIGIN_SECRET },
      body: JSON.stringify({ message: 'Qual a previsão do tempo?' }),
    });

    expect(response.statusCode).toBe(200);
    const parsed = JSON.parse(response.body) as {
      reply: string;
      products: Array<{ id: string }>;
    };
    expect(parsed.products).toEqual([]);
  });

  test('retorna 502 quando o Bedrock falha ou retorna resposta vazia', async () => {
    const productChunk = knowledgeBaseData.chunks[0];
    mockBedrockSend
      .mockResolvedValueOnce(makeEmbeddingResponse(productChunk.embedding))
      .mockResolvedValueOnce({ output: { message: { content: [] } } });

    const emptyReply = await chatHandler({
      headers: { 'x-origin-verify': ORIGIN_SECRET },
      body: JSON.stringify({ message: 'Qual o preço?' }),
    });
    expect(emptyReply.statusCode).toBe(502);
  });
});
