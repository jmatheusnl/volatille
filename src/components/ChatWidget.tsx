import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router-dom'
import './ChatWidget.css'

type RecommendedProductLink = {
  id: string
  title: string
  url: string
}

type ChatMessage = {
  id: string
  role: 'user' | 'assistant'
  content: string
  products?: RecommendedProductLink[]
  isError?: boolean
  isWelcome?: boolean
}

type ChatApiResponse = {
  reply?: string
  products?: RecommendedProductLink[]
  message?: string
}

const MAX_MESSAGE_LENGTH = 500
const MAX_HISTORY_MESSAGES = 6

let messageCounter = 0

function createMessageId(prefix: string) {
  messageCounter += 1
  return `${prefix}-${messageCounter}`
}

const WELCOME_MESSAGE: ChatMessage = {
  id: 'welcome',
  role: 'assistant',
  isWelcome: true,
  content:
    'Olá! Sou o assistente da Volatille, nossa loja demonstrativa de difusores de ambiente. Posso ajudar com dúvidas sobre fragrâncias, tamanhos, preços simulados e cuidados de uso.',
}

const QUICK_PROMPTS = [
  'Qual aroma ajuda a relaxar?',
  'Diferença entre 30 ml e 100 ml',
  'Como usar e cuidar do difusor?',
]

export function ChatWidget() {
  const [isOpen, setIsOpen] = useState(false)
  const [messages, setMessages] = useState<ChatMessage[]>([WELCOME_MESSAGE])
  const [input, setInput] = useState('')
  const [isLoading, setIsLoading] = useState(false)
  const messagesEndRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const hasUserMessages = messages.some((msg) => msg.role === 'user')

  useEffect(() => {
    if (isOpen) {
      messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
    }
  }, [isOpen, messages, isLoading])

  useEffect(() => {
    if (isOpen) {
      inputRef.current?.focus()
    }
  }, [isOpen])

  async function sendMessage(rawText: string) {
    const trimmed = rawText.trim().slice(0, MAX_MESSAGE_LENGTH)
    if (!trimmed || isLoading) {
      return
    }

    const userMsg: ChatMessage = {
      id: createMessageId('user'),
      role: 'user',
      content: trimmed,
    }

    const history = messages
      .filter((msg) => !msg.isWelcome && !msg.isError)
      .slice(-MAX_HISTORY_MESSAGES)
      .map((msg) => ({
        role: msg.role,
        content: msg.content,
      }))

    setMessages((prev) => [...prev, userMsg])
    setInput('')
    setIsLoading(true)

    try {
      const response = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          history,
        }),
      })

      const data = (await response.json().catch(() => ({}))) as ChatApiResponse

      if (!response.ok || !data.reply) {
        throw new Error(
          data.message || 'Não foi possível responder agora. Tente novamente em instantes.',
        )
      }

      const assistantMsg: ChatMessage = {
        id: createMessageId('assistant'),
        role: 'assistant',
        content: data.reply,
        products: Array.isArray(data.products) ? data.products : [],
      }

      setMessages((prev) => [...prev, assistantMsg])
    } catch (error) {
      const fallback =
        error instanceof Error && error.message
          ? error.message
          : 'Não foi possível responder agora. Tente novamente em instantes.'

      setMessages((prev) => [
        ...prev,
        {
          id: createMessageId('error'),
          role: 'assistant',
          content: fallback,
          isError: true,
        },
      ])
    } finally {
      setIsLoading(false)
    }
  }

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    void sendMessage(input)
  }

  return (
    <div className="chat-widget">
      {isOpen && (
        <section
          className="chat-widget__panel"
          role="dialog"
          aria-label="Assistente Volatille"
        >
          <header className="chat-widget__header">
            <div>
              <h2 className="chat-widget__title">Assistente Volatille</h2>
              <p className="chat-widget__subtitle">
                Loja demonstrativa • Tire suas dúvidas
              </p>
            </div>
            <button
              type="button"
              className="chat-widget__close"
              onClick={() => setIsOpen(false)}
              aria-label="Fechar assistente"
            >
              ×
            </button>
          </header>

          <div className="chat-widget__messages" aria-live="polite">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`chat-widget__bubble chat-widget__bubble--${msg.role}${
                  msg.isError ? ' chat-widget__bubble--error' : ''
                }`}
              >
                <p className="chat-widget__text">{msg.content}</p>
                {msg.products && msg.products.length > 0 && (
                  <div className="chat-widget__products">
                    <span className="chat-widget__products-label">
                      Ver produtos relacionados:
                    </span>
                    <div className="chat-widget__products-list">
                      {msg.products.map((product) => (
                        <Link
                          key={product.id}
                          to={product.url}
                          className="chat-widget__product-link"
                        >
                          {product.title} →
                        </Link>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            ))}

            {!hasUserMessages && !isLoading && (
              <div className="chat-widget__suggestions">
                {QUICK_PROMPTS.map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    className="chat-widget__suggestion-btn"
                    onClick={() => void sendMessage(prompt)}
                  >
                    {prompt}
                  </button>
                ))}
              </div>
            )}

            {isLoading && (
              <div className="chat-widget__bubble chat-widget__bubble--assistant chat-widget__bubble--loading">
                <p className="chat-widget__text">Pensando...</p>
              </div>
            )}

            <div ref={messagesEndRef} />
          </div>

          <form className="chat-widget__form" onSubmit={handleSubmit}>
            <input
              ref={inputRef}
              type="text"
              className="chat-widget__input"
              value={input}
              maxLength={MAX_MESSAGE_LENGTH}
              onChange={(event) => setInput(event.target.value)}
              placeholder="Pergunte sobre aromas, uso ou a loja..."
              aria-label="Sua pergunta para o assistente"
              disabled={isLoading}
            />
            <button
              type="submit"
              className="chat-widget__send"
              disabled={isLoading || input.trim().length === 0}
            >
              Enviar
            </button>
          </form>
        </section>
      )}

      <button
        type="button"
        className="chat-widget__fab"
        onClick={() => setIsOpen((prev) => !prev)}
        aria-label={isOpen ? 'Fechar assistente da Volatille' : 'Abrir assistente da Volatille'}
        aria-expanded={isOpen}
      >
        <svg
          className="chat-widget__fab-icon"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
        </svg>
      </button>
    </div>
  )
}
