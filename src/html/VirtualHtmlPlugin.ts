import { readFile, realpath } from 'node:fs/promises'
import path from 'node:path'
import ejs from 'ejs'
import glob from 'fast-glob'
import { createFilter, normalizePath, send, type Plugin } from 'vite'
import { buildHistoryApiFallback } from '../history-api/historyApiFallbackPlugin.js'
import type { HistoryApiOptions } from '../history-api/types.js'
import { POS, type HtmlPluginOptions, type VirtualHtmlPage } from './types.js'

function htmlName(key: string): string {
  const name = normalizePath(key || '/').replace(/^\/+/, '')
  const filename = !name || name.endsWith('/') ? name + 'index.html'
    : name.endsWith('.html') ? name : name + '.html'
  return path.posix.normalize(filename)
}

const htmlEscapes: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
}

function escapeHtml(value: string): string {
  return value.replace(/[&<>"]/g, char => htmlEscapes[char])
}

export function VirtualHtmlPlugin(options: HtmlPluginOptions & HistoryApiOptions = {}): Plugin {
  let root: string
  let cwd: string
  const pages = new Map<string, VirtualHtmlPage>() // Output paths used to match requests.
  const entries = new Map<string, VirtualHtmlPage>() // Absolute IDs used by Rolldown.
  const watchedFiles = new Set<string>()
  let indexPage = 'index.html'

  const injections = Object.entries(options.injectCode ?? {})
    .sort(([a], [b]) => Number(b === '*') - Number(a === '*'))
    .map(([pattern, rule]) => ({
      rule,
      matches: createFilter(pattern, undefined, { resolve: false }),
      matchBasename: !pattern.includes('/'),
    }))

  async function renderPage(page: VirtualHtmlPage, watchFile: (file: string) => void) {
    if (typeof page !== 'string' && 'entry' in page) {
      const { entry, title = '', body = '<div id="app"></div>' } = page
      return `
<!DOCTYPE html>
<html lang="en">
<head>
    <meta charset="UTF-8">
    <title>${escapeHtml(title)}</title>
    <script src="${escapeHtml(entry)}" type="module"></script>
</head>
<body>
${body}
</body>
</html>
`
    }

    const { template, data, render = options.render } = typeof page === 'string'
      ? { template: page, data: undefined, render: options.render }
      : page
    const filename = path.resolve(cwd, template.replace(/^\/+/, ''))
    watchFile(filename)
    const html = await readFile(filename, 'utf8')
    const templateData = { ...options.data, ...data }
    if (render) return render(html, templateData, path.basename(filename))
    return ejs.render(html, templateData, {
      filename,
      root: cwd,
      includer(_name, includePath) {
        if (includePath) watchFile(includePath)
        return { filename: includePath }
      },
    })
  }

  return {
    name: 'vite-plugin-virtual-html',
    enforce: 'pre',

    config: {
      order: 'post',
      async handler(config, { command, isPreview }) {
        const configuredRoot = path.resolve(config.root ?? '.')
        // Match Vite's root so virtual entry IDs stay inside it on symlinked paths.
        root = normalizePath(config.resolve?.preserveSymlinks
          ? configuredRoot
          : await realpath(configuredRoot).catch(() => configuredRoot))
        cwd = path.resolve(options.cwd ?? root)
        pages.clear()
        entries.clear()
        watchedFiles.clear()

        if (options.pages && options.pages !== true) {
          for (const [key, page] of Object.entries(options.pages)) {
            const name = htmlName(key)
            if (name.startsWith('../') || /[?#\0]/.test(name)) {
              throw new Error(`Invalid virtual HTML page path: ${key}`)
            }
            if (pages.has(name)) throw new Error(`Duplicate virtual HTML page: ${name}`)
            pages.set(name, page)
          }
        } else {
          const outDir = normalizePath(path.relative(cwd, path.resolve(root, config.build?.outDir ?? 'dist')))
          const files = await glob(['**/*.html', ...(options.extraGlobPattern ?? [])], {
            cwd,
            ignore: ['**/node_modules/**', ...(outDir && !outDir.startsWith('../') ? [`${outDir}/**`] : [])],
          })
          for (const file of files) pages.set(file, file)
        }

        // Serve the selected page at its own URL and emit a copy as index.html.
        indexPage = htmlName(options.indexPage ?? 'index')
        const home = pages.get(indexPage)
        if (home !== undefined) pages.set('index.html', home)
        for (const [name, page] of pages) {
          entries.set(normalizePath(path.resolve(root, name)), page)
        }

        if (command === 'serve' && !isPreview) {
          config.appType ??= options.useCustom && !config.experimental?.bundledDev ? 'custom' : 'mpa'
        }
        if (!entries.size || isPreview || config.build?.lib || config.build?.ssr ||
            (command === 'serve' && !config.experimental?.bundledDev)) return

        // Register entries here before Vite snapshots the options for each environment.
        const rolldownOptions = config.build?.rolldownOptions
        const input = rolldownOptions?.input
        const virtualInputs = Object.fromEntries(
          [...pages.keys()].map(name => [name.slice(0, -'.html'.length), normalizePath(path.resolve(root, name))]),
        )
        config.build = {
          ...config.build,
          rolldownOptions: {
            ...rolldownOptions,
            input: typeof input === 'string' || Array.isArray(input)
              ? [...new Set([input].flat().concat(Object.values(virtualInputs)))]
              : { ...input, ...virtualInputs },
          },
        }
      },
    },

    resolveId: {
      order: 'pre',
      handler(source, _importer, { isEntry }) {
        // Vite derives the emitted HTML path from the ID relative to root.
        if (!isEntry) return
        const id = normalizePath(source)
        if (entries.has(id)) return id
      },
    },

    load(id) {
      const page = entries.get(id)
      if (page !== undefined) return renderPage(page, file => this.addWatchFile(file))
    },

    configureServer(server) {
      if (options.rewrites) buildHistoryApiFallback(server, options.rewrites)
      const { base, experimental: { bundledDev }, server: { headers } } = server.config
      const decodedBase = decodeURIComponent(base)
      // Bundled dev serves HTML from Vite's bundle. Middleware is only needed for custom URL rewrites.
      if (bundledDev && !options.urlTransformer) return
      server.middlewares.use(async (req, res, next) => {
        if ((req.method !== 'GET' && req.method !== 'HEAD') || req.headers['sec-fetch-dest'] === 'script' ||
            (req.headers.accept && !/text\/html|application\/xhtml\+xml|\*\/\*/.test(req.headers.accept))) return next()

        const requestUrl = req.url ?? '/'
        const rawPath = requestUrl.split('?')[0]
        let pathname: string
        try {
          pathname = decodeURIComponent(rawPath)
        } catch {
          return next()
        }
        if (!pathname.startsWith(decodedBase)) return next()

        try {
          pathname = options.urlTransformer?.(pathname, req) ?? pathname
          const key = pathname.startsWith(decodedBase) ? pathname.slice(decodedBase.length) : pathname
          const name = htmlName(key)
          const page = pages.get(name)
          if (page === undefined) return next()

          const url = '/' + encodeURI(name)
          if (bundledDev) {
            req.url = base + url.slice(1) + requestUrl.slice(rawPath.length)
            return next()
          }

          const html = await renderPage(page, file => {
            const id = normalizePath(file)
            if (watchedFiles.has(id)) return
            watchedFiles.add(id)
            server.watcher.add(file)
          })
          const result = await server.transformIndexHtml(url, html, requestUrl)
          send(req, res, result, 'text/html; charset=utf-8', { headers })
        } catch (error) {
          next(error)
        }
      })
    },

    hotUpdate({ file }) {
      if (this.environment.name === 'client' && watchedFiles.has(normalizePath(file))) {
        this.environment.hot.send({ type: 'full-reload', path: '*' })
        return []
      }
    },

    transformIndexHtml: {
      order: 'pre',
      handler(html, { filename }) {
        const name = normalizePath(path.relative(root, filename))
        // Apply rules for the original page to its homepage alias as well.
        const sourceName = name === 'index.html' && pages.has(indexPage) ? indexPage : name
        for (const { rule: { pos, find, replacement }, matches, matchBasename } of injections) {
          const appliesTo = (candidate: string) => matches(candidate) ||
            (matchBasename && matches(path.posix.basename(candidate)))
          if (appliesTo(name) || (sourceName !== name && appliesTo(sourceName))) {
            if (pos === POS.after) html = html.replace(find, () => `${find}\n${replacement}`)
            if (pos === POS.before) html = html.replace(find, () => `\n${replacement}\n${find}`)
          }
        }
        return html
      },
    },
  }
}
