import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  base: './',
  build: {
    rollupOptions: {
      output: {
        manualChunks: {
          vendor: ['react', 'react-dom', 'clsx', 'tailwind-merge', 'lucide-react'],
          xlsx: ['xlsx']
        }
      }
    }
  },
  test: {
    environment: 'jsdom',
    globals: true
  }
});