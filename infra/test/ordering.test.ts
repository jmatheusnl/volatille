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

import { ConditionalCheckFailedException } from '@aws-sdk/client-dynamodb';
import { handler } from '../lambda/ordering/consumer';

function makeCheckoutDetail(orderId: string) {
  return {
    orderId,
    createdAt: '2026-01-01T12:00:00.000Z',
    currency: 'BRL',
    totalItems: 2,
    totalAmount: 179.8,
    items: [
      {
        productId: 'lavanda-100',
        scent: 'Lavanda',
        size: '100ml',
        unitPrice: 89.9,
        quantity: 2,
        subtotal: 179.8,
      },
    ],
  };
}

function makeSqsRecord(messageId: string, detail: unknown) {
  return {
    messageId,
    body: JSON.stringify({ detail }),
  };
}

describe('Ordering Consumer Lambda', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    process.env.TABLE_NAME = 'orders-table';
  });

  test('grava pedido válido com trava de idempotência attribute_not_exists(orderId)', async () => {
    mockDynamoSend.mockResolvedValueOnce({});

    const result = await handler({
      Records: [makeSqsRecord('msg-1', makeCheckoutDetail('order-1'))],
    });

    expect(result).toEqual({ batchItemFailures: [] });
    expect(mockDynamoSend).toHaveBeenCalledTimes(1);
    const putCmd = mockDynamoSend.mock.calls[0][0];
    expect(putCmd.input.ConditionExpression).toBe('attribute_not_exists(orderId)');
    expect(putCmd.input.Item.orderId.S).toBe('order-1');
    expect(putCmd.input.Item.status.S).toBe('confirmed');
    expect(putCmd.input.Item.totalAmount.N).toBe('179.8');
  });

  test('consumidor é idempotente ao receber pedido duplicado (ConditionalCheckFailedException)', async () => {
    mockDynamoSend.mockRejectedValueOnce(
      new ConditionalCheckFailedException({
        $metadata: {},
        message: 'The conditional request failed',
      }),
    );

    const result = await handler({
      Records: [makeSqsRecord('msg-dup', makeCheckoutDetail('order-dup'))],
    });

    expect(result).toEqual({ batchItemFailures: [] });
  });

  test('retorna apenas os itens que falharam em falha parcial do lote', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    mockDynamoSend
      .mockResolvedValueOnce({})
      .mockRejectedValueOnce(new Error('DynamoDB indisponível'))
      .mockRejectedValueOnce(
        new ConditionalCheckFailedException({
          $metadata: {},
          message: 'Duplicate',
        }),
      );

    const result = await handler({
      Records: [
        makeSqsRecord('msg-1', makeCheckoutDetail('order-1')),
        makeSqsRecord('msg-2', makeCheckoutDetail('order-2')),
        makeSqsRecord('msg-3', makeCheckoutDetail('order-3')),
      ],
    });

    expect(result).toEqual({
      batchItemFailures: [{ itemIdentifier: 'msg-2' }],
    });
    expect(mockDynamoSend).toHaveBeenCalledTimes(3);

    consoleErrorSpy.mockRestore();
  });

  test('reporta falha para registro com payload inválido sem interromper os demais', async () => {
    const consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    mockDynamoSend.mockResolvedValueOnce({});

    const result = await handler({
      Records: [
        { messageId: 'msg-bad-json', body: '{invalido' },
        makeSqsRecord('msg-bad-shape', { orderId: '' }),
        makeSqsRecord('msg-ok', makeCheckoutDetail('order-ok')),
      ],
    });

    expect(result).toEqual({
      batchItemFailures: [
        { itemIdentifier: 'msg-bad-json' },
        { itemIdentifier: 'msg-bad-shape' },
      ],
    });
    expect(mockDynamoSend).toHaveBeenCalledTimes(1);

    consoleErrorSpy.mockRestore();
  });
});
