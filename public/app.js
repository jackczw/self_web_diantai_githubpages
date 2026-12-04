import { FIELDS, generateLink, filterCatalog, splitJSON, toM3U } from './catalog.js';
import { EN, LANGUAGE_LABELS, TAG_LABELS, chooseLocale, localeFor, translate, sourceLabel } from './i18n.js';

const $ = id => document.getElementById(id);
const form = $('filters');
const appRoot = new URL('.', document.currentScript?.src || document.baseURI);
let storedLanguage;
try { storedLanguage = localStorage.getItem('radio-atlas-language'); } catch { /* Storage can be unavailable for file URLs. */ }
let language = chooseLocale({query:new URL(location.href).searchParams.get('lang'), stored:storedLanguage, browser:navigator.language});
let manifest, catalog, catalogPromise, filtered = [], activeTab = 'link', loadRevision = 0;
const t = (text, values) => translate(text, language, values);
const fmt = n => new Intl.NumberFormat(localeFor(language)).format(n);
const bytes = n => n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MiB` : `${Math.ceil(n / 1024)} KiB`;

// Bind only the original interface text, before any provider data is rendered.
const textBindings = [], attributeBindings = [];
const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
while (walker.nextNode()) {
  const node = walker.currentNode, key = node.textContent.trim();
  if (Object.hasOwn(EN, key)) textBindings.push({node, key, original:node.textContent});
}
for (const node of document.querySelectorAll('[placeholder],[aria-label],meta[name="description"]')) {
  for (const attr of ['placeholder','aria-label','content']) {
    const key = node.getAttribute(attr);
    if (key && Object.hasOwn(EN, key)) attributeBindings.push({node, attr, key});
  }
}
function applyStaticLanguage() {
  document.documentElement.lang = localeFor(language);
  document.title = t('电台清单 · Radio Atlas');
  for (const {node,key,original} of textBindings) node.textContent = original.replace(key, t(key));
  for (const {node,attr,key} of attributeBindings) node.setAttribute(attr,t(key));
  $('site-language').value = language;
}
applyStaticLanguage();

function filters() {
  const data = Object.fromEntries(new FormData(form));
  for (const key of ['hidebroken', 'has_geo_info', 'is_https']) data[key] = data[key] === 'on';
  return data;
}
function message(text = '', error = false) { $('app-message').textContent = text; $('app-message').classList.toggle('error', error); }
function linkFeedback(text = '', error = false) {
  $('link-feedback').textContent = text;
  $('link-feedback').classList.toggle('error', error);
}
function summary() {
  const f = filters(), parts = [];
  if (f.name) parts.push(t('名称：{name}',{name:f.name}));
  for (const [key, label] of [['countrycode','地区：{value}'], ['language','语言：{value}'], ['codec','格式：{value}']]) {
    if (f[key]) parts.push(t(label,{value:form.elements[key].selectedOptions[0]?.textContent || f[key]}));
  }
  if (f.tag) parts.push(t('标签：{value}',{value:sourceLabel(f.tag,TAG_LABELS,language)}));
  if (+f.bitrateMin) parts.push(`≥ ${f.bitrateMin} kbps`);
  if (+f.bitrateMax) parts.push(`≤ ${f.bitrateMax} kbps`);
  if (f.hidebroken) parts.push(t('检查通过'));
  if (f.has_geo_info) parts.push(t('有坐标'));
  if (f.is_https) parts.push('HTTPS');
  parts.push(form.elements.order.selectedOptions[0].textContent, +f.limit === 200000 ? t('全部匹配') : t('最多 {count} 个',{count:fmt(+f.limit)}));
  $('criteria-summary').textContent = parts.join(' · ');
}
function generate() {
  const f = filters();
  summary();
  if (+f.bitrateMax && +f.bitrateMax < +f.bitrateMin) {
    $('generated-url').value = '';
    $('copy-link').disabled = true;
    $('link-state').textContent = '';
    linkFeedback(t('最高码率不能低于最低码率。'), true);
    return;
  }
  $('generated-url').value = generateLink(f,$('link-format').value,$('mirror').value);
  $('copy-link').disabled = false;
  $('link-state').textContent = t('已生成');
  linkFeedback(+f.limit === 200000 ? t('“全部匹配”的接口响应可能超过播放器导入上限；大目录建议下载本站 JSON 分包。') : '');
}
function changed() {
  generate();
  message();
  $('export-parts')?.remove();
  for (const btn of document.querySelectorAll('[data-tag]')) btn.classList.toggle('active',btn.dataset.tag === form.elements.tag.value);
  if (activeTab === 'file') updatePreview();
}
form.addEventListener('input',changed);
form.addEventListener('reset',() => setTimeout(() => { renderTagOptions(); changed(); },0));
form.addEventListener('submit',event => { event.preventDefault(); if (activeTab === 'file') updatePreview(); else generate(); });
for (const button of document.querySelectorAll('[data-tag]')) button.addEventListener('click',() => {
  $('tag-search').value = ''; renderTagOptions(button.dataset.tag); changed();
});
for (const id of ['mirror','link-format']) $(id).addEventListener('change',generate);
$('tag-search').addEventListener('input',event => { event.stopPropagation(); renderTagOptions(); });
$('tag-search').addEventListener('change',event => event.stopPropagation());
$('copy-link').addEventListener('click',async () => {
  const field = $('generated-url');
  const link = field.value;
  if (!link) return;
  try {
    await navigator.clipboard.writeText(link);
    if (field.value === link) linkFeedback(t('链接已复制，在播放器中粘贴并预览后导入。'));
  } catch {
    if (field.value !== link) return;
    field.focus({preventScroll:true});
    field.select();
    linkFeedback(t('请长按或按 ⌘C / Ctrl+C，复制已选中的链接。'));
  }
});
async function selectTab(tab,focus = false) {
  activeTab = tab; message();
  for (const name of ['link','file']) {
    $(`${name}-tab`).setAttribute('aria-selected',String(name === tab));
    $(`${name}-tab`).tabIndex = name === tab ? 0 : -1;
    $(`${name}-panel`).hidden = name !== tab;
  }
  document.querySelector('.generate').textContent = t(tab === 'link' ? '生成链接' : '应用筛选');
  if (focus) $(`${tab}-tab`).focus();
  if (tab === 'file') await updatePreview();
}
for (const name of ['link','file']) {
  $(`${name}-tab`).addEventListener('click',() => selectTab(name));
  $(`${name}-tab`).addEventListener('keydown',event => {
    if (['ArrowLeft','ArrowRight','Home','End'].includes(event.key)) {
      event.preventDefault(); selectTab(event.key === 'Home' ? 'link' : event.key === 'End' ? 'file' : name === 'link' ? 'file' : 'link',true);
    }
  });
}

async function loadCatalog() {
  if (catalog) return catalog;
  if (!catalogPromise) catalogPromise = (async () => {
    const m = await ready;
    // Classic local scripts work on file:// and GitHub Pages subpaths alike.
    const result = await new Promise((resolve,reject) => {
      const script = document.createElement('script');
      script.src = new URL('data/catalog-data.js',appRoot).href;
      const timeout = setTimeout(() => { cleanup(); reject(new Error(t('内置目录加载失败，请重试。'))); },60000);
      const cleanup = () => { clearTimeout(timeout); script.remove(); };
      script.onload = () => { const data = window.__radioAtlasCatalog; delete window.__radioAtlasCatalog; cleanup(); resolve(data); };
      script.onerror = () => { cleanup(); reject(new Error(t('内置目录加载失败，请重试。'))); };
      document.head.append(script);
    });
    if (!result || JSON.stringify(result.fields) !== JSON.stringify(FIELDS) || result.rows?.length !== m.count) throw new Error(t('目录版本不一致，请刷新页面后重试。'));
    catalog = result.rows; return catalog;
  })().catch(error => { catalogPromise = undefined; throw error; });
  return catalogPromise;
}
async function updatePreview() {
  const revision = ++loadRevision;
  $('export-json').disabled = $('export-m3u').disabled = true;
  $('file-status').classList.remove('error');
  $('file-status').textContent = t(catalog ? '正在筛选…' : '正在加载本站内置目录，首次加载需要一点时间…');
  try {
    const rows = await loadCatalog();
    if (revision !== loadRevision) return;
    const f = filters();
    if (+f.bitrateMax && +f.bitrateMax < +f.bitrateMin) throw new Error(t('最高码率不能低于最低码率。'));
    const result = filterCatalog(rows,f); filtered = result.rows;
    $('file-status').textContent = t('匹配 {total} 个电台，本次导出 {count} 个。目录日期：{date}。',{total:fmt(result.total),count:fmt(filtered.length),date:manifest.snapshotAt.slice(0,10)});
    $('export-json').disabled = $('export-m3u').disabled = filtered.length === 0;
    const body = $('preview-rows'); body.replaceChildren();
    for (const row of filtered.slice(0,30)) {
      const tr = document.createElement('tr'), name = document.createElement('td');
      name.textContent = row[1]; const detail = document.createElement('small'); detail.textContent = row[6] || t('未标注语言'); name.append(detail);
      const country = document.createElement('td'); country.textContent = countryName(row[4],row[3]);
      const codec = document.createElement('td'); codec.textContent = `${row[8] || t('未知')}${row[9] > 0 ? ` / ${row[9]}` : ''}`;
      tr.append(name,country,codec); body.append(tr);
    }
    $('preview-note').textContent = filtered.length ? t('预览前 {count} 个，下载包含本次导出的全部电台。',{count:Math.min(30,filtered.length)}) : t('没有匹配的电台，可以放宽筛选条件。');
  } catch (error) {
    if (revision !== loadRevision) return;
    $('file-status').classList.add('error'); $('file-status').textContent = t('{error} 可点击“应用筛选”重试，或直接使用下方完整目录文件。',{error:error.message});
    $('preview-rows').replaceChildren(); $('preview-note').textContent = '';
  }
}
function download(text,filename,type) {
  const url = URL.createObjectURL(new Blob([text],{type}));
  const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url),60000);
}
function showExportParts(parts) {
  let box = $('export-parts');
  if (!box) { box = document.createElement('div'); box.id = 'export-parts'; box.className = 'download-files'; $('export-json').parentElement.after(box); }
  box.replaceChildren();
  if (parts.length === 1) { download(parts[0],'radio-stations.json','application/json'); return; }
  for (const [i,part] of parts.entries()) {
    const button = document.createElement('button'); button.type = 'button'; button.className = 'secondary-button';
    button.textContent = t('下载 JSON 第 {part} / {total} 份（{size}）',{part:i+1,total:parts.length,size:bytes(new TextEncoder().encode(part).length)});
    button.addEventListener('click',() => download(part,`radio-stations-${i+1}.json`,'application/json')); box.append(button);
  }
  message(t('已拆分成 {count} 份，请逐份点击下载并导入。',{count:parts.length}));
}
$('export-json').addEventListener('click',() => { try { showExportParts(splitJSON(filtered)); } catch (error) { message(error.message,true); } });
$('export-m3u').addEventListener('click',() => download(toM3U(filtered),'radio-stations.m3u','audio/x-mpegurl'));

let countryNames;
function countryName(code,fallback) { try { return code ? countryNames?.of(code) || fallback || code : fallback || t('未标注'); } catch { return fallback || code || t('未标注'); } }
function option(select,value,label) { const opt = document.createElement('option'); opt.value = value; opt.textContent = label; select.append(opt); }
function populateOptions() {
  if (!manifest) return;
  const selected = filters();
  try { countryNames = new Intl.DisplayNames([localeFor(language)],{type:'region'}); } catch { countryNames = undefined; }
  for (const [id,label] of [['country-select','全部国家 / 地区'],['language-select','全部语言'],['codec-select','全部格式']]) {
    $(id).replaceChildren(); option($(id),'',t(label));
  }
  const countries = manifest.countries.map(c => ({...c,label:countryName(c.code,c.name)})).sort((a,b) => a.label.localeCompare(b.label,localeFor(language)));
  for (const c of countries) option($('country-select'),c.code,`${c.label} (${fmt(c.count)})`);
  for (const l of manifest.languages) option($('language-select'),l.name,`${sourceLabel(l.name,LANGUAGE_LABELS,language)} (${fmt(l.count)})`);
  for (const c of manifest.codecs) option($('codec-select'),c,c);
  for (const key of ['countrycode','language','codec']) form.elements[key].value = selected[key];
  renderTagOptions(selected.tag);
}
function renderTagOptions(selected = form.elements.tag.value) {
  if (!manifest) return;
  const query = $('tag-search').value.trim().toLowerCase();
  const matches = manifest.tags.filter(tag => !query || `${tag.name} ${sourceLabel(tag.name,TAG_LABELS,'zh')} ${sourceLabel(tag.name,TAG_LABELS,'en')}`.toLowerCase().includes(query));
  const select = $('tag-select'); select.replaceChildren(); option(select,'',t('全部流派 / 标签'));
  const fragment = document.createDocumentFragment();
  if (selected && !matches.some(tag => tag.name === selected)) {
    const current = manifest.tags.find(tag => tag.name === selected);
    if (current) option(fragment,current.name,`${sourceLabel(current.name,TAG_LABELS,language)} (${fmt(current.count)})`);
  }
  for (const tag of matches) option(fragment,tag.name,`${sourceLabel(tag.name,TAG_LABELS,language)} (${fmt(tag.count)})`);
  select.append(fragment); select.value = selected || '';
  $('tag-count').textContent = matches.length ? t('{count} 个可选标签',{count:fmt(matches.length)}) : t('没有找到标签，请换一个搜索词。');
}
function renderManifest() {
  $('station-count').textContent = fmt(manifest.count); $('country-count').textContent = fmt(manifest.countries.length); $('snapshot-date').textContent = manifest.snapshotAt.slice(0,10);
  $('download-date').textContent = t('快照日期 {date} · {count} 个有效电台',{date:manifest.snapshotAt.slice(0,10),count:fmt(manifest.count)});
  populateOptions();
  const links = $('download-files'); links.replaceChildren();
  const jsonFiles = manifest.files.filter(file => file.format === 'json');
  for (const file of manifest.files) {
    const a = document.createElement('a'); a.href = new URL(`data/${file.path}`,appRoot).href; a.download = file.path; a.className = 'download-card';
    const text = document.createElement('span'), strong = document.createElement('strong'), small = document.createElement('small'), badge = document.createElement('span');
    strong.textContent = file.format === 'json' ? jsonFiles.length === 1 ? t('完整目录 · JSON') : t('完整目录 · JSON 第 {part} / {total} 份',{part:jsonFiles.indexOf(file)+1,total:jsonFiles.length}) : t('完整目录 · M3U');
    small.textContent = t('{count} 个电台 · {size}',{count:fmt(file.count),size:bytes(file.bytes)}); badge.className = 'file-badge'; badge.textContent = file.format.toUpperCase();
    text.append(strong,small); a.append(text,badge); links.append(a);
  }
}
$('site-language').addEventListener('change',() => {
  language = $('site-language').value;
  try { localStorage.setItem('radio-atlas-language',language); } catch { /* File URL storage may be unavailable. */ }
  try {
    const url = new URL(location.href); url.searchParams.set('lang',language);
    history.replaceState(null,'',url.href);
  } catch { /* Some file URL contexts do not allow history updates. */ }
  applyStaticLanguage(); if (manifest) renderManifest();
  $('export-parts')?.remove(); generate();
  document.querySelector('.generate').textContent = t(activeTab === 'link' ? '生成链接' : '应用筛选');
  if (activeTab === 'file') updatePreview();
});
const ready = Promise.resolve().then(() => {
  const m = BUILTIN_MANIFEST;
  if (m.schemaVersion !== 1 || !m.catalog || !Array.isArray(m.files)) throw new Error(t('目录信息格式不正确'));
  manifest = m; renderManifest(); summary(); return m;
}).catch(error => {
  $('snapshot-date').textContent = t('读取失败'); $('download-files').textContent = t('目录信息加载失败，请刷新页面重试。');
  message(t('内置目录暂时无法读取；仍可选择条件并生成接口链接。'),true); throw error;
});
ready.catch(() => {});
generate();
