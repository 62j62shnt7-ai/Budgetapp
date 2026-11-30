import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createHash } from 'node:crypto'

function offlineShell() {
  let outputDir = 'dist'
  let assets: string[] = []
  return {
    name: 'budget-offline-shell',
    apply: 'build' as const,
    configResolved(config: {root: string; build: {outDir: string}}) {
      outputDir = resolve(config.root, config.build.outDir)
    },
    generateBundle(_options: unknown, bundle: Record<string, unknown>) {
      assets = Object.keys(bundle).filter(name => /\.(?:js|css)$/.test(name)).sort()
    },
    writeBundle() {
      const template = readFileSync(resolve(outputDir, 'sw.js'), 'utf8')
      const digest = createHash('sha256').update(template).update(JSON.stringify(assets))
        .update(readFileSync(resolve(outputDir, 'index.html'))).digest('hex').slice(0, 12)
      writeFileSync(resolve(outputDir, 'sw.js'), template
        .replace("'budget-control-dev'", JSON.stringify('budget-control-' + digest))
        .replace('/* build-shell */ []', JSON.stringify(['./', 'index.html', ...assets])))
    },
  }
}

function previewIsolation() {
  return {
    name: 'budget-private-preview',
    transformIndexHtml(html: string) {
      if (process.env.VITE_BUDGET_PREVIEW !== 'true') return html;
      // No live-app canonical URL, Google sign-in bootstrap, or third-party fonts on the isolated host.
      return html.replace(/^.*(?:rel="canonical"|fonts\.googleapis\.com|fonts\.gstatic\.com|accounts\.google\.com\/gsi\/client).*\n/gm, '')
        .replace('<title>Budget Control</title>', '<title>Budget Control · Private Preview</title>');
    },
  };
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), previewIsolation(), offlineShell()],
  base: './',
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/zustand')) {
            return 'react-vendor';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'icons-vendor';
          }
          if (id.includes('/src/engine/') || id.includes('/src/store/') || id.includes('/src/services/') || id.includes('/src/utils/')) {
            return 'engine-store';
          }
          if (id.includes('/src/components/Modals/')) {
            return 'modals';
          }
        },
      },
    },
  },
})
