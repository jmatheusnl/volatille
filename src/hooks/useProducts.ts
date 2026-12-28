import { useEffect, useState } from 'react'
import type { Product, ProductFaq } from '../types/Product'

export type CatalogStatus = 'loading' | 'ready' | 'error'

type UseProductsResult = {
  products: Product[]
  status: CatalogStatus
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}

function isProductFaq(value: unknown): value is ProductFaq {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  return (
    'question' in value &&
    typeof value.question === 'string' &&
    'answer' in value &&
    typeof value.answer === 'string'
  )
}

function isProduct(value: unknown): value is Product {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  return (
    'id' in value &&
    typeof value.id === 'string' &&
    'scent' in value &&
    typeof value.scent === 'string' &&
    'description' in value &&
    typeof value.description === 'string' &&
    'size' in value &&
    typeof value.size === 'string' &&
    'price' in value &&
    typeof value.price === 'number' &&
    'categories' in value &&
    isStringArray(value.categories) &&
    'image' in value &&
    typeof value.image === 'string' &&
    'longDescription' in value &&
    typeof value.longDescription === 'string' &&
    'olfactoryNotes' in value &&
    isStringArray(value.olfactoryNotes) &&
    'recommendedSpaces' in value &&
    isStringArray(value.recommendedSpaces) &&
    'occasions' in value &&
    isStringArray(value.occasions) &&
    'faqs' in value &&
    Array.isArray(value.faqs) &&
    value.faqs.every(isProductFaq) &&
    'keywords' in value &&
    isStringArray(value.keywords)
  )
}

export function useProducts(): UseProductsResult {
  const [products, setProducts] = useState<Product[]>([])
  const [status, setStatus] = useState<CatalogStatus>('loading')

  useEffect(() => {
    const controller = new AbortController()

    // Mesmo caminho no CloudFront e no Vite (proxy de /api).
    fetch('/api/products', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`)
        }
        return (await response.json()) as unknown
      })
      .then((data) => {
        if (!Array.isArray(data) || !data.every(isProduct)) {
          throw new Error('Catálogo em formato inesperado')
        }
        setProducts(data)
        setStatus('ready')
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return
        }
        setStatus('error')
      })

    return () => controller.abort()
  }, [])

  return { products, status }
}
