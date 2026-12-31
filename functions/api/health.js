/**
 * Cloudflare Pages Function: GET / HEAD /api/health
 */
export async function onRequest(context) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store'
  };

  if (context.request.method === 'HEAD') {
    return new Response(null, { status: 200, headers });
  }

  return new Response(
    JSON.stringify({
      ok: true,
      runtime: 'cloudflare-pages',
      buildId: context.env?.CF_PAGES_COMMIT_SHA || 'cf-pages',
      xApiConfigured: Boolean(context.env?.X_BEARER_TOKEN)
    }),
    { status: 200, headers }
  );
}
