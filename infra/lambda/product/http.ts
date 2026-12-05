import { GetItemCommand, ScanCommand } from '@aws-sdk/client-dynamodb';
import type { AttributeValue } from '@aws-sdk/client-dynamodb';
import { dynamo, tableName } from './dynamo';
import { sortOrderOf, toProduct } from './to-product';

type HttpEvent = {
  pathParameters?: { id?: string };
};

function json(statusCode: number, body: unknown) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

export async function handler(event: HttpEvent) {
  const id = event.pathParameters?.id;

  if (id) {
    const result = await dynamo.send(
      new GetItemCommand({
        TableName: tableName(),
        Key: { id: { S: id } },
      }),
    );

    if (!result.Item) {
      return json(404, { message: 'Produto não encontrado' });
    }

    return json(200, toProduct(result.Item));
  }

  const items: Record<string, AttributeValue>[] = [];
  let exclusiveStartKey: Record<string, AttributeValue> | undefined;

  do {
    const page = await dynamo.send(
      new ScanCommand({
        TableName: tableName(),
        ExclusiveStartKey: exclusiveStartKey,
      }),
    );
    items.push(...(page.Items ?? []));
    exclusiveStartKey = page.LastEvaluatedKey;
  } while (exclusiveStartKey);

  items.sort((a, b) => sortOrderOf(a) - sortOrderOf(b));
  return json(200, items.map(toProduct));
}
