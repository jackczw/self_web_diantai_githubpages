import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EN, LANGUAGE_LABELS, TAG_LABELS, chooseLocale, translate, sourceLabel } from '../public/i18n.js';
import { generateLink, filterCatalog } from '../public/catalog.js';

test('language selection honors URL and saved preference before browser language', () => {
  assert.equal(chooseLocale({query:'en',stored:'zh',browser:'zh-CN'}),'en');
  assert.equal(chooseLocale({stored:'zh',browser:'en-US'}),'zh');
  assert.equal(chooseLocale({browser:'zh-TW'}),'zh');
  assert.equal(chooseLocale({query:'unsupported',browser:'de-DE'}),'en');
});
test('interface strings have English translations including placeholders and accessible labels', () => {
  const html = readFileSync(new URL('../public/index.html',import.meta.url),'utf8');
  const strings = [...html.matchAll(/>([^<>]+)</g)].map(m => m[1].trim());
  for (const m of html.matchAll(/(?:placeholder|aria-label|content)="([^"]+)"/g)) strings.push(m[1]);
  const missing = strings.filter(s => /[\u3400-\u9fff]/.test(s) && !Object.hasOwn(EN,s));
  assert.deepEqual([...new Set(missing)],[]);
});
test('translations retain all interpolation fields', () => {
  const fields = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
  for (const [zh,en] of Object.entries(EN)) assert.deepEqual(fields(zh),fields(en),zh);
  assert.equal(translate('最多 {count} 个','en',{count:100}),'Up to 100 stations');
});
test('translated option labels keep original upstream values separate', () => {
  assert.equal(sourceLabel('jazz',TAG_LABELS,'zh'),'爵士 · jazz');
  assert.equal(sourceLabel('japanese',LANGUAGE_LABELS,'en'),'Japanese');
  const url = new URL(generateLink({countrycode:'JP',language:'japanese',tag:'jazz',codec:'MP3',bitrateMin:64,bitrateMax:192}));
  assert.equal(url.searchParams.get('tag'),'jazz');
  assert.equal(url.searchParams.get('language'),'japanese');
  assert.equal(url.searchParams.get('codec'),'MP3');
  assert.equal(url.searchParams.get('bitrateMax'),'192');
  assert.equal(url.searchParams.has('codecExact'),false);
  const longTag = 'official-label-'.repeat(12);
  assert.equal(new URL(generateLink({tag:longTag})).searchParams.get('tag'),longTag);
});
test('bitrate bounds agree between generated links and local downloads', () => {
  const rows = [64,128,192,320].map((bitrate,i) => [String(i),'Station','https://example.com/live','Japan','JP','','japanese','jazz','MP3',bitrate,null,null,true,0,0,false]);
  assert.deepEqual(filterCatalog(rows,{bitrateMin:128,bitrateMax:192}).rows.map(r=>r[9]),[128,192]);
  assert.throws(()=>generateLink({bitrateMin:320,bitrateMax:64}));
});
