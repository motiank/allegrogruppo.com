import { defineConfig, transformWithEsbuild } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));

// joya.co.il — the Joya restaurants' public site (React, server-side rendered).
// Same rules as the rest of the repo: JavaScript only, JSX inside .js files.
export default defineConfig({
  root: here,
  publicDir: resolve(here, 'public'),
  plugins: [
    {
      name: 'joya-js-as-jsx',
      async transform(code, id) {
        if (!/joya\.co\.il\/src\/.*\.js$/.test(id)) return null;
        return transformWithEsbuild(code, id, { loader: 'jsx', jsx: 'automatic' });
      },
    },
    react({ include: /\.(js|jsx)$/, jsxRuntime: 'automatic' }),
  ],
  optimizeDeps: {
    esbuildOptions: { loader: { '.js': 'jsx' } },
    include: ['react', 'react-dom', 'react-dom/client'],
  },
  build: {
    outDir: resolve(here, 'dist/client'),
    emptyOutDir: true,
    rollupOptions: { input: resolve(here, 'index.html') },
  },
  ssr: { noExternal: [] },
  server: { port: 5174, strictPort: false, fs: { allow: [here] } },
});
