import { expect, type Page } from '@playwright/test';

/**
 * 연속한 프레임마다 화면 가운데에서 본 재생 헤드의 위치, 룰러와 트랙의 어긋남, 스크롤 위치를 잽니다.
 */
export function frames(page: Page, count = 20) {
  return page.evaluate(async (count) => {
    const view = document.querySelector('[data-timeline-view]')!;
    const content = document.querySelector('[data-timeline-content]')!;
    const playhead = document.querySelector('[data-playhead]')!;
    const samples: Array<{ offCenter: number; skew: number; scroll: number; x: number }> = [];
    for (let i = 0; i < count; i++) {
      await new Promise(resolve => requestAnimationFrame(resolve));
      const box = view.getBoundingClientRect();
      const x = playhead.getBoundingClientRect().left;
      samples.push({
        offCenter: x - (box.left + view.clientWidth / 2),
        skew: playhead.parentElement!.getBoundingClientRect().left - content.getBoundingClientRect().left,
        scroll: document.getElementById('timeline-scrollbar')!.scrollLeft,
        x: x - box.left,
      });
    }
    return samples;
  }, count);
}

/** 재생 헤드는 가운데에서 몇 px 안에 있고, 룰러와 트랙은 같은 만큼 움직입니다. */
export async function expectCentered(page: Page): Promise<void> {
  const samples = await frames(page);
  for (const sample of samples) {
    expect(Math.abs(sample.offCenter)).toBeLessThanOrEqual(3);
    expect(Math.abs(sample.skew)).toBeLessThanOrEqual(0.5);
  }
}
