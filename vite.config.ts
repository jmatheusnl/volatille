import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
import { generateCatalogFiles, generateProductPages } from './scripts/generate-product-pages.ts'

function staticProductPagesPlugin(): Plugin {
  let outDir = 'dist'
  let rootDir = process.cwd()

  return {
    name: 'volatille-static-product-pages',
    apply: 'build',
    configResolved(config) {
      rootDir = config.root
      outDir = config.build.outDir
    },
    closeBundle() {
      generateProductPages(rootDir, outDir)
      generateCatalogFiles(rootDir, outDir)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), staticProductPagesPlugin()],
  server: {
    proxy: {
      '/api': {
        target: 'https://d3rcanwvhy5dbx.cloudfront.net',
        changeOrigin: true,
        secure: true,
      },
    },
  },
})
