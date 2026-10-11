/**
 * env.ts — قراءة NODE_ENV من مكان واحد (leaf module بلا أي imports حتى لا
 * تحدث دوائر استيراد مع logger/database).
 *
 * القاعدة: القيمة الفارغة أو الغائبة تعني production (fail-closed).
 * - isProduction: true فقط عندما تكون القيمة صراحة 'production'.
 * - allowDevSecrets: true فقط لـ 'development' أو 'test' (الأسرار التطويرية).
 */
const rawEnv = process.env.NODE_ENV;

export const nodeEnv: string = rawEnv && rawEnv.length > 0 ? rawEnv : 'production';

export const isProduction: boolean = nodeEnv === 'production';

export const allowDevSecrets: boolean = nodeEnv === 'development' || nodeEnv === 'test';

export const isDevelopment: boolean = nodeEnv === 'development';
