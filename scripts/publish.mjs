// Publishes the two Daisy tiles (house and player) and Daisy's lexicons (the match and lounge records,
// and since step 6 the two permission sets, authPlay and authLounge) from the thunderbird.cafe account. Run once from the daisy-tiles folder (Node 22, no packages needed):
//
//   node scripts/publish.mjs              publish whatever isn't published yet
//   node scripts/publish.mjs --dry-run    show what would be published; ask nothing, write nothing
//   node scripts/publish.mjs --again      publish the tiles again, as new records (new addresses)
//   node scripts/publish.mjs --house      publish only the house again, as a new record (the player tile stays)
//
// It shows what will be published, asks for the account's app password (hidden as you type) and once
// more before writing. Tiles are always created as new records (never overwriting); each lexicon is put
// under its own name, and only when it's new or changed. The Wix TXT record _lexicon.daisy (step 4)
// covers every cafe.thunderbird.daisy.* lexicon. What was published is written to published.json, which copy-to-site.mjs reads.
import readline from 'node:readline';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOT, TILES, publishFiles, cspOf } from './tiles.mjs';
import { rawCid } from './lib/cid.js';
import { publishTile, publishLexicon } from './lib/tile-record.js';

export const ACCOUNT = 'did:plc:6vxjigxrqizmbo56gojxico3';     // thunderbird.cafe
export const LEXICON_IDS = [
  'cafe.thunderbird.daisy.match',
  'cafe.thunderbird.daisy.checkpoint',    // a saved, unfinished match against the bot (Dec 2026)
  'cafe.thunderbird.daisy.lounge',
  'cafe.thunderbird.daisy.authPlay',      // permission set: sitting and saving (step 6)
  'cafe.thunderbird.daisy.authLounge',    // permission set: the lounge (step 6)
];
export const LEXICON_FILE = join(ROOT, 'lexicons', 'cafe.thunderbird.daisy.match.json');
const readLexicons = () => LEXICON_IDS.map((id) => JSON.parse(readFileSync(join(ROOT, 'lexicons', `${id}.json`), 'utf8')));
// What's published, per lexicon id. Before step 6 published.json held only the match's, as `lexicon`.
export function publishedLexicons(published) {
  const map = { ...(published.lexicons || {}) };
  if (published.lexicon && !map['cafe.thunderbird.daisy.match']) map['cafe.thunderbird.daisy.match'] = published.lexicon;
  return map;
}
export const PUBLISHED_FILE = join(ROOT, 'published.json');
const GENERATOR = 'Daisy';

async function getJson(fetchImpl, url, init) {
  const res = await fetchImpl(url, init);
  const text = await res.text();
  let body = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = null; }
  if (!res.ok) {
    const err = new Error((body && (body.message || body.error)) || `Request failed (${res.status})`);
    err.status = res.status; err.error = body && body.error;
    throw err;
  }
  return body;
}

export async function tileToPublish(id) {
  const files = publishFiles(id);
  for (const f of files) f.cid = await rawCid(f.bytes);
  const page = new TextDecoder().decode(files.find((f) => f.path === '/').bytes);
  const t = TILES[id];
  return { id, name: t.name, description: t.description, sizing: t.sizing, generator: GENERATOR, csp: cspOf(page), files };
}

export async function runPublish({ fetchImpl = fetch, ask, askHidden, log = console.log, dryRun = false, again = false, house = false,
  readPublished = () => (existsSync(PUBLISHED_FILE) ? JSON.parse(readFileSync(PUBLISHED_FILE, 'utf8')) : {}),
  writePublished = (o) => writeFileSync(PUBLISHED_FILE, JSON.stringify(o, null, 2) + '\n'),
  lexicon = null, lexicons = lexicon ? [lexicon] : readLexicons(), now = () => new Date().toISOString() }) {
  const doc = await getJson(fetchImpl, `https://plc.directory/${ACCOUNT}`);
  const svc = (doc.service || []).find((s) => s.type === 'AtprotoPersonalDataServer' || String(s.id).endsWith('#atproto_pds'));
  if (!svc) throw new Error('Could not find the account\'s server.');
  const pds = String(svc.serviceEndpoint).replace(/\/+$/, '');
  const aka = (doc.alsoKnownAs || []).find((a) => a.startsWith('at://'));
  const handle = aka ? aka.slice(5) : ACCOUNT;

  const published = readPublished() || {};
  const todo = [];
  for (const id of ['house', 'player']) if (again || (house && id === 'house') || !published[id]) todo.push(await tileToPublish(id));
  const had = publishedLexicons(published);
  const lexiconsDue = lexicons.filter((l) => !had[l.id] || had[l.id].text !== JSON.stringify(l));
  const lexiconDue = lexiconsDue.length > 0;

  log(`\nAccount: @${handle} (${ACCOUNT}), server ${pds}`);
  if (!todo.length && !lexiconDue) { log('\nEverything is already published (see published.json). Use --again to publish the tiles as new records.'); return { changed: false, published }; }
  log('\nThis will publish:');
  for (const t of todo) {
    const kb = t.files.reduce((n, f) => n + f.bytes.length, 0) / 1024;
    log(`  - a new tile "${t.name}": ${t.files.length} files, ${kb.toFixed(1)} KB (${t.files.map((f) => f.path).join(' ')})`);
  }
  for (const l of lexiconsDue) {
    const kind = l.defs && l.defs.main && l.defs.main.type === 'permission-set' ? `permission set "${l.defs.main.title}"` : 'record type definition';
    log(`  - the lexicon ${l.id} (${kind}), as com.atproto.lexicon.schema/${l.id}${had[l.id] ? ' (changed)' : ''}`);
  }
  log('All of it is public. Nothing else in the account is touched.');
  if (dryRun) { log('\nDry run: nothing was written.'); return { changed: false, plan: todo, lexiconDue, lexiconsDue: lexiconsDue.map((l) => l.id) }; }

  const password = await askHidden(`\nApp password for @${handle} (hidden): `);
  if (!password) throw new Error('No app password given; nothing was published.');
  const session = await getJson(fetchImpl, `${pds}/xrpc/com.atproto.server.createSession`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: ACCOUNT, password }),
  });
  if (session.did !== ACCOUNT) throw new Error('That app password belongs to a different account; nothing was published.');
  const auth = { Authorization: `Bearer ${session.accessJwt}` };
  const ok = (await ask('Publish now? [y/N] ')).trim().toLowerCase();
  if (ok !== 'y' && ok !== 'yes') { log('Stopped; nothing was published.'); return { changed: false }; }

  const xrpc = async (nsid, { method, params, body, contentType }) => {
    const url = new URL(`${pds}/xrpc/${nsid}`);
    for (const [k, v] of Object.entries(params || {})) url.searchParams.set(k, v);
    const bytes = body instanceof Uint8Array;
    return getJson(fetchImpl, url.toString(), {
      method, headers: { ...auth, ...(body !== undefined ? { 'Content-Type': bytes ? contentType : 'application/json' } : {}) },
      body: body === undefined ? undefined : bytes ? body : JSON.stringify(body),
    });
  };
  const fetchBlob = async (cid) => {
    const res = await fetchImpl(`${pds}/xrpc/com.atproto.sync.getBlob?did=${encodeURIComponent(ACCOUNT)}&cid=${encodeURIComponent(cid)}`);
    if (!res.ok) throw new Error(`Reading back ${cid} failed (${res.status}).`);
    return new Uint8Array(await res.arrayBuffer());
  };

  const out = { ...published, account: ACCOUNT, handle };
  for (const t of todo) {
    log(`\nPublishing "${t.name}"…`);
    const r = await publishTile({ xrpc, fetchBlob, did: ACCOUNT, tile: t, now, log });
    // The one before stays published (saved matches name it, and saves made with it still open): kept in the list.
    if (published[t.id]) out.earlier = [...(out.earlier || []), { tile: t.id, ...published[t.id] }];
    out[t.id] = { uri: r.uri, cid: r.cid, manifestCid: r.manifestCid, publishedAt: r.record.createdAt };
    writePublished(out);                                 // kept after each tile, in case a later step fails
    log(`  done: ${r.uri}`);
  }
  for (const l of lexiconsDue) {
    log(`\nPublishing the lexicon ${l.id}…`);
    const r = await publishLexicon({ xrpc, did: ACCOUNT, lexicon: l });
    const entry = { uri: r.uri, cid: r.cid, text: JSON.stringify(l) };
    out.lexicons = { ...publishedLexicons(out), [l.id]: entry };
    if (l.id === 'cafe.thunderbird.daisy.match') out.lexicon = entry;    // kept where step 4 put it
    writePublished(out);
    log(`  done: ${r.uri}`);
  }
  log('\nAll published, and read back to check. Next:');
  if (todo.length) log('  - node scripts/copy-to-site.mjs C:\\thunderbird-cafe\\pyxorium.github.io   (points the table at these tiles)');
  log(`  - The Wix TXT record _lexicon.daisy (value did=${ACCOUNT}) must be in place: it is since step 4.`);
  log('  - Delete this app password (Bluesky: Settings > Privacy and security > App passwords).');
  return { changed: true, published: out };
}

function makeAsk() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  let muted = false;
  const write = rl._writeToOutput.bind(rl);
  rl._writeToOutput = (s) => { if (!muted || s.includes('\n')) write(muted ? '\n' : s); };
  const ask = (q) => new Promise((r) => rl.question(q, r));
  const askHidden = (q) => new Promise((r) => { process.stdout.write(q); muted = true; rl.question('', (a) => { muted = false; r(a.trim()); }); });
  return { ask, askHidden, close: () => rl.close() };
}

if (process.argv[1] && resolve(process.argv[1]).toLowerCase() === fileURLToPath(import.meta.url).toLowerCase()) {
  const args = process.argv.slice(2);
  const io = makeAsk();
  runPublish({ ask: io.ask, askHidden: io.askHidden, dryRun: args.includes('--dry-run'), again: args.includes('--again'), house: args.includes('--house') })
    .catch((err) => { console.error(`\n${err.message}`); process.exitCode = 1; })
    .finally(() => io.close());
}
