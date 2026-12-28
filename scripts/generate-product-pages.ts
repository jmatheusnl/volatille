import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { Product } from '../src/types/Product.ts'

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

function buildProductHtml(templateHtml: string, product: Product, allProducts: Product[]): string {
  const pageTitle = `Difusor ${product.scent} ${product.size} — Volatille`
  const ogTags = [
    `<meta property="og:type" content="product" />`,
    `<meta property="og:title" content="${escapeHtml(pageTitle)}" />`,
    `<meta property="og:description" content="${escapeHtml(product.description)}" />`,
    `<meta property="og:image" content="${escapeHtml(product.image)}" />`,
  ].join('\n    ')

  let html = templateHtml
    .replace(/<title>[^<]*<\/title>/i, () => `<title>${escapeHtml(pageTitle)}</title>`)
    .replace(
      /<meta\s+name="description"\s+content="[^"]*"\s*\/?>/i,
      () => `<meta name="description" content="${escapeHtml(product.description)}" />\n    ${ogTags}`,
    )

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

  const products = JSON.parse(readFileSync(catalogPath, 'utf8')) as Product[]
  if (!Array.isArray(products) || products.length === 0) {
    throw new Error('public/products.json deve conter ao menos um produto para gerar as páginas estáticas.')
  }

  const templateHtml = readFileSync(templatePath, 'utf8')

  for (const product of products) {
    const productDir = resolve(distDir, 'produto', product.id)
    mkdirSync(productDir, { recursive: true })
    const productHtml = buildProductHtml(templateHtml, product, products)
    writeFileSync(resolve(productDir, 'index.html'), productHtml, 'utf8')
  }
}
