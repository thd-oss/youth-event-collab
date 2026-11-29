// Supabase Edge Function: sheets-sync
// Bidirectional 8-tab Master Google Spreadsheet sync inside `{root}/{termName}/`
// using the ministry Google account's `drive.file` scope (no Google paid audit needed).

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const DRIVE_API_BASE = 'https://www.googleapis.com/drive/v3';
const SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const SHEET_MIME = 'application/vnd.google-apps.spreadsheet';

function jsonResponse(payload: unknown, status = 200): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

async function getGoogleAccessToken(): Promise<string> {
  const clientId = Deno.env.get('GOOGLE_OAUTH_CLIENT_ID');
  const clientSecret = Deno.env.get('GOOGLE_OAUTH_CLIENT_SECRET');
  const refreshToken = Deno.env.get('GOOGLE_DRIVE_REFRESH_TOKEN');
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error(
      'Google Drive/Sheets 연동 시크릿(GOOGLE_OAUTH_CLIENT_ID / CLIENT_SECRET / GOOGLE_DRIVE_REFRESH_TOKEN)이 설정되지 않았습니다.'
    );
  }
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const data = await resp.json();
  if (!resp.ok || !data.access_token) {
    throw new Error(`Google 토큰 갱신 실패: ${data.error_description || resp.status}`);
  }
  return data.access_token as string;
}

function escapeDriveQuery(val: string): string {
  return val.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

async function findOrCreateFolder(
  accessToken: string,
  folderName: string,
  parentId?: string
): Promise<{ id: string; webViewLink: string }> {
  const safeName = folderName.trim() || '기타';
  const parentClause = parentId
    ? ` and '${escapeDriveQuery(parentId)}' in parents`
    : ` and 'root' in parents`;
  const q = `mimeType='${FOLDER_MIME}' and name='${escapeDriveQuery(
    safeName
  )}' and trashed=false${parentClause}`;

  const searchResp = await fetch(
    `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,webViewLink)&pageSize=1`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const searchJson = await searchResp.json().catch(() => ({}));
  if (searchResp.ok && Array.isArray(searchJson.files) && searchJson.files.length > 0) {
    return {
      id: searchJson.files[0].id,
      webViewLink:
        searchJson.files[0].webViewLink ||
        `https://drive.google.com/drive/folders/${searchJson.files[0].id}`,
    };
  }

  const createResp = await fetch(`${DRIVE_API_BASE}/files?fields=id,webViewLink`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      name: safeName,
      mimeType: FOLDER_MIME,
      ...(parentId ? { parents: [parentId] } : {}),
    }),
  });
  const created = await createResp.json();
  if (!createResp.ok || !created.id) {
    throw new Error(`폴더 생성 실패(${safeName}): ${created.error?.message || createResp.status}`);
  }
  return {
    id: created.id,
    webViewLink:
      created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`,
  };
}

async function ensureMasterSpreadsheet(params: {
  accessToken: string;
  rootFolderName: string;
  termName: string;
  existingSheetId?: string;
  sheetNames: string[];
}): Promise<{ spreadsheetId: string; spreadsheetUrl: string }> {
  const { accessToken, rootFolderName, termName, existingSheetId, sheetNames } = params;

  if (existingSheetId) {
    const checkResp = await fetch(
      `${SHEETS_API_BASE}/${encodeURIComponent(
        existingSheetId
      )}?fields=spreadsheetId,spreadsheetUrl,sheets.properties.title`,
      { headers: { Authorization: `Bearer ${accessToken}` } }
    );
    if (checkResp.ok) {
      const meta = await checkResp.json();
      const existingTitles = new Set(
        (meta.sheets || []).map((s: any) => s?.properties?.title)
      );
      const missingTitles = sheetNames.filter((name) => !existingTitles.has(name));
      if (missingTitles.length > 0) {
        await fetch(
          `${SHEETS_API_BASE}/${encodeURIComponent(existingSheetId)}:batchUpdate`,
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${accessToken}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              requests: missingTitles.map((title) => ({
                addSheet: { properties: { title } },
              })),
            }),
          }
        );
      }
      return {
        spreadsheetId: meta.spreadsheetId,
        spreadsheetUrl:
          meta.spreadsheetUrl ||
          `https://docs.google.com/spreadsheets/d/${meta.spreadsheetId}/edit`,
      };
    }
  }

  const configuredRootId = Deno.env.get('GOOGLE_DRIVE_ROOT_FOLDER_ID')?.trim();
  const rootFolder = configuredRootId
    ? { id: configuredRootId, webViewLink: `https://drive.google.com/drive/folders/${configuredRootId}` }
    : await findOrCreateFolder(accessToken, rootFolderName || '등주교회 청년부 행사 허브');
  const termFolder = await findOrCreateFolder(accessToken, termName || '2026 회기', rootFolder.id);

  // 회기 폴더 내 3단 하위 폴더도 함께 보장
  await findOrCreateFolder(accessToken, '01_월례회_자료', termFolder.id);
  await findOrCreateFolder(accessToken, '02_공통_연간자료', termFolder.id);
  await findOrCreateFolder(accessToken, '03_행사별_TF', termFolder.id);

  const fileName = `${termName.replace(/\s+/g, '_')}_청년부_허브_통합데이터`;
  const q = `mimeType='${SHEET_MIME}' and name='${escapeDriveQuery(
    fileName
  )}' and '${escapeDriveQuery(termFolder.id)}' in parents and trashed=false`;
  const findResp = await fetch(
    `${DRIVE_API_BASE}/files?q=${encodeURIComponent(q)}&fields=files(id,webViewLink)&pageSize=1`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  const findJson = await findResp.json().catch(() => ({}));
  if (findResp.ok && Array.isArray(findJson.files) && findJson.files.length > 0) {
    return ensureMasterSpreadsheet({
      accessToken,
      rootFolderName,
      termName,
      existingSheetId: findJson.files[0].id,
      sheetNames,
    });
  }

  // 새 8탭 Google Spreadsheet 생성 후 회기 폴더로 이동
  const createResp = await fetch(SHEETS_API_BASE, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      properties: { title: fileName, locale: 'ko_KR', timeZone: 'Asia/Seoul' },
      sheets: sheetNames.map((title, idx) => ({
        properties: { title, index: idx, gridProperties: { frozenRowCount: 1 } },
      })),
    }),
  });
  const created = await createResp.json();
  if (!createResp.ok || !created.spreadsheetId) {
    throw new Error(
      `마스터 스프레드시트 생성 실패: ${created.error?.message || createResp.status}`
    );
  }

  // 회기 폴더에 배치
  await fetch(
    `${DRIVE_API_BASE}/files/${encodeURIComponent(
      created.spreadsheetId
    )}?addParents=${encodeURIComponent(termFolder.id)}&fields=id`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );

  return {
    spreadsheetId: created.spreadsheetId,
    spreadsheetUrl:
      created.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${created.spreadsheetId}/edit`,
  };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) {
      return jsonResponse({ ok: false, error: '인증 토큰이 필요합니다.' }, 401);
    }

    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const supabaseAnon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceRole = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;

    const userClient = createClient(supabaseUrl, supabaseAnon, {
      global: { headers: { Authorization: authHeader } },
    });
    const { data: authData, error: authErr } = await userClient.auth.getUser();
    if (authErr || !authData.user) {
      return jsonResponse({ ok: false, error: '유효한 로그인 세션이 아닙니다.' }, 401);
    }

    const adminClient = createClient(supabaseUrl, serviceRole);
    const { data: member } = await adminClient
      .from('members')
      .select('id, workspace_id')
      .eq('auth_user_id', authData.user.id)
      .maybeSingle();

    if (!member) {
      return jsonResponse({ ok: false, error: '워크스페이스 멤버만 접근할 수 있습니다.' }, 403);
    }

    const body = await req.json();
    const accessToken = await getGoogleAccessToken();
    const sheetNames: string[] = Array.isArray(body.sheetNames) ? body.sheetNames : [];

    // Action 1: 앱 데이터 → Google Sheets 8개 탭 일괄 반영 (Push)
    if (body.action === 'push_snapshot') {
      const tables: Record<string, string[][]> = body.tables || {};
      const names = sheetNames.length > 0 ? sheetNames : Object.keys(tables);
      const { spreadsheetId, spreadsheetUrl } = await ensureMasterSpreadsheet({
        accessToken,
        rootFolderName: body.rootFolderName,
        termName: body.termName,
        existingSheetId: body.masterSheetId,
        sheetNames: names,
      });

      // 기존 영역 클리어 후 batchUpdate로 8탭 일괄 기록
      await fetch(
        `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchClear`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ranges: names.map((name) => `'${name}'!A:Z`),
          }),
        }
      );

      const dataRanges = names.map((name) => ({
        range: `'${name}'!A1`,
        majorDimension: 'ROWS',
        values: tables[name] || [[]],
      }));

      const writeResp = await fetch(
        `${SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            valueInputOption: 'USER_ENTERED',
            data: dataRanges,
          }),
        }
      );

      if (!writeResp.ok) {
        const err = await writeResp.json().catch(() => ({}));
        throw new Error(`시트 기록 실패: ${err.error?.message || writeResp.status}`);
      }

      return jsonResponse({
        ok: true,
        spreadsheetId,
        spreadsheetUrl,
        syncedAt: new Date().toISOString(),
        tabCount: names.length,
      });
    }

    // Action 2: Google Sheets 8개 탭 → 앱으로 최신 변경사항 가져오기 (Pull)
    if (body.action === 'pull_snapshot') {
      const { spreadsheetId, spreadsheetUrl } = await ensureMasterSpreadsheet({
        accessToken,
        rootFolderName: body.rootFolderName,
        termName: body.termName,
        existingSheetId: body.masterSheetId,
        sheetNames,
      });

      const rangesQuery = sheetNames
        .map((n) => `ranges=${encodeURIComponent(`'${n}'!A:Z`)}`)
        .join('&');
      const readResp = await fetch(
        `${SHEETS_API_BASE}/${encodeURIComponent(
          spreadsheetId
        )}/values:batchGet?${rangesQuery}`,
        {
          headers: { Authorization: `Bearer ${accessToken}` },
        }
      );
      const readJson = await readResp.json().catch(() => ({}));
      if (!readResp.ok) {
        throw new Error(`시트 읽기 실패: ${readJson.error?.message || readResp.status}`);
      }

      const tables: Record<string, string[][]> = {};
      (readJson.valueRanges || []).forEach((vr: any, idx: number) => {
        const tabName = sheetNames[idx];
        if (tabName) {
          tables[tabName] = Array.isArray(vr.values) ? vr.values : [];
        }
      });

      return jsonResponse({
        ok: true,
        spreadsheetId,
        spreadsheetUrl,
        syncedAt: new Date().toISOString(),
        tables,
      });
    }

    return jsonResponse({ ok: false, error: '지원하지 않는 action입니다.' }, 400);
  } catch (err: any) {
    return jsonResponse({ ok: false, error: err?.message || 'Internal error' }, 500);
  }
});
