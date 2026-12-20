export async function setupHome(page) {
  await page.locator('[data-home-name],.cm-content').first().waitFor();
  if (!(await page.locator('[data-home-name]').isVisible())) return;
  await page.fill('[data-home-name]', 'Lab');
  await page.click('[data-home-create]');
  await page.click('[data-first-note]');
  await page.fill('[data-title]', 'welcome');
  await page.click('[data-save]');
  await page.locator('.cm-content').first().waitFor();
}
