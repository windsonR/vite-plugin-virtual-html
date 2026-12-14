import { type IncomingMessage } from 'http'

export type PageObject = {
  template: string,
  data?: VirtualHtmlTemplateData,
  render?: VirtualHtmlTemplateRender,
}
/**
 * describe a page
 */
export type VirtualHtmlPage = string | PageObject | VirtualPageOptions
/**
 * html template render
 */
export type VirtualHtmlTemplateRender = (template: string, data: Record<string, any>, htmlName?: string) => string

export type VirtualHtmlTemplateData = Record<string, any>

export type Pages = {
  [key: string]: VirtualHtmlPage
}

export type VirtualPageOptions = {
  entry: string,
  title?: string,
  body?: string,
}

export type UrlTransformerFunction = (resolvedUrl: string, req: IncomingMessage) => string

/**
 * plugin config options
 */
export type HtmlPluginOptions = {
  /**
   * Map output HTML paths to their pages. A key ending in / becomes a directory index.
   * Set to true to discover HTML files under cwd and retain their relative paths.
   */
  pages?: Pages | true,
  /**
   * transform url to another url by user.
   * Applies to requests in dev and bundled dev.
   * @param url
   */
  urlTransformer?: UrlTransformerFunction
  /**
   * Map /index.html and / to an existing page key, also emitting it as index.html in builds.
   */
  indexPage?: string,
  /**
   * use for template. as global inject data
   */
  data?: Record<string, unknown>
  /**
   * function to render template
   */
  render?: VirtualHtmlTemplateRender
  /**
   * when pages set to true, customize fast-glob's pattern
   * default value is ['**\\*.html', '!node_modules\\**\\*.html', '!.**\\*.html']
   */
  extraGlobPattern?: Array<string>
  /**
   * Inject code before or after a match in HTML. Keys can be glob patterns.
   */
  injectCode?: Record<string, InjectCode>
  /**
   * Default to appType: 'custom' in regular dev. The default appType is 'mpa'.
   */
  useCustom?: boolean
  /** Base directory for template paths and page discovery. Defaults to Vite's root. */
  cwd?: string
}

/**
 * inject code to tag's before or after
 */
export enum POS {
  before, after
}

/**
 * inject code config
 */
export type InjectCode = {
  pos: POS,
  find: string,
  replacement: string,
}
