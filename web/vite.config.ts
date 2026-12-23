import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { notices } from './notices.ts'
import { defineConfig } from 'vite'
import { writeRegistry } from './build-plugins.ts'

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url))

writeRegistry(at('./'))

// Relative base: the app works under any path (tailscale serve --set-path /skepr).
export default defineConfig({
  root: at('./'),
  base: './',
  plugins: [react(), tailwindcss(), notices('app')],
  resolve: { alias: { '@shared': at('./shared'), '@client': at('./src'), '@plugins': at('./plugins'), '@core': at('../core') } },
  build: { outDir: at('./dist'), emptyOutDir: true, chunkSizeWarningLimit: 900 },
  server: { host: '127.0.0.1', allowedHosts: ['.ts.net'], proxy: { '/api': { target: process.env.SKEPR_API_URL || `http://127.0.0.1:${process.env.SKEPR_PORT || 7788}`, ws: true } } },
})
