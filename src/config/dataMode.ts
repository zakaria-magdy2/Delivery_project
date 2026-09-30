// Data mode: 'local' = localStorage (Electron), 'server' = REST API
// ملاحظة: يجب الوصول لـ import.meta.env بشكل مباشر حتى يستبدلها Vite بقيم .env
export const DATA_MODE: 'local' | 'server' =
  import.meta.env?.VITE_DATA_MODE === 'server' ? 'server' : 'local';

// Server API base URL (used when DATA_MODE === 'server')
export const API_BASE_URL: string = import.meta.env?.VITE_API_BASE_URL || 'http://localhost:3001/api';
