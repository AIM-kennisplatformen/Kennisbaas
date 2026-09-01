export const SKIP_DELETE_CONFIRM_STORAGE_KEY = 'kb:skip-delete-confirm';

export function readSkipDeleteConfirm() {
  try {
    return window.localStorage.getItem(SKIP_DELETE_CONFIRM_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeSkipDeleteConfirm(value) {
  try {
    window.localStorage.setItem(SKIP_DELETE_CONFIRM_STORAGE_KEY, value ? '1' : '0');
  } catch {
    // Storage failure keeps the safer default: ask again next time.
  }
}
