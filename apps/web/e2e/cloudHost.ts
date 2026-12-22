import type { Page, Route } from '@playwright/test';
import { FakeCloud } from '../src/__tests__/fixtures/fakeCloud';

export const CLOUD_USER = { id: '5b0c4f0e-0000-4000-8000-000000000001', email: 'sora@example.com' };
export const CLOUD_PASSWORD = 'starlight 1';

const HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
};

/** Answers the page's calls to Supabase from `cloud`, so that no test reaches the network. Install before `openApp`. */
export async function installCloud(page: Page, cloud: FakeCloud): Promise<void> {
  const part = (value: object): string => Buffer.from(JSON.stringify(value)).toString('base64url');
  const session = {
    access_token: `${part({ alg: 'none', typ: 'JWT' })}.${part({ sub: CLOUD_USER.id, exp: 4_102_444_800 })}.sig`,
    refresh_token: 'refresh',
    token_type: 'bearer',
    expires_in: 86_400,
    user: { ...CLOUD_USER, aud: 'authenticated', app_metadata: {}, user_metadata: {}, identities: [], created_at: '2026-12-01T00:00:00Z' },
  };
  const answer = (route: Route, json: unknown, status = 200): Promise<void> => route.fulfill({ status, json, headers: HEADERS });

  // Changes made elsewhere are not announced; a test asks for them with "Sync now".
  await page.routeWebSocket(/supabase\.co\/realtime/, () => undefined);
  await page.route(/supabase\.co\//, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === 'OPTIONS') {
      return route.fulfill({ status: 204, headers: HEADERS });
    }
    if (cloud.offline) {
      return route.abort('internetdisconnected');
    }
    switch (url.pathname) {
      case '/auth/v1/token': {
        const { email, password } = request.postDataJSON() as { email: string; password: string };
        return email === CLOUD_USER.email && password === CLOUD_PASSWORD
          ? answer(route, session)
          : answer(route, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' }, 400);
      }
      case '/auth/v1/signup':
        return answer(route, { ...session.user, id: 'new', email: 'new@example.com', identities: [{ id: '1' }] });
      case '/auth/v1/logout':
        return route.fulfill({ status: 204, headers: HEADERS });
      case '/rest/v1/sync_records':
        return answer(route, await cloud.pull(Number(url.searchParams.get('revision')?.slice(3))));
      case '/rest/v1/rpc/sync_push':
        return answer(route, await cloud.push((request.postDataJSON() as { p_changes: never }).p_changes));
      case '/rest/v1/rpc/delete_my_account':
        cloud.records.clear();
        return route.fulfill({ status: 204, headers: HEADERS });
      default:
        return answer(route, { message: `no answer for ${url.pathname}` }, 404);
    }
  });
}
