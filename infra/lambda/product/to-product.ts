import type { AttributeValue } from '@aws-sdk/client-dynamodb';

export type Product = {
  id: string;
  scent: string;
  description: string;
  size: string;
  price: number;
  categories: string[];
  image: string;
};

export function toProduct(item: Record<string, AttributeValue>): Product {
  return {
    id: item.id?.S ?? '',
    scent: item.scent?.S ?? '',
    description: item.description?.S ?? '',
    size: item.size?.S ?? '',
    price: Number(item.price?.N ?? '0'),
    categories: (item.categories?.L ?? []).flatMap((entry) =>
      entry.S ? [entry.S] : [],
    ),
    image: item.image?.S ?? '',
  };
}

export function sortOrderOf(item: Record<string, AttributeValue>): number {
  return Number(item.sortOrder?.N ?? '0');
}
