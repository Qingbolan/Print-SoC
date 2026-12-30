import { defineConfig, normalizePath } from 'vite'
import { viteStaticCopy } from 'vite-plugin-static-copy'
import { createRequire } from 'node:module'
import react from '@vitejs/plugin-react'
import svgr from 'vite-plugin-svgr'
import path from 'path'

// Resolve from react-pdf so the worker and support files always match its PDF.js version.
const requireFromApp = createRequire(import.meta.url)
const requireFromViewer = createRequire(requireFromApp.resolve('react-pdf'))
const pdfjs = normalizePath(path.dirname(requireFromViewer.resolve('pdfjs-dist/package.json')))
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    viteStaticCopy({
      targets: ['build/pdf.worker.min.mjs', 'cmaps', 'standard_fonts', 'wasm', 'LICENSE'].map(file => ({
        src: `${pdfjs}/${file}`,
        dest: 'pdfjs',
      })),
    }),
    svgr({
      svgrOptions: {
        exportType: 'default',
        ref: true,
        svgo: false,
        titleProp: true,
      },
      include: '**/*.svg',
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  // 优化构建
  build: {
    outDir: 'dist',
    sourcemap: mode === 'development', // Enable source maps only in development
    minify: 'esbuild',
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom', 'react-router-dom'],
          'ui-vendor': ['framer-motion', 'lucide-react'],
          'chart-vendor': ['recharts'],
          'radix-vendor': [
            '@radix-ui/react-accordion',
            '@radix-ui/react-dialog',
            '@radix-ui/react-dropdown-menu',
            '@radix-ui/react-select',
            '@radix-ui/react-tabs',
          ],
        },
      },
    },
    chunkSizeWarningLimit: 1000,
  },
  // 开发服务器配置
  server: {
    port: 3000,
    strictPort: false,
    host: true,
  },
  // 清除控制台警告
  clearScreen: false,
  // Tauri 期望一个固定端口
  envPrefix: ['VITE_', 'TAURI_'],
}))
