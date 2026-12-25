// The window's diagram program (web/diagram/main.ts) built into one file for Bun, web/dist/mermaid-svg.js: the chat mod
// carries it (bin/skepr source_items), so no machine needs node_modules. Run after the web app's build (it empties web/dist).
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { notices } from './notices.ts'

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url))

export default defineConfig({
  root: at('./diagram'),
  publicDir: false,
  plugins: [notices('diagram')],
  // web/diagram/purify.ts says why; linkedom's canvas is a package nobody installs
  resolve: { alias: { dompurify: at('./diagram/purify.ts') } },
  ssr: { noExternal: true, target: 'node' },
  build: {
    ssr: at('./diagram/main.ts'),
    outDir: at('./dist'),
    emptyOutDir: false,
    minify: 'oxc',
    target: 'esnext',
    chunkSizeWarningLimit: 6000,
    rollupOptions: { output: { inlineDynamicImports: true, entryFileNames: 'mermaid-svg.js' } },
  },
})
