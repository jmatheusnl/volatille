import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Product } from '../src/types/Product.ts'

const DEFAULT_SITE_URL = 'https://d3rcanwvhy5dbx.cloudfront.net'

function getSiteUrl(): string {
  const configured = process.env.SITE_URL?.trim() || DEFAULT_SITE_URL
  return configured.replace(/\/+$/, '')
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;')
}

function formatPrice(value: number): string {
  return value.toLocaleString('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  })
}

function renderList(items: string[]): string {
  return items.map((item) => `<li>${escapeHtml(item)}</li>`).join('')
}

function renderProductMarkup(product: Product, allProducts: Product[]): string {
  const title = `Difusor ${product.scent} ${product.size}`
  const reedCount = product.size === '100ml' ? '3 varetas de madeira' : '2 varetas de madeira'
  const sizeVariants = allProducts.filter((item) => item.scent === product.scent)

  const variantsMarkup =
    sizeVariants.length > 1
      ? `<nav aria-label="Tamanhos disponíveis">
          <p>Tamanhos disponíveis:</p>
          <ul>
            ${sizeVariants
              .map(
                (variant) =>
                  `<li><a href="/produto/${escapeHtml(variant.id)}"${
                    variant.id === product.id ? ' aria-current="page"' : ''
                  }>${escapeHtml(variant.size)}</a></li>`,
              )
              .join('')}
          </ul>
        </nav>`
      : ''

  const faqsMarkup =
    product.faqs.length > 0
      ? `<section aria-labelledby="faq-heading">
          <h2 id="faq-heading">Perguntas frequentes</h2>
          ${product.faqs
            .map(
              (faq) => `<details>
                <summary>${escapeHtml(faq.question)}</summary>
                <p>${escapeHtml(faq.answer)}</p>
              </details>`,
            )
            .join('')}
        </section>`
      : ''

  return `<main>
    <nav aria-label="Navegação do produto">
      <a href="/">← Voltar para o catálogo</a>
    </nav>
    <article>
      <img src="${escapeHtml(product.image)}" alt="${escapeHtml(title)}" width="1842" height="2304" />
      <p>${escapeHtml(product.size)}</p>
      <h1>${escapeHtml(title)}</h1>
      <p>${escapeHtml(formatPrice(product.price))}</p>
      <p>${escapeHtml(product.description)}</p>
      <ul aria-label="Categorias">${renderList(product.categories)}</ul>
      ${variantsMarkup}
      <section aria-labelledby="about-scent-heading">
        <h2 id="about-scent-heading">Sobre o aroma</h2>
        <p>${escapeHtml(product.longDescription)}</p>
        <h3>Perfil olfativo</h3>
        <ul>${renderList(product.olfactoryNotes)}</ul>
        <h3>Ambientes indicados</h3>
        <ul>${renderList(product.recommendedSpaces)}</ul>
        <h3>Ocasiões de uso</h3>
        <ul>${renderList(product.occasions)}</ul>
      </section>
      <section aria-labelledby="specs-heading">
        <h2 id="specs-heading">Especificações e cuidados</h2>
        <dl>
          <dt>Frasco</dt>
          <dd>Vidro transparente (${escapeHtml(product.size)})</dd>
          <dt>Varetas inclusas</dt>
          <dd>${escapeHtml(reedCount)}</dd>
          <dt>Composição</dt>
          <dd>Essência aromática e base elaborada a partir de cereal e álcool</dd>
          <dt>Cuidados básicos</dt>
          <dd>Posicione sobre superfície plana e estável, longe de luz solar direta, fontes de calor ou chamas, e fora do alcance de crianças e animais domésticos.</dd>
        </dl>
      </section>
      ${faqsMarkup}
    </article>
  </main>`
}

function buildProductJsonLd(product: Product, siteUrl: string): string {
  const productUrl = `${siteUrl}/produto/${product.id}`
  const organizationId = `${siteUrl}/#organization`

  const organization = {
    '@type': 'Organization',
    '@id': organizationId,
    name: 'Volatille',
    url: siteUrl,
    logo: `${siteUrl}/images/logo.png`,
    description:
      'Volatille — aromas que acolhem. Difusores de ambiente em aromas suaves, florais, cítricos e herbais.',
  }

  const productSchema = {
    '@type': 'Product',
    '@id': `${productUrl}#product`,
    name: `Difusor ${product.scent} ${product.size}`,
    description: product.longDescription || product.description,
    image: `${siteUrl}${product.image}`,
    sku: product.id,
    category: product.categories.join(', '),
    size: product.size,
    url: productUrl,
    brand: {
      '@type': 'Brand',
      name: 'Volatille',
    },
    offers: {
      '@type': 'Offer',
      priceCurrency: 'BRL',
      price: product.price.toFixed(2),
      availability: 'https://schema.org/InStock',
      url: productUrl,
      seller: {
        '@id': organizationId,
      },
    },
  }

  const graph: Record<string, unknown>[] = [organization, productSchema]

  if (product.faqs.length > 0) {
    graph.push({
      '@type': 'FAQPage',
      mainEntity: product.faqs.map((faq) => ({
        '@type': 'Question',
        name: faq.question,
        acceptedAnswer: {
          '@type': 'Answer',
          text: faq.answer,
        },
      })),
    })
  }

  const payload = {
    '@context': 'https://schema.org',
    '@graph': graph,
  }

  return JSON.stringify(payload).replaceAll('<', '\\u003c')
}

function buildProductHtml(
  templateHtml: string,
  product: Product,
  allProducts: Product[],
  siteUrl: string,
): string {
  const pageTitle = `Difusor ${product.scent} ${product.size} — Volatille`
  const pageDescription = `Difusor ${product.scent} (${product.size}) — ${product.description} ${formatPrice(product.price)}.`
  const productUrl = `${siteUrl}/produto/${product.id}`
  const ogImage = `${siteUrl}${product.image}`

  const headAdditions = [
    `<link rel="canonical" href="${escapeHtml(productUrl)}" />`,
    `<meta property="og:type" content="product" />`,
    `<meta property="og:url" content="${escapeHtml(productUrl)}" />`,
    `<meta property="og:title" content="${escapeHtml(pageTitle)}" />`,
    `<meta property="og:description" content="${escapeHtml(pageDescription)}" />`,
    `<meta property="og:image" content="${escapeHtml(ogImage)}" />`,
  ].join('\n    ')

  const jsonLdScript = `<script type="application/ld+json">${buildProductJsonLd(product, siteUrl)}</script>`

  let html = templateHtml
    .replace(/<title>[^<]*<\/title>/i, () => `<title>${escapeHtml(pageTitle)}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="description" content="${escapeHtml(pageDescription)}" />\n    ${headAdditions}`,
    )
    .replace(/<script type="application\/ld\+json">[\s\S]*?<\/script>/i, () => jsonLdScript)

  html = html.replace(
    /<div id="root">\s*<\/div>/i,
    () => `<div id="root">${renderProductMarkup(product, allProducts)}</div>`,
  )

  return html
}

export function generateProductPages(rootDir: string, outDir = 'dist'): void {
  const catalogPath = resolve(rootDir, 'public', 'products.json')
  const distDir = resolve(rootDir, outDir)
  const templatePath = resolve(distDir, 'index.html')
  const siteUrl = getSiteUrl()

  const products = JSON.parse(readFileSync(catalogPath, 'utf8')) as Product[]
  if (!Array.isArray(products) || products.length === 0) {
    throw new Error('public/products.json deve conter ao menos um produto para gerar as páginas estáticas.')
  }

  const templateHtml = readFileSync(templatePath, 'utf8')

  for (const product of products) {
    const productDir = resolve(distDir, 'produto', product.id)
    mkdirSync(productDir, { recursive: true })
    const productHtml = buildProductHtml(templateHtml, product, products, siteUrl)
    writeFileSync(resolve(productDir, 'index.html'), productHtml, 'utf8')
  }
}

function buildSitemapXml(products: Product[], siteUrl: string): string {
  const urls = [
    `${siteUrl}/`,
    `${siteUrl}/como-fiz`,
    ...products.map((product) => `${siteUrl}/produto/${product.id}`),
  ]

  const entries = urls
    .map((url) => `  <url>\n    <loc>${escapeHtml(url)}</loc>\n  </url>`)
    .join('\n')

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${entries}\n</urlset>\n`
}

function buildLlmsTxt(products: Product[], siteUrl: string): string {
  const productLines = products.map((product) => {
    const title = `Difusor ${product.scent} ${product.size}`
    const url = `${siteUrl}/produto/${product.id}`
    const categories = product.categories.join(', ')
    return `- [${title}](${url}): ${formatPrice(product.price)} — Categorias: ${categories}. ${product.description}`
  })

  return `# Volatille

> Loja demonstrativa de difusores de ambiente. Aromas que acolhem.

Volatille é uma loja de difusores de ambiente com aromas suaves, florais, cítricos e herbais, disponíveis em frascos de vidro transparente nos tamanhos 30ml (2 varetas de madeira) e 100ml (3 varetas de madeira).

## Páginas

- [Vitrine e catálogo completo](${siteUrl}/): produtos, preços, descrições e filtro por categoria.
- [Como eu fiz esse site](${siteUrl}/como-fiz): vídeo explicando a arquitetura, as decisões técnicas e o deploy do projeto.

## Produtos

${productLines.join('\n')}
`
}

export function generateCatalogFiles(rootDir: string, outDir = 'dist'): void {
  const catalogPath = resolve(rootDir, 'public', 'products.json')
  const distDir = resolve(rootDir, outDir)
  const siteUrl = getSiteUrl()

  const products = JSON.parse(readFileSync(catalogPath, 'utf8')) as Product[]
  if (!Array.isArray(products) || products.length === 0) {
    throw new Error('public/products.json deve conter ao menos um produto para gerar sitemap.xml e llms.txt.')
  }

  mkdirSync(distDir, { recursive: true })
  writeFileSync(resolve(distDir, 'sitemap.xml'), buildSitemapXml(products, siteUrl), 'utf8')
  writeFileSync(resolve(distDir, 'llms.txt'), buildLlmsTxt(products, siteUrl), 'utf8')
}
