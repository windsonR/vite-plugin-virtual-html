import { afterAll, afterEach, beforeAll, beforeEach } from 'vitest'
import { chromium, type Browser, type Page } from 'playwright-chromium'

let browser: Browser
export let page: Page

beforeAll(async () => {
  browser = await chromium.launch()
})

beforeEach(async () => {
  page = await browser.newPage()
})

afterEach(async () => {
  await page?.close()
})

afterAll(async () => {
  await browser?.close()
})
