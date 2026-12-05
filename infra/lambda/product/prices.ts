import { BatchGetItemCommand } from '@aws-sdk/client-dynamodb';
import { dynamo, tableName } from './dynamo';

type PriceRequest = {
  productIds?: string[];
};

type ProductSummary = {
  price: number;
  scent: string;
  size: string;
};

export async function handler(event: PriceRequest) {
  const productIds = [...new Set(event.productIds ?? [])];
  if (productIds.length === 0) {
    return { prices: {}, products: {} };
  }

  const result = await dynamo.send(
    new BatchGetItemCommand({
      RequestItems: {
        [tableName()]: {
          Keys: productIds.map((id) => ({ id: { S: id } })),
          ProjectionExpression: 'id, price, scent, #size',
          ExpressionAttributeNames: {
            '#size': 'size',
          },
        },
      },
    }),
  );

  const prices: Record<string, number> = {};
  const products: Record<string, ProductSummary> = {};

  for (const item of result.Responses?.[tableName()] ?? []) {
    const id = item.id?.S;
    if (id) {
      const price = Number(item.price?.N ?? '0');
      prices[id] = price;
      products[id] = {
        price,
        scent: item.scent?.S ?? '',
        size: item.size?.S ?? '',
      };
    }
  }

  return { prices, products };
}
