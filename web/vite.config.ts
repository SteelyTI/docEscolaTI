import { fileURLToPath, URL } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

const caminho = (p: string) => fileURLToPath(new URL(p, import.meta.url))

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const demo = mode === 'demo'
  // Em desenvolvimento, /api vai sempre para o FastAPI de verdade. Só `--mode demo` simula.
  const proxy = env.VITE_API_PROXY || (demo || env.VITE_API_URL ? '' : 'http://127.0.0.1:8000')

  const define: Record<string, string> = {}
  // "npm run build:demo": build de produção com tudo simulado (Lighthouse, E2E e apresentação).
  if (demo) define['import.meta.env.VITE_API_MOCK'] = JSON.stringify('tudo')

  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': caminho('./src'),
        // Pacotes compartilhados com o app (ADR-19 e EDTS-379). O zod vem sempre da cópia do web (dedupe).
        '@steely/schemas': caminho('../packages/schemas/src/index.ts'),
      },
      dedupe: ['zod', 'react', 'react-dom'],
    },
    define,
    server: {
      fs: { allow: [caminho('.'), caminho('../packages')] },
      proxy: proxy ? { '/api': { target: proxy, changeOrigin: true } } : undefined,
    },
  }
})
