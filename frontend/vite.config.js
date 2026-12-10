import path from 'node:path'
import { fileURLToPath } from 'node:url'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, loadEnv } from 'vite'

const here = path.dirname(fileURLToPath(import.meta.url))
const repoRoot = path.resolve(here, '..')

// Application chunks are held to 300 kB (enforced by scripts/check-chunks.mjs
// after every build). Vite's single warning limit is set to 400 kB only because
// three.js ships two indivisible modules (three.core.js, three.module.js) of
// ~370 kB each; they form the lazily loaded `vendor-three` chunks that the home
// hero requests after first paint. Documented exception — see README note in
// scripts/check-chunks.mjs.
const CHUNK_LIMIT_KB = 400

export default defineConfig(({ mode }) => {
  // Environment files live at the repository root; only VITE_* values reach the bundle.
  const env = loadEnv(mode, repoRoot, '')
  const webPort = Number(env.VITE_WEB_PORT || 5174)
  // FastAPI serves every /api path (the legacy Express service has been retired).
  const apiOrigin = env.VITE_API_ORIGIN || `http://127.0.0.1:${env.VITE_API_PORT || 8000}`
  // Isolate Vite cache between development and E2E browser tests to avoid dependency conflicts
  const cacheDir = env.VITE_CACHE_DIR || (mode === 'development' ? '.vite-dev' : '.vite-e2e')

  return {
    envDir: repoRoot,
    cache: { dir: cacheDir },
    plugins: [react(), tailwindcss()],
    server: {
      host: env.VITE_WEB_HOST || '127.0.0.1',
      port: webPort,
      strictPort: true,
      fs: { allow: [repoRoot] },
      proxy: {
        '/api': {
          target: apiOrigin,
          changeOrigin: apiOrigin.startsWith('https://'),
        },
      },
    },
    build: {
      // BUILD_OUT_DIR builds somewhere other than frontend/dist (which the LAN preview serves): browser tests and
      // staged deployments build into their own directory so a test run never replaces the live files.
      ...(process.env.BUILD_OUT_DIR ? { outDir: path.resolve(process.env.BUILD_OUT_DIR), emptyOutDir: true } : {}),
      chunkSizeWarningLimit: CHUNK_LIMIT_KB,
      rolldownOptions: {
        output: {
          // Vendor groups. three.js is split into several lazily loaded parts
          // (maxSize) so no chunk exceeds the warning limit; all of them load
          // only when the home hero requests the WebGL scene.
          codeSplitting: {
            // Without this, a group also absorbs every module its members import: the r3f group then took
            // react, scheduler and use-sync-external-store, so every page loaded it and, through it, three.js.
            includeDependenciesRecursively: false,
            // With recursion off, a dependency no group names falls into whichever chunk first needs it. zustand
            // (vendor-r3f) needs use-sync-external-store; left ungrouped it landed in the lazy NeuralScene chunk,
            // which itself imports vendor-r3f, so vendor-r3f ran first and called it before it existed (blank home
            // page in production builds). It is listed in the r3f group; check-chunks.mjs fails any vendor chunk
            // that imports a non-vendor chunk.
            groups: [
              { name: 'vendor-three', test: /node_modules[\\/]three[\\/]/, maxSize: 240 * 1024, priority: 40 },
              // Post-processing (bloom, depth of field) is requested only by the desktop hero, so it is its own chunk.
              { name: 'vendor-post', test: /node_modules[\\/](@react-three[\\/]postprocessing|postprocessing|n8ao)[\\/]/, priority: 38 },
              // React Three Fiber, drei and everything they pull in (listed explicitly: a catch-all would also take
              // the router's dependencies and load 3D code on every page).
              { name: 'vendor-r3f', test: /node_modules[\\/](@react-three|its-fine|zustand|use-sync-external-store|react-reconciler|suspend-react|react-use-measure|three-stdlib|three-mesh-bvh|maath|meshline|camera-controls|troika-[\w-]+|webgl-sdf-generator|bidi-js|tunnel-rat|stats-gl|stats\.js|detect-gpu|glsl-noise|hls\.js|@use-gesture|@monogrid|@mediapipe|@babel[\\/]runtime|base64-js|buffer|ieee754|fflate|potpack|draco3d|lil-gui)[\\/]/, priority: 35 },
              { name: 'vendor-motion', test: /node_modules[\\/](motion|framer-motion|motion-dom|motion-utils)[\\/]/, priority: 30 },
              { name: 'vendor-lucide', test: /node_modules[\\/]lucide-react[\\/]/, priority: 25 },
              { name: 'vendor-router', test: /node_modules[\\/](react-router|react-router-dom)[\\/]/, priority: 20 },
              { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/, priority: 10 },
            ],
          },
        },
      },
    },
    test: {
      // Parallel jsdom workers saturate low-memory sandboxes and can cause false 5s timeouts.
      fileParallelism: false,
      environment: 'jsdom',
      globals: true,
      setupFiles: ['./src/test/setup.js'],
      include: ['src/**/*.test.{js,jsx}'],
      css: false,
      restoreMocks: true,
    },
  }
})
