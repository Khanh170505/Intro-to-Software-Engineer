import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'

export function portalConfig({ path, port, previewPort }) {
  return defineConfig(({ mode }) => {
    const { VITE_API_TARGET } = loadEnv(mode, process.cwd(), 'VITE_')
    const proxy = {
      [path]: {
        target: VITE_API_TARGET || 'http://127.0.0.1:3000',
        changeOrigin: false,
      },
    }
    return {
      plugins: [react()],
      define: { 'import.meta.env.CAMPUSSHARE_API_BASE': JSON.stringify(path) },
      server: { port, strictPort: true, proxy },
      preview: { port: previewPort, strictPort: true, proxy },
      // Cảnh 3D (three.js) nằm trong chunk tải lười, chỉ tải khi khung hero hiển thị.
      build: { chunkSizeWarningLimit: 600 },
    }
  })
}
