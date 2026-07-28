import { test, expect } from '@playwright/test';

/**
 * Smoke test: the app loads, shows the sidebar, can start a chat, and the AI
 * composer is visible. Requires the API running against a real Supabase
 * project + OpenRouter key (no mock mode at runtime). Run with `pnpm test:e2e`
 * after starting `pnpm dev`.
 */

test.describe('AI Task OS smoke', () => {
  test('app loads with sidebar and task view', async ({ page }) => {
    await page.goto('/');
    // Redirects to /tasks/today.
    await expect(page).toHaveURL(/\/tasks\/today/);
    // Sidebar brand visible.
    await expect(page.getByText('AI Task OS')).toBeVisible();
    // Today header.
    await expect(page.getByRole('heading', { name: 'Today' })).toBeVisible();
  });

  test('can start a new chat', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('button', { name: 'New chat' }).first().click();
    // Composer placeholder visible.
    await expect(page.getByPlaceholder(/Message the AI/)).toBeVisible();
  });

  test('command palette opens with Cmd+K', async ({ page }) => {
    await page.goto('/');
    await page.keyboard.press('Control+KeyK');
    await expect(page.getByPlaceholder('Search commands…')).toBeVisible();
    await page.keyboard.press('Escape');
  });

  test('analytics view renders', async ({ page }) => {
    await page.goto('/analytics');
    await expect(page.getByRole('heading', { name: 'Analytics' })).toBeVisible();
    await expect(page.getByText('Productivity Score')).toBeVisible();
  });

  test('settings view renders', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.getByRole('heading', { name: 'Settings' })).toBeVisible();
    await expect(page.getByText('Appearance')).toBeVisible();
  });
});
