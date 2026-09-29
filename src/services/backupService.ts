// طبقة النسخ الاحتياطي - تدعم وضع ديسك توب (Electron) ووضع المتصفح (Web)

export interface ElectronBackupAPI {
  backup: {
    export: (payload: string) => Promise<{ canceled: boolean; saved: boolean }>;
    import: () => Promise<{ canceled: boolean; data?: string }>;
  };
}

declare global {
  interface Window {
    electronAPI?: ElectronBackupAPI;
  }
}

// تنزيل ملف نصي في وضع المتصفح (Web Blob Download)
const getElectronAPI = (): ElectronBackupAPI | undefined => window.electronAPI;

export const downloadTextFile = (content: string, filename: string, mime = 'application/json'): void => {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
};

// حفظ نسخة احتياطية - تعمل على الديسك توب والمتصفح بالتساوي
export const saveBackup = async (payload: string, fallbackFilename: string): Promise<string> => {
  const api = getElectronAPI();
  if (api) {
    const res = await api.backup.export(payload);
    if (!res.canceled && res.saved) return 'تم حفظ النسخة الاحتياطية على القرص بنجاح';
    if (res.canceled) return 'تم إلغاء الحفظ';
    return 'تعذر حفظ الملف على القرص';
  }
  downloadTextFile(payload, fallbackFilename);
  return `تم تنزيل النسخة الاحتياطية (${fallbackFilename})`;
};

// قراءة نسخة احتياطية من ملف
export const readBackupFile = async (file?: File): Promise<{ canceled: boolean; data?: string }> => {
  const api = getElectronAPI();
  if (api) return api.backup.import();
  if (!file) return { canceled: true };
  return { canceled: false, data: await file.text() };
};
