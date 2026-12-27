/** 장치 이름으로 스피커 소리가 마이크에 들어갈지를 어림합니다. 알 수 없으면 그럴 수 있다고 봅니다. */
const HEADPHONES = /head(phone|set)|earphone|earbud|airpods|\bbuds\b|헤드(폰|셋)|이어(폰|버드)/i;

export function speakersLikely(
  devices: ReadonlyArray<{ kind: string; deviceId: string; label: string }>,
  inputLabel: string,
  outputDeviceId: string,
): boolean {
  if (HEADPHONES.test(inputLabel)) return false;
  const wanted = outputDeviceId || 'default';
  const output = devices.find(device => device.kind === 'audiooutput' && device.deviceId === wanted)
    ?? devices.find(device => device.kind === 'audiooutput');
  return !HEADPHONES.test(output?.label ?? '');
}
