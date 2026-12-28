import { useEffect } from 'react'
import { Link, useParams } from 'react-router-dom'
import type { CatalogStatus } from '../hooks/useProducts'
import type { Product } from '../types/Product'
import { formatPrice } from '../utils/formatPrice'
import './ProductPage.css'

type ProductPageProps = {
  products: Product[]
  status: CatalogStatus
  onAddToCart: (product: Product) => void
}

function resolveImageSrc(image: string): string {
  return image.startsWith('/')
    ? `${import.meta.env.BASE_URL}${image.slice(1)}`
    : image
}

export function ProductPage({ products, status, onAddToCart }: ProductPageProps) {
  const { id } = useParams<{ id: string }>()
  const product = id ? products.find((item) => item.id === id) : undefined
  const sizeVariants = product
    ? products.filter((item) => item.scent === product.scent)
    : []

  useEffect(() => {
    if (product) {
      document.title = `Difusor ${product.scent} ${product.size} — Volatille`
    } else if (status === 'ready') {
      document.title = 'Produto não encontrado — Volatille'
    }

    return () => {
      document.title = 'Volatille'
    }
  }, [product, status])

  if (status === 'loading') {
    return (
      <section className="product-page" aria-live="polite">
        <div className="product-page__container">
          <p className="product-page__status" role="status">
            Carregando produto…
          </p>
        </div>
      </section>
    )
  }

  if (status === 'error') {
    return (
      <section className="product-page">
        <div className="product-page__container product-page__empty">
          <p className="ornament" aria-hidden="true">
            ♡
          </p>
          <h1 className="product-page__empty-title">Não foi possível carregar o produto</h1>
          <p className="product-page__empty-text" role="alert">
            Ocorreu um erro ao consultar o catálogo. Tente novamente em instantes.
          </p>
          <Link to="/#catalogo" className="product-page__back-btn">
            ← Voltar para o catálogo
          </Link>
        </div>
      </section>
    )
  }

  if (!product) {
    return (
      <section className="product-page">
        <div className="product-page__container product-page__empty">
          <p className="ornament" aria-hidden="true">
            ♡
          </p>
          <h1 className="product-page__empty-title">Produto não encontrado</h1>
          <p className="product-page__empty-text">
            Não encontramos o difusor solicitado no catálogo atual.
          </p>
          <Link to="/#catalogo" className="product-page__back-btn">
            ← Voltar para o catálogo
          </Link>
        </div>
      </section>
    )
  }

  const reedCount = product.size === '100ml' ? '3 varetas de madeira' : '2 varetas de madeira'

  return (
    <section className="product-page" aria-labelledby="product-page-title">
      <div className="product-page__container">
        <nav className="product-page__breadcrumb" aria-label="Navegação do produto">
          <Link to="/#catalogo" className="product-page__back-link">
            ← Voltar para o catálogo
          </Link>
        </nav>

        <article className="product-page__layout">
          <div className="product-page__media">
            <img
              src={resolveImageSrc(product.image)}
              alt={`Difusor ${product.scent} ${product.size}`}
              width={1842}
              height={2304}
            />
          </div>

          <div className="product-page__info">
            <p className="product-page__size">{product.size}</p>
            <h1 id="product-page-title" className="product-page__title">
              {product.scent}
            </h1>
            <p className="product-page__price">{formatPrice(product.price)}</p>
            <p className="product-page__description">{product.description}</p>

            <ul className="product-page__tags" aria-label="Categorias">
              {product.categories.map((category) => (
                <li key={category}>{category}</li>
              ))}
            </ul>

            {sizeVariants.length > 1 && (
              <div className="product-page__variants">
                <span className="product-page__variants-label">Tamanhos disponíveis</span>
                <div className="product-page__variants-list">
                  {sizeVariants.map((variant) => {
                    const isCurrent = variant.id === product.id
                    return (
                      <Link
                        key={variant.id}
                        to={`/produto/${variant.id}`}
                        className={`product-page__variant-link ${
                          isCurrent ? 'product-page__variant-link--active' : ''
                        }`}
                        aria-current={isCurrent ? 'page' : undefined}
                      >
                        {variant.size}
                      </Link>
                    )
                  })}
                </div>
              </div>
            )}

            <div className="product-page__actions">
              <button
                type="button"
                className="product-page__add-btn"
                onClick={() => onAddToCart(product)}
              >
                Adicionar à sacola
              </button>
            </div>
          </div>
        </article>

        <div className="product-page__details">
          <section className="product-page__section" aria-labelledby="about-scent-heading">
            <h2 id="about-scent-heading" className="product-page__section-title">
              Sobre o aroma
            </h2>
            <p className="product-page__long-description">{product.longDescription}</p>

            <div className="product-page__attributes">
              <div className="product-page__attribute-group">
                <h3 className="product-page__attribute-label">Perfil olfativo</h3>
                <ul className="product-page__chips">
                  {product.olfactoryNotes.map((note) => (
                    <li key={note}>{note}</li>
                  ))}
                </ul>
              </div>

              <div className="product-page__attribute-group">
                <h3 className="product-page__attribute-label">Ambientes indicados</h3>
                <ul className="product-page__chips">
                  {product.recommendedSpaces.map((space) => (
                    <li key={space}>{space}</li>
                  ))}
                </ul>
              </div>

              <div className="product-page__attribute-group">
                <h3 className="product-page__attribute-label">Ocasiões de uso</h3>
                <ul className="product-page__chips">
                  {product.occasions.map((occasion) => (
                    <li key={occasion}>{occasion}</li>
                  ))}
                </ul>
              </div>
            </div>
          </section>

          <section className="product-page__section" aria-labelledby="specs-heading">
            <h2 id="specs-heading" className="product-page__section-title">
              Especificações e cuidados
            </h2>
            <dl className="product-page__specs">
              <div className="product-page__spec-item">
                <dt>Frasco</dt>
                <dd>Vidro transparente ({product.size})</dd>
              </div>
              <div className="product-page__spec-item">
                <dt>Varetas inclusas</dt>
                <dd>{reedCount}</dd>
              </div>
              <div className="product-page__spec-item">
                <dt>Composição</dt>
                <dd>Essência aromática e base elaborada a partir de cereal e álcool</dd>
              </div>
              <div className="product-page__spec-item">
                <dt>Cuidados básicos</dt>
                <dd>
                  Posicione sobre superfície plana e estável, longe de luz solar direta, fontes de
                  calor ou chamas, e fora do alcance de crianças e animais domésticos.
                </dd>
              </div>
            </dl>
          </section>

          {product.faqs.length > 0 && (
            <section className="product-page__section" aria-labelledby="faq-heading">
              <h2 id="faq-heading" className="product-page__section-title">
                Perguntas frequentes
              </h2>
              <div className="product-page__faqs">
                {product.faqs.map((faq) => (
                  <details key={faq.question} className="product-page__faq-item">
                    <summary className="product-page__faq-question">{faq.question}</summary>
                    <p className="product-page__faq-answer">{faq.answer}</p>
                  </details>
                ))}
              </div>
            </section>
          )}

          {product.keywords.length > 0 && (
            <section className="product-page__section" aria-labelledby="keywords-heading">
              <h2 id="keywords-heading" className="product-page__section-title">
                Palavras-chave
              </h2>
              <ul className="product-page__keywords">
                {product.keywords.map((keyword) => (
                  <li key={keyword}>{keyword}</li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </section>
  )
}
