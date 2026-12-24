import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // In development the API runs in `wrangler dev` on port 8787.
    proxy: { '/api': 'http://localhost:8787' },
  },
  test: { include: ['tests/**/*.test.ts'] },
})
