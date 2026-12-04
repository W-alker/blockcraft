import type {Page} from '@playwright/test'

/** Keep geometry/focus tests independent of third-party players and their autofocus dialogs. */
export async function stubExternalFrameDocuments(page: Page): Promise<void> {
  await page.route('**/*', route => {
    const request = route.request()
    if (request.isNavigationRequest() && request.frame() !== page.mainFrame() &&
      new URL(request.url()).origin !== new URL(page.url()).origin) {
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><title>External frame fixture</title>',
      })
    }
    return route.fallback()
  })
}
