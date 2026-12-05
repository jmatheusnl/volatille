import { BatchGetItemCommand } from '@aws-sdk/client-dynamodb';
import { dynamo, tableName } from './dynamo';

type PriceRequest = {
  productIds?: string[];
};

export async function handler(event: PriceRequest) {
  const productIds = [...new Set(event.productIds ?? [])];;
  if (productIds.length === 0) {
    return { prices: {} };
  }

  const result = await dynamo.send(
    new BatchGetItemCommand({
      RequestItems: {
        [tableName()]: {
          Keys: productIds.map((id) => ({ id: { S: id } })),
          ProjectionExpression: 'id, price',
        },
      },
    }),
  );

  const prices: Record<string, number> = {};
  for (const item of result.Responses?.[tableName()] ?? []) {
    const id = item.id?.S;
    if (id) {
      prices[id] = Number(item.price?.N ?? '0');
    }
  }

  return { prices };
}
