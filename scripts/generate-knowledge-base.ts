import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BedrockRuntimeClient,
  InvokeModelCommand,
} from '@aws-sdk/client-bedrock-runtime';
import type { Product } from '../src/types/Product.ts';

type ChunkCategory = 'product' | 'store' | 'usage' | 'shipping';

export type KnowledgeChunkInput = {
  id: string;
  source: string;
  category: ChunkCategory;
  title: string;
  productId?: string;
  url?: string;
  text: string;
};

export type KnowledgeChunkRecord = KnowledgeChunkInput & {
  embedding: number[];
};

export type KnowledgeBaseEmbeddingsFile = {
  modelKey: 'cohere';
  modelName: string;
  modelId: string;
  region: string;
  generatedAt: string;
  dimensions: number;
  chunkCount: number;
  chunks: KnowledgeChunkRecord[];
};

type MarkdownSourceConfig = {
  file: string;
  category: Exclude<ChunkCategory, 'product'>;
  excludedHeadingPrefixes: string[];
};

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');
const CATALOG_PATH = join(ROOT_DIR, 'public', 'products.json');
const KNOWLEDGE_DIR = join(ROOT_DIR, 'docs', 'product-knowledge');
const OUTPUT_PATH = join(__dirname, 'knowledge-base-embeddings.json');

const REGION = process.env.AWS_REGION || 'sa-east-1';
const MODEL_ID =
  process.env.COHERE_EMBED_MODEL_ID || 'cohere.embed-multilingual-v3';
const COHERE_MAX_TEXT_LENGTH = 2048;
const MAX_CHUNK_CHARS = 1800;

const MARKDOWN_SOURCES: MarkdownSourceConfig[] = [
  {
    file: 'store-information.md',
    category: 'store',
    excludedHeadingPrefixes: ['9. Orientações'],
  },
  {
    file: 'shipping-and-returns.md',
    category: 'shipping',
    excludedHeadingPrefixes: ['5. Atendimento sobre pedidos'],
  },
  {
    file: 'usage-and-care.md',
    category: 'usage',
    excludedHeadingPrefixes: ['9. Orientações'],
  },
  {
    file: 'products.md',
    category: 'store',
    excludedHeadingPrefixes: [
      '3. Produtos',
      '5. Orientações',
      '6. Informações pendentes',
    ],
  },
];

function slugify(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function buildProductChunks(products: Product[]): KnowledgeChunkInput[] {
  return products.map((product) => {
    const faqsText = product.faqs
      .map((faq) => `P: ${faq.question}\nR: ${faq.answer}`)
      .join('\n');

    const text = [
      'Contexto: Volatille é uma loja virtual demonstrativa (fictícia). Os preços e produtos abaixo são dados da simulação.',
      `Produto: Difusor de ambiente ${product.scent} (${product.size})`,
      `Página do produto: /produto/${product.id}`,
      `Aroma: ${product.scent}`,
      `Tamanho: ${product.size}`,
      `Preço simulado: R$ ${product.price.toFixed(2).replace('.', ',')}`,
      `Categorias: ${product.categories.join(', ')}`,
      `Descrição: ${product.description}`,
      `Descrição detalhada: ${product.longDescription}`,
      `Perfil olfativo: ${product.olfactoryNotes.join(', ')}`,
      `Ambientes indicados: ${product.recommendedSpaces.join(', ')}`,
      `Ocasiões de uso: ${product.occasions.join(', ')}`,
      `Perguntas frequentes:\n${faqsText}`,
    ].join('\n');

    return {
      id: `product-${product.id}`,
      source: 'public/products.json',
      category: 'product',
      title: `Difusor ${product.scent} (${product.size})`,
      productId: product.id,
      url: `/produto/${product.id}`,
      text,
    };
  });
}

function splitLongSection(
  baseId: string,
  source: string,
  category: Exclude<ChunkCategory, 'product'>,
  docTitle: string,
  sectionTitle: string,
  body: string,
): KnowledgeChunkInput[] {
  const header = `Contexto: Volatille (loja virtual demonstrativa fictícia) — ${docTitle}\nSeção: ${sectionTitle}`;
  const fullText = `${header}\n\n${body}`.trim();

  if (fullText.length <= MAX_CHUNK_CHARS) {
    return [
      {
        id: baseId,
        source,
        category,
        title: `${docTitle} — ${sectionTitle}`,
        text: fullText,
      },
    ];
  }

  // Divide por subseções ### ou parágrafos para respeitar o limite do modelo de embedding.
  const parts = body.split(/\n(?=###\s+)/g);
  const blocks = parts.length > 1 ? parts : body.split(/\n\n+/g);

  const chunks: KnowledgeChunkInput[] = [];
  let buffer = '';
  let partIndex = 1;

  for (const block of blocks) {
    const candidate = buffer ? `${buffer}\n\n${block}` : block;
    if (`${header}\n\n${candidate}`.length > MAX_CHUNK_CHARS && buffer) {
      chunks.push({
        id: `${baseId}-p${partIndex}`,
        source,
        category,
        title: `${docTitle} — ${sectionTitle} (parte ${partIndex})`,
        text: `${header}\n\n${buffer}`.trim(),
      });
      partIndex += 1;
      buffer = block;
    } else {
      buffer = candidate;
    }
  }

  if (buffer.trim()) {
    chunks.push({
      id: chunks.length === 0 ? baseId : `${baseId}-p${partIndex}`,
      source,
      category,
      title:
        chunks.length === 0
          ? `${docTitle} — ${sectionTitle}`
          : `${docTitle} — ${sectionTitle} (parte ${partIndex})`,
      text: `${header}\n\n${buffer}`.trim(),
    });
  }

  return chunks;
}

function buildMarkdownChunks(config: MarkdownSourceConfig): KnowledgeChunkInput[] {
  const relativePath = `docs/product-knowledge/${config.file}`;
  const raw = readFileSync(join(KNOWLEDGE_DIR, config.file), 'utf8').replace(
    /\r\n/g,
    '\n',
  );

  // Remove rodapés de observação separados por "---" no final do arquivo.
  const withoutTrailingNote = raw.replace(/\n---\n[\s\S]*$/m, '').trim();

  const titleMatch = withoutTrailingNote.match(/^#\s+(.+)$/m);
  const docTitle = titleMatch ? titleMatch[1].trim() : config.file;

  const sections = withoutTrailingNote.split(/\n(?=##\s+)/g);
  const chunks: KnowledgeChunkInput[] = [];

  for (const section of sections) {
    if (!section.startsWith('## ')) {
      continue;
    }

    const firstNewline = section.indexOf('\n');
    const heading = (
      firstNewline === -1 ? section.slice(3) : section.slice(3, firstNewline)
    ).trim();

    if (
      config.excludedHeadingPrefixes.some((prefix) =>
        heading.startsWith(prefix),
      )
    ) {
      continue;
    }

    const body =
      firstNewline === -1 ? '' : section.slice(firstNewline + 1).trim();
    if (!body) {
      continue;
    }

    const baseId = `${slugify(config.file.replace(/\.md$/, ''))}-${slugify(heading)}`;
    chunks.push(
      ...splitLongSection(
        baseId,
        relativePath,
        config.category,
        docTitle,
        heading,
        body,
      ),
    );
  }

  return chunks;
}

function parseCohereEmbedding(payload: unknown): number[] {
  if (typeof payload !== 'object' || payload === null) {
    throw new Error('Resposta inválida do Cohere Embed.');
  }

  const record = payload as Record<string, unknown>;
  const embeddings = record.embeddings;

  if (Array.isArray(embeddings) && Array.isArray(embeddings[0])) {
    return embeddings[0] as number[];
  }

  if (typeof embeddings === 'object' && embeddings !== null) {
    const floatEmbeddings = (embeddings as Record<string, unknown>).float;
    if (Array.isArray(floatEmbeddings) && Array.isArray(floatEmbeddings[0])) {
      return floatEmbeddings[0] as number[];
    }
  }

  throw new Error('Campo "embeddings" ausente ou inválido na resposta do Cohere.');
}

async function generateDocumentEmbedding(
  client: BedrockRuntimeClient,
  text: string,
): Promise<number[]> {
  const payloadText =
    text.length > COHERE_MAX_TEXT_LENGTH
      ? text.slice(0, COHERE_MAX_TEXT_LENGTH)
      : text;

  const body = JSON.stringify({
    texts: [payloadText],
    input_type: 'search_document',
    truncate: 'END',
  });

  const response = await client.send(
    new InvokeModelCommand({
      modelId: MODEL_ID,
      contentType: 'application/json',
      accept: 'application/json',
      body: new TextEncoder().encode(body),
    }),
  );

  const decoded = new TextDecoder().decode(response.body);
  const parsed: unknown = JSON.parse(decoded);
  const embedding = parseCohereEmbedding(parsed);

  if (embedding.length === 0) {
    throw new Error(`Embedding vazio retornado por ${MODEL_ID}.`);
  }

  return embedding;
}

async function main() {
  const products = JSON.parse(readFileSync(CATALOG_PATH, 'utf8')) as Product[];

  const inputChunks: KnowledgeChunkInput[] = [
    ...buildProductChunks(products),
    ...MARKDOWN_SOURCES.flatMap((source) => buildMarkdownChunks(source)),
  ];

  console.log(
    `Gerando embeddings para ${inputChunks.length} trechos da base de conhecimento com ${MODEL_ID} (${REGION})...`,
  );

  const client = new BedrockRuntimeClient({ region: REGION });
  const embeddedChunks: KnowledgeChunkRecord[] = [];

  for (const chunk of inputChunks) {
    console.log(`- [${chunk.category}] ${chunk.id} (${chunk.text.length} chars)`);
    const embedding = await generateDocumentEmbedding(client, chunk.text);
    embeddedChunks.push({
      ...chunk,
      embedding,
    });
  }

  const dimensions = embeddedChunks[0]?.embedding.length ?? 0;
  const output: KnowledgeBaseEmbeddingsFile = {
    modelKey: 'cohere',
    modelName: 'Cohere Embed Multilingual v3',
    modelId: MODEL_ID,
    region: REGION,
    generatedAt: new Date().toISOString(),
    dimensions,
    chunkCount: embeddedChunks.length,
    chunks: embeddedChunks,
  };

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
  console.log(
    `\nBase de conhecimento salva com ${embeddedChunks.length} trechos (${dimensions} dimensões) em: ${OUTPUT_PATH}`,
  );
}

main().catch((error: unknown) => {
  console.error('Erro ao gerar embeddings da base de conhecimento:', error);
  process.exit(1);
});
