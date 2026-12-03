export const MIRRORS = ['de1.api.radio-browser.info', 'nl1.api.radio-browser.info', 'at1.api.radio-browser.info'];
export const FIELDS = ['id', 'name', 'url', 'country', 'countryCode', 'region', 'language', 'tags', 'codec', 'bitrate', 'latitude', 'longitude', 'available', 'votes', 'clickcount', 'hls'];
export const MAX_FILE_BYTES = 14 * 1024 * 1024;
const number = (v, fallback = 0) => Number.isFinite(Number(v)) ? Number(v) : fallback;
export function normalizeFilters(source = {}) {
  return {
    name: String(source.name || '').trim().slice(0, 160), countrycode: String(source.countrycode || '').toUpperCase(),
    language: String(source.language || '').trim(), tag: String(source.tag || '').trim(),
    codec: String(source.codec || ''), bitrateMin: Math.max(0, number(source.bitrateMin)), bitrateMax: Math.max(0, number(source.bitrateMax)),
    hidebroken: source.hidebroken === true, has_geo_info: source.has_geo_info === true, is_https: source.is_https === true,
    order: ['name', 'votes', 'clickcount', 'bitrate'].includes(source.order) ? source.order : 'clickcount',
    limit: Math.max(1, Math.min(200000, Math.floor(number(source.limit, 1000)))),
  };
}
export function generateLink(filters, format = 'json', host = MIRRORS[0]) {
  if (!MIRRORS.includes(host)) throw new Error('请选择提供的接口镜像');
  if (!['json', 'm3u', 'pls'].includes(format)) throw new Error('不支持的清单格式');
  const f = normalizeFilters(filters);
  if (f.bitrateMax && f.bitrateMax < f.bitrateMin) throw new Error('Maximum bitrate must be at least the minimum bitrate');
  const url = new URL(`https://${host}/${format}/stations/search`);
  for (const key of ['name', 'countrycode', 'language', 'tag', 'codec']) if (f[key]) url.searchParams.set(key, f[key]);
  if (f.language) url.searchParams.set('languageExact', 'true');
  if (f.bitrateMin) url.searchParams.set('bitrateMin', String(f.bitrateMin));
  if (f.bitrateMax) url.searchParams.set('bitrateMax', String(f.bitrateMax));
  for (const key of ['hidebroken', 'has_geo_info', 'is_https']) if (f[key]) url.searchParams.set(key, 'true');
  url.searchParams.set('order', f.order);
  url.searchParams.set('reverse', String(f.order !== 'name'));
  url.searchParams.set('limit', String(f.limit));
  return url.href;
}
export function hasCoordinates(row) { return Number.isFinite(row[10]) && Number.isFinite(row[11]) && Math.abs(row[10]) <= 90 && Math.abs(row[11]) <= 180; }
export function filterCatalog(rows, filters) {
  const f = normalizeFilters(filters), lower = value => String(value || '').toLowerCase();
  const matches = rows.filter(row => (!f.name || lower(row[1]).includes(lower(f.name))) &&
    (!f.countrycode || row[4] === f.countrycode) &&
    (!f.language || lower(row[6]).split(',').map(v => v.trim()).includes(lower(f.language))) &&
    (!f.tag || lower(row[7]).includes(lower(f.tag))) && (!f.codec || lower(row[8]) === lower(f.codec)) &&
    number(row[9]) >= f.bitrateMin && (!f.bitrateMax || number(row[9]) <= f.bitrateMax) && (!f.hidebroken || row[12] === true) &&
    (!f.has_geo_info || hasCoordinates(row)) && (!f.is_https || /^https:\/\//i.test(row[2])));
  matches.sort((a, b) => {
    let cmp = f.order === 'name' ? String(a[1]).localeCompare(String(b[1]), 'en') : number(b[{ votes:13, clickcount:14, bitrate:9 }[f.order]]) - number(a[{ votes:13, clickcount:14, bitrate:9 }[f.order]]);
    return cmp || String(a[0]).localeCompare(String(b[0]));
  });
  return { total: matches.length, rows: matches.slice(0, f.limit) };
}
export function toStation(row) {
  const station = { sourceId: row[0], name: row[1], url: row[2] };
  for (const [key, index] of [['country',3], ['countryCode',4], ['region',5], ['language',6], ['tags',7], ['codec',8]]) if (row[index]) station[key] = row[index];
  if (row[9] > 0) station.bitrate = row[9];
  if (hasCoordinates(row)) { station.latitude = row[10]; station.longitude = row[11]; }
  station.available = row[12];
  if (row[15]) station.hls = true;
  return station;
}
export function splitJSON(rows, byteLimit = MAX_FILE_BYTES) {
  const encoder = new TextEncoder(), parts = [];
  let strings = [], bytes = 2;
  for (const row of rows) {
    const s = JSON.stringify(toStation(row)), size = encoder.encode(s).length;
    if (size + 2 > byteLimit) throw new Error('单条电台记录超过文件大小限制');
    if (bytes + size + (strings.length ? 1 : 0) > byteLimit) { parts.push(`[${strings.join(',')}]`); strings = []; bytes = 2; }
    bytes += size + (strings.length ? 1 : 0); strings.push(s);
  }
  if (strings.length) parts.push(`[${strings.join(',')}]`);
  return parts;
}
const cleanLine = s => String(s || '').replace(/[\r\n\u0000-\u001f\u007f]/g, ' ').trim();
export function toM3U(rows) { return '#EXTM3U\n' + rows.map(row => `#EXTINF:-1,${cleanLine(row[1])}\n${cleanLine(row[2])}\n`).join(''); }
