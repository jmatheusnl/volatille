import { DynamoDBClient, GetItemCommand } from '@aws-sdk/client-dynamodb';
import type { AttributeValue } from '@aws-sdk/client-dynamodb';
import { forbiddenOriginResponse, hasValidOriginHeader } from '../shared/origin-verify';
import type { OriginHeadersEvent } from '../shared/origin-verify';

const dynamo = new DynamoDBClient({});

type HttpEvent = OriginHeadersEvent & {
  pathParameters?: { id?: string };
};

function tableName(): string {
  const name = process.env.TABLE_NAME;
  if (!name) {
    throw new Error('TABLE_NAME não configurada');
  }
  return name;
}

function json(statusCode: number, body: unknown) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function toOrder(item: Record<string, AttributeValue>) {
  const items = (item.items?.L ?? []).flatMap((entry) => {
    const map = entry.M;
    if (!map) return [];
    return [
      {
        productId: map.productId?.S ?? '',
        scent: map.scent?.S ?? '',
        size: map.size?.S ?? '',
        unitPrice: Number(map.unitPrice?.N ?? '0'),
        quantity: Number(map.quantity?.N ?? '0'),
        subtotal: Number(map.subtotal?.N ?? '0'),
      },
    ];
  });

  return {
    orderId: item.orderId?.S ?? '',
    createdAt: item.createdAt?.S ?? '',
    currency: item.currency?.S ?? 'BRL',
    items,
    totalItems: Number(item.totalItems?.N ?? '0'),
    totalAmount: Number(item.totalAmount?.N ?? '0'),
    status: 'confirmed' as const,
  };
}

export async function handler(event: HttpEvent) {
  if (!hasValidOriginHeader(event)) {
    return forbiddenOriginResponse();
  }

  const id = event.pathParameters?.id;
  if (!id) {
    return json(400, { message: 'ID do pedido inválido' });
  }

  const result = await dynamo.send(
    new GetItemCommand({
      TableName: tableName(),
      Key: { orderId: { S: id } },
    }),
  );

  if (!result.Item) {
    return json(404, { message: 'Pedido não encontrado' });
  }

  return json(200, toOrder(result.Item));
}
