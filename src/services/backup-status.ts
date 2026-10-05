const BACKUP_STATUS_KEY = 'mo-reader-pwa:backup-status:v1';

export interface BackupStatus {
  lastBackupAt: string | null;
  pendingChanges: number;
}

export function getBackupStatus(): BackupStatus {
  try {
    const stored = JSON.parse(localStorage.getItem(BACKUP_STATUS_KEY) ?? '{}') as Partial<BackupStatus>;
    return { lastBackupAt: typeof stored.lastBackupAt === 'string' ? stored.lastBackupAt : null, pendingChanges: typeof stored.pendingChanges === 'number' ? stored.pendingChanges : 0 };
  } catch {
    return { lastBackupAt: null, pendingChanges: 0 };
  }
}

export function markBackupDirty(): void {
  const current = getBackupStatus();
  localStorage.setItem(BACKUP_STATUS_KEY, JSON.stringify({ ...current, pendingChanges: current.pendingChanges + 1 }));
}

export function markBackupComplete(at = new Date().toISOString()): BackupStatus {
  const status = { lastBackupAt: at, pendingChanges: 0 };
  localStorage.setItem(BACKUP_STATUS_KEY, JSON.stringify(status));
  return status;
}
