import { expect } from '@playwright/test';
import { test } from './fixtures/sequencer';

test('a QA note survives later server checks', async ({ page }) => {
  await page.route('**/health', (route) => route.abort());
  await page.goto('/qa');
  await page.getByRole('button', { name: /SERVER/ }).first().click();
  const note = page.locator('#qa-note');
  await expect(note).toHaveValue(/서버 테스트를 보류/);
  await note.fill('my observation');

  const recheck = page.getByRole('button', { name: '서버 다시 확인' });
  await recheck.click();
  await expect(recheck).toBeEnabled();
  await expect(note).toHaveValue('my observation');

  await page.unroute('**/health');
  await recheck.click();
  await expect(page.getByText('ONLINE', { exact: true })).toBeVisible();
  await expect(note).toHaveValue('my observation');
});

test('setting inputs show the value in effect', async ({ page }) => {
  await page.goto('/');
  await page.getByTitle('File operations').click();
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Advanced', exact: true }).click();
  const input = (name: string) => page.getByRole('spinbutton', { name });
  const commit = async (name: string, value: string) => {
    await input(name).fill(value);
    await input(name).press('Enter');
  };

  await commit('Piano note spread (ms)', '-3');
  await expect(input('Piano note spread (ms)')).toHaveValue('0');
  await commit('Schedule ahead (s)', '0.01');
  await expect(input('Schedule ahead (s)')).toHaveValue('0.25');
  await commit('Schedule ahead (s)', '9');
  await expect(input('Schedule ahead (s)')).toHaveValue('5');
  await commit('Timeline drawn off screen (× width)', '');
  await expect(input('Timeline drawn off screen (× width)')).toHaveValue('0.5');
});
