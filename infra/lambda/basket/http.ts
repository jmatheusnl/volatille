import { randomUUID } from 'node:crypto';
import {
  DeleteItemCommand,
  DynamoDBClient,
  GetItemCommand,
  PutItemCommand,
} from '@aws-sdk/client-dynamodb';
import type { AttributeValue } from '@aws-sdk/client-dynamodb';
import { EventBridgeClient, PutEventsCommand } from '@aws-sdk/client-eventbridge';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { forbiddenOriginResponse, hasValidOriginHeader } from '../shared/origin-verify';
import type { OriginHeadersEvent } from '../shared/origin-verify';

const dynamo = new DynamoDBClient({});
const lambda = new LambdaClient({});
const eventBridge = new EventBridgeClient({});

const TTL_SECONDS = 30 * 24 * 60 * 60;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type BasketItem = {
  productId: string;
  quantity: number;
};

type CatalogProductSummary = {
  price: number;
  scent: string;
  size: string;
};

type HttpEvent = OriginHeadersEvent & {
  routeKey?: string;
  rawPath?: string;
  pathParameters?: { id?: string };
  body?: string | null;
  isBase64Encoded?: boolean;
  requestContext?: {
    http?: {
      method?: string;
    };
  };
};

function env(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} não configurada`);
  }
  return value;
}

function json(statusCode: number, body: unknown) {
  return {
    statusCode,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

function parseBody(event: HttpEvent): unknown {
  if (!event.body) {
    return null;
  }
  const raw = event.isBase64Encoded
    ? Buffer.from(event.body, 'base64').toString('utf8')
    : event.body;
  return JSON.parse(raw) as unknown;
}

function parseBasketItems(payload: unknown): BasketItem[] | null {
  if (typeof payload !== 'object' || payload === null || !('items' in payload)) {
    return null;
  }

  const rawItems = (payload as { items: unknown }).items;
  if (!Array.isArray(rawItems)) {
    return null;
  }

  const seen = new Set<string>();
  const items: BasketItem[] = [];

  for (const entry of rawItems) {
    if (typeof entry !== 'object' || entry === null) {
      return null;
    }

    const { productId, quantity } = entry as Record<string, unknown>;
    if (
      typeof productId !== 'string' ||
      productId.trim().length === 0 ||
      typeof quantity !== 'number' ||
      !Number.isInteger(quantity) ||
      quantity <= 0 ||
      seen.has(productId)
    ) {
      return null;
    }

    seen.add(productId);
    items.push({ productId, quantity });
  }

  return items;
}

function toBasketItems(attribute: AttributeValue | undefined): BasketItem[] {
  const list = attribute?.L ?? [];
  const items: BasketItem[] = [];

  for (const entry of list) {
    const map = entry.M;
    const productId = map?.productId?.S;
    const quantity = Number(map?.quantity?.N ?? '0');
    if (productId && Number.isInteger(quantity) && quantity > 0) {
      items.push({ productId, quantity });
    }
  }

  return items;
}

function isExpired(item: Record<string, AttributeValue>): boolean {
  const expiresAt = Number(item.expiresAt?.N ?? '0');
  return expiresAt > 0 && expiresAt <= Math.floor(Date.now() / 1000);
}

async function fetchCatalogProducts(
  productIds: string[],
): Promise<Map<string, CatalogProductSummary>> {
  const response = await lambda.send(
    new InvokeCommand({
      FunctionName: env('PRICE_LOOKUP_FUNCTION_NAME'),
      Payload: Buffer.from(JSON.stringify({ productIds })),
    }),
  );

  if (response.FunctionError || !response.Payload) {
    throw new Error('Falha ao consultar catálogo de produtos');
  }

  const parsed = JSON.parse(Buffer.from(response.Payload).toString('utf8')) as {
    products?: Record<string, unknown>;
  };

  const catalog = new Map<string, CatalogProductSummary>();
  for (const [id, value] of Object.entries(parsed.products ?? {})) {
    if (typeof value !== 'object' || value === null) continue;
    const product = value as Record<string, unknown>;
    if (
      typeof product.price === 'number' &&
      typeof product.scent === 'string' &&
      typeof product.size === 'string'
    ) {
      catalog.set(id, {
        price: product.price,
        scent: product.scent,
        size: product.size,
      });
    }
  }
  return catalog;
}

async function handleGet(tableName: string, id: string) {
  const result = await dynamo.send(
    new GetItemCommand({
      TableName: tableName,
      Key: { id: { S: id } },
    }),
  );

  if (!result.Item || isExpired(result.Item)) {
    return json(200, { id, items: [] });
  }

  return json(200, { id, items: toBasketItems(result.Item.items) });
}

async function handlePut(tableName: string, id: string, event: HttpEvent) {
  let body: unknown;
  try {
    body = parseBody(event);
  } catch {
    return json(400, { message: 'JSON inválido' });
  }

  const items = parseBasketItems(body);
  if (!items) {
    return json(400, { message: 'Itens inválidos: informe productId e quantidade inteira positiva' });
  }

  if (items.length > 0) {
    const catalog = await fetchCatalogProducts(items.map((item) => item.productId));
    const hasInvalidProduct = items.some((item) => !catalog.has(item.productId));
    if (hasInvalidProduct) {
      return json(400, { message: 'Produto não encontrado no catálogo' });
    }
  }

  const expiresAt = Math.floor(Date.now() / 1000) + TTL_SECONDS;

  await dynamo.send(
    new PutItemCommand({
      TableName: tableName,
      Item: {
        id: { S: id },
        items: {
          L: items.map((item) => ({
            M: {
              productId: { S: item.productId },
              quantity: { N: String(item.quantity) },
            },
          })),
        },
        expiresAt: { N: String(expiresAt) },
      },
    }),
  );

  return json(200, { id, items });
}

async function handleDelete(tableName: string, id: string) {
  await dynamo.send(
    new DeleteItemCommand({
      TableName: tableName,
      Key: { id: { S: id } },
    }),
  );

  return { statusCode: 204 };
}

async function handleCheckout(tableName: string, id: string) {
  const result = await dynamo.send(
    new GetItemCommand({
      TableName: tableName,
      Key: { id: { S: id } },
    }),
  );

  const items =
    result.Item && !isExpired(result.Item) ? toBasketItems(result.Item.items) : [];

  if (items.length === 0) {
    return json(400, { message: 'Sacola vazia' });
  }

  const catalog = await fetchCatalogProducts(items.map((item) => item.productId));
  const orderItems = [];
  let totalItems = 0;
  let totalAmount = 0;

  for (const item of items) {
    const product = catalog.get(item.productId);
    if (!product) {
      return json(400, { message: 'Produto não encontrado no catálogo' });
    }

    const subtotal = Number((product.price * item.quantity).toFixed(2));
    totalItems += item.quantity;
    totalAmount += subtotal;
    orderItems.push({
      productId: item.productId,
      scent: product.scent,
      size: product.size,
      unitPrice: product.price,
      quantity: item.quantity,
      subtotal,
    });
  }

  const orderId = randomUUID();
  const detail = {
    orderId,
    createdAt: new Date().toISOString(),
    currency: 'BRL',
    items: orderItems,
    totalItems,
    totalAmount: Number(totalAmount.toFixed(2)),
  };

  const eventResult = await eventBridge.send(
    new PutEventsCommand({
      Entries: [
        {
          EventBusName: env('EVENT_BUS_NAME'),
          Source: 'volatille.basket',
          DetailType: 'CheckoutRequested',
          Detail: JSON.stringify(detail),
        },
      ],
    }),
  );

  if ((eventResult.FailedEntryCount ?? 0) > 0) {
    return json(502, { message: 'Não foi possível iniciar o processamento do pedido' });
  }

  await dynamo.send(
    new DeleteItemCommand({
      TableName: tableName,
      Key: { id: { S: id } },
    }),
  );

  return json(202, { orderId });
}

export async function handler(event: HttpEvent) {
  if (!hasValidOriginHeader(event)) {
    return forbiddenOriginResponse();
  }

  const id = event.pathParameters?.id;
  if (!id || !UUID_RE.test(id)) {
    return json(400, { message: 'ID da sacola inválido' });
  }

  const tableName = env('TABLE_NAME');
  const method = event.requestContext?.http?.method?.toUpperCase();

  if (method === 'GET') {
    return handleGet(tableName, id);
  }
  if (method === 'PUT') {
    return handlePut(tableName, id, event);
  }
  if (method === 'DELETE') {
    return handleDelete(tableName, id);
  }
  if (method === 'POST' && (event.rawPath?.endsWith('/checkout') || event.routeKey?.endsWith('/checkout'))) {
    return handleCheckout(tableName, id);
  }

  return json(405, { message: 'Método não permitido' });
}
