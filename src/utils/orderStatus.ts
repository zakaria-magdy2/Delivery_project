// مصدر واحد موحد لأسماء وألوان الحالات — أي حالة جديدة تضاف هنا فقط
// كانت هذه الخرائط مكررة في 3 ملفات وتسببت في نقص FOLLOW من واحد منها

export const STATUS_LETTERS: Record<string, string> = {
  BL: 'BL',
  OD: 'OD',
  OK: 'OK',
  CANCELLED: 'CANCELLED',
  CR: 'CR',
  COLLECTED: 'COLLECTED',
  RETURNED_TO_SENDER: 'مرتجع',
  POSTPONED: 'مؤجل',
  FOLLOW: 'FOLLOW',
};

export const STATUS_COLORS: Record<string, string> = {
  BL: 'bg-zinc-100 text-zinc-700',
  OD: 'bg-amber-50 text-amber-800',
  OK: 'bg-emerald-50 text-emerald-800',
  CANCELLED: 'bg-rose-50 text-rose-800',
  CR: 'bg-orange-50 text-orange-800',
  COLLECTED: 'bg-zinc-100 text-zinc-700',
  RETURNED_TO_SENDER: 'bg-rose-50 text-rose-800',
  POSTPONED: 'bg-purple-50 text-purple-800',
  FOLLOW: 'bg-indigo-50 text-indigo-800',
};
