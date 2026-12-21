/**
 * مفاتيح التخزين المحلي: كل مفتاح معرّف هنا مرة واحدة، وأي شاشة أو خطاف
 * بيستخدمه بيستورد الاسم من هنا. مفيش نص مفتاح مكتوب في مكانين.
 */
export const STORAGE_KEYS = {
  deviceId: 'legalai_device_id',
  lastSyncError: 'legalai_last_sync_error',
  lastSyncTime: 'legalai_last_sync_time',
  scannedCaseDocuments: 'legalai_scanned_case_documents',
  syncCursor: 'legalai_sync_cursor',
} as const;
