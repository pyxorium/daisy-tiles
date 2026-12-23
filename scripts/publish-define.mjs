// Publishes Daisy's listing for ATmosphere Games: one games.atmosphere.define record in thunderbird.cafe's repo, key
// "daisy" (the lexicon: https://tangled.org/atmosphere.games/lexicons, docs https://atmosphere.games/docs).
// Copied from Seven-Up's. Run from C:\thunderbird-cafe\daisy-tiles (Node 22, no packages needed):
//
//   node scripts/publish-define.mjs --dry-run    show the record it would write; ask nothing, write nothing
//   node scripts/publish-define.mjs              publish it (or update it in place, same key)
//
// Daisy is a table of several tiles, not one, so there is no webtileUri: none of them plays the game by itself, and the
// catalogue sends people to its start screen in Raku (Play the bot, Open a table, the lounge). The pictures are the player tile's own: player\banner.png (1280 x 720) and
// player\icon.png (256 x 256). releasedAt is when Daisy's blog post
// announced it; updatedAt is the house's last publish (published.json), so run this again after republishing the house.
// The developer is thunderbird.cafe, so the catalogue shows it at https://atmosphere.games/thunderbird.cafe/daisy.
// It takes the app password from $env:BSKY_APP_PASSWORD (or asks, hidden), asks once more before writing, uploads
// the two pictures, writes the record, reads it back to check, and notes it in published.json under "define".
import readline from 'node:readline';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));
export const ACCOUNT = 'did:plc:6vxjigxrqizmbo56gojxico3';     // thunderbird.cafe: publishes the tile and the listing
export const COLLECTION = 'games.atmosphere.define';
export const RKEY = 'daisy';
export const RELEASED_AT = '2026-10-19T03:16:11.076Z';                   // the blog post's record, 3my75rsxjyu2n
export const PLAY_URL = 'https://raku.lexicographer.space/#t=' + encodeURIComponent('raku:table/daisy') + '&a=0';
export const DEVELOPER = { name: 'Thunderbird Café', did: ACCOUNT };
export const PUBLISHED_FILE = join(ROOT, 'published.json');
export const COVER_FILE = join(ROOT, 'player', 'banner.png');
export const ICON_FILE = join(ROOT, 'player', 'icon.png');
const MATCH = 'cafe.thunderbird.daisy.match';
const LOUNGE = 'cafe.thunderbird.daisy.lounge';

/** A PNG's width and height, from its header; throws if it isn't a PNG. */
export function pngSize(bytes) {
  const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
  if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) throw new Error('not a PNG');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: v.getUint32(16), height: v.getUint32(20) };
}

/** Checks a picture against what the listing needs (the lexicon's limits, and the sizes chosen). */
export function checkPicture(bytes, { name, width, height, maxSize }) {
  const s = pngSize(bytes);
  if (s.width !== width || s.height !== height) throw new Error(`${name} is ${s.width} x ${s.height}, not ${width} x ${height}.`);
  if (bytes.length > maxSize) throw new Error(`${name} is ${bytes.length} bytes, over the lexicon's ${maxSize}.`);
  return s;
}

/** The listing itself. cover and icon are blob objects (from uploadBlob), or placeholders for a dry run. */
export function buildRecord({ cover, icon, releasedAt, updatedAt, createdAt }) {
  return {
    $type: COLLECTION,
    name: 'Daisy',
    tagline: 'A dice race for two: roll or bank, a 1 loses the turn, and the first to 25 wins.',
    description: 'One die, and one choice: roll again, or bank what you have. Roll a 1 and the daisy wilts, along with your points for that turn. The first to 25 wins at once. '
      + 'Play the bot, or play someone at another computer: open a table and send them its link, or find a player in the lounge. '
      + 'The dice are locked in before the first roll, so neither player can choose them, and anyone can check a saved match between two people. '
      + 'Daisy is a table made of web tiles, with a house tile on each player\'s page as the referee. '
      + 'In Raku you can also save a match against the bot to a file, and carry on later or on another device.',
    url: PLAY_URL,
    publisher: `at://${ACCOUNT}`,
    category: 'browser',
    tags: ['strategy', 'dice', 'push-your-luck', 'multiplayer', 'webtile'],
    cover,
    icon,
    developer: { ...DEVELOPER },
    status: 'live',
    releasedAt,
    uses: [
      { role: 'activity', nsid: MATCH, rkey: 'any', label: 'Saved matches',
        purpose: 'Each finished match a player chose to save: every roll and score, who played, and what it takes to check the dice again.' },
      { role: 'other', nsid: LOUNGE, label: 'The lounge',
        purpose: 'Only if you turn on Mingle: it says you would like to meet other Daisy players in the lounge. Turning Mingle off deletes it.' },
    ],
    createdAt,
    updatedAt,
  };
}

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
async function getRecordOrNull(fetchImpl, pds, collection, rkey) {
  try {
    return await getJson(fetchImpl, `${pds}/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(ACCOUNT)}&collection=${collection}&rkey=${encodeURIComponent(rkey)}`);
  } catch (err) {
    if (err.error === 'RecordNotFound' || err.status === 404) return null;
    throw err;
  }
}
const canon = (v) => (Array.isArray(v) ? v.map(canon) : v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon(v[k])])) : v);
const same = (a, b) => JSON.stringify(canon(a)) === JSON.stringify(canon(b));

export async function runPublish({ fetchImpl = fetch, ask, askHidden, log = console.log, dryRun = false, env = process.env,
  readPublished = () => (existsSync(PUBLISHED_FILE) ? JSON.parse(readFileSync(PUBLISHED_FILE, 'utf8')) : {}),
  writePublished = (o) => writeFileSync(PUBLISHED_FILE, JSON.stringify(o, null, 2) + '\n'),
  readCover = () => readFileSync(COVER_FILE), readIcon = () => readFileSync(ICON_FILE),
  now = () => new Date().toISOString() } = {}) {
  const coverBytes = new Uint8Array(readCover());
  const iconBytes = new Uint8Array(readIcon());
  checkPicture(coverBytes, { name: 'player\\banner.png', width: 1280, height: 720, maxSize: 4000000 });
  checkPicture(iconBytes, { name: 'player\\icon.png', width: 256, height: 256, maxSize: 512000 });

  const published = readPublished() || {};
  const tiles = [published.house, published.player];
  if (!tiles.every((t) => t && t.uri && t.publishedAt)) throw new Error('published.json has no house and player with uri and publishedAt; nothing was published.');
  const releasedAt = RELEASED_AT;
  const updatedAt = published.house.publishedAt;

  const doc = await getJson(fetchImpl, `https://plc.directory/${ACCOUNT}`);
  const svc = (doc.service || []).find((s) => s.type === 'AtprotoPersonalDataServer' || String(s.id).endsWith('#atproto_pds'));
  if (!svc) throw new Error("Could not find thunderbird.cafe's server.");
  const pds = String(svc.serviceEndpoint).replace(/\/+$/, '');
  const aka = (doc.alsoKnownAs || []).find((a) => a.startsWith('at://'));
  const handle = aka ? aka.slice(5) : ACCOUNT;

  for (const { uri } of tiles) {
    if (!(await getRecordOrNull(fetchImpl, pds, 'ing.dasl.masl', uri.split('/').pop()))) throw new Error(`The tile ${uri} wasn't found; nothing was published.`);
  }
  const existing = await getRecordOrNull(fetchImpl, pds, COLLECTION, RKEY);
  const createdAt = (existing && existing.value && existing.value.createdAt) || now();

  const place = (name, bytes) => ({ $type: 'blob', ref: { $link: `(uploaded on publish: ${name})` }, mimeType: 'image/png', size: bytes.length });
  const preview = buildRecord({ cover: place('banner.png', coverBytes), icon: place('icon.png', iconBytes), releasedAt, updatedAt, createdAt });

  log(`\nAccount: @${handle} (${ACCOUNT}), server ${pds}`);
  log(`The table's tiles: ${tiles[0].uri} and ${tiles[1].uri} (both found)`);
  log(`\nThis will ${existing ? 'update' : 'create'} ${COLLECTION}/${RKEY}${existing ? ' in place (same key)' : ''}:\n`);
  log(JSON.stringify(preview, null, 2));
  log(`\nPictures: player\\banner.png (1280 x 720, ${coverBytes.length} bytes), player\\icon.png (256 x 256, ${iconBytes.length} bytes).`);
  log('It is public. Nothing else in the account is touched.');
  if (dryRun) { log('\nDry run: nothing was written.'); return { changed: false, record: preview, existing: !!existing }; }

  let password = (env.BSKY_APP_PASSWORD || '').trim();
  if (password) log(`\nUsing the app password in $env:BSKY_APP_PASSWORD (${password.length} characters).`);
  else password = await askHidden(`\nApp password for @${handle} (hidden): `);
  if (!password) throw new Error('No app password given; nothing was published.');
  const session = await getJson(fetchImpl, `${pds}/xrpc/com.atproto.server.createSession`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier: ACCOUNT, password }),
  });
  if (session.did !== ACCOUNT) throw new Error('That app password belongs to a different account; nothing was published.');
  const ok = (await ask('Publish now? [y/N] ')).trim().toLowerCase();
  if (ok !== 'y' && ok !== 'yes') { log('Stopped; nothing was published.'); return { changed: false, record: preview }; }

  const auth = { Authorization: `Bearer ${session.accessJwt}` };
  const upload = async (bytes) => (await getJson(fetchImpl, `${pds}/xrpc/com.atproto.repo.uploadBlob`, {
    method: 'POST', headers: { 'Content-Type': 'image/png', ...auth }, body: bytes,
  })).blob;
  log('\nUploading the cover and the icon…');
  const cover = await upload(coverBytes);
  const icon = await upload(iconBytes);
  const record = buildRecord({ cover, icon, releasedAt, updatedAt, createdAt });

  log(`Writing ${COLLECTION}/${RKEY}…`);
  const body = { repo: ACCOUNT, collection: COLLECTION, rkey: RKEY, record };
  if (existing && existing.cid) body.swapRecord = existing.cid;
  const put = await getJson(fetchImpl, `${pds}/xrpc/com.atproto.repo.putRecord`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...auth }, body: JSON.stringify(body),
  });
  const back = await getRecordOrNull(fetchImpl, pds, COLLECTION, RKEY);
  if (!back || !same(back.value, record)) throw new Error(`${COLLECTION}/${RKEY} didn't read back as written.`);

  const out = { ...published, define: { uri: put.uri, cid: put.cid, cover: cover.ref.$link, icon: icon.ref.$link, publishedAt: now() } };
  writePublished(out);
  log(`  done: ${put.uri}`);
  log(`  look: https://pdsls.dev/${put.uri}`);
  log(`  the catalogue: https://atmosphere.games/${handle}/${RKEY}`);
  log('\nPublished, and read back to check. Commit published.json.');
  log('Delete this app password once you are done with it (Bluesky: Settings > Privacy and security > App passwords).');
  return { changed: true, record, uri: put.uri };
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
  runPublish({ ask: io.ask, askHidden: io.askHidden, dryRun: args.includes('--dry-run') })
    .catch((err) => { console.error(`\n${err.message}`); process.exitCode = 1; })
    .finally(() => io.close());
}
