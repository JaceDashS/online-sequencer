import assert from 'node:assert/strict';

import {
  chainTailSeconds, MAX_WARMUP_SECONDS, planBlocks, RENDER_QUANTUM,
} from '../../src/domain/audio/exportPlan';
import {
  ditherNoise, encodePcm16Dithered, encodePcm24, readWavFormat, readWavFrames, wavHeader,
} from '../../src/domain/audio/wav';
import type { Effect } from '../../src/types/project';

let passed = 0;
let failed = 0;
async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
  try {
    await fn();
    passed++;
    console.log(`PASS ${name}`);
  } catch (error) {
    failed++;
    console.error(`FAIL ${name}`);
    console.error(error);
  }
}

const effect = (type: Effect['type'], params: Effect['params'], enabled = true): Effect =>
  ({ id: type, type, enabled, params });

async function main(): Promise<void> {
  await test('16 and 24 bit headers describe the data that follows', async () => {
    for (const bits of [16, 24] as const) {
      const samples = [new Float32Array([0.5, -0.5, 0.25]), new Float32Array([-1, 1, 0])];
      const data = bits === 16 ? encodePcm16Dithered(samples, 0, 3, () => 0.5) : encodePcm24(samples, 0, 3);
      assert.equal(data.length, 3 * 2 * bits / 8);
      const header = wavHeader(3, 44100, 2, bits);
      const view = new DataView(header.buffer);
      assert.equal(view.getUint32(4, true), 36 + data.length);
      assert.equal(view.getUint32(28, true), 44100 * 2 * bits / 8);
      assert.equal(view.getUint16(32, true), 2 * bits / 8);
      assert.equal(view.getUint16(34, true), bits);
      assert.equal(view.getUint32(40, true), data.length);
      const file = new Blob([header, data]);
      const format = (await readWavFormat(file))!;
      assert.deepEqual([format.encoding, format.frames, format.channels], [`pcm${bits}`, 3, 2]);
      const [left, right] = await readWavFrames(file, format, 0, 3);
      assert.ok(Math.abs(left[0] - 0.5) < 1e-4 && Math.abs(left[1] + 0.5) < 1e-4);
      // +1.0은 가장 큰 양수에서 잘립니다.
      assert.ok(right[0] === -1 && right[1] > 0.9999 && right[1] < 1);
    }
  });

  await test('16 bit dither keeps a level below one step and is repeatable', () => {
    const frames = 100_000;
    const level = 0.3 / 32768;
    const input = [new Float32Array(frames).fill(level)];
    const encode = () => new Int16Array(encodePcm16Dithered(input, 0, frames, ditherNoise()).buffer);
    const out = encode();
    const mean = out.reduce((sum, value) => sum + value, 0) / frames;
    assert.ok(Math.abs(mean - 0.3) < 0.02, `mean ${mean}`);
    assert.ok(out.every(value => value >= -1 && value <= 1));
    assert.deepEqual(encode(), out);
  });

  await test('effect tails follow delay time and feedback', () => {
    assert.equal(chainTailSeconds([], 120, 4), 0);
    assert.equal(chainTailSeconds([effect('delay', { delayDivision: 1, feedback: 50, mix: 50 }, false)], 120, 4), 0);
    assert.equal(chainTailSeconds([effect('delay', { delayDivision: 1, feedback: 0, mix: 50 })], 120, 4), 0.5);
    assert.equal(chainTailSeconds([effect('delay', { delayDivision: 1, feedback: 50, mix: 50 })], 120, 4), 0.5 * 21);
    assert.equal(chainTailSeconds([effect('delay', { delayDivision: 1, feedback: 100, mix: 50 })], 120, 4), Infinity);
    const reverb = chainTailSeconds([effect('reverb', { roomSize: 100 })], 120, 4);
    assert.ok(reverb > 0.2 && reverb < 0.3, `${reverb}`);
  });

  await test('blocks start early enough for effects and for notes that are still sounding', () => {
    const rate = 1000;
    const blocks = planBlocks(100_000, rate, [{ start: 5, end: 45 }, { start: 50, end: 51 }], 2, 20);
    assert.deepEqual(blocks.map(block => [block.from, block.to]),
      [[0, 20000], [20000, 40000], [40000, 60000], [60000, 80000], [80000, 100000]]);
    const aligned = (frame: number) => frame - frame % RENDER_QUANTUM;
    assert.deepEqual(blocks.map(block => block.origin),
      [0, aligned(5000), aligned(5000), aligned(58000), aligned(78000)]);
    assert.ok(blocks.every(block => block.origin % RENDER_QUANTUM === 0));
  });

  await test('a tail that never fades out is rendered in one piece', () => {
    assert.deepEqual(planBlocks(96000, 48000, [], Infinity), [{ from: 0, to: 96000, origin: 0 }]);
    assert.equal(planBlocks(48000 * 100, 48000, [], MAX_WARMUP_SECONDS + 1).length, 1);
  });

  console.log(`\nWAV export tests: ${passed} passed, ${failed} failed`);
  if (failed > 0) process.exit(1);
}

void main();
