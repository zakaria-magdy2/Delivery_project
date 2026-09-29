/* eslint-disable react-refresh/only-export-components */
import React, { useState, useEffect, useRef } from 'react';
import type { ColumnMapping } from '../../types';
import { DEFAULT_COLUMN_MAPPING } from '../../types';

interface ColumnMapperProps {
  excelHeaders: string[];
  mapping: ColumnMapping;
  onMappingChange: (mapping: ColumnMapping) => void;
  companyId: string;
  sampleRows?: Record<string, unknown>[];
}

const SYSTEM_FIELDS: { key: keyof ColumnMapping; label: string; required: boolean }[] = [
  { key: 'waybill', label: 'رقم البوليصة', required: true },
  { key: 'customerName', label: 'اسم العميل', required: true },
  { key: 'phone', label: 'الهاتف / الموبايل', required: true },
  { key: 'address', label: 'العنوان', required: true },
  { key: 'zone', label: 'المنطقة', required: false },
  { key: 'codAmount', label: 'المبلغ (COD)', required: true },
  { key: 'shippingFee', label: 'مصاريف الشحن', required: false },
  { key: 'senderName', label: 'المرسل / التاجر', required: false },
  { key: 'packageType', label: 'نوع الشحنة', required: false },
  { key: 'pieceCount', label: 'عدد القطع', required: false },
  { key: 'description', label: 'الوصف', required: false },
  { key: 'notes', label: 'ملاحظات', required: false },
  { key: 'merchantCode', label: 'كود التاجر', required: false },
];

export function autoDetectMapping(headers: string[], sampleRows?: Record<string, unknown>[]): ColumnMapping {
  const mapping = { ...DEFAULT_COLUMN_MAPPING };

  const isNumeric = (h: string): boolean => {
    if (!sampleRows || sampleRows.length === 0) return false;
    const vals = sampleRows
      .slice(0, 5)
      .map(r => r[h])
      .filter(v => v != null && v !== '');
    if (vals.length === 0) return false;
    return vals.every(v => !isNaN(Number(v)));
  };

  const isPhone = (h: string): boolean => {
    if (!sampleRows || sampleRows.length === 0) return false;
    const vals = sampleRows
      .slice(0, 5)
      .map(r => String(r[h] || ''))
      .filter(v => v.length > 0);
    if (vals.length === 0) return false;
    return vals.every(v => /^0?\d{10,11}$/.test(v.replace(/[\s\-+]/g, '')));
  };

  const findBest = (patterns: RegExp[], context?: string[], dataType?: 'numeric' | 'phone'): string => {
    const matches: { header: string; score: number }[] = [];
    for (const h of headers) {
      let score = 0;
      for (const p of patterns) {
        if (p.test(h)) {
          score = Math.max(score, 3);
          break;
        }
      }
      if (context) {
        for (const c of context) {
          if (h.toLowerCase().includes(c.toLowerCase())) score = Math.max(score, 1);
        }
      }
      if (dataType === 'numeric' && isNumeric(h)) score = Math.max(score, 2);
      if (dataType === 'phone' && isPhone(h)) score = Math.max(score, 2);
      if (score > 0) matches.push({ header: h, score });
    }
    matches.sort((a, b) => b.score - a.score);
    return matches[0]?.header || '';
  };

  mapping.waybill = findBest(
    [
      /بوليس[ةى]/i,
      /waybill/i,
      /awb/i,
      /رقم.?الشحنة/i,
      /رقم.?البوليصة/i,
      /كود.?البوليصة/i,
      /رقم.?الطلب/i,
      /رقم.?الاوردر/i,
      /رقم.?الأوردر/i,
      /باركود/i,
      /الباركود/i,
      /شحنة/i,
      /Invoice/i,
      /-order/i,
      /order.?id/i,
      /order.?no/i,
      /order.?number/i,
      /bill/i,
      /TRACK/i,
      /facture/i,
      /lcolis/i,
      /livraison/i,
      /num/i,
      /barcode/i,
      /tracking/i,
      /^كود$/i,
      /^code$/i,
      /^id$/i,
      /^رقم$/i,
    ],
    [
      'waybill',
      'awb',
      'bol',
      'facture',
      'lcolis',
      'livraison',
      'tracking',
      'ref',
      'code',
      'barcode',
      'order',
      'num',
    ]
  );

  mapping.customerName = findBest(
    [
      /اسم.?العميل/i,
      /العميل/i,
      /اسم.?المستلم/i,
      /المستلم/i,
      /customer.?name/i,
      /customer/i,
      /client.?name/i,
      /client/i,
      /receiver.?name/i,
      /receiver/i,
      /consignee/i,
      /destinataire/i,
      /^الاسم$/i,
      /^اسم$/i,
      /^name$/i,
    ],
    ['client', 'dest', 'consignee', 'receiver', 'customer', 'name', 'recipient']
  );

  mapping.phone = findBest(
    [
      /هاتف.?العميل/i,
      /موبايل.?العميل/i,
      /تليفون.?العميل/i,
      /رقم.?الهاتف/i,
      /رقم.?الموبايل/i,
      /رقم.?التليفون/i,
      /هاتف/i,
      /الهاتف/i,
      /موبايل/i,
      /الموبايل/i,
      /تليفون/i,
      /التليفون/i,
      /جوال/i,
      /الجوال/i,
      /متحرك/i,
      /phone.?number/i,
      /phone/i,
      /tel/i,
      /mobile/i,
      /t[ée]l[ée]phone/i,
      /tel\./i,
      /-contact/i,
      /contact/i,
    ],
    ['phone', 'tel', 'mobile', 'gsm', 'fax', 'contact'],
    'phone'
  );

  mapping.address = findBest(
    [
      /عنوان.?العميل/i,
      /عنوان.?المستلم/i,
      /العنوان.?بالتفصيل/i,
      /العنوان/i,
      /عنوان/i,
      /الشارع/i,
      /شارع/i,
      /المنطقة/i,
      /المدينة/i,
      /المحافظة/i,
      /address/i,
      /adresse/i,
      /direction/i,
      /location/i,
      /ville/i,
      /city/i,
      /district/i,
      /street/i,
    ],
    ['address', 'addr', 'adresse', 'location', 'ville', 'city', 'street']
  );

  mapping.zone = findBest(
    [
      /منطقة/i,
      /المنطقة/i,
      /zone/i,
      /محافظة/i,
      /المحافظة/i,
      /مدينة/i,
      /المدينة/i,
      /region/i,
      /governorate/i,
      /wilaya/i,
      /state/i,
      /area/i,
    ],
    ['zone', 'region', 'gov', 'wilaya', 'area', 'city']
  );

  mapping.codAmount = findBest(
    [
      /مبلغ.?التحصيل/i,
      /المطلوب.?تحصيله/i,
      /مبلغ.?الشحنة/i,
      /قيمة.?الشحنة/i,
      /سعر.?الشحنة/i,
      /اجمالي.?المبلغ/i,
      /إجمالي.?المبلغ/i,
      /المبلغ/i,
      /مبلغ/i,
      /التحصيل/i,
      /تحصيل/i,
      /السعر/i,
      /سعر/i,
      /القيمة/i,
      /قيمة/i,
      /الاجمالي/i,
      /الإجمالي/i,
      /المجموع/i,
      /cod.?amount/i,
      /cod/i,
      /price/i,
      /cost/i,
      /total.?amount/i,
      /total/i,
      /montant/i,
      /amount/i,
      /prix/i,
      /valeur/i,
      /due.?amount/i,
      /due/i,
      /collect/i,
      /يجب.?تحصيله/i,
    ],
    ['cod', 'amount', 'montant', 'price', 'total', 'value', 'due', 'collect', 'prix'],
    'numeric'
  );

  mapping.shippingFee = findBest(
    [
      /مصاريف.?الشحن/i,
      /رسوم.?الشحن/i,
      /عمولة.?الشحن/i,
      /تكلفة.?الشحن/i,
      /سعر.?الشحن/i,
      /مبلغ.?الشحن/i,
      /شحن/i,
      /الشحن/i,
      /مصاريف/i,
      /المصاريف/i,
      /shipping.?fee/i,
      /shipping/i,
      /delivery.?fee/i,
      /delivery/i,
      /frais/i,
      /tarif/i,
      /fee/i,
      /fees/i,
      /cost/i,
    ],
    ['shipping', 'frais', 'tarif', 'delivery', 'fee', 'cost']
  );

  mapping.senderName = findBest(
    [
      /اسم.?الراسل/i,
      /اسم.?التاجر/i,
      /اسم.?المرسل/i,
      /اسم.?المتجر/i,
      /اسم.?الشركة/i,
      /الشركة/i,
      /راسل/i,
      /الراسل/i,
      /تاجر/i,
      /التاجر/i,
      /sender/i,
      /merchant/i,
      /المرسل/i,
      /مرسل/i,
      /المتجر/i,
      /البائع/i,
      /expediteur/i,
      /vendor/i,
      /shop/i,
      /store/i,
      /brand/i,
      /seller/i,
      /company/i,
    ],
    ['sender', 'merchant', 'vendor', 'shop', 'store', 'seller', 'brand', 'expediteur', 'company']
  );

  mapping.packageType = findBest(
    [
      /نوع.?الشحنة/i,
      /نوع.?الطرد/i,
      /نوع.?المنتج/i,
      /الصنف/i,
      /نوع.?الخدمة/i,
      /المحتوى/i,
      /محتوى/i,
      /type/i,
      /category/i,
      /service.?type/i,
      /item.?type/i,
      /package.?type/i,
    ],
    ['type', 'cat', 'service', 'mode', 'genre', 'item']
  );

  mapping.pieceCount = findBest(
    [
      /عدد.?القطع/i,
      /عدد.?الطرود/i,
      /العدد/i,
      /عدد/i,
      /الكمية/i,
      /كمية/i,
      /pieces/i,
      /piece.?count/i,
      /quantity/i,
      /qty/i,
      /quantité/i,
      /nbre/i,
      /count/i,
    ],
    ['piece', 'qty', 'quantity', 'nb', 'count'],
    'numeric'
  );

  mapping.description = findBest(
    [
      /وصف.?الشحنة/i,
      /وصف.?المنتج/i,
      /الوصف/i,
      /وصف/i,
      /المحتويات/i,
      /المحتوى/i,
      /محتويات/i,
      /description/i,
      /content/i,
      /détail/i,
      /libellé/i,
      /contenu/i,
    ],
    ['desc', 'content', 'detail', 'libelle', 'contenu']
  );

  mapping.notes = findBest(
    [
      /ملاحظات.?الشحن/i,
      /ملاحظات.?التسليم/i,
      /ملاحظات/i,
      /الملاحظات/i,
      /تعليقات/i,
      /notes/i,
      /note/i,
      /comment/i,
      /comments/i,
      /remark/i,
      /remarks/i,
      /Observation/i,
      /remarque/i,
      /instructions/i,
    ],
    ['note', 'comment', 'remark', 'obs', 'instruction']
  );

  mapping.merchantCode = findBest(
    [
      /كود.?التاجر/i,
      /كود.?الفرع/i,
      /رقم.?التاجر/i,
      /كود.?العميل/i,
      /merchant.?code/i,
      /reference.?client/i,
      /numero.?client/i,
      /vendor.?id/i,
      /client.?code/i,
    ],
    ['code', 'ref', 'vendor', 'client', 'reference']
  );

  return mapping;
}

const STORAGE_KEY = 'column_mappings';

function loadAllMappings(): Record<string, ColumnMapping> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
  } catch {
    return {};
  }
}

function saveMappingForCompany(companyId: string, mapping: ColumnMapping) {
  const all = loadAllMappings();
  all[companyId] = mapping;
  localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
}

export const ColumnMapper: React.FC<ColumnMapperProps> = ({
  excelHeaders,
  mapping,
  onMappingChange,
  companyId,
  sampleRows,
}) => {
  const [expanded, setExpanded] = useState(false);
  const prevCompanyRef = useRef(companyId);
  const prevHeadersRef = useRef<string>('');
  const headersKey = excelHeaders.join('|');

  useEffect(() => {
    const companyChanged = prevCompanyRef.current !== companyId;
    const headersChanged = prevHeadersRef.current !== headersKey;
    prevCompanyRef.current = companyId;
    prevHeadersRef.current = headersKey;

    if (!companyChanged && !headersChanged) return;

    const all = loadAllMappings();
    if (all[companyId]) {
      onMappingChange(all[companyId]);
    } else if (excelHeaders.length > 0) {
      const detected = autoDetectMapping(excelHeaders, sampleRows);
      onMappingChange(detected);
      const missingRequired = SYSTEM_FIELDS.filter(f => f.required && !detected[f.key]);
      if (missingRequired.length > 0) {
        setExpanded(true);
      }
    }
  }, [companyId, headersKey, excelHeaders, onMappingChange, sampleRows]);

  const detected = Object.values(mapping).filter(Boolean).length;
  const total = SYSTEM_FIELDS.length;

  return (
    <div className="border border-zinc-200 rounded-lg bg-[#fbfbfa]">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="w-full flex items-center justify-between p-3 text-xs font-bold text-zinc-700 hover:bg-zinc-100 transition"
      >
        <span>
          تعيين أعمدة الإكسيل ({detected}/{total} حقل مُعيّن)
        </span>
        <span className="text-zinc-400">{expanded ? '▲' : '▼'}</span>
      </button>

      {expanded && (
        <div className="p-4 border-t border-zinc-200 space-y-3">
          <div className="flex gap-2 mb-3">
            <button
              type="button"
              onClick={() => onMappingChange(autoDetectMapping(excelHeaders, sampleRows))}
              className="px-3 py-1.5 bg-blue-100 text-blue-700 rounded text-[11px] font-bold hover:bg-blue-200 transition"
            >
              كشف تلقائي
            </button>
            <button
              type="button"
              onClick={() => {
                saveMappingForCompany(companyId, mapping);
              }}
              className="px-3 py-1.5 bg-emerald-100 text-emerald-700 rounded text-[11px] font-bold hover:bg-emerald-200 transition"
            >
              حفظ التعيين لهذه الشركة
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {SYSTEM_FIELDS.map(f => (
              <div key={f.key} className="flex items-center gap-2">
                <label className="text-[11px] font-bold text-zinc-600 w-32 shrink-0">
                  {f.label} {f.required && <span className="text-rose-500">*</span>}
                </label>
                <select
                  value={mapping[f.key]}
                  onChange={e => onMappingChange({ ...mapping, [f.key]: e.target.value })}
                  className="flex-1 bg-white border border-zinc-300 rounded px-2 py-1.5 text-[11px] font-bold text-zinc-800"
                >
                  <option value="">— لا يُعيّن —</option>
                  {excelHeaders.map(h => {
                    const sample = sampleRows?.[0]?.[h];
                    const sampleStr = sample != null && sample !== '' ? String(sample).slice(0, 20) : '';
                    return (
                      <option key={h} value={h}>
                        {h}
                        {sampleStr ? ` — ${sampleStr}` : ''}
                      </option>
                    );
                  })}
                </select>
              </div>
            ))}
          </div>

          <div className="text-[10px] text-zinc-400 mt-2">
            الأعمدة المطلوبة: البوليصة، اسم العميل، الهاتف، العنوان، المبلغ. باقي الأعمدة اختيارية.
          </div>
        </div>
      )}
    </div>
  );
};
