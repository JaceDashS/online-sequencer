import type { BrowserContext } from '@playwright/test';
import { apiOrigin } from './origins';
import { corsHeaders } from './sequencer';

/** `null`은 로그아웃 상태, 객체는 그 관리 권한으로 로그인한 상태입니다. 시험 중에 바꿀 수 있습니다. */
export type FakeAccount = Record<string, 'read' | 'write'> | null;

export async function routeSession(context: BrowserContext, initial: FakeAccount) {
  const session = { account: initial, checks: 0 };
  await context.route(`${apiOrigin}/auth/session`, route => {
    session.checks += 1;
    return session.account
      ? route.fulfill({
        status: 200,
        headers: corsHeaders,
        json: { user: { name: 'qa' }, csrfToken: 'qa', isAdmin: true, adminAccess: session.account },
      })
      : route.fulfill({ status: 401, headers: corsHeaders, json: { authenticated: false } });
  });
  return session;
}
