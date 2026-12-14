import { expect, test } from 'vitest'
import { createServer } from 'vite'
import VirtualHtml from '../src'
import { POS } from '../src/html/types'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

test.each([false, true])('serves virtual pages with bundledDev=%s', async bundledDev => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'virtual-html-routes-'))
  await Promise.all(['nested.ts', 'folder.ts'].map(file =>
    fs.writeFile(path.join(root, file), 'export {}'),
  ))
  const template = path.join(root, 'template.html')
  await fs.writeFile(template, '<!doctype html><html><head><title><%= section %> <%= suffix %></title></head><body></body></html>')
  const server = await createServer({
    configFile: false,
    root,
    base: '/app/',
    experimental: { bundledDev },
    plugins: [
      VirtualHtml({
        pages: {
          'nested/index': { entry: '/nested.ts', title: 'Nested index' },
          'folder/': { entry: '/folder.ts', title: 'Folder index' },
          'manual/page.html': { template: '/template.html', data: { section: 'HTML' } },
        },
        data: { section: 'default', suffix: 'suffix' },
        indexPage: 'nested/index',
        injectCode: {
          'manual/*.html': {
            pos: POS.before,
            find: '</head>',
            replacement: '<meta name="manual-page">',
          },
        },
      }),
    ],
    server: {
      host: '127.0.0.1',
      port: 0,
    },
  })

  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') {
      throw new Error('Vite server is not listening on a TCP port')
    }

    const baseUrl = `http://127.0.0.1:${address.port}`
    const expectedPages = [
      ['/', 'Nested index'],
      ['/index.html', 'Nested index'],
      ['/nested/', 'Nested index'],
      ['/nested/index.html', 'Nested index'],
      ['/folder/', 'Folder index'],
      ['/folder/index.html', 'Folder index'],
      ['/manual/page.html?query=1', 'HTML suffix'],
    ] as const

    await expect.poll(async () => (await fetch(`${baseUrl}/app/`)).text(), { timeout: 10_000 })
      .toContain('<title>Nested index</title>')
    for (const [url, title] of expectedPages) {
      const response = await fetch(`${baseUrl}/app${url}`)
      expect(response.status, url).toBe(200)
      const html = await response.text()
      expect(html, url).toContain(`<title>${title}</title>`)
      expect(html.includes('name="manual-page"'), url).toBe(url.startsWith('/manual/'))
    }
    expect((await fetch(`${baseUrl}/app/missing.html`)).status).toBe(404)

    if (!bundledDev) {
      await fs.writeFile(template, '<!doctype html><title>Updated template</title>')
      const response = await fetch(`${baseUrl}/app/manual/page.html`)
      expect(await response.text()).toContain('<title>Updated template</title>')
    }
  } finally {
    await server.close()
    await fs.rm(root, { recursive: true, force: true })
  }
}, 30_000)

test('pages:true discovers nested html files under the configured root', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'virtual-html-glob-'))
  const nestedDirectory = path.join(root, 'nested')
  await fs.mkdir(nestedDirectory, { recursive: true })
  await fs.writeFile(
    path.join(nestedDirectory, 'page.html'),
    '<!doctype html><html><head><title>Discovered page</title></head><body></body></html>',
  )
  const server = await createServer({
    configFile: false,
    root,
    plugins: [
      VirtualHtml({
        cwd: root,
        pages: true,
        injectCode: {
          '*': {
            pos: POS.after,
            find: '<head>',
            replacement: '<meta name="discovered" content="true">',
          },
        },
      }),
    ],
    server: {
      host: '127.0.0.1',
      port: 0,
    },
  })

  try {
    await server.listen()
    const address = server.httpServer?.address()
    if (!address || typeof address === 'string') {
      throw new Error('Vite server is not listening on a TCP port')
    }

    const response = await fetch(`http://127.0.0.1:${address.port}/nested/page.html`)
    expect(response.status).toBe(200)
    const html = await response.text()
    expect(html).toContain('<title>Discovered page</title>')
    expect(html).toContain('name="discovered"')
  } finally {
    await server.close()
    await fs.rm(root, { recursive: true, force: true })
  }
}, 30_000)
