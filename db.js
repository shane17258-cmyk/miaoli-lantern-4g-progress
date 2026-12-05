/* =========================================================
   苗栗燈會 · Supabase 資料層
   ---------------------------------------------------------
   提供 loadAll / saveSite / deleteSite / replaceAll / 圖片上傳 /
   登入登出 / 即時更新。若未設定 supabase-config.js，enabled 為 false，
   前端會自動退回原本的 Excel 靜態模式。

   全域介面：window.OpsDB
   ========================================================= */
(() => {
  'use strict';

  /* global supabase */

  const cfg = window.SUPABASE_CONFIG || {};
  const BUCKET = cfg.bucket || 'site-photos';
  const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;
  const MAX_IMAGE_EDGE = 1600;
  const JPEG_QUALITY = 0.82;

  const enabled = Boolean(cfg.url && cfg.anonKey && window.supabase);

  let client = null;
  let session = null;
  let channel = null;
  const authListeners = [];
  const dataListeners = [];

  /* ----------------------------- mapping ----------------------------- */

  function num(value, fallback = 0) {
    if (value === '' || value == null) return fallback;
    const n = Number(value);
    return Number.isFinite(n) ? n : fallback;
  }

  function clampProgress(value) {
    return Math.max(0, Math.min(100, Math.round(num(value, 0))));
  }

  function str(value) {
    return value == null ? '' : String(value);
  }

  function siteFromRow(row) {
    return {
      id: row.id,
      name: str(row.name),
      ran: str(row.ran),
      style: str(row.style),
      owner: str(row.owner),
      lat: num(row.lat, 0),
      lng: num(row.lng, 0),
      photoUrl: str(row.photo_url),
      config4G: str(row.config_4g),
      config5G: str(row.config_5g),
      ru4G: str(row.ru_4g),
      ru5G: str(row.ru_5g),
      power: str(row.power),
      power4G: str(row.power_4g),
      power5G: str(row.power_5g),
      sys4G: str(row.sys_4g),
      sys5G: str(row.sys_5g),
      progress: {
        power: clampProgress(row.power_progress),
        fiber: clampProgress(row.fiber_progress),
        eng: clampProgress(row.eng_progress),
        onAir: clampProgress(row.on_air_progress),
      },
      notes: {
        powerNote: str(row.power_note),
        fiberNote: str(row.fiber_note),
        engNote: str(row.eng_note),
        onAirNote: str(row.on_air_note),
      },
    };
  }

  function siteToRow(site, index) {
    const progress = site.progress || {};
    const notes = site.notes || {};
    return {
      name: str(site.name),
      ran: str(site.ran),
      style: str(site.style),
      owner: str(site.owner),
      lat: num(site.lat, 0),
      lng: num(site.lng, 0),
      photo_url: str(site.photoUrl),
      config_4g: str(site.config4G),
      config_5g: str(site.config5G),
      ru_4g: str(site.ru4G),
      ru_5g: str(site.ru5G),
      power: str(site.power),
      power_4g: str(site.power4G),
      power_5g: str(site.power5G),
      sys_4g: str(site.sys4G),
      sys_5g: str(site.sys5G),
      power_progress: clampProgress(progress.power),
      power_note: str(notes.powerNote),
      fiber_progress: clampProgress(progress.fiber),
      fiber_note: str(notes.fiberNote),
      eng_progress: clampProgress(progress.eng),
      eng_note: str(notes.engNote),
      on_air_progress: clampProgress(progress.onAir),
      on_air_note: str(notes.onAirNote),
      sort_order: Number.isFinite(index) ? index : 0,
    };
  }

  function sectorToRow(sector, index) {
    const order = Number.isFinite(Number(sector.sortOrder)) ? Number(sector.sortOrder) : index;
    return {
      name: str(sector.name),
      lat: num(sector.lat, 0),
      lon: num(sector.lon, 0),
      radius_m: num(sector.radius_m, 50),
      center_azimuth: Math.round(num(sector.center_azimuth, 0)),
      beamwidth: Math.round(num(sector.beamwidth, 60)),
      type: str(sector.type),
      sort_order: order,
    };
  }

  function inventoryToRow(row, index) {
    return {
      site_name: str(row.siteName),
      equip_type: str(row.equipType),
      item: str(row.item),
      serial: str(row.serial),
      qty: str(row.qty) || '1',
      sort_order: index,
    };
  }

  function photoFromRow(row) {
    return {
      id: row.id,
      siteName: str(row.site_name),
      path: str(row.storage_path),
      url: str(row.url),
      caption: str(row.caption),
      sortOrder: num(row.sort_order, 0),
    };
  }

  /* ----------------------------- client ----------------------------- */

  function fail(error, fallback) {
    const message = (error && (error.message || error.error_description)) || fallback || '未知錯誤';
    const err = new Error(message);
    if (error && error.code) err.code = error.code;
    if (error && error.status) err.status = error.status;
    return err;
  }

  async function init() {
    if (!enabled) return false;
    if (client) return true;
    client = supabase.createClient(cfg.url, cfg.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
    try {
      const { data } = await client.auth.getSession();
      session = data ? data.session : null;
    } catch (err) {
      session = null;
    }
    client.auth.onAuthStateChange((event, nextSession) => {
      session = nextSession;
      authListeners.forEach((fn) => {
        try { fn(session, event); } catch (err) { /* ignore listener error */ }
      });
    });
    return true;
  }

  function currentSession() {
    return session;
  }

  function currentUser() {
    return session ? session.user : null;
  }

  function isAdminUser() {
    const user = currentUser();
    return Boolean(user && user.app_metadata && user.app_metadata.role === 'admin');
  }

  function onAuthChange(fn) {
    authListeners.push(fn);
  }

  async function signIn(email, password) {
    if (!client) throw new Error('資料庫尚未初始化');
    const { data, error } = await client.auth.signInWithPassword({
      email: String(email || '').trim(),
      password: String(password || ''),
    });
    if (error) throw fail(error, '登入失敗');
    session = data.session;
    return session;
  }

  async function signOut() {
    if (!client) return;
    await client.auth.signOut();
    session = null;
  }

  /* ----------------------------- reading ----------------------------- */

  async function loadAll() {
    if (!client) throw new Error('資料庫尚未初始化');
    const [sites, sectors, inventory, photos] = await Promise.all([
      client.from('sites').select('*').order('sort_order', { ascending: true }).order('name', { ascending: true }),
      client.from('sectors').select('*').order('sort_order', { ascending: true }),
      client.from('inventory').select('*').order('sort_order', { ascending: true }),
      client.from('site_photos').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: true }),
    ]);

    const firstError = sites.error || sectors.error || inventory.error || photos.error;
    if (firstError) throw fail(firstError, '讀取資料失敗');

    const siteRows = sites.data || [];
    const updatedAt = siteRows.reduce((latest, row) => {
      const value = row.updated_at ? new Date(row.updated_at).getTime() : 0;
      return value > latest ? value : latest;
    }, 0);

    return {
      sites: siteRows.map(siteFromRow),
      sectors: (sectors.data || []).map((row) => ({
        id: row.id,
        name: str(row.name),
        lat: num(row.lat, 0),
        lon: num(row.lon, 0),
        radius_m: num(row.radius_m, 50),
        center_azimuth: Math.round(num(row.center_azimuth, 0)),
        beamwidth: Math.round(num(row.beamwidth, 60)),
        type: str(row.type),
        sortOrder: num(row.sort_order, 0),
      })),
      inventory: (inventory.data || []).map((row) => ({
        id: row.id,
        siteName: str(row.site_name),
        equipType: str(row.equip_type),
        item: str(row.item),
        serial: str(row.serial),
        qty: str(row.qty) || '1',
      })),
      photos: (photos.data || []).map(photoFromRow),
      updatedAt: updatedAt ? new Date(updatedAt).toISOString() : new Date().toISOString(),
    };
  }

  /* ----------------------------- photos ----------------------------- */

  function extFromType(type) {
    if (!type) return 'jpg';
    if (type.includes('png')) return 'png';
    if (type.includes('webp')) return 'webp';
    if (type.includes('gif')) return 'gif';
    if (type.includes('heic') || type.includes('heif')) return 'heic';
    if (type.includes('avif')) return 'avif';
    return 'jpg';
  }

  async function prepareImage(file) {
    if (!file) throw new Error('沒有選擇圖片');
    if (!/^image\//i.test(file.type || '')) throw new Error('「' + (file.name || '檔案') + '」不是圖片檔');
    if (file.size > MAX_UPLOAD_BYTES) throw new Error('圖片超過 20MB，請先縮小再上傳');

    const originalType = file.type || 'image/jpeg';
    const fallback = { blob: file, ext: extFromType(originalType), contentType: originalType };

    if (originalType === 'image/gif') return fallback;

    let bitmap = null;
    try {
      bitmap = await createImageBitmap(file);
    } catch (err) {
      return fallback;
    }

    try {
      const scale = Math.min(1, MAX_IMAGE_EDGE / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#0b1220';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(bitmap, 0, 0, width, height);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', JPEG_QUALITY));
      if (!blob) return fallback;
      if (blob.size >= file.size && scale === 1) {
        return { blob: file, ext: extFromType(originalType), contentType: originalType };
      }
      return { blob, ext: 'jpg', contentType: 'image/jpeg' };
    } finally {
      if (bitmap && bitmap.close) bitmap.close();
    }
  }

  function safeFolder(name) {
    const raw = String(name || 'site');
    let out = '';
    for (const ch of raw) {
      if (/[A-Za-z0-9_-]/.test(ch)) out += ch;
      else if (/\s/.test(ch)) out += '_';
      else out += 'u' + ch.codePointAt(0).toString(16);
    }
    return out.slice(0, 48) || 'site';
  }

  async function uploadPhoto(file, siteName, sortOrder) {
    if (!client) throw new Error('資料庫尚未初始化');
    const prepared = await prepareImage(file);
    const path = safeFolder(siteName) + '/' + Date.now().toString(36)
      + '-' + Math.random().toString(36).slice(2, 8) + '.' + prepared.ext;
    const upload = await client.storage.from(BUCKET).upload(path, prepared.blob, {
      contentType: prepared.contentType,
      cacheControl: '604800',
      upsert: false,
    });
    if (upload.error) throw fail(upload.error, '圖片上傳失敗');
    const { data } = client.storage.from(BUCKET).getPublicUrl(path);
    const url = data && data.publicUrl;
    const insert = await client.from('site_photos').insert({
      site_name: siteName,
      storage_path: path,
      url,
      caption: '',
      sort_order: sortOrder || 0,
    }).select().single();
    if (insert.error) {
      await client.storage.from(BUCKET).remove([path]);
      throw fail(insert.error, '圖片記錄寫入失敗');
    }
    return photoFromRow(insert.data);
  }

  async function removePhoto(photo) {
    if (!client || !photo) return;
    if (photo.path) {
      await client.storage.from(BUCKET).remove([photo.path]);
    }
    if (photo.id) {
      await client.from('site_photos').delete().eq('id', photo.id);
    }
  }

  function publicUrl(path) {
    if (!client || !path) return '';
    const { data } = client.storage.from(BUCKET).getPublicUrl(path);
    return (data && data.publicUrl) || '';
  }

  /* ----------------------------- writing ----------------------------- */

  async function saveSite(payload) {
    if (!client) throw new Error('資料庫尚未初始化');
    if (!currentUser()) throw new Error('請先登入再儲存');

    const {
      id, fields, inventory, sectors, removePhotos = [], newPhotos = [], originalName = '',
    } = payload;

    const row = siteToRow(fields, payload.sortOrder);
    let siteId = id;
    let saved;

    if (id) {
      const update = await client.from('sites').update(row).eq('id', id).select().single();
      if (update.error) {
        if (update.error.code === '23505') throw new Error('站台名稱重複，請改用其他名稱。');
        throw fail(update.error, '儲存站台失敗');
      }
      saved = update.data;
    } else {
      const insert = await client.from('sites').insert(row).select().single();
      if (insert.error) {
        if (insert.error.code === '23505') throw new Error('站台名稱重複，請改用其他名稱。');
        throw fail(insert.error, '新增站台失敗');
      }
      saved = insert.data;
      siteId = saved.id;
    }

    const name = saved.name;

    // 設備清單：整站取代，避免逐列比對
    const delInv = await client.from('inventory').delete().eq('site_name', name);
    if (delInv.error) throw fail(delInv.error, '更新設備清單失敗');
    const invRows = (inventory || []).map(inventoryToRow).filter((item) => item.item);
    if (invRows.length) {
      const insInv = await client.from('inventory').insert(invRows);
      if (insInv.error) throw fail(insInv.error, '寫入設備清單失敗');
    }

    // 舊站名若被改名，FK 會自動更新；但保險起見再清一次舊名稱
    if (originalName && originalName !== name) {
      await client.from('inventory').delete().eq('site_name', originalName);
    }

    // 扇形：只更新既有扇形，新增／刪除仍由 Excel 匯入處理
    if (Array.isArray(sectors) && sectors.length) {
      for (let index = 0; index < sectors.length; index += 1) {
        const sector = sectors[index];
        if (!sector || !sector.id) continue;
        const update = await client.from('sectors')
          .update(sectorToRow(sector, index))
          .eq('id', sector.id);
        if (update.error) {
          if (update.error.code === '42501') {
            throw new Error('沒有修改扇形的權限，請確認已執行扇形權限 migration。');
          }
          throw fail(update.error, '儲存扇形失敗');
        }
      }
    }

    const warnings = [];

    for (const photo of removePhotos) {
      try {
        await removePhoto(photo);
      } catch (err) {
        warnings.push('刪除圖片失敗：' + (err.message || err));
      }
    }

    let order = 0;
    for (const file of newPhotos) {
      try {
        await uploadPhoto(file.file || file, name, order);
        order += 1;
      } catch (err) {
        warnings.push((file && file.name ? file.name + '：' : '') + (err.message || err));
      }
    }

    return { id: siteId, name, warnings };
  }

  async function deleteSite(site) {
    if (!client) throw new Error('資料庫尚未初始化');
    if (!currentUser()) throw new Error('請先登入再刪除');
    if (!isAdminUser()) throw new Error('只有管理員可以刪除站台');
    if (!site) return;
    const photos = await client.from('site_photos').select('*').eq('site_name', site.name);
    if (!photos.error && photos.data && photos.data.length) {
      await client.storage.from(BUCKET).remove(photos.data.map((row) => row.storage_path));
    }
    const del = await client.from('sites').delete().eq('id', site.id);
    if (del.error) throw fail(del.error, '刪除站台失敗');
  }

  async function replaceAll(dataset) {
    if (!client) throw new Error('資料庫尚未初始化');
    if (!currentUser()) throw new Error('請先登入再匯入資料');
    if (!isAdminUser()) throw new Error('只有管理員可以匯入資料庫');
    const sites = (dataset.sites || []).map((site, index) => siteToRow(site, index));
    const sectors = (dataset.sectors || []).map(sectorToRow);
    const inventory = (dataset.inventory || []).map(inventoryToRow);
    const { error } = await client.rpc('replace_dataset', {
      p_sites: sites,
      p_sectors: sectors,
      p_inventory: inventory,
    });
    if (error) throw fail(error, '匯入資料庫失敗');
    return { sites: sites.length, sectors: sectors.length, inventory: inventory.length };
  }

  /* ----------------------------- realtime ----------------------------- */

  function subscribeData(onChange) {
    if (!client) return () => {};
    dataListeners.push(onChange);
    if (channel) return () => {};
    channel = client.channel('ops-dataset');
    ['sites', 'sectors', 'inventory', 'site_photos'].forEach((table) => {
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, (payload) => {
        dataListeners.forEach((fn) => {
          try { fn(payload); } catch (err) { /* ignore */ }
        });
      });
    });
    channel.subscribe();
    return () => {};
  }

  window.OpsDB = {
    enabled,
    init,
    loadAll,
    saveSite,
    deleteSite,
    replaceAll,
    uploadPhoto,
    removePhoto,
    publicUrl,
    prepareImage,
    signIn,
    signOut,
    currentSession,
    currentUser,
    isAdmin: isAdminUser,
    onAuthChange,
    subscribeData,
    bucket: BUCKET,
  };
})();
