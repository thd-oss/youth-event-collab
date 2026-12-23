const DRIVE_FOLDER_ID_PATTERN = /^[a-zA-Z0-9_-]{15,128}$/;
const MAX_CODE_LENGTH = 64;

function sanitizeFolderParam(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return DRIVE_FOLDER_ID_PATTERN.test(trimmed) ? trimmed : null;
}

function sanitizeCodeParam(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > MAX_CODE_LENGTH) return null;
  // 제어 문자 제거
  if (/[\r\n\t\0]/.test(trimmed)) return null;
  return trimmed;
}

/**
 * 공유 링크 파라미터(?folder=...&code=...)를 유지하는 동적 PWA 매니페스트 엔드포인트.
 * - iOS Safari는 브라우저와 홈 화면 웹앱(Standalone)의 localStorage가 격리되어 있어
 *   start_url에 공유 파라미터를 실어 주어야 홈 화면 추가 후 실행 시에도 워크스페이스가 바로 연결된다.
 */
export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  const folder = sanitizeFolderParam(url.searchParams.get('folder'));
  const code = sanitizeCodeParam(url.searchParams.get('code'));

  const startParams = new URLSearchParams();
  if (folder) startParams.set('folder', folder);
  if (code) startParams.set('code', code);
  startParams.set('icon_v', '2027');

  const startQuery = startParams.toString();
  const startUrl = `/?${startQuery}`;

  const manifest = {
    id: '/',
    name: '빵빵한 청년부',
    short_name: '빵빵한 청년부',
    description:
      '청년부 행사별 TF와 맞춤형 임원단의 일정 공유 · 핸드오프 · 역할별 알림 협업 툴',
    start_url: startUrl,
    scope: '/',
    display: 'standalone',
    background_color: '#FBF7F4',
    theme_color: '#FFFFFF',
    lang: 'ko',
    icons: [
      {
        src: '/icon-192.png?v=2027',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-192.png?v=2027',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/icon-512.png?v=2027',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/icon-512.png?v=2027',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
      {
        src: '/icon.svg?v=2027',
        sizes: 'any',
        type: 'image/svg+xml',
        purpose: 'any',
      },
    ],
  };

  return new Response(JSON.stringify(manifest), {
    status: 200,
    headers: {
      'Content-Type': 'application/manifest+json; charset=utf-8',
      'Cache-Control': 'no-cache, no-store, must-revalidate',
    },
  });
}
