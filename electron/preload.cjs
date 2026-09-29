// جسر آمن بين واجهة React وملفات النظام/الخادم عبر IPC (Preload Script)
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  isDesktop: true,
  
  // Backup/Restore
  exportBackup: (payload) => ipcRenderer.invoke('backup:export', payload),
  importBackup: () => ipcRenderer.invoke('backup:import'),
  
  // File dialogs
  dialog: {
    saveFile: (options) => ipcRenderer.invoke('dialog:saveFile', options),
    openFile: (options) => ipcRenderer.invoke('dialog:openFile', options),
  },
  
  // Print
  printHTML: (html) => ipcRenderer.invoke('print:html', html),
  
  // Orders
  orders: {
    findMany: (filters, pagination) => ipcRenderer.invoke('orders:findMany', filters, pagination),
    findById: (id) => ipcRenderer.invoke('orders:findById', id),
    findByWaybill: (waybill) => ipcRenderer.invoke('orders:findByWaybill', waybill),
    create: (data) => ipcRenderer.invoke('orders:create', data),
    bulkUpsert: (orders) => ipcRenderer.invoke('orders:bulkUpsert', orders),
    update: (id, data) => ipcRenderer.invoke('orders:update', id, data),
    bulkUpdate: (orderIds, data) => ipcRenderer.invoke('orders:bulkUpdate', orderIds, data),
    delete: (id) => ipcRenderer.invoke('orders:delete', id),
    getStats: () => ipcRenderer.invoke('orders:getStats'),
  },
  
  // Companies
  companies: {
    findMany: (search, pagination) => ipcRenderer.invoke('companies:findMany', search, pagination),
    findAll: () => ipcRenderer.invoke('companies:findAll'),
    findById: (id) => ipcRenderer.invoke('companies:findById', id),
    create: (data) => ipcRenderer.invoke('companies:create', data),
    update: (id, data) => ipcRenderer.invoke('companies:update', id, data),
    delete: (id) => ipcRenderer.invoke('companies:delete', id),
  },
  
  // Couriers
  couriers: {
    findMany: (search, pagination) => ipcRenderer.invoke('couriers:findMany', search, pagination),
    findAll: (activeOnly = true) => ipcRenderer.invoke('couriers:findAll', activeOnly),
    findById: (id) => ipcRenderer.invoke('couriers:findById', id),
    create: (data) => ipcRenderer.invoke('couriers:create', data),
    update: (id, data) => ipcRenderer.invoke('couriers:update', id, data),
    delete: (id) => ipcRenderer.invoke('couriers:delete', id),
  },
  
  // Sheets
  sheets: {
    findMany: (filters, pagination) => ipcRenderer.invoke('sheets:findMany', filters, pagination),
    findAll: () => ipcRenderer.invoke('sheets:findAll'),
    findById: (id) => ipcRenderer.invoke('sheets:findById', id),
    findByNumber: (sheetNumber) => ipcRenderer.invoke('sheets:findByNumber', sheetNumber),
    create: (data) => ipcRenderer.invoke('sheets:create', data),
    upsert: (data) => ipcRenderer.invoke('sheets:upsert', data),
    update: (id, data) => ipcRenderer.invoke('sheets:update', id, data),
    delete: (id) => ipcRenderer.invoke('sheets:delete', id),
    getNextNumber: () => ipcRenderer.invoke('sheets:getNextNumber'),
    getOrders: (id) => ipcRenderer.invoke('sheets:getOrders', id),
    transfer: (source, target, orderIds) => ipcRenderer.invoke('sheets:transfer', source, target, orderIds),
  },
  
  // Auth
  auth: {
    login: (name, password) => ipcRenderer.invoke('auth:login', name, password),
    register: (data) => ipcRenderer.invoke('auth:register', data),
    refresh: (refreshToken) => ipcRenderer.invoke('auth:refresh', refreshToken),
    getProfile: (userId) => ipcRenderer.invoke('auth:getProfile', userId),
  },
  
  // Sync
  sync: {
    logChange: (change) => ipcRenderer.invoke('sync:logChange', change),
    getUnsynced: (limit) => ipcRenderer.invoke('sync:getUnsynced', limit),
    markSynced: (ids) => ipcRenderer.invoke('sync:markSynced', ids),
    applyRemote: (changes) => ipcRenderer.invoke('sync:applyRemote', changes),
    status: () => ipcRenderer.invoke('sync:status'),
  },
  
  // Backup/Restore
  backup: {
    export: (payload) => ipcRenderer.invoke('backup:export', payload),
    import: () => ipcRenderer.invoke('backup:import'),
  },
  
  // Print
  printHTML: (html) => ipcRenderer.invoke('print:html', html),
});