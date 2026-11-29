import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const webPort = Number(env.VITE_WEB_PORT || 5174)
  const apiPort = Number(env.VITE_API_PORT || 3002)

  return {
    plugins: [react()],
    server: {
      host: env.VITE_WEB_HOST || '127.0.0.1',
      port: webPort,
      strictPort: true,
      proxy: {
        '/api': {
          target: env.VITE_API_ORIGIN || `http://127.0.0.1:${apiPort}`,
          changeOrigin: Boolean(env.VITE_API_ORIGIN?.startsWith('https://')),
        },
      },
    },
    build: {
      // Raise the warning threshold slightly — we'll do code-splitting below
      chunkSizeWarningLimit: 300,
      rollupOptions: {
        output: {
          // Manual chunk splitting: separate heavy vendor libraries from app code
          manualChunks(id) {
            // lucide-react icon library — large but rarely changes
            if (id.includes('lucide-react')) return 'vendor-lucide';
            // React core
            if (id.includes('node_modules/react/') || id.includes('node_modules/react-dom/')) return 'vendor-react';
            // React Router
            if (id.includes('react-router-dom') || id.includes('react-router/')) return 'vendor-router';
            // canvas-confetti
            if (id.includes('canvas-confetti')) return 'vendor-confetti';
          },
        },
      },
    },
  }
})
