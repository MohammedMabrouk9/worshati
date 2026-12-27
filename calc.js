/**
 * calc.js — Pure calculation & validation logic for "ورشتي"
 */
(function (global) {
  'use strict';

  const CATEGORIES = ['خشب', 'إيبوكسي', 'أرجل', 'مسامير', 'دهان', 'تغليف'];

  const SUGGESTED_UNITS = {
    'خشب': 'متر مكعب',
    'إيبوكسي': 'لتر',
    'أرجل': 'طقم',
    'مسامير': 'علبة',
    'دهان': 'لتر',
    'تغليف': 'مجموعة'
  };

  function round2(n) {
    return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  }

  function round3(n) {
    return Math.round((Number(n) + Number.EPSILON) * 1000) / 1000;
  }

  /**
   * Parses Arabic/Persian digits and comma decimal separator cleanly.
   */
  function normalizeNumberString(raw) {
    if (raw === null || raw === undefined) return '';
    return String(raw)
      .trim()
      .replace(/[٠-٩]/g, (d) => '٠١٢٣٤٥٦٧٨٩'.indexOf(d))
      .replace(/[۰-۹]/g, (d) => '۰۱۲۳۴۵۶۷۸۹'.indexOf(d))
      .replace(/[،,]/g, '.');
  }

  /**
   * Validates a numeric field value.
   * Returns { valid, value, error }.
   */
  function validateNumber(raw, label, { required = true, allowZero = false, max = null } = {}) {
    const str = normalizeNumberString(raw);
    if (str === '') {
      if (!required) return { valid: true, value: 0, error: '' };
      return { valid: false, value: null, error: `يرجى إدخال ${label}.` };
    }
    if (!/^-?\d+(\.\d+)?$/.test(str)) {
      return { valid: false, value: null, error: `قيمة ${label} يجب أن تكون رقماً صحيحاً.` };
    }
    const num = Number(str);
    if (!Number.isFinite(num)) {
      return { valid: false, value: null, error: `قيمة ${label} غير صالحة.` };
    }
    if (num < 0) {
      return { valid: false, value: null, error: `لا يُسمح بقيمة سالبة في ${label}.` };
    }
    if (!allowZero && num === 0) {
      return { valid: false, value: null, error: `يجب أن تكون قيمة ${label} أكبر من صفر.` };
    }
    if (max !== null && num > max) {
      return { valid: false, value: null, error: `قيمة ${label} كبيرة جداً (الحد الأقصى ${max}).` };
    }
    return { valid: true, value: num, error: '' };
  }

  function formatMoney(val) {
    const num = Number(val) || 0;
    return num.toLocaleString('en-US', {
      minimumFractionDigits: num % 1 === 0 ? 0 : 2,
      maximumFractionDigits: 2
    });
  }

  function formatQty(val, decimals = 3) {
    const num = Number(val) || 0;
    return num.toLocaleString('en-US', {
      minimumFractionDigits: 0,
      maximumFractionDigits: decimals
    });
  }

  /**
   * Epoxy calculation for one or multiple cavities.
   * Formula: liters = (L * W * D) / 1000, then total = base * (1 + wastePercent / 100)
   */
  function calculateEpoxy(cavities, wastePercent) {
    const items = cavities.map((c) => {
      const lengthCm = Number(c.lengthCm) || 0;
      const widthCm = Number(c.widthCm) || 0;
      const depthCm = Number(c.depthCm) || 0;
      const baseLiters = (lengthCm * widthCm * depthCm) / 1000;
      return {
        lengthCm,
        widthCm,
        depthCm,
        baseLiters: round3(baseLiters)
      };
    });
    const baseTotal = items.reduce((acc, it) => acc + it.baseLiters, 0);
    const wp = Number(wastePercent) || 0;
    const wasteLiters = baseTotal * (wp / 100);
    const totalLiters = baseTotal + wasteLiters;

    return {
      items,
      baseLiters: round3(baseTotal),
      wastePercent: wp,
      wasteLiters: round3(wasteLiters),
      totalLiters: round3(totalLiters)
    };
  }

  /**
   * Calculates full desk cost, selling price and profit.
   * Uses current materialsMap when available so saved models reflect live prices!
   */
  function calculateDesk(input, materialsList = []) {
    const matMap = new Map();
    for (const m of materialsList) {
      matMap.set(m.id, m);
    }

    let materialsSubtotal = 0;
    let wasteBaseSubtotal = 0;
    let hasPriceChanged = false;
    let hasDeletedMaterial = false;

    const lineItems = (input.items || []).map((it) => {
      const liveMat = matMap.get(it.materialId);
      const isDeleted = !liveMat;
      if (isDeleted) hasDeletedMaterial = true;

      const unitPrice = liveMat ? Number(liveMat.price) : Number(it.priceSnapshot || 0);
      const oldPrice = Number(it.priceSnapshot !== undefined ? it.priceSnapshot : unitPrice);
      const priceChanged = liveMat && Math.abs(unitPrice - oldPrice) > 0.0001;
      if (priceChanged) hasPriceChanged = true;

      const qty = Number(it.qty) || 0;
      const subtotal = round2(qty * unitPrice);
      materialsSubtotal += subtotal;
      if (!it.excludeWaste) {
        wasteBaseSubtotal += subtotal;
      }

      return {
        materialId: it.materialId,
        name: liveMat ? liveMat.name : (it.nameSnapshot || 'خامة محذوفة'),
        category: liveMat ? liveMat.category : (it.categorySnapshot || ''),
        unit: liveMat ? liveMat.unit : (it.unitSnapshot || ''),
        qty,
        unitPrice,
        oldUnitPrice: oldPrice,
        priceChanged,
        isDeleted,
        excludeWaste: Boolean(it.excludeWaste),
        subtotal
      };
    });

    materialsSubtotal = round2(materialsSubtotal);
    wasteBaseSubtotal = round2(wasteBaseSubtotal);

    const wastePercent = Number(input.wastePercent) || 0;
    const wasteCost = round2(wasteBaseSubtotal * (wastePercent / 100));

    const laborHours = Number(input.laborHours) || 0;
    const hourlyRate = Number(input.hourlyRate) || 0;
    const laborCost = round2(laborHours * hourlyRate);

    const otherExpenses = round2(Number(input.otherExpenses) || 0);

    const totalCost = round2(materialsSubtotal + wasteCost + laborCost + otherExpenses);
    const profitPercent = Number(input.profitPercent) || 0;
    const profit = round2(totalCost * (profitPercent / 100));
    const sellingPrice = round2(totalCost + profit);

    return {
      lineItems,
      materialsSubtotal,
      wasteBaseSubtotal,
      wastePercent,
      wasteCost,
      laborHours,
      hourlyRate,
      laborCost,
      otherExpenses,
      totalCost,
      profitPercent,
      profit,
      sellingPrice,
      hasPriceChanged,
      hasDeletedMaterial
    };
  }

  /**
   * Generates client-facing quote WITHOUT cost, profit, waste, labor, or unit prices.
   */
  function buildClientQuote({ name, lengthCm, widthCm, sellingPrice, clientNotes }) {
    const title = String(name || '').trim() || 'مكتب خشب طبيعي وإيبوكسي';
    const lines = [
      'عرض سعر — ورشتي',
      '————————————',
      `الموديل: ${title}`,
      `المقاس: ${formatQty(lengthCm, 2)} × ${formatQty(widthCm, 2)} سم`
    ];
    const cleanNotes = String(clientNotes || '').trim();
    if (cleanNotes) {
      lines.push(`التفاصيل: ${cleanNotes}`);
    }
    lines.push('————————————');
    lines.push(`السعر النهائي: ${formatMoney(sellingPrice)} جنيه مصري`);
    return lines.join('\n');
  }

  global.WorshatiCalc = {
    CATEGORIES,
    SUGGESTED_UNITS,
    round2,
    round3,
    normalizeNumberString,
    validateNumber,
    formatMoney,
    formatQty,
    calculateEpoxy,
    calculateDesk,
    buildClientQuote
  };
})(window);
