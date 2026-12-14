import { expect, test } from 'vitest'
import { build } from 'vite'
import VirtualHtml from '../src'
import { POS } from '../src/html/types'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

test('build emits configured pages, indexPage, and injected html', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'virtual-html-build-'))
  const outDir = path.join(root, 'dist')
  await fs.mkdir(path.join(root, 'src'), { recursive: true })
  await fs.writeFile(
    path.join(root, 'template.html'),
    '<!doctype html><html><head><title>Template page</title></head><body></body></html>',
  )
  await fs.writeFile(path.join(root, 'src/main.ts'), 'export {}')

  try {
    await build({
      configFile: false,
      root,
      plugins: [
        VirtualHtml({
          cwd: root,
          pages: {
            'nested/page.html': { template: '/template.html' },
            app: { entry: '/src/main.ts', title: 'App page' },
          },
          indexPage: 'app',
          injectCode: {
            '*': {
              pos: POS.after,
              find: '<head>',
              replacement: '<meta name="virtual-html" content="injected">',
            },
          },
        }),
      ],
      build: {
        outDir,
        emptyOutDir: true,
      },
    })

    const pageHtml = await fs.readFile(path.join(outDir, 'nested/page.html'), 'utf8')
    const appHtml = await fs.readFile(path.join(outDir, 'app.html'), 'utf8')
    const indexHtml = await fs.readFile(path.join(outDir, 'index.html'), 'utf8')
    expect(pageHtml).toContain('<title>Template page</title>')
    expect(pageHtml).toContain('name="virtual-html"')
    expect(appHtml).toContain('<title>App page</title>')
    expect(indexHtml).toContain('<title>App page</title>')
    expect(indexHtml).toContain('name="virtual-html"')
    expect((await fs.readdir(root)).sort()).toEqual(['dist', 'src', 'template.html'])
  } finally {
    await fs.rm(root, { recursive: true, force: true })
  }
}, 30_000)
