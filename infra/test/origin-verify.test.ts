const mockDynamoSend = jest.fn();

jest.mock('@aws-sdk/client-dynamodb', () => {
  const actual = jest.requireActual('@aws-sdk/client-dynamodb');
  return {
    ...actual,
    DynamoDBClient: jest.fn(() => ({
      send: (...args: unknown[]) => mockDynamoSend(...args),
    })),
  };
});

import { hasValidOriginHeader } from '../lambda/shared/origin-verify';
import { handler as productHandler } from '../lambda/product/http';
import { handler as orderingHandler } from '../lambda/ordering/http';

const ORIGIN_SECRET = 'test-origin-secret';

describe('Validação de cabeçalho secreto de origem', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.TABLE_NAME = 'test-table';
    process.env.ORIGIN_VERIFY_SECRET = ORIGIN_SECRET;
  });

  test('hasValidOriginHeader rejeita quando segredo de ambiente não está configurado', () => {
    delete process.env.ORIGIN_VERIFY_SECRET;
    expect(hasValidOriginHeader({ headers: { 'x-origin-verify': ORIGIN_SECRET } })).toBe(false);
  });

  test('hasValidOriginHeader aceita cabeçalho válido de forma case-insensitive', () => {
    expect(hasValidOriginHeader({ headers: { 'X-Origin-Verify': ORIGIN_SECRET } })).toBe(true);
  });

  test('hasValidOriginHeader rejeita cabeçalho ausente ou diferente', () => {
    expect(hasValidOriginHeader({})).toBe(false);
    expect(hasValidOriginHeader({ headers: {} })).toBe(false);
    expect(hasValidOriginHeader({ headers: { 'x-origin-verify': 'outro' } })).toBe(false);
  });

  test('Product HTTP Lambda recusa chamadas sem cabeçalho secreto com 403', async () => {
    const response = await productHandler({ headers: {} });
    expect(response.statusCode).toBe(403);
    expect(mockDynamoSend).not.toHaveBeenCalled();
  });

  test('Product HTTP Lambda permite chamada com cabeçalho secreto válido', async () => {
    mockDynamoSend.mockResolvedValueOnce({ Items: [] });
    const response = await productHandler({ headers: { 'x-origin-verify': ORIGIN_SECRET } });
    expect(response.statusCode).toBe(200);
    expect(mockDynamoSend).toHaveBeenCalledTimes(1);
  });

  test('Ordering HTTP Lambda recusa chamadas sem cabeçalho secreto com 403', async () => {
    const response = await orderingHandler({
      headers: { 'x-origin-verify': 'invalido' },
      pathParameters: { id: 'order-1' },
    });
    expect(response.statusCode).toBe(403);
    expect(mockDynamoSend).not.toHaveBeenCalled();
  });

  test('Ordering HTTP Lambda permite chamada com cabeçalho secreto válido', async () => {
    mockDynamoSend.mockResolvedValueOnce({});
    const response = await orderingHandler({
      headers: { 'x-origin-verify': ORIGIN_SECRET },
      pathParameters: { id: 'order-1' },
    });
    expect(response.statusCode).toBe(404);
    expect(mockDynamoSend).toHaveBeenCalledTimes(1);
  });
});
