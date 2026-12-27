/**
 * db.js — IndexedDB storage layer for "ورشتي"
 * Stores: materials, models, settings
 * Zero assumed material prices. Everything stays on device.
 */
(function (global) {
  'use strict';

  const DB_NAME = 'worshati_db';
  const DB_VERSION = 1;

  let dbPromise = null;

  function openDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!('indexedDB' in global)) {
        reject(new Error('متصفحك لا يدعم IndexedDB لحفظ البيانات محلياً.'));
        return;
      }
      const req = indexedDB.open(DB_NAME, DB_VERSION);

      req.onupgradeneeded = (event) => {
        const db = event.target.result;
        if (!db.objectStoreNames.contains('materials')) {
          const matStore = db.createObjectStore('materials', { keyPath: 'id' });
          matStore.createIndex('category', 'category', { unique: false });
          matStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('models')) {
          const modStore = db.createObjectStore('models', { keyPath: 'id' });
          modStore.createIndex('updatedAt', 'updatedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
      };

      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('تعذر فتح قاعدة البيانات المحلية.'));
    });
    return dbPromise;
  }

  function makeId(prefix) {
    const rand = Math.random().toString(36).slice(2, 8);
    return `${prefix}_${Date.now()}_${rand}`;
  }

  async function withStore(storeName, mode, fn) {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(storeName, mode);
      const store = tx.objectStore(storeName);
      let result;
      try {
        result = fn(store, tx);
      } catch (err) {
        reject(err);
        return;
      }
      tx.oncomplete = () => resolve(result && 'result' in result ? result.result : result);
      tx.onerror = () => reject(tx.error || new Error('حدث خطأ أثناء حفظ البيانات.'));
      tx.onabort = () => reject(tx.error || new Error('تم إلغاء العملية.'));
    });
  }

  function reqToPromise(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  // Materials CRUD
  async function getAllMaterials() {
    const db = await openDB();
    const tx = db.transaction('materials', 'readonly');
    const rows = await reqToPromise(tx.objectStore('materials').getAll());
    return rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  async function saveMaterial(data) {
    const now = Date.now();
    const record = {
      id: data.id || makeId('mat'),
      name: String(data.name || '').trim(),
      category: String(data.category || 'خشب').trim(),
      unit: String(data.unit || '').trim(),
      price: Number(data.price),
      notes: String(data.notes || '').trim(),
      createdAt: data.createdAt || now,
      updatedAt: now
    };
    await withStore('materials', 'readwrite', (store) => store.put(record));
    return record;
  }

  async function deleteMaterial(id) {
    await withStore('materials', 'readwrite', (store) => store.delete(id));
  }

  // Models CRUD
  async function getAllModels() {
    const db = await openDB();
    const tx = db.transaction('models', 'readonly');
    const rows = await reqToPromise(tx.objectStore('models').getAll());
    return rows.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  }

  async function getModel(id) {
    const db = await openDB();
    const tx = db.transaction('models', 'readonly');
    return reqToPromise(tx.objectStore('models').get(id));
  }

  async function saveModel(data) {
    const now = Date.now();
    const record = {
      id: data.id || makeId('mod'),
      name: String(data.name || '').trim() || 'موديل بدون اسم',
      sizePreset: data.sizePreset || 'custom',
      lengthCm: Number(data.lengthCm),
      widthCm: Number(data.widthCm),
      items: Array.isArray(data.items) ? data.items.map((it) => ({
        materialId: it.materialId,
        nameSnapshot: String(it.nameSnapshot || ''),
        categorySnapshot: String(it.categorySnapshot || ''),
        unitSnapshot: String(it.unitSnapshot || ''),
        priceSnapshot: Number(it.priceSnapshot),
        qty: Number(it.qty),
        excludeWaste: Boolean(it.excludeWaste)
      })) : [],
      laborHours: Number(data.laborHours) || 0,
      hourlyRate: Number(data.hourlyRate) || 0,
      otherExpenses: Number(data.otherExpenses) || 0,
      wastePercent: Number(data.wastePercent) || 0,
      profitPercent: Number(data.profitPercent) || 0,
      notes: String(data.notes || '').trim(),
      clientNotes: String(data.clientNotes || '').trim(),
      savedCostSnapshot: Number(data.savedCostSnapshot) || 0,
      savedPriceSnapshot: Number(data.savedPriceSnapshot) || 0,
      createdAt: data.createdAt || now,
      updatedAt: now
    };
    await withStore('models', 'readwrite', (store) => store.put(record));
    return record;
  }

  async function deleteModel(id) {
    await withStore('models', 'readwrite', (store) => store.delete(id));
  }

  // Settings
  async function getSetting(key, fallback = null) {
    const db = await openDB();
    const tx = db.transaction('settings', 'readonly');
    const row = await reqToPromise(tx.objectStore('settings').get(key));
    return row ? row.value : fallback;
  }

  async function setSetting(key, value) {
    await withStore('settings', 'readwrite', (store) => store.put({ key, value }));
  }

  async function getAllSettings() {
    const db = await openDB();
    const tx = db.transaction('settings', 'readonly');
    return reqToPromise(tx.objectStore('settings').getAll());
  }

  // Backup Export / Import
  async function exportBackup() {
    const [materials, models, settings] = await Promise.all([
      getAllMaterials(),
      getAllModels(),
      getAllSettings()
    ]);
    return {
      app: 'worshati',
      version: 1,
      exportedAt: new Date().toISOString(),
      materials,
      models,
      settings
    };
  }

  function isFiniteNonNeg(val) {
    return typeof val === 'number' && Number.isFinite(val) && val >= 0;
  }

  function validateBackupPayload(payload) {
    if (!payload || typeof payload !== 'object') {
      return { ok: false, error: 'ملف النسخة الاحتياطية غير صالح.' };
    }
    if (payload.app && payload.app !== 'worshati') {
      return { ok: false, error: 'هذا الملف لا يخص تطبيق ورشتي.' };
    }
    if (!Array.isArray(payload.materials) || !Array.isArray(payload.models)) {
      return { ok: false, error: 'بنية الملف غير مكتملة (ينقص الخامات أو الموديلات).' };
    }

    const validCategories = new Set(['خشب', 'إيبوكسي', 'أرجل', 'مسامير', 'دهان', 'تغليف']);
    const cleanMaterials = [];
    for (let i = 0; i < payload.materials.length; i++) {
      const m = payload.materials[i];
      if (!m || typeof m !== 'object' || !String(m.name || '').trim() || !String(m.unit || '').trim()) {
        return { ok: false, error: `خامة رقم ${i + 1} تحتوي على بيانات ناقصة.` };
      }
      const price = Number(m.price);
      if (!Number.isFinite(price) || price <= 0) {
        return { ok: false, error: `سعر الخامة «${m.name}» غير صالح (يجب أن يكون أكبر من صفر).` };
      }
      cleanMaterials.push({
        id: String(m.id || makeId('mat')),
        name: String(m.name).trim(),
        category: validCategories.has(m.category) ? m.category : 'خشب',
        unit: String(m.unit).trim(),
        price,
        notes: String(m.notes || '').trim(),
        createdAt: Number(m.createdAt) || Date.now(),
        updatedAt: Number(m.updatedAt) || Date.now()
      });
    }

    const cleanModels = [];
    for (let i = 0; i < payload.models.length; i++) {
      const mod = payload.models[i];
      if (!mod || typeof mod !== 'object') {
        return { ok: false, error: `موديل رقم ${i + 1} غير صالح.` };
      }
      const len = Number(mod.lengthCm);
      const wid = Number(mod.widthCm);
      if (!Number.isFinite(len) || len <= 0 || !Number.isFinite(wid) || wid <= 0) {
        return { ok: false, error: `أبعاد الموديل «${mod.name || i + 1}» غير صالحة.` };
      }
      const laborHours = Number(mod.laborHours || 0);
      const hourlyRate = Number(mod.hourlyRate || 0);
      const otherExpenses = Number(mod.otherExpenses || 0);
      const wastePercent = Number(mod.wastePercent || 0);
      const profitPercent = Number(mod.profitPercent || 0);
      if (
        !isFiniteNonNeg(laborHours) ||
        !isFiniteNonNeg(hourlyRate) ||
        !isFiniteNonNeg(otherExpenses) ||
        !isFiniteNonNeg(wastePercent) ||
        !isFiniteNonNeg(profitPercent)
      ) {
        return { ok: false, error: `القيم الرقمية في الموديل «${mod.name || i + 1}» غير صالحة أو سالبة.` };
      }
      const items = [];
      if (Array.isArray(mod.items)) {
        for (const it of mod.items) {
          const qty = Number(it.qty);
          const priceSnapshot = Number(it.priceSnapshot);
          if (!Number.isFinite(qty) || qty <= 0 || !isFiniteNonNeg(priceSnapshot)) {
            return { ok: false, error: `أحد بنود الخامات في الموديل «${mod.name || i + 1}» غير صالح.` };
          }
          items.push({
            materialId: String(it.materialId || ''),
            nameSnapshot: String(it.nameSnapshot || 'خامة'),
            categorySnapshot: String(it.categorySnapshot || ''),
            unitSnapshot: String(it.unitSnapshot || ''),
            priceSnapshot,
            qty,
            excludeWaste: Boolean(it.excludeWaste)
          });
        }
      }
      cleanModels.push({
        id: String(mod.id || makeId('mod')),
        name: String(mod.name || '').trim() || 'موديل مستورد',
        sizePreset: mod.sizePreset || 'custom',
        lengthCm: len,
        widthCm: wid,
        items,
        laborHours,
        hourlyRate,
        otherExpenses,
        wastePercent,
        profitPercent,
        notes: String(mod.notes || '').trim(),
        clientNotes: String(mod.clientNotes || '').trim(),
        savedCostSnapshot: Number(mod.savedCostSnapshot) || 0,
        savedPriceSnapshot: Number(mod.savedPriceSnapshot) || 0,
        createdAt: Number(mod.createdAt) || Date.now(),
        updatedAt: Number(mod.updatedAt) || Date.now()
      });
    }

    const cleanSettings = Array.isArray(payload.settings)
      ? payload.settings.filter((s) => s && typeof s.key === 'string')
      : [];

    return {
      ok: true,
      data: { materials: cleanMaterials, models: cleanModels, settings: cleanSettings }
    };
  }

  async function importBackup(cleanData, mode = 'merge') {
    const db = await openDB();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(['materials', 'models', 'settings'], 'readwrite');
      const matStore = tx.objectStore('materials');
      const modStore = tx.objectStore('models');
      const setStore = tx.objectStore('settings');

      if (mode === 'replace') {
        matStore.clear();
        modStore.clear();
      }
      cleanData.materials.forEach((m) => matStore.put(m));
      cleanData.models.forEach((mod) => modStore.put(mod));
      if (mode === 'replace' && cleanData.settings.length) {
        cleanData.settings.forEach((s) => setStore.put(s));
      }

      tx.oncomplete = () => resolve({
        materialsCount: cleanData.materials.length,
        modelsCount: cleanData.models.length
      });
      tx.onerror = () => reject(tx.error || new Error('فشل استيراد النسخة الاحتياطية.'));
    });
  }

  global.WorshatiDB = {
    openDB,
    makeId,
    getAllMaterials,
    saveMaterial,
    deleteMaterial,
    getAllModels,
    getModel,
    saveModel,
    deleteModel,
    getSetting,
    setSetting,
    exportBackup,
    validateBackupPayload,
    importBackup
  };
})(window);
