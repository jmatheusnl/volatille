import { useEffect, useMemo, useRef, useState } from 'react'
import type { Product } from '../types/Product'
import type { CatalogStatus } from '../hooks/useProducts'
import { CategoryFilter } from './CategoryFilter'
import { ProductCard } from './ProductCard'
import { SearchInput } from './SearchInput'
import { SizeFilter } from './SizeFilter'
import './Catalog.css'

type CatalogProps = {
  products: Product[]
  status: CatalogStatus
  onAddToCart?: (product: Product) => void
}

type SemanticSearchStatus = 'idle' | 'loading' | 'ready' | 'error'

type SemanticResultState = {
  query: string
  ids: string[]
}

type SearchApiResponse = {
  results?: Array<{ id?: unknown }>
}

function uniqueCategories(products: Product[]): string[] {
  const names = new Set<string>()
  for (const product of products) {
    for (const category of product.categories) {
      names.add(category)
    }
  }
  return [...names].sort((a, b) => a.localeCompare(b, 'pt-BR'))
}

function uniqueSizes(products: Product[]): string[] {
  return [...new Set(products.map((product) => product.size))]
}

export function Catalog({ products, status, onAddToCart }: CatalogProps) {
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null)
  const [selectedSize, setSelectedSize] = useState<string | null>(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [semanticStatus, setSemanticStatus] = useState<SemanticSearchStatus>('idle')
  const [semanticResult, setSemanticResult] = useState<SemanticResultState | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  useEffect(() => {
    return () => {
      abortRef.current?.abort()
    }
  }, [])

  const categories = useMemo(() => uniqueCategories(products), [products])
  const sizeOptions = useMemo(() => uniqueSizes(products), [products])
  const trimmedSearch = searchTerm.trim()
  const normalizedSearch = trimmedSearch.toLowerCase()

  function handleSearchChange(nextValue: string) {
    setSearchTerm(nextValue)
    abortRef.current?.abort()
    setSemanticStatus('idle')
    setSemanticResult(null)
  }

  async function handleSemanticSearch() {
    if (!trimmedSearch) {
      abortRef.current?.abort()
      setSemanticStatus('idle')
      setSemanticResult(null)
      return
    }

    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller
    setSemanticStatus('loading')

    try {
      const response = await fetch(
        `/api/search?q=${encodeURIComponent(trimmedSearch)}`,
        { signal: controller.signal },
      )

      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`)
      }

      const data = (await response.json()) as SearchApiResponse
      if (!Array.isArray(data.results)) {
        throw new Error('Formato inesperado na resposta da busca semântica.')
      }

      const ids = data.results
        .map((item) => item.id)
        .filter((id): id is string => typeof id === 'string')

      setSemanticResult({ query: trimmedSearch, ids })
      setSemanticStatus('ready')
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return
      }
      // Em caso de falha na API, limpa o estado semântico e mantém o filtro textual ativo
      setSemanticResult(null)
      setSemanticStatus('error')
    }
  }

  const isSemanticActive =
    semanticStatus === 'ready' &&
    semanticResult !== null &&
    semanticResult.query === trimmedSearch

  const visibleProducts = useMemo(() => {
    if (isSemanticActive) {
      const byId = new Map(products.map((product) => [product.id, product]))
      return semanticResult.ids
        .map((id) => byId.get(id))
        .filter((product): product is Product => {
          if (!product) {
            return false
          }
          const matchesCategory =
            selectedCategory === null || product.categories.includes(selectedCategory)
          const matchesSize = selectedSize === null || product.size === selectedSize
          return matchesCategory && matchesSize
        })
    }

    // A ordem do JSON já coloca 30ml e 100ml do mesmo aroma em sequência;
    // o filtro só esconde itens, sem reordenar, para os pares permanecerem lado a lado.
    return products.filter((product) => {
      const matchesCategory =
        selectedCategory === null || product.categories.includes(selectedCategory)
      const matchesSize = selectedSize === null || product.size === selectedSize
      const matchesSearch =
        normalizedSearch === '' || product.scent.toLowerCase().includes(normalizedSearch)

      return matchesCategory && matchesSize && matchesSearch
    })
  }, [
    isSemanticActive,
    semanticResult,
    products,
    selectedCategory,
    selectedSize,
    normalizedSearch,
  ])

  const searchStatusMessage =
    semanticStatus === 'loading'
      ? 'Buscando aromas compatíveis…'
      : semanticStatus === 'error'
        ? 'Busca semântica indisponível no momento; exibindo filtro por nome.'
        : isSemanticActive
          ? `Resultados por relevância para "${semanticResult.query}".`
          : null

  return (
    <section id="catalogo" className="catalog" aria-labelledby="catalog-title">
      <header className="catalog__intro">
        <p className="ornament" aria-hidden="true">
          ♡
        </p>
        <h2 id="catalog-title">Catálogo</h2>
        <p className="catalog__lead">
          Cada aroma em dois tamanhos. Filtre pelas famílias olfativas para
          encontrar o que combina com a sua casa.
        </p>
      </header>

      {status === 'loading' && (
        <p className="catalog__status" role="status">
          Carregando o catálogo…
        </p>
      )}

      {status === 'error' && (
        <p className="catalog__status" role="alert">
          Não foi possível carregar o catálogo. Tente novamente em instantes.
        </p>
      )}

      {status === 'ready' && (
        <>
          <SearchInput
            value={searchTerm}
            onChange={handleSearchChange}
            onSubmit={handleSemanticSearch}
            isLoading={semanticStatus === 'loading'}
            statusMessage={searchStatusMessage}
          />

          <div className="catalog__filter-group">
            <span className="catalog__group-label">Categoria</span>
            <CategoryFilter
              categories={categories}
              selected={selectedCategory}
              onSelect={setSelectedCategory}
            />
          </div>

          <div className="catalog__filter-group">
            <span className="catalog__group-label">Tamanho</span>
            <SizeFilter
              sizes={sizeOptions}
              selected={selectedSize}
              onSelect={setSelectedSize}
            />
          </div>

          {visibleProducts.length === 0 ? (
            <p className="catalog__status">
              Nenhum difusor encontrado com os filtros atuais.
            </p>
          ) : (
            <ul className="catalog__grid">
              {visibleProducts.map((product) => (
                <li key={product.id}>
                  <ProductCard product={product} onAddToCart={onAddToCart} />
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
