import assert from 'node:assert/strict';

// 미리보기 링크의 주소 처리와, 메인 사이트와 약속한 ID 및 권한을 확인합니다.
const replaced: string[] = [];
const location = { href: '' };
Object.assign(globalThis, {
  window: {
    location,
    history: { state: null, replaceState: (_state: unknown, _title: string, url: URL) => { replaced.push(url.href); } },
  },
});

const CONTRACT: Record<string, string[]> = {
  notices: ['notice-online', 'notice-offline', 'notice-outage'],
  users: ['account-signed-out', 'account-checking', 'account-signed-in'],
  rooms: [
    'room-guest', 'room-member', 'room-expiring', 'room-expired', 'toast-expiring-host', 'toast-expiring-guest', 'toast-expired',
    'error-active-room-limit', 'error-rate-limited', 'error-csrf-validation-failed', 'error-no-available-room-codes',
    'error-room-not-found', 'error-kicked', 'error-unauthorized',
  ],
};

async function run(): Promise<void> {
  const { capturePreviewLink } = await import('../../src/utils/previewLink');
  const { findPreview, PREVIEW_IDS } = await import('../../src/core/preview/previews');
  const { PREVIEW_PERMISSIONS } = await import('../../src/utils/adminPreviewPermissions');

  const capture = (href: string) => {
    const opened: string[] = [];
    replaced.length = 0;
    location.href = href;
    capturePreviewLink(id => opened.push(id));
    return { opened, replaced: [...replaced] };
  };

  assert.deepEqual(capture('https://app.test/?preview=room-guest'), { opened: ['room-guest'], replaced: ['https://app.test/'] });
  assert.deepEqual(capture('https://app.test/x?room=1234&preview=notice-online&a=1#/h'),
    { opened: ['notice-online'], replaced: ['https://app.test/x?room=1234&a=1#/h'] });
  assert.deepEqual(capture('https://app.test/?preview='), { opened: [], replaced: ['https://app.test/'] });
  assert.deepEqual(capture('https://app.test/?room=1234'), { opened: [], replaced: [] });
  console.log('PASS the parameter is read once and removed, keeping the rest of the address');

  assert.deepEqual([...PREVIEW_IDS].sort(), Object.values(CONTRACT).flat().sort());
  for (const [menu, ids] of Object.entries(CONTRACT)) {
    for (const id of ids) {
      assert.deepEqual(PREVIEW_PERMISSIONS[findPreview(id)!.area], { menu, level: 'read' }, id);
    }
  }
  for (const id of ['unknown', 'toString', '__proto__', 'constructor', 'Room-Guest']) assert.equal(findPreview(id), null, id);
  console.log('PASS every agreed ID asks for its permission and unknown IDs are ignored');
  process.exit(0);
}

void run().catch(error => {
  console.error(error);
  process.exit(1);
});
