export default function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method === 'HEAD') {
    res.status(200).end();
    return;
  }
  res.status(200).json({
    ok: true,
    runtime: 'vercel',
    xApiConfigured: Boolean(process.env.X_BEARER_TOKEN)
  });
}
