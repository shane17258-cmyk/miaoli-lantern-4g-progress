/* =========================================================
   苗栗燈會 · 基地台部署監控
   Map + station progress + Excel import/export
   ========================================================= */
(() => {
  'use strict';

  /* global L, XLSX */

  const BASE = window.__SITE_DATA__ || {};
  const DB = window.OpsDB || { enabled: false };
  const STORAGE_KEY = 'miaoli-lantern-ops-v2';
  const XLSX_NAME = 'site.xlsx';
  const MAX_PHOTOS = 8;

  const PALETTE = [
    '#38bdf8', '#34d399', '#fbbf24', '#a78bfa', '#f472b6', '#fb923c',
    '#22d3ee', '#4ade80', '#facc15', '#c084fc', '#f87171', '#2dd4bf',
  ];

  const SECTOR_COLORS = {
    '5G': { fill: '#facc15', stroke: '#eab308', text: '#111111' },
    'R3': { fill: '#a855f7', stroke: '#9333ea', text: '#ffffff' },
    '3B': { fill: '#ef4444', stroke: '#dc2626', text: '#ffffff' },
    '2P': { fill: '#3b82f6', stroke: '#2563eb', text: '#ffffff' },
    '3B+': { fill: '#22c55e', stroke: '#16a34a', text: '#111111' },
  };

  const PROGRESS = [
    { key: 'power', label: '電力', noteKey: 'powerNote', color: '#fbbf24', cls: 'c-power' },
    { key: 'fiber', label: '光纖', noteKey: 'fiberNote', color: '#38bdf8', cls: 'c-fiber' },
    { key: 'eng', label: '工程', noteKey: 'engNote', color: '#a78bfa', cls: 'c-eng' },
    { key: 'onAir', label: '開台', noteKey: 'onAirNote', color: '#34d399', cls: 'c-onair' },
  ];

  // 對應 Excel「選單」工作表；保留為建議值，仍可自由輸入
  const NOTE_OPTIONS = {
    power: ['申請中', '變壓器完成', '配電箱完成', '待電線佈放', '完成'],
    fiber: ['申請中', '待淺挖', '待佈纜', '待測通', '完成'],
    eng: ['物料申請', '物料指配', '物料領用', '完成'],
    onAir: ['SD申請中', 'BBU端完成', '有SD，待開台', '完成'],
  };

  const EQUIP_TYPES = ['主設備', '天線', '系統', '光纖', 'DWDM', '電源模組'];

  // Excel「選單」工作表：備註用語與進度百分比對照
  const MENU_ROWS = [
    ['申請中', '申請中', '', '', 0],
    ['變壓器完成', '待淺挖', '物料申請', 'SD申請中', 25],
    ['配電箱完成', '待佈纜', '物料指配', 'BBU端完成', 50],
    ['待電線佈放', '待測通', '物料領用', '有SD，待開台', 75],
    ['完成', '完成', '完成', '完成', 100],
  ];

  const CONFIG_FIELDS = [
    ['RAN 類型', 'ran'],
    ['樣式', 'style'],
    ['負責人', 'owner'],
    ['電力來源', 'power'],
    ['4G 組態', 'config4G'],
    ['5G 組態', 'config5G'],
    ['RU_4G', 'ru4G'],
    ['RU_5G', 'ru5G'],
    ['4G 電力', 'power4G'],
    ['5G 電力', 'power5G'],
    ['4G 系統', 'sys4G'],
    ['5G 系統', 'sys5G'],
  ];

  const COLOR_MODE_LABELS = {
    owner: '負責人',
    ran: 'RAN',
    style: '樣式',
    power: '電力來源',
    status: '開台狀態',
    single: '單色',
  };

  const state = {
    sites: [],
    sectors: [],
    inventory: [],
    photos: [],
    generatedAt: BASE.generatedAt || '',
    base: BASE.generatedAt || '',
    source: 'data.js',
    mode: DB.enabled ? 'db' : 'file',
    dbError: '',
    user: null,
    savedAt: null,
    dirty: false,
    lastExport: null,
    colorMode: 'owner',
    filterValue: '__ALL__',
    search: '',
    activeSiteId: null,
    editing: null,
    tab: 'dashboard',
    staleSaved: false,
    saving: false,
    pendingRefresh: false,
  };

  const categoryMaps = { owner: {}, ran: {}, style: {}, power: {}, status: {} };
  const $ = (id) => document.getElementById(id);

  let map = null;
  let sectorLayer = null;
  let siteLayer = null;
  let toastTimer = null;
  let filtered = { sites: [], sectors: [] };
  let allowUnload = false;
  let refreshTimer = null;

  function isDb() {
    return DB.enabled && state.mode === 'db';
  }

  function isAuthed() {
    return !DB.enabled || Boolean(state.user);
  }

  function isAdmin() {
    return Boolean(state.user && state.user.app_metadata && state.user.app_metadata.role === 'admin');
  }

  /* ----------------------------- auth ----------------------------- */

  function openLogin(message) {
    if (!DB.enabled) {
      toast('尚未設定資料庫，目前是唯讀模式。', 'error');
      return;
    }
    const modal = $('loginModal');
    if (!modal) return;
    if ($('loginError')) $('loginError').hidden = true;
    const hint = document.querySelector('.login-hint');
    if (hint && message) hint.textContent = message;
    modal.hidden = false;
    setTimeout(() => {
      const email = $('loginEmail');
      if (email && !email.value) email.focus();
      else if ($('loginPassword')) $('loginPassword').focus();
    }, 60);
  }

  function closeLogin() {
    const modal = $('loginModal');
    if (modal) modal.hidden = true;
    if ($('loginError')) $('loginError').hidden = true;
  }

  function renderAuth() {
    const authed = Boolean(state.user);
    const text = $('authBtnText');
    if (text) text.textContent = authed ? '已登入' : '登入';
    const btn = $('authBtn');
    if (btn) {
      btn.hidden = !DB.enabled;
      btn.classList.toggle('is-authed', authed);
      btn.title = authed ? (state.user.email || '已登入') : '登入帳號';
    }

    const admin = isAdmin();
    const card = $('accountCard');
    if (card) card.hidden = !DB.enabled;
    if ($('accountName')) {
      $('accountName').textContent = authed ? (state.user.email || '已登入') : '未登入';
    }
    if ($('accountHint')) {
      $('accountHint').textContent = authed
        ? (admin ? '管理員：可編輯站台／扇形、刪除站台與匯入 Excel' : '一般使用者：可編輯站台、設備、照片與扇形')
        : '登入後才能編輯資料與上傳照片';
    }
    if ($('accountBtn')) $('accountBtn').textContent = authed ? '登出' : '登入';
    if ($('accountAvatar')) $('accountAvatar').textContent = authed ? '✓' : '👤';

    // 刪除站台與 Excel 匯入僅限管理員
    const canImport = !DB.enabled || admin;
    if ($('importXlsx')) $('importXlsx').hidden = !canImport;
    if ($('importNote')) {
      $('importNote').hidden = canImport;
      $('importNote').textContent = authed
        ? '只有管理員可以從 Excel 匯入資料庫。'
        : '登入管理員帳號後才能從 Excel 匯入資料庫。';
    }
  }

  async function submitLogin(event) {
    if (event) event.preventDefault();
    if (!DB.enabled) return;
    const email = text(($('loginEmail') || {}).value);
    const password = ($('loginPassword') || {}).value || '';
    const errorBox = $('loginError');
    const submit = $('loginSubmit');
    if (!email || !password) {
      if (errorBox) {
        errorBox.textContent = '請輸入電子郵件與密碼。';
        errorBox.hidden = false;
      }
      return;
    }
    if (submit) {
      submit.disabled = true;
      submit.textContent = '登入中…';
    }
    try {
      await DB.signIn(email, password);
      state.user = DB.currentUser();
      closeLogin();
      if ($('loginPassword')) $('loginPassword').value = '';
      renderAuth();
      await refreshFromDb(true);
      toast('已登入，可以開始編輯。');
    } catch (err) {
      const message = err && err.message ? err.message : String(err);
      if (errorBox) {
        errorBox.textContent = /invalid/i.test(message) ? '帳號或密碼錯誤。' : message;
        errorBox.hidden = false;
      }
    } finally {
      if (submit) {
        submit.disabled = false;
        submit.textContent = '登入';
      }
    }
  }

  async function toggleAccount() {
    if (!DB.enabled) {
      toast('尚未設定資料庫，目前是唯讀模式。', 'error');
      return;
    }
    if (!state.user) {
      openLogin('登入後才能編輯資料與上傳照片。');
      return;
    }
    const ok = window.confirm('確定要登出嗎？未儲存的表單內容會保留在畫面上。');
    if (!ok) return;
    await DB.signOut();
    state.user = null;
    renderAuth();
    renderSync();
    toast('已登出，目前為唯讀模式。');
  }

  function requireAuth() {
    if (!DB.enabled) return true;
    if (state.mode !== 'db') {
      toast('資料庫離線，目前無法編輯。', 'error');
      return false;
    }
    if (state.user) return true;
    openLogin('請先登入才能編輯站台或上傳照片。');
    return false;
  }

  /* ----------------------------- helpers ----------------------------- */

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function text(value) {
    return value == null ? '' : String(value).trim();
  }

  function toNum(value, fallback = 0) {
    if (value == null || value === '') return fallback;
    const n = Number(String(value).replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : fallback;
  }

  function clamp(value, min = 0, max = 100) {
    return Math.max(min, Math.min(max, Math.round(toNum(value, 0))));
  }

  function avgProgress(site) {
    const p = site.progress || {};
    return Math.round((clamp(p.power) + clamp(p.fiber) + clamp(p.eng) + clamp(p.onAir)) / 4);
  }

  // 完成率＝該階段 100% 的站數／總站數，無條件捨去到小數 1 位
  function completionRate(done, total) {
    if (!total) return '0.0';
    return (Math.floor((done / total) * 1000) / 10).toFixed(1);
  }

  function completedCount(sites, key) {
    return sites.filter((site) => clamp((site.progress || {})[key]) >= 100).length;
  }

  // 依 Excel「選單」分頁，把進度百分比對應到備註用語
  function noteForProgress(key, value) {
    const index = ['power', 'fiber', 'eng', 'onAir'].indexOf(key);
    if (index < 0) return '';
    const milestone = Math.floor(clamp(value) / 25) * 25;
    const row = MENU_ROWS.find((item) => toNum(item[4]) === milestone);
    return row ? text(row[index]) : '';
  }

  // 資料庫備註優先；沒有備註時自動顯示百分比對照文字
  function siteNote(site, p) {
    const saved = text((site.notes || {})[p.noteKey]);
    if (saved) return saved;
    return noteForProgress(p.key, (site.progress || {})[p.key]);
  }

  function updateNotePlaceholder(key, value) {
    const p = PROGRESS.find((item) => item.key === key);
    const input = $('pe-note-' + key);
    if (!p || !input) return;
    const autoNote = noteForProgress(key, value);
    input.placeholder = autoNote
      ? `自動對照：${autoNote}（可手動覆寫）`
      : `備註（寫入 ${p.noteKey}）`;
  }

  function siteNumber(name) {
    const m = String(name || '').match(/\d+/);
    return m ? String(Number(m[0])) : '';
  }

  function sectorsForSite(site) {
    if (!site) return [];
    const n = siteNumber(site.name);
    const byNumber = n
      ? state.sectors.filter((sector) => siteNumber(sector.name) === n)
      : [];
    if (byNumber.length) return byNumber;
    return state.sectors.filter((sector) =>
      Math.abs(toNum(sector.lat) - toNum(site.lat)) < 0.00025 &&
      Math.abs(toNum(sector.lon) - toNum(site.lng)) < 0.00025
    );
  }

  function fmtDateTime(value) {
    if (!value) return '—';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toLocaleString('zh-TW', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hour12: false,
    });
  }

  function toast(message, type) {
    const node = $('toast');
    if (!node) return;
    node.textContent = message;
    node.classList.toggle('is-error', type === 'error');
    node.classList.add('is-show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => node.classList.remove('is-show'), 2800);
  }

  function deepClone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function statusBucket(site) {
    const p = clamp((site.progress || {}).onAir);
    if (p >= 100) return '已開台 (100%)';
    if (p >= 75) return '75–99%';
    if (p >= 50) return '50–74%';
    if (p >= 25) return '25–49%';
    return '未達 25%';
  }

  function categoryValue(site, mode) {
    if (mode === 'owner') return text(site.owner) || '未指派';
    if (mode === 'ran') return text(site.ran) || '未指定 RAN';
    if (mode === 'style') return text(site.style) || '未指定樣式';
    if (mode === 'power') return text(site.power) || '未指定電力';
    if (mode === 'status') return statusBucket(site);
    return '站台';
  }

  function siteColor(site) {
    if (state.colorMode === 'single') return '#38bdf8';
    const value = categoryValue(site, state.colorMode);
    return categoryMaps[state.colorMode][value] || '#38bdf8';
  }

  /* ----------------------------- persistence ----------------------------- */

  function readSaved() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (!parsed || !Array.isArray(parsed.sites)) return null;
      return parsed;
    } catch (err) {
      return null;
    }
  }

  function persist() {
    const payload = {
      base: state.base,
      sites: state.sites,
      sectors: state.sectors,
      inventory: state.inventory,
      generatedAt: state.generatedAt,
      savedAt: Date.now(),
      dirty: state.dirty,
      lastExport: state.lastExport,
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
      state.savedAt = payload.savedAt;
    } catch (err) {
      /* storage disabled or full — keep working in memory */
    }
  }

  function markDirty() {
    state.dirty = true;
    persist();
  }

  function signatureOf(payload) {
    const raw = JSON.stringify([payload.sites || [], payload.sectors || [], payload.inventory || []]);
    let hash = 2166136261;
    for (let i = 0; i < raw.length; i += 1) {
      hash ^= raw.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(36) + '-' + raw.length.toString(36);
  }

  function restoreSaved() {
    const saved = readSaved();
    if (saved && saved.base === state.base && saved.sites.length) {
      state.sites = saved.sites;
      state.sectors = Array.isArray(saved.sectors) ? saved.sectors : deepClone(BASE.sectors || []);
      state.inventory = Array.isArray(saved.inventory) ? saved.inventory : deepClone(BASE.inventory || []);
      state.savedAt = saved.savedAt || null;
      state.dirty = Boolean(saved.dirty);
      state.lastExport = saved.lastExport || null;
      return;
    }
    if (saved) state.staleSaved = true;
    state.savedAt = null;
    state.dirty = false;
    state.lastExport = null;
  }

  async function loadLiveData() {
    let loaded = false;

    if (window.XLSX) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 7000);
      try {
        const response = await fetch('site.xlsx?ts=' + Date.now(), {
          cache: 'no-store',
          signal: controller.signal,
        });
        if (response.ok) {
          const buffer = await response.arrayBuffer();
          const workbook = XLSX.read(buffer, { type: 'array' });
          const parsed = parseWorkbook(workbook);
          state.sites = parsed.sites;
          state.sectors = parsed.sectors;
          state.inventory = parsed.inventory;
          state.base = 'xlsx:' + signatureOf(parsed);
          state.generatedAt = response.headers.get('last-modified') || new Date().toISOString();
          state.source = 'site.xlsx';
          loaded = true;
        }
      } catch (err) {
        console.warn('site.xlsx 載入失敗，改用 data.js 備援資料。', err);
      } finally {
        clearTimeout(timer);
      }
    }

    if (!loaded) {
      state.sites = deepClone(BASE.sites || []);
      state.sectors = deepClone(BASE.sectors || []);
      state.inventory = deepClone(BASE.inventory || []);
      state.base = 'js:' + (BASE.generatedAt || 'fallback');
      state.generatedAt = BASE.generatedAt || '';
      state.source = 'data.js';
    }

    restoreSaved();
  }

  async function loadDbData() {
    if (!DB.enabled) return false;
    const data = await DB.loadAll();
    state.sites = data.sites;
    state.sectors = data.sectors;
    state.inventory = data.inventory;
    state.photos = data.photos;
    state.source = 'supabase';
    state.generatedAt = data.updatedAt || new Date().toISOString();
    state.remoteAt = Date.now();
    state.dirty = false;
    state.lastExport = null;
    state.dbError = '';
    return true;
  }

  async function refreshFromDb(silent) {
    if (!DB.enabled) return;
    try {
      await loadDbData();
      rebuildCategoryMaps();
      rebuildFilterOptions();
      renderAll();
      if (!silent) toast('已重新整理資料庫資料。');
    } catch (err) {
      console.error(err);
      state.dbError = err.message || String(err);
      if (!silent) toast('重新整理失敗：' + state.dbError, 'error');
      renderSync();
    }
  }

  function scheduleRefresh() {
    if (!DB.enabled) return;
    clearTimeout(refreshTimer);
    refreshTimer = setTimeout(() => {
      if (state.editing) {
        state.pendingRefresh = true;
        return;
      }
      refreshFromDb(true);
    }, 500);
  }

  /* ----------------------------- colors / filters ----------------------------- */

  function rebuildCategoryMaps() {
    ['owner', 'ran', 'style', 'power', 'status'].forEach((mode) => {
      const counts = new Map();
      state.sites.forEach((site) => {
        const value = categoryValue(site, mode);
        counts.set(value, (counts.get(value) || 0) + 1);
      });
      const sorted = [...counts.entries()].sort(
        (a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]), 'zh-Hant')
      );
      const mapForMode = {};
      sorted.forEach(([value], index) => {
        mapForMode[value] = PALETTE[index % PALETTE.length];
      });
      categoryMaps[mode] = mapForMode;
    });
  }

  function rebuildFilterOptions() {
    const select = $('filterValue');
    if (!select) return;
    const mode = state.colorMode;
    const values = Object.keys(categoryMaps[mode] || {});
    if (mode === 'single') {
      select.innerHTML = '<option value="__ALL__">全部</option>';
      select.value = '__ALL__';
      state.filterValue = '__ALL__';
      return;
    }
    const previous = state.filterValue;
    select.innerHTML = '<option value="__ALL__">全部</option>' + values
      .map((value) => `<option value="${esc(value)}">${esc(value)}</option>`)
      .join('');
    if (values.includes(previous)) {
      select.value = previous;
    } else {
      select.value = '__ALL__';
      state.filterValue = '__ALL__';
    }
  }

  function populateDatalists() {
    const unique = (values) => [...new Set(values.map(text).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'zh-Hant'));
    const fill = (id, values) => {
      const node = $(id);
      if (!node) return;
      node.innerHTML = values.map((value) => `<option value="${esc(value)}"></option>`).join('');
    };
    fill('styleOptions', unique(state.sites.map((site) => site.style)));
    fill('ownerOptions', unique(state.sites.map((site) => site.owner)));
  }

  function matchesSearch(site, query) {
    if (!query) return true;
    const haystack = [
      site.name, site.ran, site.style, site.owner, site.power,
      site.config4G, site.config5G, site.ru4G, site.ru5G,
      site.sys4G, site.sys5G, ...(site.notes ? Object.values(site.notes) : []),
    ].join(' ').toLowerCase();
    return haystack.includes(query);
  }

  function applyFilters() {
    const query = state.search.trim().toLowerCase();
    let sites = state.sites.filter((site) => matchesSearch(site, query));

    if (state.filterValue !== '__ALL__') {
      sites = sites.filter((site) => categoryValue(site, state.colorMode) === state.filterValue);
    }

    const numbers = new Set();
    sites.forEach((site) => {
      const n = siteNumber(site.name);
      if (n) numbers.add(n);
    });

    let sectors = state.sectors;
    if (query || state.filterValue !== '__ALL__') {
      sectors = state.sectors.filter((sector) => {
        const n = siteNumber(sector.name);
        if (n && numbers.has(n)) return true;
        return sites.some((site) =>
          Math.abs(toNum(site.lat) - toNum(sector.lat)) < 0.00025 &&
          Math.abs(toNum(site.lng) - toNum(sector.lon)) < 0.00025
        );
      });
    }

    filtered = { sites, sectors };
    drawMap();
    renderList();
    renderLegend();
    updateCounts();
  }

  /* ----------------------------- map ----------------------------- */

  function initMap() {
    if (!window.L) return;
    map = L.map('map', {
      center: [24.6058, 120.8232],
      zoom: 16,
      zoomControl: true,
      attributionControl: true,
    });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 19,
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',
    }).addTo(map);

    sectorLayer = L.layerGroup().addTo(map);
    siteLayer = L.layerGroup().addTo(map);
  }

  function sectorColor(type) {
    const key = text(type).toUpperCase();
    return SECTOR_COLORS[key] || { fill: '#94a3b8', stroke: '#64748b', text: '#ffffff' };
  }

  function createSectorPoints(lat, lon, azimuth, beamwidth, radiusMeters) {
    const points = [[lat, lon]];
    const radiusDeg = toNum(radiusMeters, 50) / 111320;
    const startAngle = toNum(azimuth) - toNum(beamwidth, 60) / 2;
    const endAngle = toNum(azimuth) + toNum(beamwidth, 60) / 2;
    const step = toNum(beamwidth, 60) >= 360 ? 10 : 5;

    for (let angle = startAngle; angle <= endAngle; angle += step) {
      const rad = ((angle - 90) * Math.PI) / 180;
      const pLat = lat + radiusDeg * Math.sin(-rad);
      const pLon = lon + (radiusDeg * Math.cos(rad)) / Math.cos((lat * Math.PI) / 180);
      points.push([pLat, pLon]);
    }
    points.push([lat, lon]);
    return points;
  }

  function pinIcon(color, label) {
    return L.divIcon({
      className: 'site-pin',
      html: `<span class="pin-body" style="--pin:${esc(color)}"><b>${esc(label)}</b></span>`,
      iconSize: [30, 30],
      iconAnchor: [15, 28],
      popupAnchor: [0, -26],
    });
  }

  function popupHtml(site) {
    return `<div style="min-width:190px;">
      <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px;">
        <strong style="font-size:14px;">${esc(site.name)}</strong>
        <span style="font-size:10px;color:#7f92ab;">${esc(site.ran || '')}</span>
      </div>
      <div style="font-size:11px;color:#9fb2c9;margin-bottom:2px;">${esc(site.owner || '未指派')} · ${esc(site.style || '未指定樣式')}</div>
      ${PROGRESS.map((p) => `
        <div style="display:flex;align-items:center;gap:7px;margin-top:4px;">
          <span style="flex:0 0 26px;font-size:10px;color:#7f92ab;">${p.label}</span>
          <span style="flex:1;height:5px;border-radius:9px;background:#1a2637;overflow:hidden;">
            <i style="display:block;height:100%;width:${clamp(site.progress[p.key])}%;background:${p.color};"></i>
          </span>
          <b style="flex:0 0 30px;text-align:right;font-size:10px;font-variant-numeric:tabular-nums;">${clamp(site.progress[p.key])}%</b>
        </div>`).join('')}
    </div>`;
  }

  function drawMap() {
    if (!map || !sectorLayer || !siteLayer) return;
    sectorLayer.clearLayers();
    siteLayer.clearLayers();

    filtered.sectors.forEach((sector) => {
      const color = sectorColor(sector.type);
      const points = createSectorPoints(
        toNum(sector.lat), toNum(sector.lon),
        sector.center_azimuth, sector.beamwidth, sector.radius_m
      );
      const polygon = L.polygon(points, {
        color: color.stroke,
        weight: 1.4,
        opacity: 0.9,
        fillColor: color.fill,
        fillOpacity: 0.4,
        bubblingMouseEvents: false,
      });
      polygon.bindTooltip(
        `<b>${esc(sector.name)}</b> · ${esc(sector.type || '未分類')}<br>方位 ${toNum(sector.center_azimuth)}° · 寬 ${toNum(sector.beamwidth, 60)}° · 半徑 ${toNum(sector.radius_m, 50)}m`,
        { sticky: true, direction: 'top' }
      );
      polygon.on('click', () => {
        const matched = state.sites.find((site) => {
          const n = siteNumber(site.name);
          return n && siteNumber(sector.name) === n;
        }) || state.sites.find((site) =>
          Math.abs(toNum(site.lat) - toNum(sector.lat)) < 0.00025 &&
          Math.abs(toNum(site.lng) - toNum(sector.lon)) < 0.00025
        );
        if (matched) openDetail(matched.id);
      });
      sectorLayer.addLayer(polygon);
    });

    filtered.sites.forEach((site) => {
      const label = siteNumber(site.name) || text(site.name).slice(0, 1) || '•';
      const marker = L.marker([toNum(site.lat), toNum(site.lng)], {
        icon: pinIcon(siteColor(site), label),
        title: text(site.name),
        riseOnHover: true,
      });
      marker.bindPopup(popupHtml(site));
      marker.on('click', () => openDetail(site.id));
      siteLayer.addLayer(marker);
    });

    const empty = $('mapEmpty');
    if (empty) empty.hidden = filtered.sites.length > 0;
  }

  function fitMap() {
    if (!map) return;
    const points = [];
    filtered.sites.forEach((site) => points.push([toNum(site.lat), toNum(site.lng)]));
    filtered.sectors.forEach((sector) => points.push([toNum(sector.lat), toNum(sector.lon)]));
    if (!points.length) return;
    const bounds = L.latLngBounds(points);
    map.fitBounds(bounds.pad(0.18), { maxZoom: 18, animate: true });
  }

  /* ----------------------------- list / legend / counts ----------------------------- */

  function renderList() {
    const list = $('siteList');
    if (!list) return;

    if (!filtered.sites.length) {
      list.innerHTML = '<div class="list-empty">沒有符合條件的站台<br>請調整搜尋或篩選條件</div>';
      return;
    }

    list.innerHTML = filtered.sites.map((site) => {
      const avg = avgProgress(site);
      const avgClass = avg >= 75 ? '' : avg >= 45 ? 'mid' : 'low';
      const onAir = clamp((site.progress || {}).onAir);
      return `<article class="site-card${site.id === state.activeSiteId ? ' is-active' : ''}" data-id="${esc(site.id)}" role="button" tabindex="0">
        <div class="site-card-top">
          <span class="pin-dot" style="background:${esc(siteColor(site))}"></span>
          <span class="site-card-name">${esc(site.name)}</span>
          <span class="site-card-style">${esc(site.style || '')}</span>
          <span class="site-card-avg ${avgClass}">${avg}%</span>
        </div>
        <div class="site-card-sub">
          <span>${esc(site.ran || '未分類')}</span>
          <span class="dot-sep">·</span>
          <span>${esc(site.owner || '未指派')}</span>
          <span class="dot-sep">·</span>
          <span>開台 ${onAir}%</span>
        </div>
        <div class="mini-bars">
          ${PROGRESS.map((p) => `<div class="mini-bar"><i class="${p.cls}" style="width:${clamp(site.progress[p.key])}%"></i></div>`).join('')}
        </div>
      </article>`;
    }).join('');
  }

  function renderLegend() {
    const box = $('mapLegend');
    if (!box) return;
    if (state.colorMode === 'single') {
      box.hidden = true;
      return;
    }
    const entries = Object.keys(categoryMaps[state.colorMode] || {});
    if (!entries.length) {
      box.hidden = true;
      return;
    }
    box.hidden = false;
    box.innerHTML = `<h4>著色 · ${esc(COLOR_MODE_LABELS[state.colorMode] || '')}</h4>` +
      entries.map((value) => `<div class="legend-row">
        <i style="background:${esc(categoryMaps[state.colorMode][value])}"></i>
        <span>${esc(value)}</span>
      </div>`).join('');
  }

  function updateCounts() {
    const onAir = state.sites.filter((site) => clamp((site.progress || {}).onAir) >= 100).length;
    const avg = state.sites.length
      ? Math.round(state.sites.reduce((sum, site) => sum + avgProgress(site), 0) / state.sites.length)
      : 0;

    if ($('statSites')) $('statSites').textContent = state.sites.length;
    if ($('statOnAir')) $('statOnAir').textContent = onAir;
    if ($('statSectors')) $('statSectors').textContent = state.sectors.length;
    if ($('tabSiteCount')) $('tabSiteCount').textContent = filtered.sites.length;

    if ($('mapCount')) {
      $('mapCount').textContent = `顯示 ${filtered.sites.length} 站 · ${filtered.sectors.length} 扇形 · 平均 ${avg}%`;
    }

    if ($('listCount')) {
      const filterLabel = state.filterValue === '__ALL__'
        ? ''
        : ` · ${COLOR_MODE_LABELS[state.colorMode]}: ${state.filterValue}`;
      $('listCount').textContent = `${filtered.sites.length} 個站台${filterLabel}`;
    }

    if ($('statSync')) {
      if (DB.enabled) {
        $('statSync').textContent = state.mode === 'db'
          ? (state.user ? '即時' : '唯讀')
          : '離線';
        $('statSync').className = state.mode === 'db'
          ? (state.user ? 'c-green' : 'c-gold')
          : 'c-red';
      } else {
        $('statSync').textContent = state.dirty ? '未匯出' : state.lastExport ? '已匯出' : '已載入';
        $('statSync').className = state.dirty ? 'c-gold' : state.lastExport ? 'c-accent' : 'c-green';
      }
    }

    const dirty = !DB.enabled && state.dirty;
    if ($('dirtyDot')) $('dirtyDot').hidden = !dirty;
    if ($('tabDot')) $('tabDot').hidden = !dirty;
  }

  /* ----------------------------- detail ----------------------------- */

  function openDetail(siteId) {
    const site = state.sites.find((item) => item.id === siteId);
    if (!site) return;
    state.activeSiteId = siteId;
    renderDetail();
    const panel = $('detailPanel');
    if (panel) {
      panel.classList.add('is-open');
      panel.setAttribute('aria-hidden', 'false');
    }
    renderList();
  }

  function closeDetail() {
    state.activeSiteId = null;
    const panel = $('detailPanel');
    if (panel) {
      panel.classList.remove('is-open');
      panel.setAttribute('aria-hidden', 'true');
    }
    renderList();
  }

  function openLightbox(url) {
    const box = $('lightbox');
    const img = $('lightboxImg');
    if (!box || !img || !url) return;
    img.src = url;
    box.hidden = false;
  }

  function closeLightbox() {
    const box = $('lightbox');
    const img = $('lightboxImg');
    if (box) box.hidden = true;
    if (img) img.removeAttribute('src');
  }

  function renderDetail() {
    const site = state.sites.find((item) => item.id === state.activeSiteId);
    if (!site) {
      closeDetail();
      return;
    }

    if ($('detailTitle')) $('detailTitle').textContent = site.name;
    if ($('detailKicker')) $('detailKicker').textContent = `${site.ran || 'SITE'} · 站台詳情`;

    const onAir = clamp((site.progress || {}).onAir);
    const ringColor = onAir >= 100 ? '#34d399' : onAir >= 50 ? '#38bdf8' : '#fbbf24';
    const inventory = state.inventory.filter((row) => row.siteName === site.name);

    const progressHtml = PROGRESS.map((p) => {
      const value = clamp(site.progress[p.key]);
      const note = siteNote(site, p) || '—';
      return `<div class="prog-block">
        <div class="prog-head"><span>${p.label}進度</span><b>${value}%</b></div>
        <div class="prog-track"><div class="prog-fill ${p.cls}" style="width:${value}%"></div></div>
        <div class="prog-note">備註：${esc(note)}</div>
      </div>`;
    }).join('');

    const configHtml = CONFIG_FIELDS.map(([label, key]) => {
      const value = text(site[key]);
      if (!value) return '';
      return `<div class="info-cell"><span>${label}</span><b>${esc(value)}</b></div>`;
    }).join('');

    let inventoryHtml = '';
    if (inventory.length) {
      inventoryHtml = `<div class="detail-section">
        <h4>設備清單 <span>${inventory.length} 筆</span></h4>
        <table class="ru-table">
          <thead><tr><th>設備類型</th><th>設備</th><th>序號</th><th style="text-align:right;">數量</th></tr></thead>
          <tbody>
            ${inventory.map((row) => `<tr>
              <td><span class="eq-type">${esc(row.equipType || '—')}</span></td>
              <td>${esc(row.item)}</td>
              <td>${esc(row.serial || '—')}</td>
              <td class="num">${esc(row.qty || '1')}</td>
            </tr>`).join('')}
          </tbody>
        </table>
      </div>`;
    }

    const photoUrl = text(site.photoUrl);
    const photos = state.photos
      .filter((photo) => photo.siteName === site.name)
      .sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0));
    let photoHtml = '';
    if (photos.length) {
      photoHtml = `<div class="detail-section">
        <h4>現場照片 <span>${photos.length} 張</span></h4>
        <div class="photo-grid">
          ${photos.map((photo) => `<button class="photo-thumb" type="button" data-photo-url="${esc(photo.url)}" aria-label="放大照片">
            <img src="${esc(photo.url)}" alt="${esc(site.name)} 現場照片" loading="lazy"
              onerror="this.parentNode.classList.add('is-broken');this.remove();" />
          </button>`).join('')}
        </div>
      </div>`;
    } else if (photoUrl) {
      const usable = /^(https?:\/\/|data:image\/|images\/|\.{0,2}\/)/i.test(photoUrl);
      photoHtml = `<div class="detail-section">
        <h4>現場圖片</h4>
        ${usable
          ? `<div class="photo-box"><img src="${esc(photoUrl)}" alt="${esc(site.name)} 現場照片" loading="lazy" onerror="this.parentNode.innerHTML='<div class=&quot;photo-missing&quot;><b>圖片無法載入</b>${esc(photoUrl)}</div>'" /></div>`
          : `<div class="photo-box"><div class="photo-missing"><b>此為本機路徑，網站無法讀取</b>請編輯站台並重新上傳照片。${esc(photoUrl)}</div></div>`}
      </div>`;
    }

    const content = $('detailContent');
    if (!content) return;
    content.innerHTML = `
      <div class="detail-hero">
        <div class="detail-hero-top">
          <div style="min-width:0;">
            <h3>${esc(site.name)}<span class="style-tag">${esc(site.style || '未分類')}</span></h3>
            <div class="detail-hero-meta">
              <span>👤 <b>${esc(site.owner || '未指派')}</b></span>
              <span>📶 <b>${esc(site.ran || '未分類')}</b></span>
              <span>⚡ <b>${esc(site.power || '未指定')}</b></span>
            </div>
          </div>
          <div class="ring detail-ring" style="--p:${onAir};--ring:${ringColor};">
            <div style="text-align:center;">
              <b>${onAir}%</b>
              <small>開台</small>
            </div>
          </div>
        </div>
        <div class="detail-hero-meta" style="margin-top:9px;">
          <span>座標 <b>${toNum(site.lat).toFixed(6)}, ${toNum(site.lng).toFixed(6)}</b></span>
          <span>平均進度 <b>${avgProgress(site)}%</b></span>
        </div>
      </div>

      <div class="detail-section">
        <h4>工程進度</h4>
        ${progressHtml}
      </div>

      ${configHtml ? `<div class="detail-section">
        <h4>組態與設備</h4>
        <div class="info-grid">${configHtml}</div>
      </div>` : ''}

      ${inventoryHtml}
      ${photoHtml}

      <div class="detail-actions">
        <button class="btn btn-primary" id="detailEditBtn" type="button">編輯資料</button>
        <button class="btn btn-ghost" id="detailSyncBtn" type="button" title="開啟 Excel 備份與匯入">Excel 備份</button>
      </div>
    `;
  }

  /* ----------------------------- dashboard ----------------------------- */

  function renderDashboard() {
    const kpis = $('dashKpis');
    if (!kpis) return;

    const total = state.sites.length;
    const onAir = completedCount(state.sites, 'onAir');
    const avgAll = total
      ? Math.round(state.sites.reduce((sum, site) => sum + avgProgress(site), 0) / total)
      : 0;
    const pending = total - onAir;

    kpis.innerHTML = `
      <div class="kpi"><span>站台總數</span><strong>${total}</strong><small>個站台</small></div>
      <div class="kpi"><span>已開台</span><strong class="c-green">${onAir}</strong><small>開台 100%</small></div>
      <div class="kpi"><span>開台完成率</span><strong class="c-accent">${completionRate(onAir, total)}%</strong><small>${onAir}/${total} 站</small></div>
      <div class="kpi"><span>待開台</span><strong class="c-gold">${pending}</strong><small>低於 100%</small></div>
    `;

    const overall = $('overallProgress');
    if (overall) {
      overall.innerHTML = PROGRESS.map((p) => {
        const done = completedCount(state.sites, p.key);
        const rate = completionRate(done, total);
        return `<div class="overall-row">
          <span class="overall-label">${p.label}</span>
          <div class="prog-track"><div class="prog-fill ${p.cls}" style="width:${rate}%"></div></div>
          <span class="overall-value"><b>${rate}%</b><small>${done}/${total} 站</small></span>
        </div>`;
      }).join('');
    }
    if ($('overallCount')) $('overallCount').textContent = `平均進度 ${avgAll}% · 共 ${total} 站`;

    const owners = new Map();
    state.sites.forEach((site) => {
      const owner = text(site.owner) || '未指派';
      const entry = owners.get(owner) || { count: 0, sum: 0 };
      entry.count += 1;
      entry.sum += clamp((site.progress || {}).onAir);
      owners.set(owner, entry);
    });
    const ownerList = $('ownerList');
    if (ownerList) {
      const rows = [...owners.entries()]
        .sort((a, b) => b[1].count - a[1].count || String(a[0]).localeCompare(String(b[0]), 'zh-Hant'))
        .map(([owner, entry]) => {
          const value = Math.round(entry.sum / entry.count);
          return `<div class="owner-row">
            <span class="owner-name" title="${esc(owner)}">${esc(owner)}</span>
            <div class="prog-track"><div class="prog-fill c-onair" style="width:${value}%"></div></div>
            <span class="owner-num">${entry.count} 站 · ${value}%</span>
          </div>`;
        }).join('');
      ownerList.innerHTML = rows || '<div class="list-empty">尚無資料</div>';
    }

    const buckets = [
      { label: '已開台', match: (p) => p >= 100, color: '#34d399' },
      { label: '75–99%', match: (p) => p >= 75 && p < 100, color: '#38bdf8' },
      { label: '50–74%', match: (p) => p >= 50 && p < 75, color: '#a78bfa' },
      { label: '25–49%', match: (p) => p >= 25 && p < 50, color: '#fbbf24' },
      { label: '未達 25%', match: (p) => p < 25, color: '#f87171' },
    ];
    const distribution = $('statusDistribution');
    if (distribution) {
      const maxCount = Math.max(1, ...buckets.map((bucket) =>
        state.sites.filter((site) => bucket.match(clamp((site.progress || {}).onAir))).length
      ));
      distribution.innerHTML = buckets.map((bucket) => {
        const count = state.sites.filter((site) => bucket.match(clamp((site.progress || {}).onAir))).length;
        return `<div class="dist-row">
          <span class="dist-label">${bucket.label}</span>
          <div class="dist-bar"><i style="width:${(count / maxCount) * 100}%;background:${bucket.color};"></i></div>
          <span class="dist-num">${count}</span>
        </div>`;
      }).join('');
    }

    const watch = $('watchList');
    if (watch) {
      const rows = [...state.sites]
        .sort((a, b) => avgProgress(a) - avgProgress(b))
        .slice(0, 5)
        .map((site) => `<div class="watch-item" data-id="${esc(site.id)}">
          <span class="watch-name">${esc(site.name)}</span>
          <span class="watch-meta">${esc(site.owner || '未指派')} · ${esc(site.style || '')} · 開台 ${clamp((site.progress || {}).onAir)}%</span>
          <span class="watch-pct">${avgProgress(site)}%</span>
        </div>`).join('');
      watch.innerHTML = rows || '<div class="list-empty">尚無資料</div>';
    }
  }

  /* ----------------------------- sync panel ----------------------------- */

  function renderSync() {
    const hero = $('syncHero');
    const orb = $('syncOrb');
    const title = $('syncTitle');
    const sub = $('syncSub');
    if (!hero) return;

    hero.classList.remove('is-dirty', 'is-exported', 'is-locked');
    if (DB.enabled) {
      if (state.mode === 'db' && state.user) {
        if (orb) orb.textContent = '✓';
        if (title) title.textContent = '資料庫已連線';
        if (sub) sub.textContent = '變更會立即寫入 Supabase，其他裝置也會自動更新。';
      } else if (state.mode === 'db') {
        hero.classList.add('is-dirty');
        if (orb) orb.textContent = '🔒';
        if (title) title.textContent = '唯讀模式';
        if (sub) sub.textContent = '登入帳號後即可編輯資料與上傳照片。';
      } else {
        hero.classList.add('is-locked');
        if (orb) orb.textContent = '!';
        if (title) title.textContent = '資料庫連線失敗';
        if (sub) sub.textContent = state.dbError || '目前顯示唯讀備援資料。';
      }
    } else if (state.dirty) {
      hero.classList.add('is-dirty');
      if (orb) orb.textContent = '!';
      if (title) title.textContent = '有尚未匯出的變更';
      if (sub) sub.textContent = '請下載或覆寫 Excel，再上傳 OneDrive / GitHub 完成同步。';
    } else if (state.lastExport) {
      hero.classList.add('is-exported');
      if (orb) orb.textContent = '⇩';
      if (title) title.textContent = '已匯出 Excel';
      if (sub) sub.textContent = '檔案已產出，請上傳 OneDrive 或 GitHub repo 更新公開資料。';
    } else {
      if (orb) orb.textContent = '✓';
      if (title) title.textContent = '資料已載入';
      if (sub) {
        sub.textContent = '目前顯示 '
          + (state.source === 'site.xlsx' ? 'site.xlsx 最新資料'
            : state.source === 'imported' ? '本次匯入的 Excel 資料'
              : 'data.js 備援資料')
          + '，尚無本機變更。';
      }
    }

    renderAuth();

    const meta = $('syncMeta');
    if (meta) {
      const rows = [];
      if (DB.enabled) {
        rows.push(['資料庫', 'Supabase']);
        rows.push(['站台 / 扇形', `${state.sites.length} / ${state.sectors.length}`]);
        rows.push(['設備 / 照片', `${state.inventory.length} 筆 / ${state.photos.length} 張`]);
        rows.push(['最後更新', fmtDateTime(state.generatedAt)]);
        rows.push(['登入身分', state.user ? state.user.email : '未登入']);
        if (state.dbError) rows.push(['連線訊息', state.dbError]);
      } else {
        rows.push(['站台 / 扇形', `${state.sites.length} / ${state.sectors.length}`]);
        rows.push(['設備清單', `${state.inventory.length} 筆`]);
        rows.push(['資料版本', fmtDateTime(state.generatedAt)]);
        rows.push(['本機儲存', fmtDateTime(state.savedAt)]);
        rows.push(['上次匯出', fmtDateTime(state.lastExport)]);
        rows.push(['未匯出變更', state.dirty ? '有' : '無']);
      }
      meta.innerHTML = rows.map(([label, value], index) => {
        const cls = label === '未匯出變更' && state.dirty ? ' class="c-gold"' : '';
        return `<div class="meta-row"><span>${esc(label)}</span><b${cls}>${esc(value)}</b></div>`;
      }).join('');
    }

    if ($('saveXlsx')) $('saveXlsx').hidden = DB.enabled || !('showSaveFilePicker' in window);

    const source = $('sourceLine');
    if (source) {
      if (DB.enabled) {
        source.innerHTML = `資料來源：<code>Supabase</code>（PostgreSQL + Storage）<br>
          照片存放於 <code>${esc(DB.bucket || 'site-photos')}</code> bucket，透過公開網址顯示；編輯與上傳需要登入帳號。<br>
          Excel 僅作為備份或一次性匯入，資料庫才是網站的主要來源。`;
      } else {
        const isXlsx = state.source === 'site.xlsx';
        const isImported = state.source === 'imported';
        const sourceName = isImported ? '匯入的 Excel' : isXlsx ? 'site.xlsx' : 'data.js';
        source.innerHTML = `資料來源：<code>${sourceName}</code>
          ${isXlsx ? '（每次開啟頁面自動讀取 repo 根目錄的最新檔案）' : isImported ? '（本次瀏覽器匯入的檔案）' : '（site.xlsx 無法載入時的離線備援）'}<br>
          目前尚未設定資料庫（<code>supabase-config.js</code>），因此維持唯讀 Excel 模式；完成設定後即可在網頁直接編輯與上傳照片。`;
      }
    }
  }

  /* ----------------------------- tabs ----------------------------- */

  function setTab(name) {
    state.tab = name;
    if (state.activeSiteId) closeDetail();
    document.querySelectorAll('.tab').forEach((btn) => {
      const active = btn.dataset.tab === name;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    document.querySelectorAll('.tab-panel').forEach((panel) => {
      panel.hidden = panel.id !== `panel-${name}`;
    });
    if (name === 'sync') renderSync();
    if (name === 'dashboard') renderDashboard();
  }

  /* ----------------------------- edit form ----------------------------- */

  function renderProgressEditor(progress, notes) {
    const box = $('progressEditor');
    if (!box) return;
    box.innerHTML = PROGRESS.map((p) => {
      const value = clamp(progress[p.key]);
      const autoNote = noteForProgress(p.key, value);
      const placeholder = autoNote
        ? `自動對照：${autoNote}（可手動覆寫）`
        : `備註（寫入 ${p.noteKey}）`;
      return `<div class="pe-block">
        <div class="pe-head">
          <label for="pe-${p.key}">${p.label}進度</label>
          <span class="pe-value">
            <input class="pe-num" id="pe-num-${p.key}" data-key="${p.key}" type="number"
              min="0" max="100" step="1" value="${value}" inputmode="numeric" aria-label="${p.label}進度百分比" />
            <em>%</em>
          </span>
        </div>
        <input class="pe-range" id="pe-${p.key}" data-key="${p.key}" type="range"
          min="0" max="100" step="1" value="${value}"
          style="--pe-color:${p.color};--pe-pct:${value}%" />
        <input class="pe-note" id="pe-note-${p.key}" data-note-key="${p.noteKey}" type="text" maxlength="120"
          list="note-options-${p.key}" value="${esc((notes || {})[p.noteKey])}" placeholder="${esc(placeholder)}" />
        <datalist id="note-options-${p.key}">
          ${(NOTE_OPTIONS[p.key] || []).map((option) => `<option value="${esc(option)}"></option>`).join('')}
        </datalist>
      </div>`;
    }).join('');
  }

  function renderInventoryEditor() {
    const box = $('inventoryRows');
    if (!box || !state.editing) return;
    const rows = state.editing.inventory;
    if (!rows.length) {
      box.innerHTML = '<div class="inv-empty">尚無設備資料，可按下方按鈕新增。</div>';
      return;
    }
    box.innerHTML = rows.map((row, index) => `<div class="inv-row" data-index="${index}">
      <input class="inv-type" type="text" value="${esc(row.equipType)}" placeholder="設備類型" list="equipTypeOptions" aria-label="設備類型" />
      <input class="inv-item" type="text" value="${esc(row.item)}" placeholder="設備" aria-label="設備名稱" />
      <input class="inv-serial" type="text" value="${esc(row.serial)}" placeholder="序號" aria-label="設備序號" />
      <input class="inv-qty" type="text" value="${esc(row.qty)}" placeholder="1" aria-label="設備數量" />
      <button class="inv-del" type="button" data-index="${index}" aria-label="刪除設備列">✕</button>
    </div>`).join('') + `<datalist id="equipTypeOptions">
      ${EQUIP_TYPES.map((type) => `<option value="${esc(type)}"></option>`).join('')}
    </datalist>`;
  }

  function renderSectorEditor() {
    const box = $('sectorRows');
    if (!box || !state.editing) return;
    const rows = state.editing.sectors || [];
    if (!rows.length) {
      box.innerHTML = '<div class="inv-empty">此站台尚無扇形資料。</div>';
      return;
    }
    box.innerHTML = rows.map((row, index) => `<div class="sector-row" data-index="${index}">
      <span class="sector-name" title="${esc(row.name)}">${esc(row.name)}</span>
      <input type="number" min="0" max="359" step="1" value="${toNum(row.center_azimuth)}" data-field="center_azimuth" aria-label="方位" />
      <input type="number" min="1" max="360" step="1" value="${toNum(row.beamwidth, 60)}" data-field="beamwidth" aria-label="寬度" />
      <input type="number" min="1" max="5000" step="1" value="${toNum(row.radius_m, 50)}" data-field="radius_m" aria-label="半徑" />
      <input type="text" maxlength="20" value="${esc(row.type)}" data-field="type" aria-label="類型" />
    </div>`).join('');
  }

  function renderPhotoEditor() {
    const box = $('photoEditor');
    if (!box || !state.editing) return;
    const existing = state.editing.photos || [];
    const pending = state.editing.newPhotos || [];
    if (!DB.enabled) {
      box.innerHTML = '<div class="photo-empty">尚未設定資料庫，目前只能顯示外部圖片網址。</div>';
    } else if (!existing.length && !pending.length) {
      box.innerHTML = '<div class="photo-empty">尚未上傳照片，可一次選擇多張。</div>';
    } else {
      box.innerHTML = existing.map((photo) => `<div class="photo-item">
        <img src="${esc(photo.url)}" alt="現場照片" loading="lazy" />
        <button class="photo-del" type="button" data-kind="existing" data-id="${esc(photo.id)}" aria-label="移除照片">✕</button>
      </div>`).join('') + pending.map((item, index) => `<div class="photo-item is-pending">
        <img src="${esc(item.preview)}" alt="待上傳照片" />
        <span class="photo-badge">待上傳</span>
        <button class="photo-del" type="button" data-kind="new" data-index="${index}" aria-label="取消上傳">✕</button>
      </div>`).join('');
    }

    const fileInput = $('fPhotoFile');
    if (fileInput) fileInput.disabled = !DB.enabled;
    const upload = document.querySelector('.upload-btn');
    if (upload) upload.classList.toggle('is-disabled', !DB.enabled);
    if ($('photoHint')) {
      $('photoHint').textContent = DB.enabled
        ? `自動壓縮長邊至 1600px，單張上限 20MB，最多 ${MAX_PHOTOS} 張`
        : '需設定資料庫後才能上傳照片';
    }
  }

  function openEdit(siteId) {
    if (!requireAuth()) return;
    const site = siteId ? state.sites.find((item) => item.id === siteId) : null;
    const siteSectors = site ? deepClone(sectorsForSite(site)) : [];
    state.editing = {
      id: site ? site.id : null,
      originalName: site ? site.name : '',
      inventory: site
        ? deepClone(state.inventory.filter((row) => row.siteName === site.name))
        : [],
      sectors: siteSectors,
      originalSectors: deepClone(siteSectors),
      photos: site
        ? deepClone(state.photos.filter((photo) => photo.siteName === site.name))
        : [],
      removePhotos: [],
      newPhotos: [],
    };

    if ($('editTitle')) $('editTitle').textContent = site ? '編輯站台' : '新增站台';
    if ($('deleteSiteBtn')) $('deleteSiteBtn').hidden = !site || (DB.enabled && !isAdmin());
    if ($('formError')) $('formError').hidden = true;

    const center = map ? map.getCenter() : { lat: 24.6058, lng: 120.8232 };
    const values = site || {
      name: '', ran: '', style: '', owner: '', lat: center.lat, lng: center.lng,
      photoUrl: '', config4G: '', config5G: '', ru4G: '', ru5G: '',
      power: '', power4G: '', power5G: '', sys4G: '', sys5G: '',
      progress: { power: 0, fiber: 0, eng: 0, onAir: 0 },
      notes: { powerNote: '', fiberNote: '', engNote: '', onAirNote: '' },
    };

    const fields = {
      fName: values.name,
      fRan: values.ran,
      fStyle: values.style,
      fOwner: values.owner,
      fLat: values.lat,
      fLng: values.lng,
      fPhoto: values.photoUrl,
      fConfig4G: values.config4G,
      fConfig5G: values.config5G,
      fRU4G: values.ru4G,
      fRU5G: values.ru5G,
      fPower: values.power,
      fPower4G: values.power4G,
      fPower5G: values.power5G,
      fSys4G: values.sys4G,
      fSys5G: values.sys5G,
    };
    Object.entries(fields).forEach(([id, value]) => {
      const input = $(id);
      if (input) input.value = value == null ? '' : value;
    });

    renderProgressEditor(values.progress || {}, values.notes || {});
    renderSectorEditor();
    renderInventoryEditor();
    renderPhotoEditor();

    const modal = $('editModal');
    if (modal) modal.hidden = false;
    setTimeout(() => {
      const nameInput = $('fName');
      if (nameInput) nameInput.focus();
    }, 60);
  }

  function closeEdit() {
    const modal = $('editModal');
    if (modal) modal.hidden = true;
    if (state.editing) {
      (state.editing.newPhotos || []).forEach((item) => {
        if (item.preview) URL.revokeObjectURL(item.preview);
      });
    }
    state.editing = null;
    if (state.pendingRefresh) {
      state.pendingRefresh = false;
      refreshFromDb(true);
    }
  }

  function collectForm() {
    const progress = {};
    const notes = {};
    PROGRESS.forEach((p) => {
      progress[p.key] = clamp(($('pe-' + p.key) || {}).value);
      notes[p.noteKey] = text(($('pe-note-' + p.key) || {}).value);
    });

    return {
      name: text($('fName').value),
      ran: text($('fRan').value),
      style: text($('fStyle').value),
      owner: text($('fOwner').value),
      photoUrl: text($('fPhoto').value),
      lat: toNum($('fLat').value, NaN),
      lng: toNum($('fLng').value, NaN),
      config4G: text($('fConfig4G').value),
      config5G: text($('fConfig5G').value),
      ru4G: text($('fRU4G').value),
      ru5G: text($('fRU5G').value),
      power: text($('fPower').value),
      power4G: text($('fPower4G').value),
      power5G: text($('fPower5G').value),
      sys4G: text($('fSys4G').value),
      sys5G: text($('fSys5G').value),
      progress,
      notes,
    };
  }

  function collectSectors() {
    if (!state.editing) return [];
    const box = $('sectorRows');
    return (state.editing.sectors || []).map((row, index) => {
      const el = box ? box.querySelector(`.sector-row[data-index="${index}"]`) : null;
      if (!el) return row;
      const value = (field) => {
        const input = el.querySelector(`[data-field="${field}"]`);
        return input ? input.value : '';
      };
      return {
        ...row,
        center_azimuth: clamp(toNum(value('center_azimuth')), 0, 359),
        beamwidth: clamp(toNum(value('beamwidth'), 60), 1, 360),
        radius_m: Math.max(1, Math.round(toNum(value('radius_m'), 50))),
        type: text(value('type')),
      };
    });
  }

  function sectorSnapshot(rows) {
    return (rows || []).map((row) => ({
      center_azimuth: clamp(toNum(row.center_azimuth), 0, 359),
      beamwidth: clamp(toNum(row.beamwidth, 60), 1, 360),
      radius_m: Math.max(1, Math.round(toNum(row.radius_m, 50))),
      type: text(row.type),
    }));
  }

  function showFormError(message) {
    const box = $('formError');
    if (!box) return;
    box.textContent = message;
    box.hidden = false;
  }

  async function saveSite() {
    if (!state.editing) return;
    if (DB.enabled && !isDb()) {
      return showFormError('資料庫目前離線，暫時無法儲存；請重新整理後再試。');
    }
    const data = collectForm();

    if (!data.name) return showFormError('請輸入站台名稱（例如：點24）。');
    if (!Number.isFinite(data.lat) || data.lat < -90 || data.lat > 90) {
      return showFormError('緯度 lat 必須介於 -90 與 90 之間。');
    }
    if (!Number.isFinite(data.lng) || data.lng < -180 || data.lng > 180) {
      return showFormError('經度 lng 必須介於 -180 與 180 之間。');
    }

    const duplicate = state.sites.some((site) =>
      site.name === data.name && site.id !== state.editing.id
    );
    if (duplicate) return showFormError('站台名稱重複，請改用其他名稱。');

    const cleanedInventory = state.editing.inventory
      .map((row) => ({
        siteName: data.name,
        equipType: text(row.equipType),
        item: text(row.item),
        serial: text(row.serial),
        qty: text(row.qty) || '1',
      }))
      .filter((row) => row.item);

    const sectors = collectSectors();
    const sectorsChanged = JSON.stringify(sectorSnapshot(sectors))
      !== JSON.stringify(sectorSnapshot(state.editing.originalSectors));

    if (isDb()) {
      if (!requireAuth()) return;
      if (state.saving) return;
      state.saving = true;
      const saveBtn = $('saveSiteBtn');
      if (saveBtn) {
        saveBtn.disabled = true;
        saveBtn.textContent = '儲存中…';
      }
      const photoCount = (state.editing.newPhotos || []).length;
      try {
        const site = state.editing.id
          ? state.sites.find((item) => item.id === state.editing.id)
          : null;
        const result = await DB.saveSite({
          id: state.editing.id,
          originalName: state.editing.originalName,
          fields: data,
          inventory: cleanedInventory,
          sectors: sectorsChanged ? sectors : undefined,
          removePhotos: state.editing.removePhotos || [],
          newPhotos: (state.editing.newPhotos || []).map((item) => item.file),
          sortOrder: site ? state.sites.indexOf(site) : state.sites.length,
        });
        closeEdit();
        await loadDbData();
        rebuildCategoryMaps();
        rebuildFilterOptions();
        renderAll();
        openDetail(result.id);
        if (result.warnings && result.warnings.length) {
          toast('站台已儲存，但部分照片失敗：' + result.warnings[0], 'error');
        } else {
          toast('已儲存「' + data.name + '」'
            + (photoCount ? '，上傳 ' + photoCount + ' 張照片。' : '。'));
        }
      } catch (err) {
        console.error(err);
        showFormError(err.message || String(err));
        toast('儲存失敗：' + (err.message || err), 'error');
      } finally {
        state.saving = false;
        if (saveBtn) {
          saveBtn.disabled = false;
          saveBtn.textContent = '儲存';
        }
      }
      return;
    }

    let savedId = state.editing.id;
    if (savedId) {
      const site = state.sites.find((item) => item.id === savedId);
      if (!site) return showFormError('找不到要編輯的站台，請重新載入。');
      const oldName = site.name;
      Object.assign(site, data);
      if (oldName !== data.name) {
        state.inventory.forEach((row) => {
          if (row.siteName === oldName) row.siteName = data.name;
        });
      }
    } else {
      savedId = 's' + Date.now().toString(36);
      state.sites.push(Object.assign({ id: savedId }, data));
    }

    state.inventory = state.inventory.filter((row) => row.siteName !== state.editing.originalName);
    state.inventory = state.inventory.filter((row) => row.siteName !== data.name);
    state.inventory.push(...cleanedInventory);

    if (sectorsChanged) {
      const edits = new Map(sectors.map((row) => [row.id || row.name, row]));
      state.sectors = state.sectors.map((row) => {
        const edited = edits.get(row.id || row.name);
        if (!edited) return row;
        return {
          ...row,
          center_azimuth: edited.center_azimuth,
          beamwidth: edited.beamwidth,
          radius_m: edited.radius_m,
          type: edited.type,
        };
      });
    }

    markDirty();
    closeEdit();
    rebuildCategoryMaps();
    rebuildFilterOptions();
    renderAll();
    openDetail(savedId);
    toast('已儲存「' + data.name + '」，記得匯出 Excel。');
  }

  async function deleteSite() {
    if (!state.editing || !state.editing.id) return;
    if (DB.enabled && !isAdmin()) {
      toast('只有管理員可以刪除站台。', 'error');
      return;
    }
    const site = state.sites.find((item) => item.id === state.editing.id);
    if (!site) return;

    if (isDb()) {
      if (!requireAuth()) return;
      const ok = window.confirm(`確定刪除站台「${site.name}」？設備清單與已上傳的照片也會一併刪除，且無法復原。`);
      if (!ok) return;
      try {
        await DB.deleteSite(site);
        closeEdit();
        closeDetail();
        await loadDbData();
        rebuildCategoryMaps();
        rebuildFilterOptions();
        renderAll();
        toast('已刪除「' + site.name + '」。');
      } catch (err) {
        console.error(err);
        showFormError('刪除失敗：' + (err.message || err));
      }
      return;
    }

    const ok = window.confirm(`確定刪除站台「${site.name}」？此動作會同時移除其設備清單，儲存後需匯出 Excel。`);
    if (!ok) return;

    state.sites = state.sites.filter((item) => item.id !== site.id);
    state.inventory = state.inventory.filter((row) => row.siteName !== site.name);

    markDirty();
    closeEdit();
    closeDetail();
    rebuildCategoryMaps();
    rebuildFilterOptions();
    renderAll();
    toast('已刪除「' + site.name + '」。');
  }

  /* ----------------------------- Excel ----------------------------- */

  function buildWorkbook() {
    const wb = XLSX.utils.book_new();

    const sectorHeader = ['name', 'lat', 'lon', 'radius_m', 'center_azimuth', 'beamwidth', 'type'];
    const sectorRows = state.sectors.map((sector) => [
      sector.name, toNum(sector.lat), toNum(sector.lon),
      toNum(sector.radius_m, 50), toNum(sector.center_azimuth), toNum(sector.beamwidth, 60),
      sector.type,
    ]);
    const ws1 = XLSX.utils.aoa_to_sheet([sectorHeader, ...sectorRows]);
    ws1['!cols'] = [{ wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 10 }, { wch: 14 }, { wch: 11 }, { wch: 8 }];
    ws1['!autofilter'] = { ref: `A1:G${Math.max(1, sectorRows.length + 1)}` };
    XLSX.utils.book_append_sheet(wb, ws1, '扇形規劃');

    const siteHeader = [
      'RAN', 'name', 'style', '現場圖片', 'lat', 'lng', 'owner',
      'powerProgress', 'powerNote', 'fiberProgress', 'fiberNote',
      'engProgress', 'engNote', 'onAirProgress', 'onAirNote',
      'config_4G', 'config_5G', 'RU_4G', 'RU_5G',
      'power', 'power_4G', 'power_5G', 'sys_4G', 'sys_5G',
    ];
    const siteRows = state.sites.map((site) => {
      const progress = site.progress || {};
      const notes = site.notes || {};
      const primaryPhoto = state.photos.find((photo) => photo.siteName === site.name);
      return [
        site.ran, site.name, site.style, primaryPhoto ? primaryPhoto.url : site.photoUrl,
        toNum(site.lat), toNum(site.lng), site.owner,
        clamp(progress.power), notes.powerNote,
        clamp(progress.fiber), notes.fiberNote,
        clamp(progress.eng), notes.engNote,
        clamp(progress.onAir), notes.onAirNote,
        site.config4G, site.config5G, site.ru4G, site.ru5G,
        site.power, site.power4G, site.power5G, site.sys4G, site.sys5G,
      ];
    });
    const ws2 = XLSX.utils.aoa_to_sheet([siteHeader, ...siteRows]);
    ws2['!cols'] = [
      { wch: 8 }, { wch: 10 }, { wch: 10 }, { wch: 24 }, { wch: 12 }, { wch: 12 }, { wch: 10 },
      { wch: 13 }, { wch: 14 }, { wch: 13 }, { wch: 14 }, { wch: 13 }, { wch: 14 }, { wch: 13 }, { wch: 14 },
      { wch: 18 }, { wch: 16 }, { wch: 20 }, { wch: 20 },
      { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 16 }, { wch: 16 },
    ];
    ws2['!autofilter'] = { ref: `A1:X${Math.max(1, siteRows.length + 1)}` };
    XLSX.utils.book_append_sheet(wb, ws2, '臨時台進度');

    const invHeader = ['站台名稱', '設備類型', '設備', '序號', '數量'];
    const invRows = state.inventory.map((row) => [
      row.siteName, row.equipType, row.item, row.serial, row.qty || '1',
    ]);
    const ws3 = XLSX.utils.aoa_to_sheet([invHeader, ...invRows]);
    ws3['!cols'] = [{ wch: 12 }, { wch: 12 }, { wch: 34 }, { wch: 26 }, { wch: 8 }];
    ws3['!autofilter'] = { ref: `A1:E${Math.max(1, invRows.length + 1)}` };
    XLSX.utils.book_append_sheet(wb, ws3, '設備');

    const ws4 = XLSX.utils.aoa_to_sheet([
      ['電力', '光纖', '工程', '開台', '進度'],
      ...MENU_ROWS,
    ]);
    ws4['!cols'] = [{ wch: 14 }, { wch: 12 }, { wch: 12 }, { wch: 16 }, { wch: 8 }];
    XLSX.utils.book_append_sheet(wb, ws4, '選單');

    return wb;
  }

  function afterExport(message) {
    state.lastExport = Date.now();
    if (!DB.enabled) {
      state.dirty = false;
      persist();
    }
    renderAll();
    toast(message || (DB.enabled ? '已匯出 Excel 備份。' : '已產出 Excel，請上傳 OneDrive / GitHub。'));
  }

  function downloadXlsx() {
    try {
      const wb = buildWorkbook();
      XLSX.writeFile(wb, XLSX_NAME, { compression: true });
      afterExport(DB.enabled ? '已下載 Excel 備份。' : '已下載 site.xlsx，請上傳 OneDrive / GitHub。');
    } catch (err) {
      console.error(err);
      toast('匯出失敗：' + (err.message || err), 'error');
    }
  }

  async function saveXlsxDirect() {
    if (!('showSaveFilePicker' in window)) {
      downloadXlsx();
      return;
    }
    try {
      const wb = buildWorkbook();
      const buffer = XLSX.write(wb, { bookType: 'xlsx', type: 'array', compression: true });
      const handle = await window.showSaveFilePicker({
        suggestedName: XLSX_NAME,
        types: [{
          description: 'Excel 活頁簿',
          accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'] },
        }],
      });
      const writable = await handle.createWritable();
      await writable.write(buffer);
      await writable.close();
      afterExport('已覆寫 Excel，OneDrive 會自動上傳。');
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      console.error(err);
      toast('無法直接寫入，改為下載檔案。', 'error');
      downloadXlsx();
    }
  }

  function readSheetTable(wb, name) {
    const sheet = wb.Sheets[name];
    if (!sheet) return { headers: [], rows: [] };
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, raw: true, defval: '', blankrows: false });
    if (!matrix.length) return { headers: [], rows: [] };
    const headers = matrix[0].map((value) => text(value));
    return { headers, rows: matrix.slice(1).filter((row) => row.some((cell) => text(cell) !== '')) };
  }

  function pickSheet(wb, keyword, fallbackIndex) {
    return (wb.SheetNames || []).find((name) => String(name).includes(keyword))
      || (wb.SheetNames || [])[fallbackIndex];
  }

  function parseWorkbook(wb) {
    const names = wb.SheetNames || [];
    if (!names.length) throw new Error('Excel 沒有工作表。');

    const sectorTable = readSheetTable(wb, pickSheet(wb, '扇形', 0));
    const siteTable = readSheetTable(wb, pickSheet(wb, '臨時', 1));
    const invTable = readSheetTable(wb, pickSheet(wb, '設備', 2));

    const siteIndex = {};
    siteTable.headers.forEach((header, index) => {
      siteIndex[header] = index;
      siteIndex[header.toLowerCase()] = index;
    });
    const get = (row, key) => {
      const index = siteIndex[key];
      return index == null ? '' : row[index];
    };
    if (siteIndex.name == null) {
      throw new Error('找不到「臨時台進度」的 name 欄位，請確認 Excel 格式。');
    }

    const sites = siteTable.rows.map((row, index) => ({
      id: 's' + (index + 1),
      ran: text(get(row, 'RAN')),
      name: text(get(row, 'name')),
      style: text(get(row, 'style')),
      photoUrl: text(get(row, '現場圖片')),
      lat: toNum(get(row, 'lat')),
      lng: toNum(get(row, 'lng')),
      owner: text(get(row, 'owner')),
      progress: {
        power: clamp(get(row, 'powerProgress')),
        fiber: clamp(get(row, 'fiberProgress')),
        eng: clamp(get(row, 'engProgress')),
        onAir: clamp(get(row, 'onAirProgress')),
      },
      notes: {
        powerNote: text(get(row, 'powerNote')),
        fiberNote: text(get(row, 'fiberNote')),
        engNote: text(get(row, 'engNote')),
        onAirNote: text(get(row, 'onAirNote')),
      },
      config4G: text(get(row, 'config_4G')),
      config5G: text(get(row, 'config_5G')),
      ru4G: text(get(row, 'RU_4G')),
      ru5G: text(get(row, 'RU_5G')),
      power: text(get(row, 'power')),
      power4G: text(get(row, 'power_4G')),
      power5G: text(get(row, 'power_5G')),
      sys4G: text(get(row, 'sys_4G')),
      sys5G: text(get(row, 'sys_5G')),
    })).filter((site) => site.name);

    if (!sites.length) throw new Error('Excel 中找不到任何站台資料。');

    const sectorIndex = {};
    sectorTable.headers.forEach((header, index) => { sectorIndex[header] = index; });
    const getSector = (row, key, fallback) => {
      const index = sectorIndex[key] == null ? fallback : sectorIndex[key];
      return row[index];
    };
    const sectors = sectorTable.rows.map((row) => ({
      name: text(getSector(row, 'name', 0)),
      lat: toNum(getSector(row, 'lat', 1)),
      lon: toNum(getSector(row, 'lon', 2)),
      radius_m: toNum(getSector(row, 'radius_m', 3), 50),
      center_azimuth: toNum(getSector(row, 'center_azimuth', 4)),
      beamwidth: toNum(getSector(row, 'beamwidth', 5), 60),
      type: text(getSector(row, 'type', 6)),
    })).filter((sector) => sector.name);

    const invIndex = {};
    invTable.headers.forEach((header, index) => { invIndex[header] = index; });
    const hasInv = (key) => invIndex[key] != null;
    const getInv = (row, key, fallback) => {
      if (hasInv(key)) return row[invIndex[key]];
      return fallback == null ? '' : row[fallback];
    };
    // 新格式：站台名稱、設備類型、設備、序號、數量
    // 舊格式：站台名稱、項目、序號、數量
    const useNewInv = hasInv('設備') || hasInv('設備類型');
    const inventory = invTable.rows.map((row) => ({
      siteName: text(getInv(row, '站台名稱', 0)),
      equipType: text(getInv(row, '設備類型', null)),
      item: text(getInv(row, useNewInv ? '設備' : '項目', useNewInv ? 2 : 1)),
      serial: text(getInv(row, '序號', useNewInv ? 3 : 2)),
      qty: text(getInv(row, '數量', useNewInv ? 4 : 3)) || '1',
    })).filter((row) => row.siteName && row.item);

    return { sites, sectors, inventory };
  }

  async function importXlsx(file) {
    if (DB.enabled && !isAdmin()) {
      toast('只有管理員可以從 Excel 匯入資料庫。', 'error');
      return;
    }
    if (DB.enabled && !isDb()) {
      toast('資料庫離線，暫時無法匯入。', 'error');
      return;
    }
    try {
      const buffer = await file.arrayBuffer();
      const wb = XLSX.read(buffer, { type: 'array' });
      const parsed = parseWorkbook(wb);

      if (isDb()) {
        if (!requireAuth()) return;
        const ok = window.confirm(
          `將以 Excel 內容覆蓋資料庫：\n`
          + `站台 ${parsed.sites.length} 筆、扇形 ${parsed.sectors.length} 筆、設備 ${parsed.inventory.length} 筆。\n`
          + `同名站台的照片會保留，其餘照片會随站台移除。確定匯入？`
        );
        if (!ok) return;
        const importBtn = $('importXlsx');
        if (importBtn) {
          importBtn.disabled = true;
          importBtn.textContent = '匯入中…';
        }
        try {
          await DB.replaceAll(parsed);
          await loadDbData();
          rebuildCategoryMaps();
          rebuildFilterOptions();
          renderAll();
          fitMap();
          closeDetail();
          setTab('list');
          toast(`已匯入 ${parsed.sites.length} 站、${parsed.sectors.length} 扇形、${parsed.inventory.length} 筆設備到資料庫。`);
        } finally {
          if (importBtn) {
            importBtn.disabled = false;
            importBtn.textContent = '從 Excel 匯入資料庫';
          }
        }
        return;
      }

      state.sites = parsed.sites;
      state.sectors = parsed.sectors;
      state.inventory = parsed.inventory;
      state.generatedAt = file.name + '（' + fmtDateTime(Date.now()) + '）';
      state.base = 'xlsx:' + signatureOf(parsed);
      state.source = 'imported';
      state.dirty = false;
      state.lastExport = null;
      persist();

      rebuildCategoryMaps();
      rebuildFilterOptions();
      renderAll();
      fitMap();
      closeDetail();
      setTab('list');
      toast(`已匯入 ${parsed.sites.length} 站、${parsed.sectors.length} 扇形、${parsed.inventory.length} 筆設備。`);
    } catch (err) {
      console.error(err);
      toast('匯入失敗：' + (err.message || err), 'error');
    }
  }

  function reloadRemote() {
    if (isDb()) {
      if (!window.confirm('重新讀取資料庫的最新資料？未儲存的表單內容不會保留。')) return;
      refreshFromDb(false);
      return;
    }
    if (!window.confirm('重新載入會清除本機暫存，還原為網站最新的資料。確定繼續？')) return;
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch (err) { /* ignore */ }
    allowUnload = true;
    window.location.reload();
  }

  /* ----------------------------- events ----------------------------- */

  function bindEvents() {
    document.querySelectorAll('.tab').forEach((btn) => {
      btn.addEventListener('click', () => setTab(btn.dataset.tab));
    });

    const search = $('searchInput');
    if (search) {
      search.addEventListener('input', () => {
        state.search = search.value;
        const clear = $('clearSearch');
        if (clear) clear.hidden = !state.search;
        applyFilters();
      });
    }

    const clearSearch = $('clearSearch');
    if (clearSearch) {
      clearSearch.addEventListener('click', () => {
        state.search = '';
        if ($('searchInput')) $('searchInput').value = '';
        clearSearch.hidden = true;
        applyFilters();
      });
    }

    const colorMode = $('colorMode');
    if (colorMode) {
      colorMode.value = state.colorMode;
      colorMode.addEventListener('change', () => {
        state.colorMode = colorMode.value;
        state.filterValue = '__ALL__';
        rebuildFilterOptions();
        applyFilters();
      });
    }

    const filterValue = $('filterValue');
    if (filterValue) {
      filterValue.addEventListener('change', () => {
        state.filterValue = filterValue.value;
        applyFilters();
      });
    }

    const reset = $('resetFilters');
    if (reset) {
      reset.addEventListener('click', () => {
        state.search = '';
        state.filterValue = '__ALL__';
        state.colorMode = 'owner';
        if ($('searchInput')) $('searchInput').value = '';
        if ($('clearSearch')) $('clearSearch').hidden = true;
        if ($('colorMode')) $('colorMode').value = 'owner';
        rebuildFilterOptions();
        applyFilters();
      });
    }

    const fit = $('fitMapBtn');
    if (fit) fit.addEventListener('click', fitMap);

    const list = $('siteList');
    if (list) {
      list.addEventListener('click', (event) => {
        const card = event.target.closest('.site-card');
        if (card) openDetail(card.dataset.id);
      });
      list.addEventListener('keydown', (event) => {
        if (event.key !== 'Enter' && event.key !== ' ') return;
        const card = event.target.closest('.site-card');
        if (!card) return;
        event.preventDefault();
        openDetail(card.dataset.id);
      });
    }

    const close = $('closeDetail');
    if (close) close.addEventListener('click', closeDetail);

    const editSiteBtn = $('editSiteBtn');
    if (editSiteBtn) {
      editSiteBtn.addEventListener('click', () => {
        if (state.activeSiteId) openEdit(state.activeSiteId);
      });
    }

    const detailContent = $('detailContent');
    if (detailContent) {
      detailContent.addEventListener('click', (event) => {
        const thumb = event.target.closest('[data-photo-url]');
        if (thumb) {
          openLightbox(thumb.dataset.photoUrl);
          return;
        }
        const editBtn = event.target.closest('#detailEditBtn');
        if (editBtn && state.activeSiteId) {
          openEdit(state.activeSiteId);
          return;
        }
        const syncBtn = event.target.closest('#detailSyncBtn');
        if (syncBtn) {
          closeDetail();
          setTab('sync');
        }
      });
    }

    const dashboard = $('panel-dashboard');
    if (dashboard) {
      dashboard.addEventListener('click', (event) => {
        const item = event.target.closest('.watch-item');
        if (item) openDetail(item.dataset.id);
      });
    }

    const addSiteBtn = $('addSiteBtn');
    if (addSiteBtn) addSiteBtn.addEventListener('click', () => openEdit(null));

    const openSyncBtn = $('openSyncBtn');
    if (openSyncBtn) openSyncBtn.addEventListener('click', () => setTab('sync'));

    const authBtn = $('authBtn');
    if (authBtn) {
      authBtn.addEventListener('click', () => {
        if (state.user) setTab('sync');
        else openLogin('登入後才能編輯資料與上傳照片。');
      });
    }

    const accountBtn = $('accountBtn');
    if (accountBtn) accountBtn.addEventListener('click', toggleAccount);

    const loginForm = $('loginForm');
    if (loginForm) loginForm.addEventListener('submit', submitLogin);

    document.querySelectorAll('[data-close-login]').forEach((node) => {
      node.addEventListener('click', closeLogin);
    });

    const lightbox = $('lightbox');
    if (lightbox) {
      lightbox.addEventListener('click', (event) => {
        if (event.target === lightbox || event.target.closest('#lightboxClose')) closeLightbox();
      });
    }

    const refreshBtn = $('refreshBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => {
        if (isDb()) {
          refreshFromDb(false);
          return;
        }
        if (state.dirty && !window.confirm('有尚未匯出的變更，重新載入會還原為 data.js。確定嗎？')) return;
        allowUnload = true;
        window.location.reload();
      });
    }

    document.querySelectorAll('[data-close-modal]').forEach((node) => {
      node.addEventListener('click', closeEdit);
    });

    const siteForm = $('siteForm');
    if (siteForm) {
      siteForm.addEventListener('submit', (event) => {
        event.preventDefault();
        saveSite();
      });
    }

    const deleteBtn = $('deleteSiteBtn');
    if (deleteBtn) deleteBtn.addEventListener('click', deleteSite);

    const useCenter = $('useMapCenter');
    if (useCenter) {
      useCenter.addEventListener('click', () => {
        if (!map) return;
        const center = map.getCenter();
        if ($('fLat')) $('fLat').value = center.lat.toFixed(6);
        if ($('fLng')) $('fLng').value = center.lng.toFixed(6);
      });
    }

    const progressEditor = $('progressEditor');
    if (progressEditor) {
      progressEditor.addEventListener('input', (event) => {
        const range = event.target.closest('.pe-range');
        if (range) {
          const key = range.dataset.key;
          const value = clamp(range.value);
          range.style.setProperty('--pe-pct', value + '%');
          const num = $('pe-num-' + key);
          if (num) num.value = value;
          updateNotePlaceholder(key, value);
          return;
        }
        const num = event.target.closest('.pe-num');
        if (num) {
          if (num.value === '') return;
          const value = clamp(num.value);
          const linked = $('pe-' + num.dataset.key);
          if (linked) {
            linked.value = value;
            linked.style.setProperty('--pe-pct', value + '%');
          }
          updateNotePlaceholder(num.dataset.key, value);
        }
      });
      progressEditor.addEventListener('change', (event) => {
        const num = event.target.closest('.pe-num');
        if (!num) return;
        const value = clamp(num.value);
        num.value = value;
        const linked = $('pe-' + num.dataset.key);
        if (linked) {
          linked.value = value;
          linked.style.setProperty('--pe-pct', value + '%');
        }
        updateNotePlaceholder(num.dataset.key, value);
      });
    }

    const inventoryRows = $('inventoryRows');
    if (inventoryRows) {
      inventoryRows.addEventListener('input', (event) => {
        const input = event.target.closest('input');
        if (!input || !state.editing) return;
        const wrapper = input.closest('.inv-row');
        const index = Number(wrapper && wrapper.dataset.index);
        const row = state.editing.inventory[index];
        if (!row) return;
        if (input.classList.contains('inv-type')) row.equipType = input.value;
        else if (input.classList.contains('inv-item')) row.item = input.value;
        else if (input.classList.contains('inv-serial')) row.serial = input.value;
        else if (input.classList.contains('inv-qty')) row.qty = input.value;
      });
      inventoryRows.addEventListener('click', (event) => {
        const del = event.target.closest('.inv-del');
        if (!del || !state.editing) return;
        const index = Number(del.dataset.index);
        state.editing.inventory.splice(index, 1);
        renderInventoryEditor();
      });
    }

    const addInventoryRow = $('addInventoryRow');
    if (addInventoryRow) {
      addInventoryRow.addEventListener('click', () => {
        if (!state.editing) return;
        state.editing.inventory.push({ equipType: '', item: '', serial: '', qty: '1' });
        renderInventoryEditor();
        const rows = $('inventoryRows').querySelectorAll('.inv-item');
        if (rows.length) rows[rows.length - 1].focus();
      });
    }

    const photoInput = $('fPhotoFile');
    if (photoInput) {
      photoInput.addEventListener('change', () => {
        if (!state.editing) return;
        if (!DB.enabled) {
          toast('尚未設定資料庫，無法上傳照片。', 'error');
          photoInput.value = '';
          return;
        }
        const files = Array.from(photoInput.files || []);
        photoInput.value = '';
        if (!files.length) return;

        const room = MAX_PHOTOS - state.editing.photos.length - state.editing.newPhotos.length;
        if (room <= 0) {
          toast(`每個站台最多 ${MAX_PHOTOS} 張照片。`, 'error');
          return;
        }
        let added = 0;
        files.slice(0, room).forEach((file) => {
          if (!/^image\//i.test(file.type || '')) {
            toast(`「${file.name}」不是圖片檔，已略過。`, 'error');
            return;
          }
          if (file.size > 20 * 1024 * 1024) {
            toast(`「${file.name}」超過 20MB，已略過。`, 'error');
            return;
          }
          state.editing.newPhotos.push({
            file,
            name: file.name,
            preview: URL.createObjectURL(file),
          });
          added += 1;
        });
        if (files.length > room) toast(`最多 ${MAX_PHOTOS} 張，超出部分已略過。`, 'error');
        if (added) renderPhotoEditor();
      });
    }

    const photoEditor = $('photoEditor');
    if (photoEditor) {
      photoEditor.addEventListener('click', (event) => {
        const del = event.target.closest('.photo-del');
        if (!del || !state.editing) return;
        if (del.dataset.kind === 'new') {
          const index = Number(del.dataset.index);
          const item = state.editing.newPhotos[index];
          if (item && item.preview) URL.revokeObjectURL(item.preview);
          state.editing.newPhotos.splice(index, 1);
        } else {
          const id = del.dataset.id;
          const index = state.editing.photos.findIndex((photo) => photo.id === id);
          if (index >= 0) {
            const [photo] = state.editing.photos.splice(index, 1);
            state.editing.removePhotos.push(photo);
          }
        }
        renderPhotoEditor();
      });
    }

    const download = $('downloadXlsx');
    if (download) download.addEventListener('click', downloadXlsx);

    const saveDirect = $('saveXlsx');
    if (saveDirect) saveDirect.addEventListener('click', saveXlsxDirect);

    const importBtn = $('importXlsx');
    const excelInput = $('excelInput');
    if (importBtn && excelInput) {
      importBtn.addEventListener('click', () => excelInput.click());
      excelInput.addEventListener('change', async () => {
        const file = excelInput.files && excelInput.files[0];
        excelInput.value = '';
        if (file) await importXlsx(file);
      });
    }

    const reload = $('reloadRemote');
    if (reload) reload.addEventListener('click', reloadRemote);

    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        if ($('lightbox') && !$('lightbox').hidden) {
          closeLightbox();
          return;
        }
        if ($('loginModal') && !$('loginModal').hidden) {
          closeLogin();
          return;
        }
        if ($('editModal') && !$('editModal').hidden) closeEdit();
        else if (state.activeSiteId) closeDetail();
      }
    });

    window.addEventListener('beforeunload', (event) => {
      if (DB.enabled || !state.dirty || allowUnload) return;
      event.preventDefault();
      event.returnValue = '';
    });

    let resizeTimer = null;
    window.addEventListener('resize', () => {
      if (!map) return;
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => map.invalidateSize(), 160);
    });
  }

  /* ----------------------------- boot ----------------------------- */

  function renderAll() {
    rebuildCategoryMaps();
    populateDatalists();
    applyFilters();
    renderDashboard();
    renderSync();
    if (state.activeSiteId) {
      if (state.sites.some((site) => site.id === state.activeSiteId)) renderDetail();
      else closeDetail();
    }
  }

  async function boot() {
    initMap();
    bindEvents();

    const loading = $('mapLoading');
    if (loading) {
      loading.hidden = false;
      const label = $('mapLoadingText');
      if (label) label.textContent = DB.enabled ? '正在連線資料庫…' : '正在載入 site.xlsx…';
    }

    if (DB.enabled) {
      try {
        await DB.init();
        state.user = DB.currentUser();
        DB.onAuthChange((session) => {
          state.user = session ? session.user : null;
          renderAuth();
          renderSync();
        });
        DB.subscribeData(() => scheduleRefresh());
        await loadDbData();
        try {
          localStorage.removeItem(STORAGE_KEY);
        } catch (err) { /* ignore */ }
      } catch (err) {
        console.error(err);
        state.dbError = err.message || String(err);
        state.mode = 'readonly';
        try {
          await loadLiveData();
        } catch (fallbackErr) {
          console.error(fallbackErr);
        }
        toast('資料庫連線失敗，目前顯示唯讀備援資料。', 'error');
      }
    } else {
      await loadLiveData();
    }

    renderAuth();
    rebuildCategoryMaps();
    rebuildFilterOptions();
    renderAll();
    const requestedTab = new URLSearchParams(location.search).get('tab');
    setTab(['list', 'dashboard', 'sync'].includes(requestedTab) ? requestedTab : 'dashboard');
    fitMap();
    setTimeout(() => {
      if (!map) return;
      map.invalidateSize();
      fitMap();
    }, 350);

    if (loading) loading.hidden = true;

    if (!state.sites.length) {
      toast(DB.enabled ? '資料庫沒有站台資料，請先匯入 Excel 或新增站台。' : 'site.xlsx 與 data.js 都沒有站台資料，請由「同步」匯入檔案。', 'error');
    }

    if (!DB.enabled) {
      if (state.dirty) toast('已還原瀏覽器中的未匯出編輯。');
      else if (state.staleSaved) toast('資料檔已更新，先前的本機暫存已清除。', 'error');
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
