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
      </div>
    </section>
  )
}
