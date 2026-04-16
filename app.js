/**
 * BIS Entity List Viewer
 * ecfr.gov API → HTML 파싱 → 테이블 렌더링
 *
 * GitHub Pages 에서 실행하면 CORS 없이 동작합니다.
 * 로컬 file:// 에서는 CORS 차단으로 API 호출이 안 됩니다.
 */

/* ─────────────────────────────────────────────
   전역 상태
───────────────────────────────────────────── */
const State = {
  all:       [],       // 파싱된 전체 항목
  search:    '',
  country:   'ALL',
  sortKey:   'name',
  sortDir:   'asc',
  page:      1,
  expanded:  -1,
  perPage:   50,
};

const API_URL =
  'https://www.ecfr.gov/api/renderer/v1/content/enhanced/current/title-15/part-744' +
  '?appendix=Supplement%20No.%204%20to%20Part%20744';

/* ─────────────────────────────────────────────
   데이터 로드
───────────────────────────────────────────── */
async function loadData() {
  const btn = document.getElementById('loadBtn');
  btn.disabled = true;
  btn.textContent = '⏳ 로딩 중…';

  showOverlay('ecfr.gov에서 데이터 수신 중…', '');
  showProgress(5, 'API 호출 중…');
  hideAlert('err');
  hideAlert('ok');

  try {
    showProgress(10, 'HTML 다운로드 중… (대용량 파일, 30초~1분 소요)');
    setOverlaySub('데이터가 크면 시간이 걸립니다. 잠시 기다려 주세요.');

    const res = await fetch(API_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status} — ${res.statusText}`);

    showProgress(40, 'HTML 파싱 중…');
    setOverlayMsg('테이블 데이터 파싱 중…');

    const html = await res.text();

    showProgress(65, '항목 추출 중…');
    const entries = parseEntityList(html);

    showProgress(85, '화면 구성 중…');
    State.all     = entries;
    State.page    = 1;
    State.expanded = -1;

    // 통계 집계
    const countryCounts = {};
    entries.forEach(e => { countryCounts[e.country] = (countryCounts[e.country] || 0) + 1; });
    const numCountries = Object.keys(countryCounts).length;

    // 통계 표시
    setText('st-total',    entries.length.toLocaleString() + '개');
    setText('st-ctry',     numCountries + '개국');
    setText('st-time',     new Date().toLocaleString('ko-KR'));

    // 드롭다운 & 탭 구성
    buildCountrySelect(countryCounts);
    buildCountryTabs(countryCounts);

    showProgress(100, '완료');
    showAlert('ok', `✅ ${entries.length.toLocaleString()}개 항목 로드 완료 (${numCountries}개국)`);

    document.getElementById('ctrl').style.display = '';
    document.getElementById('main').style.display = '';
    render();

  } catch (err) {
    console.error(err);
    let msg = `❌ 오류: ${err.message}`;
    if (location.protocol === 'file:') {
      msg += '\n\n⚠️  로컬 파일(file://)에서는 브라우저 CORS 보안 정책으로 외부 API 호출이 차단됩니다.\n' +
             '    → 이 파일을 GitHub에 올리고 GitHub Pages(https://)에서 실행하세요.\n\n' +
             '    GitHub Pages 설정 방법:\n' +
             '    1. 저장소 → Settings → Pages\n' +
             '    2. Branch: main → Save\n' +
             '    3. https://아이디.github.io/저장소명/ 접속';
    }
    showAlert('err', msg);
  } finally {
    btn.disabled   = false;
    btn.textContent = '🔄 전체 데이터 로드';
    hideProgress();
    hideOverlay();
  }
}

/* ─────────────────────────────────────────────
   HTML 파싱
───────────────────────────────────────────── */
function parseEntityList(html) {
  const tmp = document.createElement('div');
  tmp.innerHTML = html;

  const entries = [];
  let currentCountry = '';

  tmp.querySelectorAll('table').forEach(table => {
    table.querySelectorAll('tr').forEach(tr => {
      const cells = tr.querySelectorAll('td');
      if (cells.length < 2) return;

      const c0  = cells[0]?.textContent.trim() ?? '';
      const c1h = cells[1]?.innerHTML ?? '';
      const c1t = cells[1]?.textContent.trim() ?? '';
      const c2  = cells[2]?.textContent.trim() ?? '';
      const c3  = cells[3]?.textContent.trim() ?? '';
      const c4  = cells[4]?.textContent.trim() ?? '';

      // 국가 헤더 행 감지 (모두 대문자)
      if (c0 && /^[A-Z][A-Z,\s\-\/]+$/.test(c0) && c0.length > 2 && c0.length < 70) {
        const candidate = c0
          .replace(/,\s*PEOPLE'S REPUBLIC OF/i, '')
          .replace(/,\s*REPUBLIC OF/i, '')
          .trim();
        if (candidate && !/^(FOR|ALL|SEE|THE|AND|OR|OF|TO|IN|ON|AT|BY|LICENSE|ITEMS|COUNTRY|ENTITY)$/.test(candidate)) {
          currentCountry = candidate;
        }
      }

      if (!c1t || c1t.length < 3) return;

      const name = extractName(c1t);
      if (!name || name.length < 3) return;

      const address = extractAddress(c1t);
      const aliases = extractAliases(c1h);
      const policy  = c3 || c2 || '';
      let   frCite  = (c4 || c3 || '').replace(/\s+/g, ' ').trim();
      if (frCite.length > 65) frCite = frCite.slice(0, 63) + '…';

      entries.push({
        name,
        aliases,
        country: currentCountry || 'UNKNOWN',
        address,
        policy,
        frCite,
      });
    });
  });

  // 중복 제거
  const seen = new Set();
  return entries.filter(e => {
    const key = `${e.name}|${e.country}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function extractName(text) {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  if (!lines.length) return '';

  let name = lines[0];

  // "a.k.a." 이전까지만
  const akaIdx = name.search(/,?\s*a\.k\.a\./i);
  if (akaIdx > 0) name = name.slice(0, akaIdx);

  // 주소 패턴 제거
  name = name.replace(/,\s*(No\.|Room\s|Floor\s|Building\s|Unit\s|Block\s|Flat\s|Suite\s|\d+\s(F|B)\s).*/i, '');

  return name.replace(/[,;.—*]+$/, '').trim().slice(0, 200);
}

function extractAddress(text) {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  for (let i = 1; i < lines.length && i < 8; i++) {
    const l = lines[i];
    if (l.startsWith('—') || l.startsWith('*') || l.length < 5) continue;
    if (
      /\d+.*(?:Street|Road|Avenue|District|Building|Floor|No\.|Lane|Blvd|Rd\.|Ave\.|St\.)/i.test(l) ||
      /(?:Beijing|Shanghai|Shenzhen|Guangzhou|Chengdu|Wuhan|Tianjin|Nanjing|Hangzhou|Hong Kong|Urumqi|Moscow|Tehran|Seoul|Tokyo|London|Berlin|Paris|Dubai|Singapore|Ankara)/i.test(l) ||
      /\d{4,6}/.test(l)
    ) {
      return l.replace(/^[—*\s]+/, '').slice(0, 160);
    }
  }
  return '';
}

function extractAliases(html) {
  const aliases = [];
  const matches = html.match(/—([^<\n—]{3,120})/g) || [];
  matches.forEach(m => {
    const a = m.replace(/^—/, '').replace(/<[^>]+>/g, '').trim().replace(/[;,.]+$/, '');
    if (
      a && a.length > 2 && a.length < 120 &&
      !/^(No\.|Room|Floor|Building|Unit|and |or )/i.test(a) &&
      !/^\d/.test(a)
    ) {
      aliases.push(a);
    }
  });
  return aliases.slice(0, 6);
}

/* ─────────────────────────────────────────────
   국가 드롭다운 & 탭
───────────────────────────────────────────── */
function buildCountrySelect(counts) {
  const sel = document.getElementById('country-sel');
  sel.innerHTML = `<option value="ALL">🌍 전체 국가 (${Object.keys(counts).length}개국)</option>`;
  Object.keys(counts).sort().forEach(c => {
    const opt = document.createElement('option');
    opt.value       = c;
    opt.textContent = `${c} (${counts[c]})`;
    sel.appendChild(opt);
  });
}

function buildCountryTabs(counts) {
  const el     = document.getElementById('ctry-tabs');
  const sorted = Object.keys(counts).sort((a, b) => counts[b] - counts[a]);
  const top14  = sorted.slice(0, 14);

  const tabs = [{ key: 'ALL', label: '전체', n: State.all.length }, ...top14.map(c => ({ key: c, label: c, n: counts[c] }))];

  el.innerHTML = tabs.map(t => `
    <button
      class="ctab ${State.country === t.key ? 'active' : ''}"
      onclick="setCountry('${escJ(t.key)}')"
    >${escH(t.label)}<span class="tab-count">${t.n}</span></button>
  `).join('');
}

/* ─────────────────────────────────────────────
   필터 · 정렬
───────────────────────────────────────────── */
function getFiltered() {
  const q = State.search.toLowerCase();
  return State.all.filter(e => {
    const matchSearch = !q ||
      (e.name    || '').toLowerCase().includes(q) ||
      (e.country || '').toLowerCase().includes(q) ||
      (e.address || '').toLowerCase().includes(q) ||
      (e.aliases || []).join(' ').toLowerCase().includes(q);
    const matchCountry = State.country === 'ALL' || e.country === State.country;
    return matchSearch && matchCountry;
  });
}

function getSorted(list) {
  return [...list].sort((a, b) => {
    const va = (a[State.sortKey] || '').toLowerCase();
    const vb = (b[State.sortKey] || '').toLowerCase();
    if (va < vb) return State.sortDir === 'asc' ? -1 : 1;
    if (va > vb) return State.sortDir === 'asc' ?  1 : -1;
    return 0;
  });
}

/* ─────────────────────────────────────────────
   렌더링
───────────────────────────────────────────── */
function render() {
  const filtered = getFiltered();
  const sorted   = getSorted(filtered);
  const total    = sorted.length;
  const pages    = Math.max(1, Math.ceil(total / State.perPage));

  if (State.page > pages) State.page = pages;

  const slice = sorted.slice((State.page - 1) * State.perPage, State.page * State.perPage);

  // 통계 업데이트
  setText('st-filtered', total.toLocaleString() + '개');
  setText('result-count', `${total.toLocaleString()}개 항목 (${slice.length}개 표시 · ${State.page}/${pages} 페이지)`);

  // 테이블 행 생성
  const tbody = document.getElementById('tbl-body');
  tbody.innerHTML = slice.map((e, i) => {
    const idx      = (State.page - 1) * State.perPage + i + 1;
    const expanded = State.expanded === idx;

    const aliasHTML = e.aliases?.length
      ? `<div class="entity-aliases">별칭: ${escH(e.aliases.join(' / '))}</div>` : '';

    const addrExpandHTML = (expanded && e.address)
      ? `<div class="entity-address-expand">📍 ${escH(e.address)}</div>` : '';

    const isDeny  = (e.policy || '').toLowerCase().includes('denial');
    const polCls  = isDeny ? 'pol-deny' : 'pol-case';
    let   polText = (e.policy || '')
      .replace(/For all items subject to the EAR[.;,]?/gi, '')
      .replace(/See §[^\.\n]+\./g, '')
      .replace(/\(See[^)]+\)/g, '')
      .replace(/\s+/g, ' ').trim();
    if (polText.length > 80) polText = polText.slice(0, 78) + '…';
    if (!polText.trim()) polText = isDeny ? 'Presumption of denial' : 'Case-by-case';

    return `
      <tr class="${expanded ? 'expanded' : ''}" onclick="toggleRow(${idx})">
        <td class="td-num col-num">${idx}</td>
        <td>
          <div class="entity-name">${escH(e.name)}</div>
          ${aliasHTML}
          ${addrExpandHTML}
        </td>
        <td style="vertical-align:middle">
          <span class="country-badge">${escH(e.country)}</span>
        </td>
        <td class="td-addr">${escH(e.address || '—')}</td>
        <td class="td-policy ${polCls}">${escH(polText)}</td>
        <td class="td-fr">${escH(e.frCite || '—')}</td>
      </tr>`;
  }).join('');

  // 헤더 정렬 표시
  ['name', 'country'].forEach(k => {
    const th = document.getElementById(`th-${k}`);
    if (!th) return;
    const labels = { name: '기업 / 단체명', country: '국가' };
    const arrow  = State.sortKey === k ? (State.sortDir === 'asc' ? ' ▲' : ' ▼') : '';
    th.textContent = labels[k] + arrow;
    th.className   = 'sortable' + (State.sortKey === k ? ' sorted' : '');
  });

  renderPagination(pages);
}

function renderPagination(pages) {
  const el = document.getElementById('pagination');
  if (pages <= 1) { el.innerHTML = ''; return; }

  const cur = State.page;
  let html  = '';

  html += btnHTML('◀◀', `gp(1)`,       cur === 1);
  html += btnHTML('◀',   `gp(${cur-1})`, cur === 1);

  const start = Math.max(1, Math.min(cur - 3, pages - 6));
  for (let p = start; p <= Math.min(start + 6, pages); p++) {
    html += `<button class="page-btn${p === cur ? ' active' : ''}" onclick="gp(${p})">${p}</button>`;
  }

  html += btnHTML('▶',   `gp(${cur+1})`, cur === pages);
  html += btnHTML('▶▶', `gp(${pages})`,  cur === pages);

  el.innerHTML = html;
}

function btnHTML(label, onclick, disabled) {
  return `<button class="page-btn" onclick="${onclick}"${disabled ? ' disabled' : ''}>${label}</button>`;
}

/* ─────────────────────────────────────────────
   이벤트 핸들러
───────────────────────────────────────────── */
function onSearch() {
  State.search = document.getElementById('search-input').value;
  State.page   = 1;
  render();
}

function onCountryChange() {
  State.country = document.getElementById('country-sel').value;
  State.page    = 1;
  updateTabsActive();
  render();
}

function setCountry(c) {
  State.country = c;
  document.getElementById('country-sel').value = c;
  State.page    = 1;
  updateTabsActive();
  render();
}

function setSort(key) {
  if (State.sortKey === key) {
    State.sortDir = State.sortDir === 'asc' ? 'desc' : 'asc';
  } else {
    State.sortKey = key;
    State.sortDir = 'asc';
  }
  State.page = 1;
  render();
}

function onSortChange() {
  State.sortKey = document.getElementById('sort-sel').value;
  State.page    = 1;
  render();
}

function toggleDir() {
  State.sortDir = State.sortDir === 'asc' ? 'desc' : 'asc';
  document.getElementById('dir-btn').textContent =
    State.sortDir === 'asc' ? '↑ 오름차순' : '↓ 내림차순';
  render();
}

function gp(p) { State.page = p; render(); }

function toggleRow(idx) {
  State.expanded = State.expanded === idx ? -1 : idx;
  render();
}

function updateTabsActive() {
  document.querySelectorAll('.ctab').forEach(btn => {
    btn.classList.toggle('active',
      btn.getAttribute('onclick')?.includes(`'${State.country}'`) ?? false);
  });
}

/* ─────────────────────────────────────────────
   UI 유틸
───────────────────────────────────────────── */
function showOverlay(msg, sub) {
  document.getElementById('overlay').classList.add('show');
  document.getElementById('overlay-msg').textContent = msg;
  document.getElementById('overlay-sub').textContent = sub;
}
function hideOverlay() { document.getElementById('overlay').classList.remove('show'); }
function setOverlayMsg(msg) { document.getElementById('overlay-msg').textContent = msg; }
function setOverlaySub(sub) { document.getElementById('overlay-sub').textContent = sub; }

function showProgress(pct, label) {
  document.getElementById('prog-wrap').style.display  = 'block';
  document.getElementById('prog-fill').style.width    = pct + '%';
  document.getElementById('prog-label').textContent   = label;
}
function hideProgress() { document.getElementById('prog-wrap').style.display = 'none'; }

function showAlert(type, msg) {
  const id = type === 'err' ? 'err-box' : 'ok-box';
  const el = document.getElementById(id);
  el.textContent   = msg;
  el.style.display = 'block';
}
function hideAlert(type) {
  document.getElementById(type === 'err' ? 'err-box' : 'ok-box').style.display = 'none';
}

function setText(id, text) {
  const el = document.getElementById(id);
  if (el) el.textContent = text;
}

function escH(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function escJ(s) {
  return String(s).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/* ─────────────────────────────────────────────
   초기화 — ctrl / main 숨기기
───────────────────────────────────────────── */
document.getElementById('ctrl').style.display = 'none';
document.getElementById('main').style.display = 'none';
