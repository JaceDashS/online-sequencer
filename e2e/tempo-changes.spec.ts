import { readFile } from 'node:fs/promises';
import { expect, type Locator, type Page } from '@playwright/test';
import { importQaProject, qaProject, test } from './fixtures/sequencer';

/** QA 프로젝트는 120 BPM, 4/4이고 기본 배율 50px/초에서 한 마디는 100px이다. */
const markers = (page: Page) => page.locator('button[data-tempo-tick]');
const marker = (page: Page, tick: number) => page.locator(`button[data-tempo-tick="${tick}"]`);
const toolbarBpm = (page: Page) => page.locator('[class*="bpmControl"] input');
const editor = (page: Page) => page.getByRole('dialog', { name: 'Edit tempo' }).getByRole('textbox');
const barNumber = (page: Page, bar: number) => page.locator(`[data-measure="${bar}"]`).first();

async function rulerPoint(page: Page, bar: number, offset = 1) {
  const box = (await barNumber(page, bar).boundingBox())!;
  return { x: box.x + offset, y: box.y + 8 };
}

async function addAt(page: Page, bar: number, bpm: string) {
  const point = await rulerPoint(page, bar);
  await page.mouse.click(point.x, point.y, { button: 'right' });
  await page.getByRole('menuitem', { name: 'Add tempo change here' }).click();
  await editor(page).fill(bpm);
  await editor(page).press('Enter');
}

const centre = async (locator: Locator) => {
  const box = (await locator.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
};

test('tempo changes are added, edited, moved and removed on the ruler, one undo step each', async ({ page }) => {
  await importQaProject(page);
  await expect(markers(page)).toHaveCount(0);

  // 오른쪽 버튼은 재생 헤드를 옮기지 않는다.
  await addAt(page, 3, '90.5');
  await expect(marker(page, 3840)).toHaveText('90.5');
  await expect(marker(page, 3840)).toBeFocused();
  await expect(toolbarBpm(page)).toHaveValue('120');

  // 재생 헤드가 변화 뒤에 있으면 툴바가 그 템포를 보여 주고 고친다.
  const after = await rulerPoint(page, 3, 30);
  await page.mouse.click(after.x, after.y - 4);
  await expect(toolbarBpm(page)).toHaveValue('90.5');
  await toolbarBpm(page).fill('100');
  await toolbarBpm(page).press('Enter');
  await expect(marker(page, 3840)).toHaveText('100');
  await page.keyboard.press('Control+z');
  await expect(marker(page, 3840)).toHaveText('90.5');

  await marker(page, 3840).focus();
  await page.keyboard.press('ArrowLeft');
  await expect(marker(page, 1920)).toBeFocused();
  await page.keyboard.press('ArrowRight');
  await expect(marker(page, 3840)).toBeFocused();
  await page.keyboard.press('Enter');
  await editor(page).fill('999');
  await editor(page).press('Enter');
  await expect(marker(page, 3840)).toHaveText('400');
  await marker(page, 3840).dblclick();
  await editor(page).fill('60');
  await editor(page).press('Escape');
  await expect(marker(page, 3840)).toHaveText('400');

  // 다른 변화 위에 놓으면 옮긴 것이 남고, 실행 취소 한 번이 둘 다 되살린다.
  await addAt(page, 2, '150');
  await expect(markers(page)).toHaveCount(2);
  const from = await centre(marker(page, 1920));
  const target = await rulerPoint(page, 3);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(target.x, from.y, { steps: 8 });
  await page.mouse.up();
  await expect(markers(page)).toHaveCount(1);
  await expect(marker(page, 3840)).toHaveText('150');
  await page.keyboard.press('Control+z');
  await expect(marker(page, 1920)).toHaveText('150');
  await expect(marker(page, 3840)).toHaveText('400');

  // 표시의 Delete는 선택한 파트를 지우지 않는다.
  await page.locator('[data-part-id="qa-short-1"]').click();
  await marker(page, 1920).focus();
  await page.keyboard.press('Delete');
  await expect(marker(page, 1920)).toHaveCount(0);
  await expect(page.locator('[data-part-id="qa-short-1"]')).toBeVisible();
  await expect(marker(page, 3840)).toBeFocused();
  await marker(page, 3840).click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Remove tempo change' }).click();
  await expect(markers(page)).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(marker(page, 3840)).toHaveText('400');
});

test('T adds at the playhead, Ctrl click still sets the range, and the piano roll shows markers read only', async ({ page }) => {
  await importQaProject(page);
  const point = await rulerPoint(page, 2);
  await page.mouse.click(point.x, point.y);
  await page.keyboard.press('t');
  await expect(editor(page)).toBeFocused();
  await editor(page).press('Escape');
  await expect(marker(page, 1920)).toHaveText('120');

  const box = (await marker(page, 1920).boundingBox())!;
  await page.keyboard.down('Control');
  await page.mouse.click(box.x + 3, box.y + 4);
  await page.keyboard.up('Control');
  await expect(page.locator('[data-song-range]').first()).toHaveAttribute('data-song-range', /^19\d\d-7680$/);

  await page.locator('[data-part-id="qa-long-1"]').dblclick();
  await expect(page.locator('[data-note-pitch]').first()).toBeVisible();
  // 에디터의 룰러와 그 뒤에 가린 편곡 룰러 모두 읽기 전용입니다.
  await expect(page.locator('span[data-tempo-tick="1920"]')).toHaveCount(2);
  await expect(page.locator('button[data-tempo-tick]')).toHaveCount(0);
});

test('a saved project keeps its tempo map and hundreds of changes are merged', async ({ page }) => {
  const project = JSON.parse(await readFile(qaProject, 'utf8'));
  project.timing.tempoMap = [
    { tick: 0, mpqn: 500000 },
    ...Array.from({ length: 500 }, (_, i) => ({ tick: 1920 + i * 60, mpqn: 500000 - i * 200 })),
  ];
  await importQaProject(page);
  await page.locator('input[type=file][accept=".json,.zip"]').setInputFiles({
    name: 'ramp.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(project)),
  });
  await expect(markers(page).first()).toHaveAttribute('aria-label', /tempo changes from bar 2 beat 1$/);
  const boxes = await markers(page).evaluateAll(list => list.map(item => item.getBoundingClientRect().toJSON()));
  boxes.slice(1).forEach((box, i) => expect(box.left).toBeGreaterThanOrEqual(boxes[i].right));

  // 화면 밖의 표시가 초점을 받으면 패널이 아니라 타임라인 스크롤바만 움직입니다.
  await markers(page).last().focus();
  await expect.poll(() => markers(page).last().evaluate(element => {
    let shifted = 0;
    for (let parent = element.parentElement; parent; parent = parent.parentElement) shifted += parent.scrollLeft;
    return [shifted, document.getElementById('timeline-scrollbar')!.scrollLeft > 0];
  })).toEqual([0, true]);
  await page.locator('#timeline-scrollbar').evaluate(element => { element.scrollLeft = 0; });
  await markers(page).first().focus();
  await page.keyboard.press('Enter');
  await page.getByRole('menuitem', { name: /^Remove \d+ tempo changes$/ }).click();
  await page.keyboard.press('Control+z');

  await page.keyboard.press('Control+s');
  const download = page.waitForEvent('download', d => d.suggestedFilename().endsWith('.json'));
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const saved = JSON.parse((await readFile((await (await download).path())!)).toString());
  expect(saved.timing.tempoMap).toEqual(project.timing.tempoMap);
});
