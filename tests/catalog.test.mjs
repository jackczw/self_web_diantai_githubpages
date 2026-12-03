import test from 'node:test';
import assert from 'node:assert/strict';
import { generateLink, filterCatalog, splitJSON, toM3U, toStation, MAX_FILE_BYTES } from '../public/catalog.js';
const row = (id, name, extra = {}) => {
  const r = [id, name, 'https://stream.example/live', 'Japan', 'JP', '', 'english,japanese', 'jazz,pop', 'MP3', 128, 35, 139, true, 4, 9, false];
  for (const [index, value] of Object.entries(extra)) r[index] = value;
  return r;
};
test('query values are encoded without injecting parameters', () => {
  const url = new URL(generateLink({ name:'中文 &limit=1', tag:'jazz & blues', countrycode:'jp', language:'japanese', hidebroken:true, has_geo_info:true, is_https:true, order:'name', limit:500 }, 'm3u'));
  assert.equal(url.pathname, '/m3u/stations/search');
  assert.equal(url.searchParams.get('name'), '中文 &limit=1');
  assert.equal(url.searchParams.get('limit'), '500');
  assert.equal(url.searchParams.get('countrycode'), 'JP');
  assert.equal(url.searchParams.get('reverse'), 'false');
  assert.equal(url.searchParams.get('languageExact'), 'true');
  assert.equal(url.searchParams.get('has_geo_info'), 'true');
});
test('unsupported hosts cannot receive generated links', () => {
  assert.throws(() => generateLink({}, 'json', 'evil.example'));
  assert.throws(() => generateLink({}, 'html'));
});
test('combined filtering uses country, exact language, tag, health, bitrate, coordinates, and HTTPS', () => {
  const rows = [row('a','Jazz A'), row('b','Jazz B',{12:false}), row('c','Jazz C',{10:null,11:null}), row('d','Jazz D',{2:'http://stream.example/live'}), row('e','Jazz E',{6:'japanese sign language'}), row('f','Jazz F',{9:64})];
  const result = filterCatalog(rows, { name:'jazz', countrycode:'JP', language:'japanese', tag:'JAZZ', hidebroken:true, has_geo_info:true, is_https:true, bitrateMin:128 });
  assert.deepEqual(result.rows.map(r => r[0]), ['a']);
});
test('zero coordinates remain valid, missing coordinates do not match', () => {
  const result = filterCatalog([row('zero','Zero',{10:0,11:0}),row('none','None',{10:null,11:null})], { has_geo_info:true });
  assert.deepEqual(result.rows.map(r => r[0]), ['zero']);
  assert.equal(toStation(result.rows[0]).latitude, 0);
});
test('sorting is deterministic and limit does not change match count', () => {
  const result = filterCatalog([row('c','C',{14:2}), row('b','B',{14:10}), row('a','A',{14:10})], { order:'clickcount', limit:1 });
  assert.equal(result.total,3); assert.equal(result.rows[0][0],'a');
});
test('UTF-8 export chunks respect byte size and retain every record', () => {
  const rows = Array.from({length:30}, (_, i) => row(String(i), '中文电台🎵'.repeat(10)));
  const parts = splitJSON(rows, 1200);
  assert.ok(parts.length > 1);
  for (const part of parts) assert.ok(Buffer.byteLength(part) <= 1200);
  assert.deepEqual(parts.flatMap(part => JSON.parse(part)).map(s => s.sourceId), rows.map(r => r[0]));
  assert.throws(() => splitJSON(rows, 5));
  assert.equal(splitJSON([]).length,0);
});
test('exports retain metadata and remove playlist line injection', () => {
  const r = row('1','Bad\n#EXTINF:-1,Injected',{15:true});
  const station = toStation(r);
  assert.equal(station.countryCode,'JP'); assert.equal(station.available,true); assert.equal(station.hls,true);
  assert.equal((toM3U([r]).match(/\n#EXTINF/g) || []).length,1);
  assert.equal(MAX_FILE_BYTES,14 * 1024 * 1024);
});
