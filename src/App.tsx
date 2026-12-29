import { useState } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { CartFab } from './components/CartFab'
import { CartModal } from './components/CartModal'
import { Catalog } from './components/Catalog'
import { ChatWidget } from './components/ChatWidget'
import { ComoFiz } from './components/ComoFiz'
import { Footer } from './components/Footer'
import { Header } from './components/Header'
import { Hero } from './components/Hero'
import { ProductPage } from './components/ProductPage'
import { ScrollToTop } from './components/ScrollToTop'
import { useCart } from './hooks/useCart'
import { useProducts } from './hooks/useProducts'

function AppContent() {
  const location = useLocation()
  const { products, status } = useProducts()
  const cart = useCart(products)
  const [isCartOpen, setIsCartOpen] = useState(false)
  const showCart = !location.pathname.startsWith('/como-fiz')

  return (
    <>
      <ScrollToTop />
      <Header />
      <main>
        <Routes>
          <Route
            path="/"
            element={
              <>
                <Hero />
                <Catalog
                  products={products}
                  status={status}
                  onAddToCart={cart.addToCart}
                />
              </>
            }
          />
          <Route
            path="/produto/:id"
            element={
              <ProductPage
                products={products}
                status={status}
                onAddToCart={cart.addToCart}
              />
            }
          />
          <Route path="/como-fiz" element={<ComoFiz />} />
          {/* Redirecionamento fallback para qualquer rota não mapeada */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      {showCart && (
        <>
          <CartFab
            totalItems={cart.totalItems}
            onClick={() => setIsCartOpen(true)}
          />
          <CartModal
            isOpen={isCartOpen}
            onClose={() => setIsCartOpen(false)}
            cart={cart}
          />
          <ChatWidget />
        </>
      )}
      <Footer />
    </>
  )
}

function App() {
  return (
    <BrowserRouter basename={import.meta.env.BASE_URL}>
      <AppContent />
    </BrowserRouter>
  )
}

export default App
