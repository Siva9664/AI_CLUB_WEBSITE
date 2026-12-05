import path from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..')

export default defineConfig(({ mode }) => {
  // Environment files live at the repository root; only VITE_* values reach the bundle.
  const env = loadEnv(mode, repoRoot, '')
  const webPort = Number(env.VITE_WEB_PORT || 5174)
  const apiPort = Number(env.VITE_API_PORT || 3002)

  return {
    envDir: repoRoot,
    plugins: [react()],
    server: {
      host: env.VITE_WEB_HOST || '127.0.0.1',
      port: webPort,
      strictPort: true,
      fs: { allow: [repoRoot] },
      proxy: {
        '/api': {
          target: env.VITE_API_ORIGIN || `http://127.0.0.1:${apiPort}`,
          changeOrigin: Boolean(env.VITE_API_ORIGIN?.startsWith('https://')),
        },
      },
    },
    build: {
      chunkSizeWarningLimit: 300,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('lucide-react')) return 'vendor-lucide'
            if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/') || id.includes('node_modules/scheduler/')) return 'vendor-react'
            if (id.includes('react-router')) return 'vendor-router'
          },
        },
      },
    },
  }
})
