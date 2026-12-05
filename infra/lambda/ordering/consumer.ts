import { ConditionalCheckFailedException, DynamoDBClient, PutItemCommand } from '@aws-sdk/client-dynamodb';

const dynamo = new DynamoDBClient({});

type SqsEvent = {
  Records: Array<{
    messageId: string;
    body: string;
  }>;
};

type OrderItemDetail = {
  productId: string;
  scent: string;
  size: string;
  unitPrice: number;
  quantity: number;
  subtotal: number;
};

type CheckoutRequestedDetail = {
  orderId: string;
  createdAt: string;
  currency: string;
  items: OrderItemDetail[];
  totalItems: number;
  totalAmount: number;
};

function tableName(): string {
  const name = process.env.TABLE_NAME;
  if (!name) {
    throw new Error('TABLE_NAME não configurada');
  }
  return name;
}

function isOrderItem(value: unknown): value is OrderItemDetail {
  if (typeof value !== 'object' || value === null) return false;
  const item = value as Record<string, unknown>;
  return (
    typeof item.productId === 'string' &&
    typeof item.scent === 'string' &&
    typeof item.size === 'string' &&
    typeof item.unitPrice === 'number' &&
    typeof item.quantity === 'number' &&
    typeof item.subtotal === 'number'
  );
}

function isCheckoutDetail(value: unknown): value is CheckoutRequestedDetail {
  if (typeof value !== 'object' || value === null) return false;
  const detail = value as Record<string, unknown>;
  return (
    typeof detail.orderId === 'string' &&
    detail.orderId.length > 0 &&
    typeof detail.createdAt === 'string' &&
    typeof detail.currency === 'string' &&
    Array.isArray(detail.items) &&
    detail.items.every(isOrderItem) &&
    typeof detail.totalItems === 'number' &&
    typeof detail.totalAmount === 'number'
  );
}

export async function handler(event: SqsEvent) {
  const batchItemFailures: Array<{ itemIdentifier: string }> = [];
  const table = tableName();

  for (const record of event.Records) {
    try {
      const envelope = JSON.parse(record.body) as { detail?: unknown };
      if (!isCheckoutDetail(envelope.detail)) {
        throw new Error('Evento CheckoutRequested em formato inválido');
      }

      const detail = envelope.detail;

      await dynamo.send(
        new PutItemCommand({
          TableName: table,
          ConditionExpression: 'attribute_not_exists(orderId)',
          Item: {
            orderId: { S: detail.orderId },
            createdAt: { S: detail.createdAt },
            currency: { S: detail.currency },
            totalItems: { N: String(detail.totalItems) },
            totalAmount: { N: String(detail.totalAmount) },
            status: { S: 'confirmed' },
            items: {
              L: detail.items.map((item) => ({
                M: {
                  productId: { S: item.productId },
                  scent: { S: item.scent },
                  size: { S: item.size },
                  unitPrice: { N: String(item.unitPrice) },
                  quantity: { N: String(item.quantity) },
                  subtotal: { N: String(item.subtotal) },
                },
              })),
            },
          },
        }),
      );
    } catch (error: unknown) {
      // Idempotência: pedido já gravado não deve falhar nem ir para a DLQ
      if (error instanceof ConditionalCheckFailedException) {
        continue;
      }
      console.error('Erro ao processar pedido:', error);
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  return { batchItemFailures };
}
