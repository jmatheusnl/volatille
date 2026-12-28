import type { FormEvent } from 'react'
import './SearchInput.css'

type SearchInputProps = {
  value: string
  onChange: (value: string) => void
  onSubmit: () => void
  isLoading?: boolean
  statusMessage?: string | null
}

export function SearchInput({
  value,
  onChange,
  onSubmit,
  isLoading = false,
  statusMessage = null,
}: SearchInputProps) {
  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onSubmit()
  }

  return (
    <form className="search-input" onSubmit={handleSubmit} role="search">
      <label className="search-input__field" aria-label="Buscar aroma no catálogo">
        <input
          id="catalog-search"
          name="catalog-search"
          type="search"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          placeholder="Buscar por aroma ou descrever o que procura (Enter)…"
          aria-busy={isLoading}
        />
      </label>
      {statusMessage && (
        <p className="search-input__status" role="status">
          {statusMessage}
        </p>
      )}
    </form>
  )
}
