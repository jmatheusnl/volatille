import { useCallback, useEffect, useRef, useState } from 'react'
import type { UseCartResult } from '../hooks/useCart'
import type { OrderPayload } from '../types/Order'
import { formatPrice } from '../utils/formatPrice'
import { scrollToSection } from '../utils/scrollToSection'
import './CartModal.css'

const MAX_ORDER_POLL_ATTEMPTS = 15
const ORDER_POLL_INTERVAL_MS = 1000

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException('Aborted', 'AbortError'))
      return
    }
    const timer = window.setTimeout(() => {
      signal.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = () => {
      window.clearTimeout(timer)
      reject(new DOMException('Aborted', 'AbortError'))
    }
    signal.addEventListener('abort', onAbort, { once: true })
  })
}

function isOrderPayload(value: unknown): value is OrderPayload {
  if (typeof value !== 'object' || value === null) return false
  const order = value as Record<string, unknown>
  return (
    typeof order.orderId === 'string' &&
    typeof order.createdAt === 'string' &&
    typeof order.currency === 'string' &&
    Array.isArray(order.items) &&
    typeof order.totalItems === 'number' &&
    typeof order.totalAmount === 'number' &&
    order.status === 'confirmed'
  )
}

type CartModalProps = {
  isOpen: boolean
  onClose: () => void
  cart: UseCartResult
}

export function CartModal({ isOpen, onClose, cart }: CartModalProps) {
  // Estado interno para alternar entre a visualização da sacola e a tela de confirmação
  const [isOrderConfirmed, setIsOrderConfirmed] = useState(false)
  // Armazena os dados do pedido recém-criado para exibição do resumo e do payload JSON
  const [lastOrder, setLastOrder] = useState<OrderPayload | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [checkoutError, setCheckoutError] = useState<string | null>(null)
  const checkoutControllerRef = useRef<AbortController | null>(null)

  const handleClose = useCallback(() => {
    checkoutControllerRef.current?.abort()
    setIsSubmitting(false)
    setIsOrderConfirmed(false)
    setCheckoutError(null)
    onClose()
  }, [onClose])

  useEffect(() => {
    return () => checkoutControllerRef.current?.abort()
  }, [])

  // Fecha o modal e faz a rolagem suave até a seção de catálogo
  const handleNavigateToCatalog = () => {
    handleClose()
    scrollToSection('catalogo')
  }

  // Trata tecla Escape para acessibilidade e bloqueia scroll de fundo
  useEffect(() => {
    if (!isOpen) return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        handleClose()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    const originalOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    return () => {
      document.removeEventListener('keydown', handleKeyDown)
      document.body.style.overflow = originalOverflow
    }
  }, [isOpen, handleClose])

  if (!isOpen) return null

  const handleCheckout = async () => {
    if (cart.items.length === 0 || isSubmitting) return

    checkoutControllerRef.current?.abort()
    const controller = new AbortController()
    checkoutControllerRef.current = controller

    setIsSubmitting(true)
    setCheckoutError(null)

    try {
      await cart.waitForSave()

      const checkoutResponse = await fetch(`/api/basket/${cart.basketId}/checkout`, {
        method: 'POST',
        signal: controller.signal,
      })

      if (!checkoutResponse.ok) {
        throw new Error(`HTTP ${checkoutResponse.status}`)
      }

      const checkoutData = (await checkoutResponse.json()) as { orderId?: unknown }
      if (typeof checkoutData.orderId !== 'string' || checkoutData.orderId.length === 0) {
        throw new Error('Resposta de checkout inválida')
      }

      const { orderId } = checkoutData
      cart.resetLocalCart()

      for (let attempt = 0; attempt < MAX_ORDER_POLL_ATTEMPTS; attempt += 1) {
        const orderResponse = await fetch(`/api/orders/${orderId}`, {
          signal: controller.signal,
        })

        if (orderResponse.status === 404) {
          if (attempt < MAX_ORDER_POLL_ATTEMPTS - 1) {
            await sleep(ORDER_POLL_INTERVAL_MS, controller.signal)
          }
          continue
        }

        if (!orderResponse.ok) {
          throw new Error(`HTTP ${orderResponse.status}`)
        }

        const orderData: unknown = await orderResponse.json()
        if (!isOrderPayload(orderData)) {
          throw new Error('Pedido em formato inesperado')
        }

        setLastOrder(orderData)
        setIsOrderConfirmed(true)
        return
      }

      setCheckoutError(
        `Pedido ${orderId} recebido e em processamento. Tente consultar novamente em instantes.`,
      )
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === 'AbortError') {
        return
      }
      setCheckoutError('Não foi possível finalizar a compra. Tente novamente.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div
      className="cart-modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="cart-modal-title"
    >
      <div
        className="cart-modal__overlay"
        onClick={handleClose}
        aria-hidden="true"
      />
      <aside className="cart-modal__panel">
        <header className="cart-modal__header">
          <h2 id="cart-modal-title" className="cart-modal__title">
            {isOrderConfirmed ? 'Pedido Confirmado' : 'Sua Sacola'}
          </h2>
          <button
            type="button"
            className="cart-modal__close-btn"
            onClick={handleClose}
            aria-label="Fechar sacola"
          >
            ✕
          </button>
        </header>

        <div className="cart-modal__body">
          {isOrderConfirmed && lastOrder ? (
            <div className="cart-modal__confirmation">
              <p className="ornament" aria-hidden="true">
                ♡
              </p>
              <h3 className="cart-modal__confirmation-heading">
                Obrigado pelo seu pedido!
              </h3>
              <p className="cart-modal__confirmation-order-id">
                Código do pedido: <strong>{lastOrder.orderId}</strong>
              </p>
              <p className="cart-modal__confirmation-text">
                Seus difusores artesanais da Volatille serão preparados com todo o
                cuidado para acolher o seu ambiente com aromas únicos.
              </p>

              {/* Resumo visual do pedido */}
              <div className="cart-modal__order-summary">
                <h4 className="cart-modal__order-summary-title">
                  Resumo da Compra
                </h4>
                <ul className="cart-modal__order-items">
                  {lastOrder.items.map((item) => (
                    <li key={item.productId} className="cart-modal__order-item">
                      <span className="cart-modal__order-item-name">
                        {item.quantity}× {item.scent} ({item.size})
                      </span>
                      <span className="cart-modal__order-item-price">
                        {formatPrice(item.subtotal)}
                      </span>
                    </li>
                  ))}
                </ul>
                <div className="cart-modal__order-total">
                  <span>Valor total pago</span>
                  <strong>{formatPrice(lastOrder.totalAmount)}</strong>
                </div>
              </div>

              {/* Bloco expansível com o payload JSON para demonstração no vídeo / avaliação */}
              <details className="cart-modal__payload-details">
                <summary className="cart-modal__payload-summary">
                  <svg
                    className="cart-modal__payload-icon"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <polyline points="16 18 22 12 16 6" />
                    <polyline points="8 6 2 12 8 18" />
                  </svg>
                  <span>Ver payload JSON do pedido</span>
                </summary>
                <div className="cart-modal__payload-body">
                  <p className="cart-modal__payload-desc">
                    Payload confirmado retornado por <code>GET /api/orders/{lastOrder.orderId}</code>:
                  </p>
                  <pre className="cart-modal__payload-code">
                    <code>{JSON.stringify(lastOrder, null, 2)}</code>
                  </pre>
                </div>
              </details>

              <p className="cart-modal__confirmation-notice">
                (Este é um pedido demonstrativo do bootcamp. Nenhum pagamento
                real foi cobrado.)
              </p>
              <button
                type="button"
                className="cart-modal__primary-btn"
                onClick={handleNavigateToCatalog}
              >
                Continuar comprando
              </button>
            </div>
          ) : isSubmitting ? (
            <div className="cart-modal__empty">
              <p className="catalog__status">Processando seu pedido...</p>
              <p className="cart-modal__empty-lead">
                Aguarde um instante enquanto confirmamos os detalhes da sua compra.
              </p>
            </div>
          ) : cart.isEmpty ? (
            <div className="cart-modal__empty">
              {checkoutError ? (
                <p className="cart-modal__error" role="alert">
                  {checkoutError}
                </p>
              ) : (
                <>
                  <p className="catalog__status">Sua sacola está vazia.</p>
                  <p className="cart-modal__empty-lead">
                    Explore nossos aromas e adicione difusores para transformar sua casa.
                  </p>
                </>
              )}
              <button
                type="button"
                className="cart-modal__primary-btn"
                onClick={handleNavigateToCatalog}
              >
                Explorar catálogo
              </button>
            </div>
          ) : (
            <div className="cart-modal__content">
              <div className="cart-modal__toolbar">
                <span className="cart-modal__toolbar-count">
                  {cart.totalItems} {cart.totalItems === 1 ? 'item' : 'itens'}
                </span>
                <button
                  type="button"
                  className="cart-modal__clear-btn"
                  onClick={cart.clearCart}
                  aria-label="Esvaziar toda a sacola"
                >
                  Limpar sacola
                </button>
              </div>

              <ul className="cart-modal__list">
                {cart.items.map(({ product, quantity }) => {
                  const imageSrc = product.image.startsWith('/')
                    ? `${import.meta.env.BASE_URL}${product.image.slice(1)}`
                    : product.image

                  return (
                    <li key={product.id} className="cart-modal__item">
                      <div className="cart-modal__item-photo">
                        <img
                          src={imageSrc}
                          alt={`Difusor ${product.scent} ${product.size}`}
                        />
                      </div>

                      <div className="cart-modal__item-info">
                        <div className="cart-modal__item-header">
                          <div className="cart-modal__item-titles">
                            <p className="cart-modal__item-size">{product.size}</p>
                            <h4 className="cart-modal__item-scent">
                              {product.scent}
                            </h4>
                            <p className="cart-modal__item-unit-price">
                              Unitário: {formatPrice(product.price)}
                            </p>
                          </div>
                          <button
                            type="button"
                            className="cart-modal__remove-btn"
                            onClick={() => cart.removeFromCart(product.id)}
                            aria-label={`Remover ${product.scent} ${product.size} da sacola`}
                            title="Remover produto"
                          >
                            <svg
                              className="cart-modal__remove-icon"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <polyline points="3 6 5 6 21 6" />
                              <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
                            </svg>
                          </button>
                        </div>

                        <div className="cart-modal__item-actions">
                          <div
                            className="cart-modal__qty-controls"
                            role="group"
                            aria-label={`Quantidade para ${product.scent}`}
                          >
                            <button
                              type="button"
                              className="cart-modal__qty-btn"
                              onClick={() => cart.updateQuantity(product.id, -1)}
                              aria-label={`Diminuir quantidade de ${product.scent}`}
                            >
                              −
                            </button>
                            <span className="cart-modal__qty-value">
                              {quantity}
                            </span>
                            <button
                              type="button"
                              className="cart-modal__qty-btn"
                              onClick={() => cart.updateQuantity(product.id, 1)}
                              aria-label={`Aumentar quantidade de ${product.scent}`}
                            >
                              +
                            </button>
                          </div>

                          <p className="cart-modal__item-subtotal">
                            {formatPrice(product.price * quantity)}
                          </p>
                        </div>
                      </div>
                    </li>
                  )
                })}
              </ul>

              <footer className="cart-modal__footer">
                <div className="cart-modal__total-row">
                  <span className="cart-modal__total-label">Valor total</span>
                  <span className="cart-modal__total-value">
                    {formatPrice(cart.totalPrice)}
                  </span>
                </div>

                {checkoutError && (
                  <p className="cart-modal__error" role="alert">
                    {checkoutError}
                  </p>
                )}

                <button
                  type="button"
                  className="cart-modal__primary-btn"
                  onClick={handleCheckout}
                  disabled={isSubmitting}
                >
                  {isSubmitting ? 'Processando...' : 'Finalizar compra'}
                </button>
              </footer>
            </div>
          )}
        </div>
      </aside>
    </div>
  )
}
