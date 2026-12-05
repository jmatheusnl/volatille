import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { CartItem } from '../types/Cart'
import type { Product } from '../types/Product'

const BASKET_ID_KEY = 'volatille_basket_id'
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type BasketEntry = {
  productId: string
  quantity: number
}

function isBasketEntry(value: unknown): value is BasketEntry {
  if (typeof value !== 'object' || value === null) {
    return false
  }

  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.productId === 'string' &&
    candidate.productId.trim().length > 0 &&
    typeof candidate.quantity === 'number' &&
    Number.isInteger(candidate.quantity) &&
    candidate.quantity > 0
  )
}

function getOrCreateBasketId(): string {
  try {
    const existing = localStorage.getItem(BASKET_ID_KEY)
    if (existing && UUID_RE.test(existing)) {
      return existing
    }

    const created = crypto.randomUUID()
    localStorage.setItem(BASKET_ID_KEY, created)
    return created
  } catch {
    return crypto.randomUUID()
  }
}

function mergeEntries(loaded: BasketEntry[], pending: BasketEntry[]): BasketEntry[] {
  if (pending.length === 0) return loaded

  const merged = new Map<string, number>()
  for (const item of loaded) {
    merged.set(item.productId, item.quantity)
  }
  for (const item of pending) {
    merged.set(item.productId, (merged.get(item.productId) ?? 0) + item.quantity)
  }

  return Array.from(merged, ([productId, quantity]) => ({ productId, quantity }))
}

export type UseCartResult = {
  basketId: string
  items: CartItem[]
  totalItems: number
  totalPrice: number
  isEmpty: boolean
  addToCart: (product: Product) => void
  updateQuantity: (productId: string, delta: number) => void
  removeFromCart: (productId: string) => void
  clearCart: () => void
  resetLocalCart: () => void
  waitForSave: () => Promise<void>
}

export function useCart(products: Product[]): UseCartResult {
  const [basketId] = useState<string>(getOrCreateBasketId)
  const [entries, setEntries] = useState<BasketEntry[]>([])
  const entriesRef = useRef<BasketEntry[]>([])
  const isLoadedRef = useRef(false)
  const loadPromiseRef = useRef<Promise<void> | null>(null)
  const saveControllerRef = useRef<AbortController | null>(null)
  const pendingSaveRef = useRef<Promise<void> | null>(null)
  const lastSaveFailedRef = useRef(false)

  const persistEntries = useCallback(
    (nextEntries: BasketEntry[]): Promise<void> => {
      saveControllerRef.current?.abort()
      const controller = new AbortController()
      saveControllerRef.current = controller
      lastSaveFailedRef.current = false

      const promise = (
        nextEntries.length === 0
          ? fetch(`/api/basket/${basketId}`, {
              method: 'DELETE',
              signal: controller.signal,
            })
          : fetch(`/api/basket/${basketId}`, {
              method: 'PUT',
              headers: { 'content-type': 'application/json' },
              body: JSON.stringify({ items: nextEntries }),
              signal: controller.signal,
            })
      )
        .then((response) => {
          if (!response.ok) {
            throw new Error(`HTTP ${response.status}`)
          }
          if (pendingSaveRef.current === promise) {
            lastSaveFailedRef.current = false
          }
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === 'AbortError') {
            return
          }
          if (pendingSaveRef.current === promise) {
            lastSaveFailedRef.current = true
          }
          console.error('Erro ao salvar sacola:', error)
          throw error
        })

      // Evita unhandled rejection quando nenhuma chamada aguarda o retorno
      promise.catch(() => {})
      pendingSaveRef.current = promise
      return promise
    },
    [basketId],
  )

  useEffect(() => {
    const controller = new AbortController()

    const loadPromise = fetch(`/api/basket/${basketId}`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`)
        }
        return (await response.json()) as unknown
      })
      .then((data) => {
        if (
          typeof data !== 'object' ||
          data === null ||
          !('items' in data) ||
          !Array.isArray(data.items) ||
          !data.items.every(isBasketEntry)
        ) {
          throw new Error('Sacola em formato inesperado')
        }

        const pending = entriesRef.current
        const nextEntries = mergeEntries(data.items, pending)
        isLoadedRef.current = true
        entriesRef.current = nextEntries
        setEntries(nextEntries)

        // Só persiste após carregar se o usuário já tiver alterado a sacola durante o carregamento
        if (pending.length > 0) {
          persistEntries(nextEntries)
        }
      })
      .catch((error: unknown) => {
        if (error instanceof DOMException && error.name === 'AbortError') {
          return
        }
        // Sem carregar, não salva: evita sobrescrever a sacola do servidor
        console.error('Erro ao carregar sacola:', error)
        throw error
      })

    loadPromise.catch(() => {})
    loadPromiseRef.current = loadPromise

    return () => {
      controller.abort()
    }
  }, [basketId, persistEntries])

  const waitForSave = useCallback(async () => {
    if (loadPromiseRef.current) {
      await loadPromiseRef.current
    }

    if (lastSaveFailedRef.current) {
      await persistEntries(entriesRef.current)
    }

    while (pendingSaveRef.current) {
      const current = pendingSaveRef.current
      try {
        await current
      } finally {
        if (pendingSaveRef.current === current) {
          pendingSaveRef.current = null
        }
      }
    }
  }, [persistEntries])

  const commitEntries = useCallback(
    (nextEntries: BasketEntry[]) => {
      entriesRef.current = nextEntries
      setEntries(nextEntries)
      if (isLoadedRef.current) {
        persistEntries(nextEntries)
      }
    },
    [persistEntries],
  )

  const addToCart = useCallback(
    (product: Product) => {
      const prev = entriesRef.current
      const existingIndex = prev.findIndex((item) => item.productId === product.id)

      const nextEntries =
        existingIndex >= 0
          ? prev.map((item, index) =>
              index === existingIndex
                ? { ...item, quantity: item.quantity + 1 }
                : item,
            )
          : [...prev, { productId: product.id, quantity: 1 }]

      commitEntries(nextEntries)
    },
    [commitEntries],
  )

  const updateQuantity = useCallback(
    (productId: string, delta: number) => {
      const nextEntries = entriesRef.current
        .map((item) => {
          if (item.productId !== productId) return item
          const newQuantity = item.quantity + delta
          return newQuantity > 0 ? { ...item, quantity: newQuantity } : null
        })
        .filter((item): item is BasketEntry => item !== null)

      commitEntries(nextEntries)
    },
    [commitEntries],
  )

  const removeFromCart = useCallback(
    (productId: string) => {
      const nextEntries = entriesRef.current.filter(
        (item) => item.productId !== productId,
      )
      commitEntries(nextEntries)
    },
    [commitEntries],
  )

  const clearCart = useCallback(() => {
    commitEntries([])
  }, [commitEntries])

  const resetLocalCart = useCallback(() => {
    saveControllerRef.current?.abort()
    pendingSaveRef.current = null
    lastSaveFailedRef.current = false
    entriesRef.current = []
    setEntries([])
  }, [])

  const productsById = useMemo(
    () => new Map(products.map((product) => [product.id, product])),
    [products],
  )

  const items = useMemo<CartItem[]>(
    () =>
      entries.flatMap((entry) => {
        const product = productsById.get(entry.productId)
        return product ? [{ product, quantity: entry.quantity }] : []
      }),
    [entries, productsById],
  )

  const totalItems = useMemo(
    () => items.reduce((sum, item) => sum + item.quantity, 0),
    [items],
  )

  const totalPrice = useMemo(
    () => items.reduce((sum, item) => sum + item.product.price * item.quantity, 0),
    [items],
  )

  const isEmpty = items.length === 0

  return {
    basketId,
    items,
    totalItems,
    totalPrice,
    isEmpty,
    addToCart,
    updateQuantity,
    removeFromCart,
    clearCart,
    resetLocalCart,
    waitForSave,
  }
}
