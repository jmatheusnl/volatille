import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  BedrockRuntimeClient,
  ConverseCommand,
} from '@aws-sdk/client-bedrock-runtime';

type CatalogProduct = {
  id: string;
  scent: string;
  description: string;
  size: string;
  price: number;
  categories: string[];
  image: string;
};

export type ProductFaq = {
  question: string;
  answer: string;
};

export type EnrichedScentFields = {
  longDescription: string;
  olfactoryNotes: string[];
  recommendedSpaces: string[];
  occasions: string[];
  faqs: ProductFaq[];
  keywords: string[];
};

type EnrichedScentRecord = {
  scent: string;
  categories: string[];
  description: string;
  variants: Array<{ id: string; size: string; price: number }>;
  enriched: EnrichedScentFields;
};

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = join(__dirname, '..');
const CATALOG_PATH = join(ROOT_DIR, 'public', 'products.json');
const KNOWLEDGE_DIR = join(ROOT_DIR, 'docs', 'product-knowledge');
const OUTPUT_PATH = join(__dirname, 'enriched-scents.json');

const REGION = process.env.AWS_REGION || 'sa-east-1';
const MODEL_ID =
  process.env.BEDROCK_MODEL_ID || 'global.anthropic.claude-haiku-4-5-20251001-v1:0';

const SYSTEM_PROMPT = `Você é um redator técnico de catálogo para a Volatille ("Aromas que acolhem"), uma loja virtual demonstrativa de difusores de ambiente de varetas.

Sua tarefa é enriquecer o catálogo de cada fragrância com dados estruturados em JSON para a página de produto, busca semântica e GEO.

REGRAS ESTRITAS DE FIDELIDADE (OBRIGATÓRIAS):
1. Use EXCLUSIVAMENTE as informações fornecidas no catálogo e nos documentos de conhecimento da loja.
2. NÃO invente composição química, tipo de cereal da base, proporções de essência/álcool, dimensões ou peso dos frascos.
3. NÃO invente notas olfativas detalhadas de saída, corpo e fundo. O campo "olfactoryNotes" deve refletir APENAS o perfil olfativo e as características já documentadas para o aroma (ex.: "Suave", "Delicado", "Floral", "Cítrico", "Herbal").
4. NÃO invente duração garantida, rendimento em m² ou número de cômodos. Se mencionar duração em FAQ, deixe claro que é apenas uma estimativa genérica não validada (30 ml: aprox. 2 a 4 semanas; 100 ml: aprox. 1 a 3 meses) e varia conforme o ambiente.
5. NÃO atribua benefícios à saúde, efeitos médicos ou propriedades terapêuticas aos aromas.
6. NÃO invente disponibilidade de estoque, prazos de entrega, frete, descontos ou políticas comerciais reais; a Volatille é uma loja demonstrativa com checkout fictício.
7. Escreva sempre em português do Brasil, em tom acolhedor, claro e objetivo.
8. Responda APENAS com um objeto JSON válido, sem blocos de código markdown (\`\`\`), sem comentários e sem texto antes ou depois.`;

function loadKnowledgeBase(): string {
  const files = [
    'products.md',
    'usage-and-care.md',
    'store-information.md',
    'shipping-and-returns.md',
  ];

  return files
    .map((file) => {
      const content = readFileSync(join(KNOWLEDGE_DIR, file), 'utf8');
      return `=== ${file} ===\n${content}`;
    })
    .join('\n\n');
}

function groupByScent(products: CatalogProduct[]) {
  const groups = new Map<
    string,
    {
      scent: string;
      description: string;
      categories: string[];
      variants: Array<{ id: string; size: string; price: number }>;
    }
  >();

  for (const product of products) {
    const existing = groups.get(product.scent);
    const variant = { id: product.id, size: product.size, price: product.price };

    if (existing) {
      existing.variants.push(variant);
    } else {
      groups.set(product.scent, {
        scent: product.scent,
        description: product.description,
        categories: product.categories,
        variants: [variant],
      });
    }
  }

  return Array.from(groups.values());
}

function extractJsonText(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('```')) {
    return trimmed
      .replace(/^```(?:json)?\s*/i, '')
      .replace(/\s*```$/, '')
      .trim();
  }
  return trimmed;
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim().length > 0);
}

function validateEnrichedFields(value: unknown): EnrichedScentFields {
  if (typeof value !== 'object' || value === null) {
    throw new Error('Resposta não é um objeto JSON.');
  }

  const record = value as Record<string, unknown>;

  if (typeof record.longDescription !== 'string' || record.longDescription.trim().length === 0) {
    throw new Error('Campo "longDescription" inválido.');
  }
  if (!isStringArray(record.olfactoryNotes)) {
    throw new Error('Campo "olfactoryNotes" inválido.');
  }
  if (!isStringArray(record.recommendedSpaces)) {
    throw new Error('Campo "recommendedSpaces" inválido.');
  }
  if (!isStringArray(record.occasions)) {
    throw new Error('Campo "occasions" inválido.');
  }
  if (
    !Array.isArray(record.faqs) ||
    record.faqs.length === 0 ||
    !record.faqs.every(
      (faq) =>
        typeof faq === 'object' &&
        faq !== null &&
        typeof (faq as Record<string, unknown>).question === 'string' &&
        typeof (faq as Record<string, unknown>).answer === 'string',
    )
  ) {
    throw new Error('Campo "faqs" inválido.');
  }
  if (!isStringArray(record.keywords)) {
    throw new Error('Campo "keywords" inválido.');
  }

  return {
    longDescription: record.longDescription.trim(),
    olfactoryNotes: record.olfactoryNotes.map((s) => s.trim()),
    recommendedSpaces: record.recommendedSpaces.map((s) => s.trim()),
    occasions: record.occasions.map((s) => s.trim()),
    faqs: (record.faqs as ProductFaq[]).map((f) => ({
      question: f.question.trim(),
      answer: f.answer.trim(),
    })),
    keywords: record.keywords.map((s) => s.trim()),
  };
}

async function enrichScent(
  client: BedrockRuntimeClient,
  knowledgeBase: string,
  scentGroup: ReturnType<typeof groupByScent>[number],
): Promise<EnrichedScentFields> {
  const userPrompt = `Com base exclusivamente na documentação da loja abaixo e nos dados do produto, gere o JSON de enriquecimento para a fragrância "${scentGroup.scent}".

DADOS DO PRODUTO NO CATÁLOGO:
- Fragrância: ${scentGroup.scent}
- Categorias: ${scentGroup.categories.join(', ')}
- Descrição curta atual: ${scentGroup.description}
- Variações: ${scentGroup.variants.map((v) => `${v.size} (R$ ${v.price.toFixed(2).replace('.', ',')})`).join(', ')}

FORMATO JSON EXIGIDO:
{
  "longDescription": "Descrição detalhada e acolhedora (3 a 5 frases) destacando o perfil olfativo documentado, a sensação proposta, o frasco de vidro transparente e as varetas de madeira (2 no 30 ml e 3 no 100 ml), sem inventar composição ou benefícios à saúde.",
  "olfactoryNotes": ["3 a 5 termos curtos estritamente fiéis ao perfil olfativo documentado em products.md, sem inventar notas de saída/corpo/fundo"],
  "recommendedSpaces": ["3 a 5 ambientes internos compatíveis com o aroma e com usage-and-care.md"],
  "occasions": ["3 a 5 ocasiões de uso fiéis à sensação proposta em products.md"],
  "faqs": [
    { "question": "Pergunta frequente específica sobre uso, varetas, posicionamento ou duração estimada deste difusor", "answer": "Resposta fiel à documentação" }
  ],
  "keywords": ["6 a 10 palavras-chave relevantes em português para busca semântica e SEO/GEO"]
}

Inclua de 3 a 4 perguntas frequentes em "faqs".

DOCUMENTAÇÃO DA LOJA:
${knowledgeBase}`;

  const response = await client.send(
    new ConverseCommand({
      modelId: MODEL_ID,
      system: [{ text: SYSTEM_PROMPT }],
      messages: [
        {
          role: 'user',
          content: [{ text: userPrompt }],
        },
      ],
      inferenceConfig: {
        temperature: 0.2,
        maxTokens: 1500,
      },
    }),
  );

  const textBlock = response.output?.message?.content?.find(
    (block) => 'text' in block && typeof block.text === 'string',
  );

  if (!textBlock || !('text' in textBlock) || !textBlock.text) {
    throw new Error(`Resposta vazia do Bedrock para "${scentGroup.scent}".`);
  }

  const parsed: unknown = JSON.parse(extractJsonText(textBlock.text));
  return validateEnrichedFields(parsed);
}

async function main() {
  const catalog = JSON.parse(readFileSync(CATALOG_PATH, 'utf8')) as CatalogProduct[];
  const knowledgeBase = loadKnowledgeBase();
  const scentGroups = groupByScent(catalog);

  console.log(`Enriquecendo ${scentGroups.length} fragrâncias com o modelo ${MODEL_ID} (${REGION})...`);

  const client = new BedrockRuntimeClient({ region: REGION });
  const results: EnrichedScentRecord[] = [];

  for (const group of scentGroups) {
    console.log(`- Processando: ${group.scent}...`);
    const enriched = await enrichScent(client, knowledgeBase, group);
    results.push({
      scent: group.scent,
      categories: group.categories,
      description: group.description,
      variants: group.variants,
      enriched,
    });
  }

  mkdirSync(dirname(OUTPUT_PATH), { recursive: true });
  writeFileSync(OUTPUT_PATH, `${JSON.stringify(results, null, 2)}\n`, 'utf8');
  console.log(`Concluído! Resultado salvo para revisão manual em: ${OUTPUT_PATH}`);
}

main().catch((error: unknown) => {
  console.error('Erro ao enriquecer catálogo:', error);
  process.exit(1);
});
