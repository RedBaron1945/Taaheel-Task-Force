/**
 * Utilities for Platform «مرحلة التأهيل»
 */

export const Utils = {
  /**
   * Format ISO date string (YYYY-MM-DD) into readable Arabic format with standard digits
   */
  formatDateArabic(dateStr) {
    if (!dateStr) return '—';
    try {
      const [year, month, day] = dateStr.split('-').map(Number);
      const date = new Date(year, month - 1, day);
      return date.toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        weekday: 'short'
      });
    } catch {
      return dateStr;
    }
  },

  /**
   * Format short date (day & month) with standard digits
   */
  formatShortDate(dateStr) {
    if (!dateStr) return '—';
    try {
      const [year, month, day] = dateStr.split('-').map(Number);
      const date = new Date(year, month - 1, day);
      return date.toLocaleDateString('ar-SA-u-ca-gregory-nu-latn', {
        month: 'short',
        day: 'numeric'
      });
    } catch {
      return dateStr;
    }
  },

  /**
   * Check if a date string is past (expired) compared to current date
   */
  isDatePast(endDateStr) {
    if (!endDateStr) return false;
    const now = new Date();
    now.setHours(0, 0, 0, 0);
    const [y, m, d] = endDateStr.split('-').map(Number);
    const end = new Date(y, m - 1, d);
    end.setHours(23, 59, 59, 999);
    return end < now;
  },

  /**
   * Check if day is a valid attendance session:
   * Sunday (0), Tuesday (2), or Thursday (4) ("الخميسية" - كل أيام الخميس)
   */
  isValidAttendanceDay(dateStr) {
    if (!dateStr) return false;
    const [y, m, d] = dateStr.split('-').map(Number);
    const date = new Date(y, m - 1, d);
    const day = date.getDay();
    return day === 0 || day === 2 || day === 4;
  },

  /**
   * Get Arabic Month name
   */
  getArabicMonthName(monthIndex) {
    const months = [
      'يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو',
      'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'
    ];
    return months[monthIndex] || '';
  },

  /**
   * Show a modern floating toast notification
   */
  showToast(message, type = 'info', duration = 3500) {
    if (!message) return;
    try {
      const containerId = 'app-toast-container';
      let container = document.getElementById(containerId);
      if (!container) {
        container = document.createElement('div');
        container.id = containerId;
        container.className = 'fixed bottom-5 sm:bottom-6 left-1/2 -translate-x-1/2 z-[9999] flex flex-col items-center gap-2 pointer-events-none w-full max-w-md px-4 pb-safe';
        document.body.appendChild(container);
      }

      const toast = document.createElement('div');
      let bgClasses = 'bg-slate-900 text-white border-slate-700 shadow-xl';
      let iconSvg = '<svg class="w-4 h-4 text-blue-400 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13 16h-1v-4h-1m1-4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>';

      if (type === 'success') {
        bgClasses = 'bg-emerald-800 text-white border-emerald-600 shadow-xl shadow-emerald-950/20';
        iconSvg = '<svg class="w-4 h-4 text-emerald-200 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.5" d="M5 13l4 4L19 7"/></svg>';
      } else if (type === 'error') {
        bgClasses = 'bg-rose-800 text-white border-rose-600 shadow-xl shadow-rose-950/20';
        iconSvg = '<svg class="w-4 h-4 text-rose-200 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M6 18L18 6M6 6l12 12"/></svg>';
      } else if (type === 'warning') {
        bgClasses = 'bg-amber-700 text-white border-amber-500 shadow-xl shadow-amber-950/20';
        iconSvg = '<svg class="w-4 h-4 text-amber-200 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z"/></svg>';
      }

      toast.className = `pointer-events-auto px-4 py-2.5 rounded-2xl border flex items-center gap-2.5 text-xs sm:text-sm font-bold transition-all duration-300 transform translate-y-3 opacity-0 ${bgClasses}`;
      toast.innerHTML = `
        ${iconSvg}
        <span class="flex-1 leading-snug">${this.escapeHtml(message)}</span>
      `;

      container.appendChild(toast);

      // Trigger enter animation
      requestAnimationFrame(() => {
        toast.classList.remove('translate-y-3', 'opacity-0');
        toast.classList.add('translate-y-0', 'opacity-100');
      });

      // Auto dismiss
      setTimeout(() => {
        toast.classList.remove('translate-y-0', 'opacity-100');
        toast.classList.add('translate-y-3', 'opacity-0');
        setTimeout(() => toast.remove(), 350);
      }, duration);
    } catch (_) {}
  },

  /**
   * Show confirmation modal
   */
  confirm(message, title = 'تأكيد الإجراء', options = {}) {
    return new Promise((resolve) => {
      const modal = document.getElementById('confirm-modal');
      const titleEl = document.getElementById('confirm-modal-title');
      const msgEl = document.getElementById('confirm-modal-msg');
      const okBtn = document.getElementById('confirm-modal-ok');
      const cancelBtn = document.getElementById('confirm-modal-cancel');

      if (!modal || !okBtn || !cancelBtn) {
        resolve(window.confirm(message));
        return;
      }

      const prevOkText = okBtn.textContent;
      const prevOkClass = okBtn.className;

      titleEl.textContent = title;
      msgEl.textContent = message;
      okBtn.textContent = options.confirmText || 'تأكيد';
      if (options.variant === 'primary') {
        okBtn.className = 'px-4 py-2 text-xs font-semibold text-white bg-blue-900 hover:bg-blue-950 rounded-xl shadow-xs transition-colors cursor-pointer';
      } else {
        okBtn.className = 'px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-xl shadow-xs transition-colors cursor-pointer';
      }

      modal.classList.remove('hidden');
      modal.style.display = 'flex';

      const handleOk = () => {
        cleanup();
        modal.classList.add('hidden');
        modal.style.display = 'none';
        resolve(true);
      };

      const handleCancel = () => {
        cleanup();
        modal.classList.add('hidden');
        modal.style.display = 'none';
        resolve(false);
      };

      const cleanup = () => {
        okBtn.removeEventListener('click', handleOk);
        cancelBtn.removeEventListener('click', handleCancel);
        okBtn.textContent = prevOkText;
        okBtn.className = prevOkClass;
      };

      okBtn.addEventListener('click', handleOk);
      cancelBtn.addEventListener('click', handleCancel);
    });
  },

  /**
   * Escape HTML string
   */
  escapeHtml(str) {
    if (!str) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  },

  /**
   * Arabic pluralization helper:
   * - 1: singular (one)
   * - 2: dual (two)
   * - 3..10: plural (few) -> "N few"
   * - 11+: accusative singular (many) -> "N many"
   * - 0: optional zero label or "0 few/many/one"
   * - decimals (e.g. 1.5): "1.5 many"
   */
  arPlural(n, { one, two, few, many, zero } = {}) {
    const num = Number(n);
    if (!Number.isFinite(num)) return zero || `0 ${few || many || one || ''}`.trim();
    const abs = Math.abs(num);
    if (!Number.isInteger(abs)) {
      return `${num} ${many || one || ''}`.trim();
    }
    if (abs === 0) {
      return zero !== undefined ? zero : `0 ${few || many || one || ''}`.trim();
    }
    if (abs === 1) return one || `1 ${many || ''}`.trim();
    if (abs === 2) return two || `2 ${few || many || one || ''}`.trim();
    if (abs >= 3 && abs <= 10) return `${num} ${few || many || one || ''}`.trim();
    return `${num} ${many || one || ''}`.trim();
  },

  /**
   * Format a positive duration in milliseconds using proper genitive Arabic pluralization
   * (suitable after «منذ», «قبل», «خلال»).
   */
  formatDurationArabic(diffMs) {
    if (!Number.isFinite(diffMs) || diffMs < 60000) return 'أقل من دقيقة';
    const mins = Math.floor(diffMs / 60000);
    if (mins < 60) {
      return Utils.arPlural(mins, { one: 'دقيقة', two: 'دقيقتين', few: 'دقائق', many: 'دقيقة' });
    }
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) {
      return Utils.arPlural(hrs, { one: 'ساعة', two: 'ساعتين', few: 'ساعات', many: 'ساعة' });
    }
    const days = Math.floor(hrs / 24);
    if (days < 30) {
      return Utils.arPlural(days, { one: 'يوم', two: 'يومين', few: 'أيام', many: 'يوماً' });
    }
    const months = Math.floor(days / 30);
    if (months < 12) {
      return Utils.arPlural(months, { one: 'شهر', two: 'شهرين', few: 'أشهر', many: 'شهراً' });
    }
    const years = Math.floor(days / 365);
    return Utils.arPlural(Math.max(1, years), { one: 'سنة', two: 'سنتين', few: 'سنوات', many: 'سنة' });
  },

  /**
   * Normalize Firestore Timestamp, serialized { seconds, nanoseconds }, epoch ms, or date string to ISO string.
   */
  normalizeTimestampToIso(val) {
    if (!val) return null;
    try {
      if (typeof val === 'string') {
        const d = new Date(val);
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
      }
      if (typeof val === 'number' && Number.isFinite(val)) {
        const d = new Date(val);
        return Number.isNaN(d.getTime()) ? null : d.toISOString();
      }
      if (val instanceof Date) {
        return Number.isNaN(val.getTime()) ? null : val.toISOString();
      }
      if (typeof val === 'object') {
        if (typeof val.toDate === 'function') {
          const d = val.toDate();
          return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null;
        }
        const secs = typeof val.seconds === 'number'
          ? val.seconds
          : (typeof val._seconds === 'number' ? val._seconds : null);
        if (secs !== null) {
          const nanos = typeof val.nanoseconds === 'number'
            ? val.nanoseconds
            : (typeof val._nanoseconds === 'number' ? val._nanoseconds : 0);
          const d = new Date(secs * 1000 + Math.floor(nanos / 1e6));
          return Number.isNaN(d.getTime()) ? null : d.toISOString();
        }
      }
    } catch (_) {}
    return null;
  },

  /**
   * Format ISO timestamp (or Firestore Timestamp) into readable Arabic date & 12-hour time with Latin digits:
   * e.g. «10 أكتوبر 2026 · 8:37 م»
   */
  formatDateTimeArabic(val) {
    const iso = Utils.normalizeTimestampToIso(val);
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    const day = d.getDate();
    const month = Utils.getArabicMonthName(d.getMonth());
    const year = d.getFullYear();
    let hours = d.getHours();
    const minutes = String(d.getMinutes()).padStart(2, '0');
    const period = hours >= 12 ? 'م' : 'ص';
    hours = hours % 12;
    if (hours === 0) hours = 12;
    return `${day} ${month} ${year} · ${hours}:${minutes} ${period}`;
  },

  /**
   * Robust copy text to clipboard with fallback
   */
  async copyToClipboard(text) {
    if (!text) return false;
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch {
      // Fallback below
    }
    try {
      const textArea = document.createElement('textarea');
      textArea.value = text;
      textArea.style.position = 'fixed';
      textArea.style.left = '-999999px';
      textArea.style.top = '-999999px';
      document.body.appendChild(textArea);
      textArea.focus();
      textArea.select();
      const success = document.execCommand('copy');
      document.body.removeChild(textArea);
      return success;
    } catch {
      return false;
    }
  }
};

export const arPlural = Utils.arPlural;

