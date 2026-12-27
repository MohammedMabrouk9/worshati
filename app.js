/**
 * app.js — Main UI & interaction controller for "ورشتي"
 */
(function () {
  'use strict';

  const DB = window.WorshatiDB;
  const C = window.WorshatiCalc;

  const state = {
    theme: 'light',
    activeScreen: 'calc',
    materials: [],
    models: [],
    materialFilter: 'الكل',
    modelSearch: '',
    // Desk calculator draft state
    editingModelId: null,
    editingModelCreatedAt: null,
    sizePreset: '100x55',
    selectedItems: [], // [{ materialId, nameSnapshot, categorySnapshot, unitSnapshot, priceSnapshot, qty, excludeWaste }]
    // Epoxy calculator state
    epoxyCavities: [{ id: 1, length: '', width: '', depth: '' }],
    lastEpoxyResult: null,
    pendingEpoxySend: null,
    // Current result view state
    currentResultInput: null,
    currentResultCalc: null,
    // Pending backup import data
    pendingImportData: null,
    // Confirm modal callback
    confirmCallback: null,
    toastTimer: null
  };

  let cavityCounter = 2;

  function $(id) {
    return document.getElementById(id);
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function showToast(msg, duration = 2800) {
    const el = $('toast');
    el.textContent = msg;
    el.classList.add('show');
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      el.classList.remove('show');
    }, duration);
  }

  function setError(inputEl, errEl, msg) {
    if (errEl) errEl.textContent = msg || '';
    if (inputEl) {
      if (msg) inputEl.classList.add('invalid');
      else inputEl.classList.remove('invalid');
    }
  }

  function openModal(id) {
    const modal = $(id);
    if (!modal) return;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  }

  function closeModal(id) {
    const modal = $(id);
    if (!modal) return;
    modal.hidden = true;
    const anyOpen = Array.from(document.querySelectorAll('.modal-backdrop')).some((m) => !m.hidden);
    if (!anyOpen) document.body.style.overflow = '';
  }

  function askConfirm(title, message, onYes, yesLabel = 'نعم، متأكد') {
    $('confirm-title').textContent = title;
    $('confirm-message').textContent = message;
    $('btn-confirm-yes').textContent = yesLabel;
    state.confirmCallback = onYes;
    openModal('modal-confirm');
  }

  function switchScreen(name) {
    state.activeScreen = name;
    document.querySelectorAll('.screen').forEach((sec) => {
      sec.classList.toggle('active', sec.id === `screen-${name}`);
    });
    const navTarget = name === 'result' ? 'calc' : name;
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.screen === navTarget);
    });

    const subtitles = {
      calc: 'حاسبة مكاتب الخشب والإيبوكسي',
      epoxy: 'حاسبة حجم الإيبوكسي باللتر',
      result: 'تفصيل التكلفة وعرض السعر',
      models: 'الموديلات المحفوظة وتحديث الأسعار',
      materials: 'إدارة الخامات وأسعار الوحدة'
    };
    $('screen-subtitle').textContent = subtitles[name] || subtitles.calc;

    if (name === 'models') renderModels();
    if (name === 'materials') renderMaterials();
    if (name === 'calc') renderSelectedMaterials();

    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  async function applyTheme(theme, persist = true) {
    state.theme = theme === 'dark' ? 'dark' : 'light';
    document.documentElement.setAttribute('data-theme', state.theme);
    const meta = $('theme-color-meta');
    if (meta) meta.setAttribute('content', state.theme === 'dark' ? '#151210' : '#8C5327');
    if (persist) {
      try {
        await DB.setSetting('theme', state.theme);
      } catch (_) {}
    }
  }

  async function refreshData() {
    const [materials, models] = await Promise.all([
      DB.getAllMaterials(),
      DB.getAllModels()
    ]);
    state.materials = materials;
    state.models = models;
  }

  function getMaterialById(id) {
    return state.materials.find((m) => m.id === id) || null;
  }

  function getModelsUsingMaterial(materialId) {
    return state.models.filter((mod) =>
      Array.isArray(mod.items) && mod.items.some((it) => it.materialId === materialId)
    );
  }

  // ============================
  // MATERIALS SCREEN
  // ============================
  function initMaterialCategoryControls() {
    const sel = $('mat-category');
    sel.innerHTML = C.CATEGORIES.map((cat) => `<option value="${escapeHtml(cat)}">${escapeHtml(cat)}</option>`).join('');

    sel.addEventListener('change', () => {
      // Only suggest unit if creating a new material and user hasn't typed a custom unit
      if (!$('mat-id').value) {
        const unitInput = $('mat-unit');
        const suggested = C.SUGGESTED_UNITS[sel.value] || '';
        const allSuggested = new Set(Object.values(C.SUGGESTED_UNITS));
        if (!unitInput.value.trim() || allSuggested.has(unitInput.value.trim())) {
          unitInput.value = suggested;
        }
      }
    });

    const filterWrap = $('materials-filter-chips');
    const allCats = ['الكل', ...C.CATEGORIES];
    filterWrap.innerHTML = allCats.map((cat) => `
      <button type="button" class="chip ${cat === state.materialFilter ? 'active' : ''}" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>
    `).join('');

    filterWrap.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cat]');
      if (!btn) return;
      state.materialFilter = btn.dataset.cat;
      filterWrap.querySelectorAll('.chip').forEach((c) => {
        c.classList.toggle('active', c.dataset.cat === state.materialFilter);
      });
      renderMaterials();
    });
  }

  function openMaterialModal(material = null, prefillCategory = null) {
    setError($('mat-name'), $('err-mat-name'), '');
    setError($('mat-unit'), $('err-mat-unit'), '');
    setError($('mat-price'), $('err-mat-price'), '');

    if (material) {
      $('modal-material-title').textContent = 'تعديل الخامة';
      $('mat-id').value = material.id;
      $('mat-category').value = material.category;
      $('mat-name').value = material.name;
      $('mat-unit').value = material.unit;
      $('mat-price').value = String(material.price);
      $('mat-notes').value = material.notes || '';
      $('btn-save-material').textContent = 'حفظ التعديلات';
    } else {
      const cat = prefillCategory || (state.materialFilter !== 'الكل' ? state.materialFilter : 'خشب');
      $('modal-material-title').textContent = 'إضافة خامة جديدة';
      $('mat-id').value = '';
      $('mat-category').value = cat;
      $('mat-name').value = '';
      $('mat-unit').value = C.SUGGESTED_UNITS[cat] || '';
      $('mat-price').value = ''; // NEVER assume a price
      $('mat-notes').value = '';
      $('btn-save-material').textContent = 'حفظ الخامة';
    }
    openModal('modal-material');
    setTimeout(() => $('mat-name').focus(), 120);
  }

  function renderMaterials() {
    const listEl = $('materials-list');
    const filtered = state.materialFilter === 'الكل'
      ? state.materials
      : state.materials.filter((m) => m.category === state.materialFilter);

    if (state.materials.length === 0) {
      const quickBtns = C.CATEGORIES.map((cat) =>
        `<button type="button" class="btn btn-sm btn-outline" data-quick-cat="${escapeHtml(cat)}">+ ${escapeHtml(cat)}</button>`
      ).join('');
      listEl.innerHTML = `
        <div class="empty-state">
          <span class="empty-icon">🪵</span>
          <p>لا توجد خامات مضافة بعد.<br>أضف خاماتك وأسعارك الفعلية بالجنيه (لا توجد أسعار افتراضية).</p>
          <div class="quick-cats">${quickBtns}</div>
        </div>
      `;
      return;
    }

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <p>لا توجد خامات في فئة «${escapeHtml(state.materialFilter)}».</p>
          <button type="button" class="btn btn-sm btn-primary" data-quick-cat="${escapeHtml(state.materialFilter)}">+ إضافة ${escapeHtml(state.materialFilter)}</button>
        </div>
      `;
      return;
    }

    listEl.innerHTML = filtered.map((m) => {
      const usedCount = getModelsUsingMaterial(m.id).length;
      const usedBadge = usedCount > 0 ? `<span class="badge badge-teal">مستخدمة في ${usedCount} موديل</span>` : '';
      const notesHtml = m.notes ? `<div class="kv-sub mt-8">${escapeHtml(m.notes)}</div>` : '';
      return `
        <article class="item-card">
          <div class="item-card-head">
            <div>
              <h3 class="item-card-title">${escapeHtml(m.name)}</h3>
              <div class="item-card-meta">
                <span class="badge badge-primary">${escapeHtml(m.category)}</span>
                <span>لكل ${escapeHtml(m.unit)}</span>
                ${usedBadge}
              </div>
            </div>
            <div class="item-card-price">${C.formatMoney(m.price)} ج.م</div>
          </div>
          ${notesHtml}
          <div class="item-card-actions">
            <button type="button" class="btn btn-outline" data-edit-mat="${escapeHtml(m.id)}">تعديل</button>
            <button type="button" class="btn btn-danger-soft" data-del-mat="${escapeHtml(m.id)}">حذف</button>
          </div>
        </article>
      `;
    }).join('');
  }

  async function handleMaterialSubmit(e) {
    e.preventDefault();
    const id = $('mat-id').value.trim();
    const category = $('mat-category').value;
    const name = $('mat-name').value.trim();
    const unit = $('mat-unit').value.trim();
    const priceRaw = $('mat-price').value;
    const notes = $('mat-notes').value.trim();

    let ok = true;
    if (!name) {
      setError($('mat-name'), $('err-mat-name'), 'يرجى إدخال اسم الخامة.');
      ok = false;
    } else {
      setError($('mat-name'), $('err-mat-name'), '');
    }

    if (!unit) {
      setError($('mat-unit'), $('err-mat-unit'), 'يرجى إدخال وحدة القياس.');
      ok = false;
    } else {
      setError($('mat-unit'), $('err-mat-unit'), '');
    }

    const priceRes = C.validateNumber(priceRaw, 'سعر الوحدة', { required: true, allowZero: false });
    if (!priceRes.valid) {
      setError($('mat-price'), $('err-mat-price'), priceRes.error);
      ok = false;
    } else {
      setError($('mat-price'), $('err-mat-price'), '');
    }

    if (!ok) return;

    const existing = id ? getMaterialById(id) : null;
    const saved = await DB.saveMaterial({
      id: id || undefined,
      name,
      category,
      unit,
      price: priceRes.value,
      notes,
      createdAt: existing ? existing.createdAt : undefined
    });

    await refreshData();
    closeModal('modal-material');
    renderMaterials();
    renderSelectedMaterials();

    // If user came from Epoxy Calculator wanting to create an epoxy material first
    if (!existing && state.pendingEpoxySend && saved.category === 'إيبوكسي') {
      const pending = state.pendingEpoxySend;
      state.pendingEpoxySend = null;
      applyEpoxyToCalculator(saved, pending.totalLiters, pending.wastePercent > 0);
      showToast(`تم حفظ «${saved.name}» وإرسال ${C.formatQty(pending.totalLiters, 3)} لتر لحساب المكتب.`);
      return;
    }

    showToast(existing ? 'تم تحديث سعر الخامة وتحديث الموديلات تلقائياً.' : 'تمت إضافة الخامة بنجاح.');
  }

  // ============================
  // DESK CALCULATOR SCREEN
  // ============================
  function setPresetSize(preset) {
    state.sizePreset = preset;
    document.querySelectorAll('#desk-form [data-preset]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.preset === preset);
    });
    const lenEl = $('desk-length');
    const widEl = $('desk-width');
    if (preset === '100x55') {
      lenEl.value = '100';
      widEl.value = '55';
    } else if (preset === '120x60') {
      lenEl.value = '120';
      widEl.value = '60';
    }
    setError(lenEl, $('err-desk-length'), '');
    setError(widEl, $('err-desk-width'), '');
  }

  function renderSelectedMaterials() {
    const wrap = $('selected-materials-list');
    if (state.selectedItems.length === 0) {
      if (state.materials.length === 0) {
        wrap.innerHTML = `
          <div class="empty-state">
            <p>لم تُضف أي خامات في التطبيق بعد.<br>أضف خاماتك وأسعارها أولاً لتختار منها هنا.</p>
            <button type="button" class="btn btn-sm btn-primary" id="btn-jump-materials">إضافة الخامات</button>
          </div>
        `;
      } else {
        wrap.innerHTML = `
          <div class="empty-state">
            <p>اضغط «+ إضافة خامة» لاختيار الخشب أو الإيبوكسي أو الأرجل وغيرها.</p>
          </div>
        `;
      }
      return;
    }

    wrap.innerHTML = state.selectedItems.map((it, idx) => {
      const liveMat = getMaterialById(it.materialId);
      const unitPrice = liveMat ? liveMat.price : it.priceSnapshot;
      const name = liveMat ? liveMat.name : it.nameSnapshot;
      const unit = liveMat ? liveMat.unit : it.unitSnapshot;
      const category = liveMat ? liveMat.category : it.categorySnapshot;
      const qtyNum = Number(C.normalizeNumberString(it.qty));
      const sub = Number.isFinite(qtyNum) && qtyNum > 0 ? C.round2(qtyNum * unitPrice) : 0;
      const deletedBadge = !liveMat ? `<span class="badge badge-danger">محذوفة (آخر سعر)</span>` : '';
      const wasteBadge = it.excludeWaste ? `<span class="badge badge-teal">الهالك محسوب</span>` : '';

      return `
        <div class="sel-item" data-item-idx="${idx}">
          <div class="sel-item-top">
            <div>
              <div class="sel-item-name">${escapeHtml(name)}</div>
              <div class="sel-item-meta">
                <span>${escapeHtml(category)}</span> •
                <span>${C.formatMoney(unitPrice)} ج.م / ${escapeHtml(unit)}</span>
                ${deletedBadge}
                ${wasteBadge}
              </div>
            </div>
            <button type="button" class="remove-btn" data-remove-item="${idx}" aria-label="إزالة الخامة">✕</button>
          </div>
          <div class="sel-item-controls">
            <div>
              <input type="text" inputmode="decimal" class="item-qty-input" data-qty-idx="${idx}" value="${escapeHtml(it.qty)}" placeholder="الكمية (${escapeHtml(unit)})" aria-label="الكمية لـ ${escapeHtml(name)}" />
              <div class="error-msg" id="err-item-qty-${idx}"></div>
            </div>
            <div class="sel-item-subtotal" id="sub-item-${idx}">${C.formatMoney(sub)} ج.م</div>
          </div>
          <label class="sel-item-waste-row">
            <input type="checkbox" data-exclude-waste="${idx}" ${it.excludeWaste ? 'checked' : ''} />
            <span>استثناء من نسبة الهالك العامة (مثلاً إذا كان الهالك محسوباً مسبقاً)</span>
          </label>
        </div>
      `;
    }).join('');
  }

  function openMaterialPicker() {
    if (state.materials.length === 0) {
      showToast('أضف خامة واحدة على الأقل أولاً.');
      switchScreen('materials');
      openMaterialModal();
      return;
    }
    $('picker-search').value = '';
    renderPickerList('');
    openModal('modal-picker');
  }

  function renderPickerList(query) {
    const q = query.trim().toLowerCase();
    const listEl = $('picker-list');
    const items = state.materials.filter((m) =>
      !q || m.name.toLowerCase().includes(q) || m.category.toLowerCase().includes(q)
    );

    if (items.length === 0) {
      listEl.innerHTML = `<div class="empty-state"><p>لا توجد خامات مطابقة للبحث.</p></div>`;
      return;
    }

    listEl.innerHTML = items.map((m) => {
      const already = state.selectedItems.some((it) => it.materialId === m.id);
      return `
        <button type="button" class="picker-row" data-pick-id="${escapeHtml(m.id)}">
          <div>
            <strong>${escapeHtml(m.name)} ${already ? '<span class="badge badge-teal">مضافة</span>' : ''}</strong>
            <small>${escapeHtml(m.category)} • لكل ${escapeHtml(m.unit)}</small>
          </div>
          <span class="picker-price">${C.formatMoney(m.price)} ج.م</span>
        </button>
      `;
    }).join('');
  }

  function addMaterialToCalc(material) {
    state.selectedItems.push({
      materialId: material.id,
      nameSnapshot: material.name,
      categorySnapshot: material.category,
      unitSnapshot: material.unit,
      priceSnapshot: material.price,
      qty: '1',
      excludeWaste: false
    });
    setError(null, $('err-desk-items'), '');
    renderSelectedMaterials();
    closeModal('modal-picker');
    showToast(`تمت إضافة «${material.name}»`);
  }

  function resetDeskForm(clearEditing = true) {
    if (clearEditing) {
      state.editingModelId = null;
      state.editingModelCreatedAt = null;
      $('calc-heading').textContent = 'حساب مكتب جديد';
      $('calc-mode-note').textContent = 'أدخل المقاس والخامات والمصاريف لحساب التكلفة وسعر البيع';
    }
    $('desk-name').value = '';
    setPresetSize('100x55');
    state.selectedItems = [];
    $('desk-hours').value = '';
    $('desk-rate').value = '';
    $('desk-other').value = '';
    $('desk-waste').value = '';
    $('desk-profit').value = '';
    $('desk-client-notes').value = '';
    $('desk-notes').value = '';
    ['desk-length', 'desk-width', 'desk-hours', 'desk-rate', 'desk-other', 'desk-waste', 'desk-profit'].forEach((id) => {
      setError($(id), $(`err-${id}`), '');
    });
    setError(null, $('err-desk-items'), '');
    renderSelectedMaterials();
  }

  function loadModelIntoCalculator(model, asCopy = false) {
    state.editingModelId = asCopy ? null : model.id;
    state.editingModelCreatedAt = asCopy ? null : model.createdAt;
    $('calc-heading').textContent = asCopy ? 'نسخة جديدة من موديل' : `تعديل: ${model.name}`;
    $('calc-mode-note').textContent = asCopy
      ? 'تم نسخ بيانات الموديل — عدّلها ثم احفظ كنسخة جديدة'
      : 'تعديل الموديل بالأسعار الحالية للخامات';

    $('desk-name').value = asCopy ? `نسخة من ${model.name}` : model.name;
    state.sizePreset = model.sizePreset || 'custom';
    document.querySelectorAll('#desk-form [data-preset]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.preset === state.sizePreset);
    });
    $('desk-length').value = String(model.lengthCm);
    $('desk-width').value = String(model.widthCm);

    state.selectedItems = (model.items || []).map((it) => ({
      materialId: it.materialId,
      nameSnapshot: it.nameSnapshot,
      categorySnapshot: it.categorySnapshot,
      unitSnapshot: it.unitSnapshot,
      priceSnapshot: it.priceSnapshot,
      qty: String(it.qty),
      excludeWaste: Boolean(it.excludeWaste)
    }));

    $('desk-hours').value = model.laborHours ? String(model.laborHours) : '';
    $('desk-rate').value = model.hourlyRate ? String(model.hourlyRate) : '';
    $('desk-other').value = model.otherExpenses ? String(model.otherExpenses) : '';
    $('desk-waste').value = model.wastePercent ? String(model.wastePercent) : '';
    $('desk-profit').value = model.profitPercent ? String(model.profitPercent) : '';
    $('desk-client-notes').value = model.clientNotes || '';
    $('desk-notes').value = model.notes || '';

    setError(null, $('err-desk-items'), '');
    switchScreen('calc');
  }

  function handleDeskSubmit(e) {
    e.preventDefault();
    let ok = true;

    const lenRes = C.validateNumber($('desk-length').value, 'الطول', { required: true, allowZero: false });
    setError($('desk-length'), $('err-desk-length'), lenRes.error);
    if (!lenRes.valid) ok = false;

    const widRes = C.validateNumber($('desk-width').value, 'العرض', { required: true, allowZero: false });
    setError($('desk-width'), $('err-desk-width'), widRes.error);
    if (!widRes.valid) ok = false;

    const hoursRes = C.validateNumber($('desk-hours').value, 'ساعات العمل', { required: false, allowZero: true });
    setError($('desk-hours'), $('err-desk-hours'), hoursRes.error);
    if (!hoursRes.valid) ok = false;

    const rateRes = C.validateNumber($('desk-rate').value, 'أجر الساعة', { required: false, allowZero: true });
    setError($('desk-rate'), $('err-desk-rate'), rateRes.error);
    if (!rateRes.valid) ok = false;

    const otherRes = C.validateNumber($('desk-other').value, 'مصاريف أخرى', { required: false, allowZero: true });
    setError($('desk-other'), $('err-desk-other'), otherRes.error);
    if (!otherRes.valid) ok = false;

    const wasteRes = C.validateNumber($('desk-waste').value, 'نسبة الهالك', { required: false, allowZero: true, max: 500 });
    setError($('desk-waste'), $('err-desk-waste'), wasteRes.error);
    if (!wasteRes.valid) ok = false;

    const profitRes = C.validateNumber($('desk-profit').value, 'نسبة الربح', { required: false, allowZero: true, max: 1000 });
    setError($('desk-profit'), $('err-desk-profit'), profitRes.error);
    if (!profitRes.valid) ok = false;

    const validatedItems = [];
    state.selectedItems.forEach((it, idx) => {
      const qtyInput = document.querySelector(`[data-qty-idx="${idx}"]`);
      const errEl = $(`err-item-qty-${idx}`);
      const qRes = C.validateNumber(it.qty, 'الكمية', { required: true, allowZero: false });
      setError(qtyInput, errEl, qRes.error);
      if (!qRes.valid) {
        ok = false;
      } else {
        const liveMat = getMaterialById(it.materialId);
        validatedItems.push({
          materialId: it.materialId,
          nameSnapshot: liveMat ? liveMat.name : it.nameSnapshot,
          categorySnapshot: liveMat ? liveMat.category : it.categorySnapshot,
          unitSnapshot: liveMat ? liveMat.unit : it.unitSnapshot,
          priceSnapshot: liveMat ? liveMat.price : it.priceSnapshot,
          qty: qRes.value,
          excludeWaste: Boolean(it.excludeWaste)
        });
      }
    });

    if (
      state.selectedItems.length === 0 &&
      (hoursRes.value || 0) * (rateRes.value || 0) === 0 &&
      (otherRes.value || 0) === 0
    ) {
      setError(null, $('err-desk-items'), 'يرجى إضافة خامة واحدة على الأقل (أو إدخال عمالة / مصاريف أخرى).');
      ok = false;
    } else {
      setError(null, $('err-desk-items'), '');
    }

    if (!ok) {
      const firstErr = document.querySelector('#desk-form .invalid, #err-desk-items:not(:empty)');
      if (firstErr) firstErr.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    const inputObj = {
      id: state.editingModelId,
      createdAt: state.editingModelCreatedAt,
      name: $('desk-name').value.trim() || `مكتب ${C.formatQty(lenRes.value, 1)}×${C.formatQty(widRes.value, 1)}`,
      sizePreset: state.sizePreset,
      lengthCm: lenRes.value,
      widthCm: widRes.value,
      items: validatedItems,
      laborHours: hoursRes.value,
      hourlyRate: rateRes.value,
      otherExpenses: otherRes.value,
      wastePercent: wasteRes.value,
      profitPercent: profitRes.value,
      clientNotes: $('desk-client-notes').value.trim(),
      notes: $('desk-notes').value.trim(),
      savedCostSnapshot: null,
      savedPriceSnapshot: null
    };

    const result = C.calculateDesk(inputObj, state.materials);
    showResultScreen(inputObj, result, false);
  }

  // ============================
  // RESULT SCREEN
  // ============================
  function showResultScreen(modelInput, calcResult, isOpeningSaved) {
    state.currentResultInput = modelInput;
    state.currentResultCalc = calcResult;

    $('result-model-meta').textContent = `${modelInput.name} • مقاس ${C.formatQty(modelInput.lengthCm, 2)} × ${C.formatQty(modelInput.widthCm, 2)} سم`;
    $('res-selling-price').textContent = `${C.formatMoney(calcResult.sellingPrice)} ج.م`;
    $('res-total-cost').textContent = `${C.formatMoney(calcResult.totalCost)} ج.م`;
    $('res-profit-label').textContent = `الربح الصافي (${C.formatQty(calcResult.profitPercent, 2)}%)`;
    $('res-profit').textContent = `${C.formatMoney(calcResult.profit)} ج.م`;

    // Alerts for live price changes when viewing a saved model
    const priceAlert = $('result-price-alert');
    if (
      isOpeningSaved &&
      (calcResult.hasPriceChanged ||
        (modelInput.savedCostSnapshot > 0 && Math.abs(calcResult.totalCost - modelInput.savedCostSnapshot) > 0.01))
    ) {
      priceAlert.hidden = false;
      $('result-price-alert-body').textContent =
        `التكلفة السابقة: ${C.formatMoney(modelInput.savedCostSnapshot)} ج.م ← الحالية: ${C.formatMoney(calcResult.totalCost)} ج.م. ` +
        `سعر البيع السابق: ${C.formatMoney(modelInput.savedPriceSnapshot)} ج.م ← الحالي: ${C.formatMoney(calcResult.sellingPrice)} ج.م.`;
    } else {
      priceAlert.hidden = true;
    }

    $('result-deleted-alert').hidden = !calcResult.hasDeletedMaterial;

    // Itemized materials
    const matListEl = $('res-materials-breakdown');
    if (calcResult.lineItems.length === 0) {
      matListEl.innerHTML = `<div class="kv-row"><span class="kv-sub">لا توجد خامات مضافة</span><strong>0 ج.م</strong></div>`;
    } else {
      matListEl.innerHTML = calcResult.lineItems.map((it) => {
        const flags = [];
        if (it.excludeWaste) flags.push('<span class="badge badge-teal">الهالك محسوب</span>');
        if (it.isDeleted) flags.push('<span class="badge badge-danger">محذوفة</span>');
        if (it.priceChanged && isOpeningSaved) {
          flags.push(`<span class="badge badge-warning">كان ${C.formatMoney(it.oldUnitPrice)}</span>`);
        }
        return `
          <div class="kv-row">
            <div>
              <span>${escapeHtml(it.name)}</span>
              <span class="kv-sub">${C.formatQty(it.qty, 3)} ${escapeHtml(it.unit)} × ${C.formatMoney(it.unitPrice)} ج.م ${flags.join(' ')}</span>
            </div>
            <strong>${C.formatMoney(it.subtotal)} ج.م</strong>
          </div>
        `;
      }).join('');
    }

    $('res-materials-total').textContent = `${C.formatMoney(calcResult.materialsSubtotal)} ج.م`;
    $('res-waste-label').textContent = `الهالك (${C.formatQty(calcResult.wastePercent, 2)}%)`;
    $('res-waste-cost').textContent = `${C.formatMoney(calcResult.wasteCost)} ج.م`;
    $('res-labor-label').textContent = `العمالة (${C.formatQty(calcResult.laborHours, 2)} س × ${C.formatMoney(calcResult.hourlyRate)})`;
    $('res-labor-cost').textContent = `${C.formatMoney(calcResult.laborCost)} ج.م`;
    $('res-other-cost').textContent = `${C.formatMoney(calcResult.otherExpenses)} ج.م`;
    $('res-total-cost-row').textContent = `${C.formatMoney(calcResult.totalCost)} ج.م`;

    // Client-facing quote (STRICTLY NO cost, profit, labor, waste, or unit prices)
    const quoteText = C.buildClientQuote({
      name: modelInput.name,
      lengthCm: modelInput.lengthCm,
      widthCm: modelInput.widthCm,
      sellingPrice: calcResult.sellingPrice,
      clientNotes: modelInput.clientNotes
    });
    $('res-quote-preview').textContent = quoteText;

    // Save buttons state
    const isExisting = Boolean(modelInput.id);
    $('btn-save-model').textContent = isExisting ? 'تحديث الموديل بالأسعار الحالية' : 'حفظ في الموديلات';
    $('btn-save-model-copy').hidden = !isExisting;

    switchScreen('result');
  }

  async function saveCurrentResult(asCopy = false) {
    if (!state.currentResultInput || !state.currentResultCalc) return;
    const inp = state.currentResultInput;
    const res = state.currentResultCalc;

    // Refresh snapshots from live materials on save
    const updatedItems = res.lineItems.map((it) => ({
      materialId: it.materialId,
      nameSnapshot: it.name,
      categorySnapshot: it.category,
      unitSnapshot: it.unit,
      priceSnapshot: it.unitPrice,
      qty: it.qty,
      excludeWaste: it.excludeWaste
    }));

    const payload = {
      id: asCopy ? undefined : (inp.id || undefined),
      createdAt: asCopy ? undefined : inp.createdAt,
      name: asCopy ? `نسخة من ${inp.name}` : inp.name,
      sizePreset: inp.sizePreset,
      lengthCm: inp.lengthCm,
      widthCm: inp.widthCm,
      items: updatedItems,
      laborHours: inp.laborHours,
      hourlyRate: inp.hourlyRate,
      otherExpenses: inp.otherExpenses,
      wastePercent: inp.wastePercent,
      profitPercent: inp.profitPercent,
      notes: inp.notes,
      clientNotes: inp.clientNotes,
      savedCostSnapshot: res.totalCost,
      savedPriceSnapshot: res.sellingPrice
    };

    const saved = await DB.saveModel(payload);
    await refreshData();
    state.editingModelId = saved.id;
    state.editingModelCreatedAt = saved.createdAt;
    state.currentResultInput = saved;
    $('result-price-alert').hidden = true;
    $('btn-save-model').textContent = 'تحديث الموديل بالأسعار الحالية';
    $('btn-save-model-copy').hidden = false;
    showToast(asCopy ? 'تم حفظ نسخة جديدة من الموديل.' : 'تم حفظ الموديل بنجاح.');
  }

  async function copyClientQuote() {
    const text = $('res-quote-preview').textContent;
    if (!text) return;
    let copied = false;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      try {
        await navigator.clipboard.writeText(text);
        copied = true;
      } catch (_) {}
    }
    if (!copied) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      try {
        copied = document.execCommand('copy');
      } catch (_) {}
      document.body.removeChild(ta);
    }
    showToast(copied ? 'تم نسخ عرض السعر للعميل بنجاح!' : 'تعذر النسخ التلقائي — حدّد النص وانسخه يدوياً.');
  }

  // ============================
  // EPOXY CALCULATOR SCREEN
  // ============================
  function renderEpoxyCavities() {
    const wrap = $('epoxy-cavities-list');
    wrap.innerHTML = state.epoxyCavities.map((c, idx) => `
      <div class="card" data-cavity-card="${c.id}">
        <div class="epoxy-cavity-head">
          <h3>${state.epoxyCavities.length > 1 ? `فراغ رقم ${idx + 1}` : 'أبعاد الفراغ (سم)'}</h3>
          ${state.epoxyCavities.length > 1 ? `<button type="button" class="remove-btn" data-remove-cavity="${c.id}" aria-label="حذف الفراغ">✕</button>` : ''}
        </div>
        <div class="grid-2">
          <div class="field">
            <label for="ep-len-${c.id}">الطول (سم)</label>
            <input type="text" inputmode="decimal" id="ep-len-${c.id}" data-ep-field="length" data-ep-id="${c.id}" value="${escapeHtml(c.length)}" placeholder="مثال: 100" />
            <div class="error-msg" id="err-ep-len-${c.id}"></div>
          </div>
          <div class="field">
            <label for="ep-wid-${c.id}">العرض (سم)</label>
            <input type="text" inputmode="decimal" id="ep-wid-${c.id}" data-ep-field="width" data-ep-id="${c.id}" value="${escapeHtml(c.width)}" placeholder="مثال: 5" />
            <div class="error-msg" id="err-ep-wid-${c.id}"></div>
          </div>
        </div>
        <div class="field">
          <label for="ep-dep-${c.id}">العمق / السُمك (سم)</label>
          <input type="text" inputmode="decimal" id="ep-dep-${c.id}" data-ep-field="depth" data-ep-id="${c.id}" value="${escapeHtml(c.depth)}" placeholder="مثال: 3" />
          <div class="error-msg" id="err-ep-dep-${c.id}"></div>
        </div>
      </div>
    `).join('');
  }

  function showEpoxyResult(res) {
    state.lastEpoxyResult = res;
    $('epoxy-result-card').hidden = false;
    $('epoxy-base-liters').textContent = `${C.formatQty(res.baseLiters, 3)} لتر`;
    $('epoxy-waste-label').textContent = `الهالك (${C.formatQty(res.wastePercent, 2)}%)`;
    $('epoxy-waste-liters').textContent = `${C.formatQty(res.wasteLiters, 3)} لتر`;
    $('epoxy-total-liters').textContent = `${C.formatQty(res.totalLiters, 3)} لتر`;
  }

  function handleEpoxySubmit(e) {
    e.preventDefault();
    let ok = true;
    const validCavities = [];

    state.epoxyCavities.forEach((c) => {
      const lenRes = C.validateNumber(c.length, 'الطول', { required: true, allowZero: false });
      setError($(`ep-len-${c.id}`), $(`err-ep-len-${c.id}`), lenRes.error);
      if (!lenRes.valid) ok = false;

      const widRes = C.validateNumber(c.width, 'العرض', { required: true, allowZero: false });
      setError($(`ep-wid-${c.id}`), $(`err-ep-wid-${c.id}`), widRes.error);
      if (!widRes.valid) ok = false;

      const depRes = C.validateNumber(c.depth, 'العمق', { required: true, allowZero: false });
      setError($(`ep-dep-${c.id}`), $(`err-ep-dep-${c.id}`), depRes.error);
      if (!depRes.valid) ok = false;

      if (lenRes.valid && widRes.valid && depRes.valid) {
        validCavities.push({ lengthCm: lenRes.value, widthCm: widRes.value, depthCm: depRes.value });
      }
    });

    const wasteRes = C.validateNumber($('epoxy-waste').value, 'نسبة الهالك', { required: false, allowZero: true, max: 500 });
    setError($('epoxy-waste'), $('err-epoxy-waste'), wasteRes.error);
    if (!wasteRes.valid) ok = false;

    if (!ok) {
      $('epoxy-result-card').hidden = true;
      return;
    }

    const res = C.calculateEpoxy(validCavities, wasteRes.value);
    showEpoxyResult(res);
    $('epoxy-result-card').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function applyEpoxyToCalculator(material, liters, wasteIncluded) {
    const existingIdx = state.selectedItems.findIndex((it) => it.materialId === material.id);
    const entry = {
      materialId: material.id,
      nameSnapshot: material.name,
      categorySnapshot: material.category,
      unitSnapshot: material.unit,
      priceSnapshot: material.price,
      qty: String(C.round3(liters)),
      excludeWaste: Boolean(wasteIncluded)
    };
    if (existingIdx >= 0) {
      state.selectedItems[existingIdx] = entry;
    } else {
      state.selectedItems.push(entry);
    }
    setError(null, $('err-desk-items'), '');
    switchScreen('calc');
    renderSelectedMaterials();
  }

  function handleSendEpoxyClick() {
    if (!state.lastEpoxyResult) return;
    const epMats = state.materials.filter((m) => m.category === 'إيبوكسي');
    const liters = state.lastEpoxyResult.totalLiters;
    const wasteIncluded = state.lastEpoxyResult.wastePercent > 0;

    if (epMats.length === 0) {
      state.pendingEpoxySend = { totalLiters: liters, wastePercent: state.lastEpoxyResult.wastePercent };
      showToast('أضف خامة إيبوكسي بسعرها أولاً وسيتم إرسال الكمية تلقائياً.');
      switchScreen('materials');
      openMaterialModal(null, 'إيبوكسي');
      return;
    }

    if (epMats.length === 1) {
      applyEpoxyToCalculator(epMats[0], liters, wasteIncluded);
      showToast(`تم إرسال ${C.formatQty(liters, 3)} لتر إلى «${epMats[0].name}» في حساب المكتب.`);
      return;
    }

    $('epoxy-target-desc').textContent = `اختر الخامة التي تريد وضع كمية ${C.formatQty(liters, 3)} لتر فيها:`;
    $('epoxy-target-list').innerHTML = epMats.map((m) => `
      <button type="button" class="picker-row" data-ep-target="${escapeHtml(m.id)}">
        <div>
          <strong>${escapeHtml(m.name)}</strong>
          <small>لكل ${escapeHtml(m.unit)}</small>
        </div>
        <span class="picker-price">${C.formatMoney(m.price)} ج.م</span>
      </button>
    `).join('');
    openModal('modal-epoxy-target');
  }

  // ============================
  // SAVED MODELS SCREEN
  // ============================
  function renderModels() {
    const listEl = $('models-list');
    const q = state.modelSearch.trim().toLowerCase();
    const filtered = state.models.filter((mod) => {
      if (!q) return true;
      const sizeStr = `${mod.lengthCm}x${mod.widthCm} ${mod.lengthCm}×${mod.widthCm}`;
      return mod.name.toLowerCase().includes(q) || sizeStr.includes(q);
    });

    if (state.models.length === 0) {
      listEl.innerHTML = `
        <div class="empty-state">
          <span class="empty-icon">📐</span>
          <p>لا توجد موديلات محفوظة بعد.<br>احسب أول مكتب ثم اضغط «حفظ في الموديلات».</p>
          <button type="button" class="btn btn-sm btn-primary" id="btn-empty-new-model">حساب مكتب جديد</button>
        </div>
      `;
      return;
    }

    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="empty-state"><p>لا توجد موديلات مطابقة للبحث.</p></div>`;
      return;
    }

    listEl.innerHTML = filtered.map((mod) => {
      const calc = C.calculateDesk(mod, state.materials);
      const changed = calc.hasPriceChanged ||
        (mod.savedCostSnapshot > 0 && Math.abs(calc.totalCost - mod.savedCostSnapshot) > 0.01);

      const badges = [];
      if (changed) badges.push('<span class="badge badge-warning">تحدّث السعر</span>');
      if (calc.hasDeletedMaterial) badges.push('<span class="badge badge-danger">خامة محذوفة</span>');

      const oldNote = changed && mod.savedPriceSnapshot > 0
        ? `<div class="kv-sub mt-8">سعر البيع وقت الحفظ: ${C.formatMoney(mod.savedPriceSnapshot)} ج.م ← الآن: ${C.formatMoney(calc.sellingPrice)} ج.م</div>`
        : '';

      return `
        <article class="item-card">
          <div class="item-card-head">
            <div>
              <h3 class="item-card-title">${escapeHtml(mod.name)}</h3>
              <div class="item-card-meta">
                <span>${C.formatQty(mod.lengthCm, 2)} × ${C.formatQty(mod.widthCm, 2)} سم</span>
                ${badges.join(' ')}
              </div>
            </div>
          </div>
          <div class="model-nums">
            <div>
              <span>التكلفة</span>
              <strong>${C.formatMoney(calc.totalCost)}</strong>
            </div>
            <div>
              <span>سعر البيع</span>
              <strong class="accent-sell">${C.formatMoney(calc.sellingPrice)}</strong>
            </div>
            <div>
              <span>الربح</span>
              <strong class="accent-profit">${C.formatMoney(calc.profit)}</strong>
            </div>
          </div>
          ${oldNote}
          <div class="item-card-actions cols-4">
            <button type="button" class="btn btn-primary" data-open-mod="${escapeHtml(mod.id)}">فتح</button>
            <button type="button" class="btn btn-outline" data-edit-mod="${escapeHtml(mod.id)}">تعديل</button>
            <button type="button" class="btn btn-outline" data-dup-mod="${escapeHtml(mod.id)}">نسخ</button>
            <button type="button" class="btn btn-danger-soft" data-del-mod="${escapeHtml(mod.id)}">حذف</button>
          </div>
        </article>
      `;
    }).join('');
  }

  // ============================
  // BACKUP (EXPORT / IMPORT JSON)
  // ============================
  function openBackupModal() {
    state.pendingImportData = null;
    $('input-import-json').value = '';
    $('import-preview-box').hidden = true;
    setError(null, $('err-import-json'), '');
    $('backup-stats').innerHTML = `
      <div class="backup-stat">
        <strong>${state.materials.length}</strong>
        <span>خامة محفوظة</span>
      </div>
      <div class="backup-stat">
        <strong>${state.models.length}</strong>
        <span>موديل محفوظ</span>
      </div>
    `;
    openModal('modal-backup');
  }

  async function handleExportJson() {
    try {
      const payload = await DB.exportBackup();
      const json = JSON.stringify(payload, null, 2);
      const blob = new Blob([json], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const dateStr = new Date().toISOString().slice(0, 10);
      const a = document.createElement('a');
      a.href = url;
      a.download = `worshati-backup-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast('تم تصدير النسخة الاحتياطية بنجاح.');
    } catch (err) {
      showToast('تعذر تصدير النسخة الاحتياطية.');
    }
  }

  function handleImportFileChange(e) {
    const file = e.target.files && e.target.files[0];
    state.pendingImportData = null;
    $('import-preview-box').hidden = true;
    setError(null, $('err-import-json'), '');
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || ''));
        const check = DB.validateBackupPayload(parsed);
        if (!check.ok) {
          setError(null, $('err-import-json'), check.error);
          return;
        }
        state.pendingImportData = check.data;
        $('import-preview-text').textContent =
          `تم قراءة الملف بنجاح: ${check.data.materials.length} خامة و ${check.data.models.length} موديل. اختر طريقة الاستيراد:`;
        $('import-preview-box').hidden = false;
      } catch (_) {
        setError(null, $('err-import-json'), 'الملف غير صالح أو ليس بصيغة JSON صحيحة.');
      }
    };
    reader.onerror = () => {
      setError(null, $('err-import-json'), 'تعذر قراءة الملف.');
    };
    reader.readAsText(file, 'utf-8');
  }

  async function executeImport(mode) {
    if (!state.pendingImportData) return;
    try {
      const res = await DB.importBackup(state.pendingImportData, mode);
      await refreshData();
      renderMaterials();
      renderModels();
      renderSelectedMaterials();
      closeModal('modal-backup');
      showToast(`تم استيراد ${res.materialsCount} خامة و ${res.modelsCount} موديل.`);
    } catch (err) {
      setError(null, $('err-import-json'), 'حدث خطأ أثناء حفظ البيانات المستوردة.');
    }
  }

  // ============================
  // EVENT WIRING
  // ============================
  function bindEvents() {
    // Bottom nav
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => switchScreen(btn.dataset.screen));
    });

    // Header buttons
    $('btn-theme').addEventListener('click', () => {
      applyTheme(state.theme === 'dark' ? 'light' : 'dark');
    });
    $('btn-backup').addEventListener('click', openBackupModal);

    // Modal close buttons & backdrop click
    document.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
    });
    document.querySelectorAll('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) closeModal(backdrop.id);
      });
    });

    // Confirm modal yes
    $('btn-confirm-yes').addEventListener('click', async () => {
      const cb = state.confirmCallback;
      state.confirmCallback = null;
      closeModal('modal-confirm');
      if (cb) await cb();
    });

    // Materials screen
    $('btn-add-material').addEventListener('click', () => openMaterialModal());
    $('material-form').addEventListener('submit', handleMaterialSubmit);
    $('materials-list').addEventListener('click', (e) => {
      const quickBtn = e.target.closest('[data-quick-cat]');
      if (quickBtn) {
        openMaterialModal(null, quickBtn.dataset.quickCat);
        return;
      }
      const editBtn = e.target.closest('[data-edit-mat]');
      if (editBtn) {
        const mat = getMaterialById(editBtn.dataset.editMat);
        if (mat) openMaterialModal(mat);
        return;
      }
      const delBtn = e.target.closest('[data-del-mat]');
      if (delBtn) {
        const mat = getMaterialById(delBtn.dataset.delMat);
        if (!mat) return;
        const usedCount = getModelsUsingMaterial(mat.id).length;
        const msg = usedCount > 0
          ? `الخامة «${mat.name}» مستخدمة في ${usedCount} موديل محفوظ. عند حذفها سيُستخدم آخر سعر محفوظ لها داخل تلك الموديلات. هل تريد الحذف؟`
          : `هل تريد حذف الخامة «${mat.name}» نهائياً؟`;
        askConfirm('حذف الخامة', msg, async () => {
          await DB.deleteMaterial(mat.id);
          await refreshData();
          renderMaterials();
          renderSelectedMaterials();
          showToast('تم حذف الخامة.');
        }, 'نعم، احذف');
      }
    });

    // Clear material form errors on input
    ['mat-name', 'mat-unit', 'mat-price'].forEach((id) => {
      $(id).addEventListener('input', () => setError($(id), $(`err-${id}`), ''));
    });

    // Desk calculator
    document.querySelectorAll('#desk-form [data-preset]').forEach((btn) => {
      btn.addEventListener('click', () => setPresetSize(btn.dataset.preset));
    });
    ['desk-length', 'desk-width'].forEach((id) => {
      $(id).addEventListener('input', () => {
        setError($(id), $(`err-${id}`), '');
        const l = C.normalizeNumberString($('desk-length').value);
        const w = C.normalizeNumberString($('desk-width').value);
        let p = 'custom';
        if (l === '100' && w === '55') p = '100x55';
        else if (l === '120' && w === '60') p = '120x60';
        state.sizePreset = p;
        document.querySelectorAll('#desk-form [data-preset]').forEach((b) => {
          b.classList.toggle('active', b.dataset.preset === p);
        });
      });
    });
    ['desk-hours', 'desk-rate', 'desk-other', 'desk-waste', 'desk-profit'].forEach((id) => {
      $(id).addEventListener('input', () => setError($(id), $(`err-${id}`), ''));
    });

    $('btn-pick-material').addEventListener('click', openMaterialPicker);
    $('picker-search').addEventListener('input', (e) => renderPickerList(e.target.value));
    $('picker-list').addEventListener('click', (e) => {
      const row = e.target.closest('[data-pick-id]');
      if (!row) return;
      const mat = getMaterialById(row.dataset.pickId);
      if (mat) addMaterialToCalc(mat);
    });

    $('selected-materials-list').addEventListener('click', (e) => {
      if (e.target.closest('#btn-jump-materials')) {
        switchScreen('materials');
        openMaterialModal();
        return;
      }
      const rem = e.target.closest('[data-remove-item]');
      if (rem) {
        const idx = Number(rem.dataset.removeItem);
        state.selectedItems.splice(idx, 1);
        renderSelectedMaterials();
      }
    });

    $('selected-materials-list').addEventListener('input', (e) => {
      const inp = e.target.closest('[data-qty-idx]');
      if (!inp) return;
      const idx = Number(inp.dataset.qtyIdx);
      state.selectedItems[idx].qty = inp.value;
      const res = C.validateNumber(inp.value, 'الكمية', { required: true, allowZero: false });
      setError(inp, $(`err-item-qty-${idx}`), inp.value.trim() === '' ? '' : res.error);
      const liveMat = getMaterialById(state.selectedItems[idx].materialId);
      const unitPrice = liveMat ? liveMat.price : state.selectedItems[idx].priceSnapshot;
      const subEl = $(`sub-item-${idx}`);
      if (subEl) {
        subEl.textContent = `${C.formatMoney(res.valid ? C.round2(res.value * unitPrice) : 0)} ج.م`;
      }
    });

    $('selected-materials-list').addEventListener('change', (e) => {
      const chk = e.target.closest('[data-exclude-waste]');
      if (!chk) return;
      const idx = Number(chk.dataset.excludeWaste);
      state.selectedItems[idx].excludeWaste = chk.checked;
      renderSelectedMaterials();
    });

    $('btn-reset-calc').addEventListener('click', () => {
      askConfirm('تفريغ الحساب', 'هل تريد مسح جميع البيانات الحالية في شاشة الحساب؟', () => {
        resetDeskForm(true);
        showToast('تم تفريغ الحقول.');
      }, 'نعم، فرّغ');
    });

    $('desk-form').addEventListener('submit', handleDeskSubmit);

    // Epoxy calculator
    $('btn-add-cavity').addEventListener('click', () => {
      state.epoxyCavities.push({ id: cavityCounter++, length: '', width: '', depth: '' });
      renderEpoxyCavities();
    });

    $('epoxy-cavities-list').addEventListener('input', (e) => {
      const inp = e.target.closest('[data-ep-id]');
      if (!inp) return;
      const id = Number(inp.dataset.epId);
      const field = inp.dataset.epField;
      const cav = state.epoxyCavities.find((c) => c.id === id);
      if (cav) cav[field] = inp.value;
      const errId = field === 'length' ? `err-ep-len-${id}` : field === 'width' ? `err-ep-wid-${id}` : `err-ep-dep-${id}`;
      setError(inp, $(errId), '');
    });

    $('epoxy-cavities-list').addEventListener('click', (e) => {
      const rem = e.target.closest('[data-remove-cavity]');
      if (!rem) return;
      const id = Number(rem.dataset.removeCavity);
      state.epoxyCavities = state.epoxyCavities.filter((c) => c.id !== id);
      renderEpoxyCavities();
    });

    $('epoxy-waste').addEventListener('input', () => {
      setError($('epoxy-waste'), $('err-epoxy-waste'), '');
    });

    $('epoxy-form').addEventListener('submit', handleEpoxySubmit);
    $('btn-send-epoxy').addEventListener('click', handleSendEpoxyClick);
    $('epoxy-target-list').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-ep-target]');
      if (!btn || !state.lastEpoxyResult) return;
      const mat = getMaterialById(btn.dataset.epTarget);
      if (!mat) return;
      closeModal('modal-epoxy-target');
      applyEpoxyToCalculator(mat, state.lastEpoxyResult.totalLiters, state.lastEpoxyResult.wastePercent > 0);
      showToast(`تم إرسال ${C.formatQty(state.lastEpoxyResult.totalLiters, 3)} لتر إلى «${mat.name}».`);
    });

    // Result screen
    $('btn-back-to-calc').addEventListener('click', () => switchScreen('calc'));
    $('btn-edit-from-result').addEventListener('click', () => switchScreen('calc'));
    $('btn-copy-quote').addEventListener('click', copyClientQuote);
    $('btn-save-model').addEventListener('click', () => saveCurrentResult(false));
    $('btn-save-model-copy').addEventListener('click', () => saveCurrentResult(true));

    // Models screen
    $('btn-new-model-shortcut').addEventListener('click', () => {
      resetDeskForm(true);
      switchScreen('calc');
    });
    $('models-search').addEventListener('input', (e) => {
      state.modelSearch = e.target.value;
      renderModels();
    });
    $('models-list').addEventListener('click', async (e) => {
      if (e.target.closest('#btn-empty-new-model')) {
        resetDeskForm(true);
        switchScreen('calc');
        return;
      }
      const openBtn = e.target.closest('[data-open-mod]');
      if (openBtn) {
        const mod = state.models.find((m) => m.id === openBtn.dataset.openMod);
        if (!mod) return;
        const calc = C.calculateDesk(mod, state.materials);
        showResultScreen(mod, calc, true);
        return;
      }
      const editBtn = e.target.closest('[data-edit-mod]');
      if (editBtn) {
        const mod = state.models.find((m) => m.id === editBtn.dataset.editMod);
        if (mod) loadModelIntoCalculator(mod, false);
        return;
      }
      const dupBtn = e.target.closest('[data-dup-mod]');
      if (dupBtn) {
        const mod = state.models.find((m) => m.id === dupBtn.dataset.dupMod);
        if (!mod) return;
        const calc = C.calculateDesk(mod, state.materials);
        await DB.saveModel({
          ...mod,
          id: undefined,
          createdAt: undefined,
          name: `نسخة من ${mod.name}`,
          savedCostSnapshot: calc.totalCost,
          savedPriceSnapshot: calc.sellingPrice
        });
        await refreshData();
        renderModels();
        showToast('تم نسخ الموديل بنجاح.');
        return;
      }
      const delBtn = e.target.closest('[data-del-mod]');
      if (delBtn) {
        const mod = state.models.find((m) => m.id === delBtn.dataset.delMod);
        if (!mod) return;
        askConfirm('حذف الموديل', `هل تريد حذف الموديل «${mod.name}» نهائياً؟`, async () => {
          await DB.deleteModel(mod.id);
          await refreshData();
          renderModels();
          showToast('تم حذف الموديل.');
        }, 'نعم، احذف');
      }
    });

    // Backup modal
    $('btn-export-json').addEventListener('click', handleExportJson);
    $('input-import-json').addEventListener('change', handleImportFileChange);
    $('btn-import-merge').addEventListener('click', () => executeImport('merge'));
    $('btn-import-replace').addEventListener('click', () => {
      askConfirm(
        'استبدال كل البيانات',
        'سيتم مسح جميع الخامات والموديلات الحالية واستبدالها بالملف المستورد. هل أنت متأكد؟',
        () => executeImport('replace'),
        'نعم، استبدل الكل'
      );
    });

    // Offline indicator
    const updateOnlineStatus = () => {
      $('offline-bar').hidden = navigator.onLine !== false;
    };
    window.addEventListener('online', updateOnlineStatus);
    window.addEventListener('offline', updateOnlineStatus);
    updateOnlineStatus();
  }

  function registerServiceWorker() {
    if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  async function init() {
    try {
      await DB.openDB();
      const savedTheme = await DB.getSetting('theme', null);
      if (savedTheme) {
        await applyTheme(savedTheme, false);
      } else if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
        await applyTheme('dark', false);
      }
      await refreshData();
    } catch (err) {
      showToast('تعذر فتح قاعدة البيانات المحلية في هذا المتصفح.', 4000);
    }

    initMaterialCategoryControls();
    renderEpoxyCavities();
    renderSelectedMaterials();
    renderMaterials();
    renderModels();
    bindEvents();
    registerServiceWorker();
  }

  document.addEventListener('DOMContentLoaded', init);
})();
