/**
 * 미리보기 링크: 앱 주소의 `?preview=<id>`. 메인 사이트의 관리 화면이 엽니다.
 * 주소에서는 바로 지우므로 새로고침하면 미리보기가 끝납니다.
 */
const PARAM = 'preview';

// 미리보기 코드는 파라미터가 있을 때만 받아온다.
const load = (id: string) => {
  void import('../core/preview/previews').then(({ openPreview }) => openPreview(id));
};

/** 시작할 때 한 번 읽습니다. */
export function capturePreviewLink(open: (id: string) => void = load): void {
  const url = new URL(window.location.href);
  const id = url.searchParams.get(PARAM);
  if (id === null) return;
  url.searchParams.delete(PARAM);
  window.history.replaceState(window.history.state, '', url);
  if (id) open(id);
}
