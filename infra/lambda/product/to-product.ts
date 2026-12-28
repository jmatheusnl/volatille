import type { AttributeValue } from '@aws-sdk/client-dynamodb';

export type ProductFaq = {
  question: string;
  answer: string;
};

export type Product = {
  id: string;
  scent: string;
  description: string;
  size: string;
  price: number;
  categories: string[];
  image: string;
  longDescription: string;
  olfactoryNotes: string[];
  recommendedSpaces: string[];
  occasions: string[];
  faqs: ProductFaq[];
  keywords: string[];
};

function stringListOf(attr?: AttributeValue): string[] {
  return (attr?.L ?? []).flatMap((entry) => (entry.S ? [entry.S] : []));
}

function faqsOf(attr?: AttributeValue): ProductFaq[] {
  return (attr?.L ?? []).flatMap((entry) => {
    const question = entry.M?.question?.S;
    const answer = entry.M?.answer?.S;
    return question && answer ? [{ question, answer }] : [];
  });
}

export function toProduct(item: Record<string, AttributeValue>): Product {
  return {
    id: item.id?.S ?? '',
    scent: item.scent?.S ?? '',
    description: item.description?.S ?? '',
    size: item.size?.S ?? '',
    price: Number(item.price?.N ?? '0'),
    categories: stringListOf(item.categories),
    image: item.image?.S ?? '',
    longDescription: item.longDescription?.S ?? '',
    olfactoryNotes: stringListOf(item.olfactoryNotes),
    recommendedSpaces: stringListOf(item.recommendedSpaces),
    occasions: stringListOf(item.occasions),
    faqs: faqsOf(item.faqs),
    keywords: stringListOf(item.keywords),
  };
}

export function sortOrderOf(item: Record<string, AttributeValue>): number {
  return Number(item.sortOrder?.N ?? '0');
}
