/** 메인 사이트의 관리 화면이 여는 미리보기 링크(`?preview=<id>`)입니다. */
import { expect, type Page } from '@playwright/test';
import { apiOrigin } from './fixtures/origins';
import { routeSession } from './fixtures/session';
import { test } from './fixtures/sequencer';

const SIGN_IN = /Sign in to see this preview/;
const FORBIDDEN = 'Your account does not have permission for this action.';

const groups = [
  {
    menu: 'notices', id: 'notice-offline',
    shown: (page: Page) => page.getByText('Maintenance tonight from 11 PM for 30 minutes'),
  },
  {
    menu: 'users', id: 'account-signed-in',
    shown: (page: Page) => page.getByRole('button', { name: 'Preview User' }),
  },
  {
    menu: 'rooms', id: 'room-member',
    shown: (page: Page) => page.getByTitle('Room participants'),
  },
] as const;

/** 앱이 API에 보낸 요청입니다. */
function recordApiRequests(page: Page): string[] {
  const requests: string[] = [];
  page.context().on('request', request => {
    if (request.url().startsWith(apiOrigin)) requests.push(`${request.method()} ${request.url().slice(apiOrigin.length)}`);
  });
  return requests;
}

const onlyChecks = (requests: string[]) =>
  expect(requests.filter(request => request !== 'GET /health' && request !== 'GET /auth/session')).toEqual([]);

for (const { menu, id, shown } of groups) {
  test(`shows the ${menu} preview with the permission and drops it on reload`, async ({ context, page }) => {
    await routeSession(context, { [menu]: 'read' });
    const requests = recordApiRequests(page);
    await page.goto(`/?preview=${id}&keep=1#part`);
    await expect(shown(page)).toBeVisible();
    await expect(page).toHaveURL(/\/\?keep=1#part$/);
    onlyChecks(requests);
    await page.reload();
    await expect(page.locator('[data-part-id]').first()).toBeVisible();
    await expect(shown(page)).toHaveCount(0);
  });

  test(`keeps the ${menu} preview until the visitor signs in`, async ({ context, page }) => {
    const session = await routeSession(context, null);
    const requests = recordApiRequests(page);
    await page.goto(`/?preview=${id}`);
    await expect(page.getByText(SIGN_IN)).toBeVisible();
    await expect(shown(page)).toHaveCount(0);

    const popup = page.waitForEvent('popup');
    await page.getByTitle('Log in with jace-s').click();
    session.account = { [menu]: 'read' };
    await (await popup).close();
    await expect(shown(page)).toBeVisible();
    await expect(page.getByText(SIGN_IN)).toHaveCount(0);
    onlyChecks(requests);
  });

  test(`refuses the ${menu} preview without its permission`, async ({ context, page }) => {
    await routeSession(context, { monitor: 'read' });
    await page.goto(`/?preview=${id}`);
    await expect(page.getByText(FORBIDDEN)).toBeVisible();
    await expect(shown(page)).toHaveCount(0);
  });
}

test('ignores an unknown ID and loads the preview code only for the parameter', async ({ context, page }) => {
  await routeSession(context, { rooms: 'read' });
  const previewCode: string[] = [];
  page.on('request', request => {
    if (request.url().includes('/core/preview/')) previewCode.push(request.url());
  });
  await page.goto('/');
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  expect(previewCode).toEqual([]);

  await page.goto('/?preview=nothing');
  await expect(page.locator('[data-part-id]').first()).toBeVisible();
  await expect.poll(() => previewCode.length).toBeGreaterThan(0);
  await expect(page).toHaveURL(/\/$/);
  await expect(page.getByText(SIGN_IN)).toHaveCount(0);
  await expect(page.getByText(FORBIDDEN)).toHaveCount(0);
  await expect(page.getByTitle('Room participants')).toHaveCount(0);
});
