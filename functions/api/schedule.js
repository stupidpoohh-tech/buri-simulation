// 팀 일정(/todo) 공유 저장소.
// 내용은 브라우저에서 팀 키로 암호화된 상태로만 오가며, 서버는 암호문과 버전만 보관합니다.
// 동시 편집은 버전 번호로 충돌을 감지하고(409), 병합은 브라우저가 합니다.

const TOKEN_HASH = '90c2312edc25da41cf49b0c7a7545038c4aa23d76236fb52451ff7fbee528dab';
const DOC = 'todo';
const MAX = 900_000;
const KEEP = 300;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });

async function sha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

let ready = false;
async function setup(db) {
  if (ready) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS doc(id TEXT PRIMARY KEY, v INTEGER NOT NULL, data TEXT, at INTEGER NOT NULL)'),
    db.prepare('CREATE TABLE IF NOT EXISTS hist(v INTEGER PRIMARY KEY, data TEXT NOT NULL, at INTEGER NOT NULL)'),
  ]);
  ready = true;
}

const current = (db) => db.prepare('SELECT v, data, at FROM doc WHERE id = ?').bind(DOC).first();

export async function onRequest({ request, env }) {
  const token = request.headers.get('x-team-token') || '';
  if (!token || (await sha256(token)) !== TOKEN_HASH) return json({ error: 'unauthorized' }, 401);
  if (!env.DB) return json({ error: 'storage-unavailable' }, 503);
  await setup(env.DB);

  if (request.method === 'GET') {
    const since = Number(new URL(request.url).searchParams.get('since'));
    const row = await current(env.DB);
    if (!row) return json({ v: 0, data: null });
    if (Number.isFinite(since) && since >= row.v) return json({ v: row.v, at: row.at });
    return json(row);
  }

  if (request.method === 'PUT') {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'bad-json' }, 400); }
    const base = Number(body?.base), data = body?.data;
    if (!Number.isInteger(base) || base < 0 || typeof data !== 'string' || !data || data.length > MAX)
      return json({ error: 'bad-request' }, 400);
    const at = Date.now(), v = base + 1;
    const res = base === 0
      ? await env.DB.prepare('INSERT INTO doc(id, v, data, at) VALUES(?, 1, ?, ?) ON CONFLICT(id) DO NOTHING').bind(DOC, data, at).run()
      : await env.DB.prepare('UPDATE doc SET v = v + 1, data = ?, at = ? WHERE id = ? AND v = ?').bind(data, at, DOC, base).run();
    if (!res.meta.changes) {
      const row = await current(env.DB);
      return json({ conflict: true, ...(row || { v: 0, data: null }) }, 409);
    }
    await env.DB.batch([
      env.DB.prepare('INSERT OR REPLACE INTO hist(v, data, at) VALUES(?, ?, ?)').bind(v, data, at),
      env.DB.prepare('DELETE FROM hist WHERE v <= ?').bind(v - KEEP),
    ]);
    return json({ v, at });
  }

  return json({ error: 'method-not-allowed' }, 405);
}
