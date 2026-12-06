/**
 * Google Calendar OAuth flow (admin-only, one-off setup).
 *
 *   GET /auth/google           -> requires `Authorization: Bearer <GOOGLE_AUTH_SETUP_TOKEN>`,
 *                                 redirects to Google's consent screen
 *   GET /auth/google/callback  -> validates `state`, exchanges the code and stores tokens in KV
 */

import {
  errorMessage,
  getCorsHeaders,
  getSafeRedirectUrl,
  htmlResponse,
  initGoogleCalendar,
  jsonResponse,
  secretsMatch,
  validateGoogleEnv,
} from './utils.js';

const STATE_TTL_SECONDS = 600;
const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.readonly';

function getBearerToken(request) {
  const authorization = request.headers.get('Authorization') || '';
  return authorization.startsWith('Bearer ') ? authorization.slice(7) : '';
}

/** Handle /auth/google - redirect the administrator to Google's consent screen. */
export async function handleGoogleAuth(request, env) {
  try {
    const setupToken = env.GOOGLE_AUTH_SETUP_TOKEN;
    if (!secretsMatch(getBearerToken(request), setupToken)) {
      // 503 when setup is closed (no token configured), 403 when the token is wrong.
      return jsonResponse({ error: 'OAuth setup is not authorized' }, setupToken ? 403 : 503, request);
    }

    if (validateGoogleEnv(env)) {
      return jsonResponse({ error: 'OAuth configuration is incomplete' }, 503, request);
    }

    const redirectUrl = getSafeRedirectUrl(env.GOOGLE_REDIRECT_URL || '');
    if (!redirectUrl) {
      return jsonResponse({ error: 'OAuth redirect URL is not configured' }, 500, request);
    }

    if (!env.TOKENS) {
      return jsonResponse({ error: 'OAuth storage is not configured' }, 500, request);
    }

    const state = crypto.randomUUID();
    await env.TOKENS.put(`oauth_state:${state}`, 'valid', { expirationTtl: STATE_TTL_SECONDS });

    const { oauth2Client } = await initGoogleCalendar(env);
    const authUrl = oauth2Client.generateAuthUrl({
      access_type: 'offline',
      scope: [CALENDAR_SCOPE],
      prompt: 'consent',
      redirect_uri: redirectUrl,
      state,
    });

    return new Response(null, {
      status: 302,
      headers: { Location: authUrl, ...getCorsHeaders(request) },
    });
  } catch (error) {
    console.error('Auth URL generation failed:', errorMessage(error));
    return jsonResponse({ error: 'OAuth configuration error' }, 500, request);
  }
}

/** Handle /auth/google/callback - exchange the code for tokens and store them in KV. */
export async function handleGoogleCallback(request, env) {
  const fail = (status) => htmlResponse(renderAuthPage(false), status, request, { 'Cache-Control': 'no-store' });

  try {
    const url = new URL(request.url);
    const code = url.searchParams.get('code');
    const oauthError = url.searchParams.get('error');
    const state = url.searchParams.get('state');

    if (oauthError) {
      console.error('OAuth error returned by Google:', oauthError.slice(0, 100));
      return fail(400);
    }
    if (!code) return fail(400);

    if (!env.TOKENS) {
      console.error('TOKENS KV namespace not configured');
      return fail(500);
    }

    // State is single-use: it must exist and is deleted before the code exchange.
    const stateKey = state ? `oauth_state:${state}` : null;
    if (!stateKey || !(await env.TOKENS.get(stateKey))) return fail(400);
    await env.TOKENS.delete(stateKey);

    const { oauth2Client } = await initGoogleCalendar(env);
    const { tokens } = await oauth2Client.getToken(code);
    if (!tokens?.access_token || !tokens?.refresh_token) {
      console.error('Google did not return both an access and a refresh token');
      return fail(502);
    }

    const writes = [
      env.TOKENS.put('access_token', tokens.access_token),
      env.TOKENS.put('refresh_token', tokens.refresh_token),
      env.TOKENS.put('tokens_set_at', new Date().toISOString()),
    ];
    if (tokens.expiry_date) writes.push(env.TOKENS.put('expiry_date', String(tokens.expiry_date)));
    await Promise.all(writes);

    return htmlResponse(renderAuthPage(true), 200, request, { 'Cache-Control': 'no-store' });
  } catch (error) {
    console.error('Token exchange failed:', errorMessage(error));
    return fail(500);
  }
}

/** Minimal result page. Contains no request-derived content, so nothing to escape. */
function renderAuthPage(success) {
  const title = success ? 'Autorizzazione completata' : 'Errore di autorizzazione';
  const message = success
    ? 'Il calendario Google è collegato. I token sono stati salvati in Cloudflare KV.'
    : 'Non è stato possibile completare l\'autorizzazione. Riprova.';
  const link = success
    ? '<a href="/availability.html">Vai al calendario</a>'
    : '<a href="/auth">Riprova</a>';

  return `<!DOCTYPE html>
<html lang="it">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta name="robots" content="noindex, nofollow">
  <title>${title}</title>
  <style>
    body { font-family: system-ui, sans-serif; margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f4f4f4; }
    main { background: #fff; padding: 40px; border-radius: 10px; max-width: 560px; width: 90%; text-align: center; box-shadow: 0 10px 40px rgba(0,0,0,.1); }
    h1 { color: ${success ? '#2e7d32' : '#c62828'}; margin-top: 0; }
    a { display: inline-block; margin-top: 20px; padding: 12px 30px; background: #003f4a; color: #fff; text-decoration: none; border-radius: 4px; }
  </style>
</head>
<body>
  <main>
    <h1>${title}</h1>
    <p>${message}</p>
    ${link}
  </main>
</body>
</html>`;
}
