// Data mode: 'local' = localStorage (Electron), 'server' = REST API
interface ViteEnv {
  VITE_DATA_MODE?: string;
  VITE_API_BASE_URL?: string;
}

function getViteEnv(): ViteEnv {
  if (typeof import.meta === 'undefined') return {};
  const meta = import.meta as unknown as { env?: ViteEnv };
  return meta.env ?? {};
}

const viteEnv = getViteEnv();

export const DATA_MODE: 'local' | 'server' = viteEnv.VITE_DATA_MODE === 'server' ? 'server' : 'local';

// Server API base URL (used when DATA_MODE === 'server')
export const API_BASE_URL: string = viteEnv.VITE_API_BASE_URL || 'http://localhost:3001/api';
