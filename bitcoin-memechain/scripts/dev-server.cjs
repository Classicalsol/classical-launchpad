const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const web = path.join(root, 'web');
const envFile = process.env.ENV_FILE || path.join(root, '.env');
if (fs.existsSync(envFile)) process.loadEnvFile(envFile);
const port = Number(process.env.PORT || 4173);
const host = process.env.HOST || '127.0.0.1';
const types = {'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.woff2':'font/woff2','.ico':'image/x-icon'};
const csp = "default-src 'self'; script-src 'self' https://challenges.cloudflare.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self' https://challenges.cloudflare.com; frame-src https://challenges.cloudflare.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";

function json(res, status, value) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(value));
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Content-Security-Policy', csp);
  res.setHeader('Cache-Control', 'no-store');
  let pathname;
  try { pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname); }
  catch { return json(res, 400, {error:'Invalid URL.'}); }
  if (pathname.startsWith('/api/')) {
    const match = pathname.match(/^\/api\/([a-z-]+)$/);
    if (!match) return json(res,404,{error:'Not found.'});
    const filename = path.join(root,'api',match[1]+'.js');
    if (!fs.existsSync(filename)) return json(res,404,{error:'Not found.'});
    const pieces = [];
    let size = 0;
    try {
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 8192) return json(res,413,{error:'Request too large.'});
        pieces.push(chunk);
      }
      const input = Buffer.concat(pieces).toString('utf8');
      if (input) {
        try { req.body = JSON.parse(input); }
        catch { return json(res,400,{error:'Invalid JSON.'}); }
      }
      req.query = Object.fromEntries(new URL(req.url,'http://localhost').searchParams);
      res.status = code => {res.statusCode = code;return res;};
      res.json = data => json(res,res.statusCode || 200,data);
      const handler = require(filename);
      await (handler.default || handler)(req,res);
    } catch {
      if (!res.headersSent) json(res,500,{error:'The request could not be completed.'});
      else res.end();
    }
    return;
  }
  if (!['GET','HEAD'].includes(req.method)) return json(res,405,{error:'Method not allowed.'});
  const filename = path.resolve(web,'.'+(pathname === '/' ? '/index.html' : pathname));
  if (!filename.startsWith(web+path.sep)) return json(res,404,{error:'Not found.'});
  let stat;
  try { stat=fs.statSync(filename); } catch { return json(res,404,{error:'Not found.'}); }
  if (!stat.isFile()) return json(res,404,{error:'Not found.'});
  res.setHeader('Content-Type',types[path.extname(filename)] || 'application/octet-stream');
  res.setHeader('Content-Length',stat.size);
  if(req.method === 'HEAD') return res.end();
  fs.createReadStream(filename).pipe(res);
});
server.listen(port,host,()=>console.log(`Bitcoin MemeChain development site: http://${host}:${port}`));
for (const signal of ['SIGINT','SIGTERM']) process.on(signal,()=>server.close(()=>process.exit(0)));
