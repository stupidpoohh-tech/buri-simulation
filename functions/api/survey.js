// 가족 사진 투표(/survey) 저장소.
// 투표는 이름당 한 건(다시 제출하면 덮어씀), 코멘트는 여러 건 남길 수 있습니다.
// Cloudflare Pages Functions + D1 `DB` 바인딩(/todo와 같은 DB, 별도 테이블).

const SURVEY = 'kakao-9';
const PHOTOS = 9;
const MAX_ROWS = 2000;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' },
  });

const clean = (v, max) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');

let ready = false;
async function setup(db) {
  if (ready) return;
  await db.batch([
    db.prepare('CREATE TABLE IF NOT EXISTS survey_votes(survey TEXT NOT NULL, name TEXT NOT NULL, picks TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY(survey, name))'),
    db.prepare('CREATE TABLE IF NOT EXISTS survey_comments(id INTEGER PRIMARY KEY AUTOINCREMENT, survey TEXT NOT NULL, name TEXT NOT NULL, photo INTEGER NOT NULL, text TEXT NOT NULL, cid TEXT NOT NULL, at INTEGER NOT NULL)'),
  ]);
  ready = true;
}

async function snapshot(db) {
  const [votes, comments] = await db.batch([
    db.prepare('SELECT name, picks, at FROM survey_votes WHERE survey = ? ORDER BY at').bind(SURVEY),
    db.prepare('SELECT id, name, photo, text, cid, at FROM survey_comments WHERE survey = ? ORDER BY at').bind(SURVEY),
  ]);
  return {
    photos: PHOTOS,
    votes: votes.results.map((r) => ({ name: r.name, picks: JSON.parse(r.picks), at: r.at })),
    comments: comments.results,
  };
}

async function count(db, table) {
  const row = await db.prepare(`SELECT COUNT(*) AS n FROM ${table} WHERE survey = ?`).bind(SURVEY).first();
  return row?.n || 0;
}

export async function onRequest({ request, env }) {
  if (!env.DB) return json({ error: 'storage-unavailable' }, 503);
  const db = env.DB;
  await setup(db);

  if (request.method === 'GET') return json(await snapshot(db));

  if (request.method === 'POST') {
    let body;
    try { body = await request.json(); } catch { return json({ error: 'bad-json' }, 400); }
    const name = clean(body?.name, 20);
    if (!name) return json({ error: 'name-required' }, 400);
    const at = Date.now();

    if (body.type === 'vote') {
      const picks = Array.isArray(body.picks) ? [...new Set(body.picks.map(Number))].filter((n) => Number.isInteger(n) && n >= 1 && n <= PHOTOS).sort((a, b) => a - b) : [];
      if (!picks.length) return json({ error: 'picks-required' }, 400);
      if ((await count(db, 'survey_votes')) >= MAX_ROWS) return json({ error: 'full' }, 507);
      await db.prepare('INSERT INTO survey_votes(survey, name, picks, at) VALUES(?, ?, ?, ?) ON CONFLICT(survey, name) DO UPDATE SET picks = excluded.picks, at = excluded.at')
        .bind(SURVEY, name, JSON.stringify(picks), at).run();
      return json(await snapshot(db));
    }

    if (body.type === 'comment') {
      const text = typeof body.text === 'string' ? body.text.trim().slice(0, 500) : '';
      const photo = Number(body.photo);
      const cid = clean(body.cid, 64);
      if (!text) return json({ error: 'text-required' }, 400);
      if (!Number.isInteger(photo) || photo < 0 || photo > PHOTOS) return json({ error: 'bad-photo' }, 400);
      if (!cid) return json({ error: 'cid-required' }, 400);
      if ((await count(db, 'survey_comments')) >= MAX_ROWS) return json({ error: 'full' }, 507);
      await db.prepare('INSERT INTO survey_comments(survey, name, photo, text, cid, at) VALUES(?, ?, ?, ?, ?, ?)')
        .bind(SURVEY, name, photo, text, cid, at).run();
      return json(await snapshot(db));
    }

    return json({ error: 'bad-type' }, 400);
  }

  if (request.method === 'DELETE') {
    const url = new URL(request.url);
    const id = Number(url.searchParams.get('id'));
    const cid = clean(url.searchParams.get('cid'), 64);
    if (!Number.isInteger(id) || !cid) return json({ error: 'bad-request' }, 400);
    await db.prepare('DELETE FROM survey_comments WHERE id = ? AND survey = ? AND cid = ?').bind(id, SURVEY, cid).run();
    return json(await snapshot(db));
  }

  return json({ error: 'method-not-allowed' }, 405);
}
