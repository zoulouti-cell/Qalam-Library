/* مستودع GitHub وهمي (واجهة contents فقط) لاختبار النسخ الاحتياطي دون أي اتصال بـ GitHub. */
import http from 'node:http';
import { randomBytes } from 'node:crypto';

export async function startFakeGithub({ repo }) {
  const files = new Map(), requests = [], state = { failWith: 0 };
  const server = http.createServer(async (req, res) => {
    const chunks = []; for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : null, url = new URL(req.url, 'http://x');
    requests.push({ method: req.method, path: url.pathname, auth: req.headers.authorization, body });
    const reply = (status, json) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(json)); };
    if (state.failWith) return reply(state.failWith, { message: 'boom' });
    const file = url.pathname.replace(`/repos/${repo}/contents/`, '');
    if (req.method === 'GET') return files.has(file) ? reply(200, { sha: files.get(file).sha }) : reply(404, { message: 'Not Found' });
    if (req.method === 'PUT') {
      const previous = files.get(file);
      if (previous && body.sha !== previous.sha) return reply(409, { message: 'sha mismatch' });
      const sha = randomBytes(8).toString('hex');
      files.set(file, { sha, content: Buffer.from(body.content, 'base64') });
      return reply(200, { content: { sha } });
    }
    reply(405, {});
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  return { base: `http://127.0.0.1:${server.address().port}`, files, requests, state, stop: () => new Promise(resolve => server.close(resolve)) };
}
