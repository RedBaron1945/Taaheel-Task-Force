/**
 * Assignment Service for Platform «مرحلة التأهيل»
 * Manages assignments and their subtasks with full Cloud Firestore real-time synchronization.
 */

import { Storage, isDeletedStudent } from './storage.js';
import { Utils } from './utils.js';
import { NotificationService } from './notificationService.js';
import { 
  db, 
  auth, 
  collection, 
  doc, 
  setDoc, 
  getDoc,
  getDocs, 
  deleteDoc, 
  onSnapshot,
  writeBatch
} from './firebase.js';

let assignmentsUnsubscribe = null;
let assignmentsLiveSynced = false;
let assignmentsLastFetchedAt = 0;
let assignmentsInFlight = null;
const ASSIGNMENTS_CACHE_TTL_MS = 120000; // 2 minutes fresh window when no live listener is attached

export const AssignmentService = {
  // الأنواع الأربعة المعتمدة للتكاليف
  ASSIGNMENT_TYPES: ['إجباري', 'مقروء', 'مسموع', 'محفوظ'],
  DEFAULT_TYPES: ['إجباري', 'مقروء', 'مسموع', 'محفوظ'],
  READING_LISTENING_REQUIRED_HOURS: 12,

  TYPE_META: {
    'إجباري': {
      key: 'mandatory',
      themeClass: 'cat-theme-mandatory',
      colorHex: '#1E3A8A',
      bgHex: '#E8EDF9',
      label: 'المسار الإلزامي',
      desc: 'تكاليف المسار الإلزامي يسجّلها جميع الطلاب بلا استثناء',
      badgeClass: 'cat-theme-mandatory cat-pill',
      accentClass: 'cat-theme-mandatory cat-text',
      dotClass: 'cat-theme-mandatory cat-dot'
    },
    'مقروء': {
      key: 'reading',
      themeClass: 'cat-theme-read',
      colorHex: '#0369A1',
      bgHex: '#E0F2FE',
      label: 'مقروء',
      desc: 'كتب ومقررات مقروءة تدخل في نصاب المقروء والمسموع',
      badgeClass: 'cat-theme-read cat-pill',
      accentClass: 'cat-theme-read cat-text',
      dotClass: 'cat-theme-read cat-dot'
    },
    'مسموع': {
      key: 'listening',
      themeClass: 'cat-theme-listen',
      colorHex: '#0F766E',
      bgHex: '#D9F5F0',
      label: 'مسموع',
      desc: 'مواد ودروس مسموعة تدخل في نصاب المقروء والمسموع',
      badgeClass: 'cat-theme-listen cat-pill',
      accentClass: 'cat-theme-listen cat-text',
      dotClass: 'cat-theme-listen cat-dot'
    },
    'محفوظ': {
      key: 'memorization',
      themeClass: 'cat-theme-memorize',
      colorHex: '#6D28D9',
      bgHex: '#EDE9FE',
      label: 'محفوظ',
      desc: 'المطلوب إتمام 3 متون، والمجال مفتوح في إنجازها وتوزيعها شهرياً حسب الرغبة قبل انتهاء مرحلة التأهيل',
      badgeClass: 'cat-theme-memorize cat-pill',
      accentClass: 'cat-theme-memorize cat-text',
      dotClass: 'cat-theme-memorize cat-dot'
    }
  },

  /**
   * Resolve canonical category theme class (.cat-theme-mandatory | read | listen | memorize)
   */
  getTypeThemeClass(typeOrAsg) {
    const t = typeof typeOrAsg === 'string'
      ? this.getAssignmentType({ assignmentType: typeOrAsg })
      : this.getAssignmentType(typeOrAsg);
    return this.TYPE_META[t]?.themeClass || 'cat-theme-read';
  },

  /**
   * Resolve category hex colors (for printable HTML exports)
   */
  getTypeHex(typeOrAsg) {
    const t = typeof typeOrAsg === 'string'
      ? this.getAssignmentType({ assignmentType: typeOrAsg })
      : this.getAssignmentType(typeOrAsg);
    const meta = this.TYPE_META[t] || this.TYPE_META['مقروء'];
    return { color: meta.colorHex, bg: meta.bgHex };
  },

  /**
   * Unified SVG icon for each of the 4 categories (ensures meaning never relies on color alone)
   */
  getTypeIconSvg(typeOrAsg, cls = 'w-4 h-4') {
    const t = typeof typeOrAsg === 'string'
      ? this.getAssignmentType({ assignmentType: typeOrAsg })
      : this.getAssignmentType(typeOrAsg);
    if (t === 'إجباري') {
      return `<svg class="${cls} shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z"/></svg>`;
    }
    if (t === 'مقروء') {
      return `<svg class="${cls} shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253"/></svg>`;
    }
    if (t === 'مسموع') {
      return `<svg class="${cls} shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15.536 8.464a5 5 0 010 7.072m2.828-9.9a9 9 0 010 12.728M5.586 15H4a1 1 0 01-1-1v-4a1 1 0 011-1h1.586l4.707-4.707C10.923 3.663 12 4.109 12 5v14c0 .891-1.077 1.337-1.707.707L5.586 15z"/></svg>`;
    }
    return `<svg class="${cls} shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M5 5a2 2 0 012-2h10a2 2 0 012 2v16l-7-3.5L5 21V5z"/></svg>`;
  },

  /**
   * Render accessible category badge (icon + label + cool category colors, WCAG AA contrast)
   */
  renderTypeBadge(typeOrAsg, { showIcon = true, extraClass = '' } = {}) {
    const t = typeof typeOrAsg === 'string'
      ? this.getAssignmentType({ assignmentType: typeOrAsg })
      : this.getAssignmentType(typeOrAsg);
    const themeCls = this.getTypeThemeClass(t);
    const label = Utils.escapeHtml(this.getTypeLabel(t));
    const iconHtml = showIcon ? this.getTypeIconSvg(t, 'w-3 h-3') : '';
    return `<span class="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-extrabold border whitespace-nowrap ${themeCls} cat-pill ${extraClass}">${iconHtml}<span>${label}</span></span>`;
  },

  /**
   * Build dynamic section description reflecting configured reading/listening hours
   */
  getTypeDescription(type, readingListeningHours = 12) {
    const rlNum = this.formatHoursNumber(this.parsePositiveHours(readingListeningHours) ?? 12);
    if (type === 'إجباري') {
      return 'تكاليف المسار الإلزامي يسجّلها جميع الطلاب بلا استثناء';
    }
    if (type === 'مقروء') {
      return `كتب ومقررات مقروءة تدخل في نصاب ${rlNum} ساعة مع المسموع`;
    }
    if (type === 'مسموع') {
      return `مواد ودروس مسموعة تدخل في نصاب ${rlNum} ساعة مع المقروء`;
    }
    if (type === 'محفوظ') {
      return 'المطلوب فيه إتمام 3 متون، والمجال مفتوح في إنجازها وتوزيعها شهرياً حسب الرغبة قبل انتهاء مرحلة التأهيل';
    }
    return this.TYPE_META[type]?.desc || '';
  },

  /**
   * Convert Arabic-Indic digits and decimal separators to standard numeric input
   */
  normalizeNumberString(raw) {
    if (raw === null || raw === undefined) return '';
    const map = { '٠': '0', '١': '1', '٢': '2', '٣': '3', '٤': '4', '٥': '5', '٦': '6', '٧': '7', '٨': '8', '٩': '9', '٫': '.', '،': '.' };
    return String(raw).trim().replace(/[٠-٩٫،]/g, ch => map[ch] || ch).replace(/,/g, '.');
  },

  /**
   * Parse and validate a strictly positive hours value (supports decimals like 1.5)
   */
  parsePositiveHours(raw) {
    const normalized = this.normalizeNumberString(raw);
    if (!normalized) return null;
    const num = Number(normalized);
    if (!Number.isFinite(num) || num <= 0 || num > 500) return null;
    return this.roundHours(num);
  },

  /**
   * Round hours cleanly to max 2 decimal places
   */
  roundHours(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 100) / 100;
  },

  /**
   * Exact integer hundredths representation (avoids JS floating point drift like 0.1 + 0.2)
   */
  toHourUnits(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return 0;
    return Math.round(n * 100);
  },

  /**
   * Convert integer hundredths back to exact decimal hours
   */
  fromHourUnits(units) {
    const u = Number(units);
    if (!Number.isFinite(u)) return 0;
    return Math.round(u) / 100;
  },

  /**
   * Format hours cleanly for display (e.g., "1.5 ساعة" or "3 ساعات")
   */
  formatHoursNumber(val) {
    const rounded = this.roundHours(val);
    return Number.isInteger(rounded) ? String(rounded) : String(rounded);
  },

  formatHoursLabel(val) {
    const rounded = this.roundHours(val);
    if (rounded === 1) return '1 ساعة';
    if (rounded === 2) return 'ساعتان (2)';
    if (Number.isInteger(rounded) && rounded >= 3 && rounded <= 10) return `${rounded} ساعات`;
    return `${this.formatHoursNumber(rounded)} ساعة`;
  },

  /**
   * Get validated hours weight for an assignment (null if missing or invalid)
   */
  getAssignmentHours(asg) {
    if (!asg || asg.hours === undefined || asg.hours === null || asg.hours === '') return null;
    return this.parsePositiveHours(asg.hours);
  },

  /**
   * Canonical type key for an assignment (stored in Firestore)
   */
  getAssignmentType(asg) {
    const raw = String(asg?.assignmentType || '').trim();
    if (this.ASSIGNMENT_TYPES.includes(raw)) return raw;
    if (raw.startsWith('مقروء')) return 'مقروء';
    if (raw.startsWith('مسموع')) return 'مسموع';
    if (raw.startsWith('محفوظ')) return 'محفوظ';
    if (
      raw.startsWith('إجباري') ||
      raw.startsWith('اجباري') ||
      raw.startsWith('إلزامي') ||
      raw.startsWith('الزامي') ||
      raw.startsWith('المسار الإلزامي') ||
      raw.startsWith('المسار الالزامي')
    ) return 'إجباري';
    return raw || 'مقروء';
  },

  /**
   * User-facing display label for an assignment type (maps canonical 'إجباري' to 'المسار الإلزامي')
   */
  getTypeLabel(typeOrAsg) {
    const raw = (typeOrAsg && typeof typeOrAsg === 'object')
      ? this.getAssignmentType(typeOrAsg)
      : String(typeOrAsg || '').trim();
    if (!raw) return '';
    if (this.TYPE_META[raw]?.label) return this.TYPE_META[raw].label;
    if (
      raw.startsWith('إجباري') ||
      raw.startsWith('اجباري') ||
      raw.startsWith('إلزامي') ||
      raw.startsWith('الزامي') ||
      raw.startsWith('المسار الإلزامي') ||
      raw.startsWith('المسار الالزامي')
    ) {
      return 'المسار الإلزامي';
    }
    return raw;
  },

  /**
   * Check whether a type is one of the 4 official assignment types
   */
  isValidAssignmentType(type) {
    return this.ASSIGNMENT_TYPES.includes(String(type || '').trim());
  },

  /**
   * Assignment types that support optional subfolder/category grouping
   */
  FOLDER_ENABLED_TYPES: ['مقروء', 'مسموع'],

  /**
   * Check whether an assignment type supports folder/category grouping
   */
  supportsCategory(assignmentType) {
    return this.FOLDER_ENABLED_TYPES.includes(String(assignmentType || '').trim());
  },

  /**
   * Sanitize and return the optional folder/category for «مقروء» and «مسموع» assignments (max 80 chars)
   */
  sanitizeCategory(raw, assignmentType = 'مقروء') {
    if (!this.supportsCategory(assignmentType)) return '';
    return String(raw || '').trim().slice(0, 80);
  },

  /**
   * Default canonical folders for «مسموع» assignments (in display order)
   */
  LISTENING_DEFAULT_FOLDERS: ['مسموعات فردية', 'السلاسل'],

  /**
   * Normalize Arabic prefix for reliable listening folder detection:
   * strips invisible bidi/zero-width marks, diacritics, tatweel, and leading quotes/punctuation/numbering.
   */
  _normalizeListeningTitlePrefix(title = '') {
    return String(title || '')
      .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF\u00A0]/g, ' ')
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      .replace(/^[\s"'«»“”‘’()\[\]{}•·\-–—_.:/\\0-9٠-٩]+/, '')
      .replace(/ة/g, 'ه')
      .replace(/[أإآ]/g, 'ا')
      .trim();
  },

  /**
   * Derive the default folder for a «مسموع» assignment based on its title:
   * - Starts with «سلسلة» (incl. «سلسله» / «السلسلة» / «سلاسل» / «السلاسل», ignoring diacritics or leading marks) -> «السلاسل»
   * - Otherwise -> «مسموعات فردية»
   */
  getDefaultListeningCategory(title = '') {
    const normalized = this._normalizeListeningTitlePrefix(title);
    if (
      normalized.startsWith('سلسله') ||
      normalized.startsWith('السلسله') ||
      normalized.startsWith('سلاسل') ||
      normalized.startsWith('السلاسل')
    ) {
      return 'السلاسل';
    }
    return 'مسموعات فردية';
  },

  /**
   * Sort folder [name, items] entries so canonical listening folders always appear in order:
   * 1) مسموعات فردية  2) السلاسل  3) any custom folders
   */
  sortFolderEntries(assignmentType, entries = []) {
    const list = Array.isArray(entries) ? [...entries] : [];
    if (String(assignmentType || '').trim() !== 'مسموع') return list;
    const priority = this.LISTENING_DEFAULT_FOLDERS;
    return list.sort(([nameA], [nameB]) => {
      const idxA = priority.indexOf(nameA);
      const idxB = priority.indexOf(nameB);
      if (idxA !== -1 && idxB !== -1) return idxA - idxB;
      if (idxA !== -1) return -1;
      if (idxB !== -1) return 1;
      return 0;
    });
  },

  /**
   * Get normalized folder/category label for an assignment ('' when uncategorized or unsupported type)
   */
  getAssignmentCategory(asg) {
    if (!asg) return '';
    const type = this.getAssignmentType(asg);
    if (!this.supportsCategory(type)) return '';
    const explicit = String(asg.category || '').trim().slice(0, 80);
    if (type === 'مسموع') {
      const titleDefault = this.getDefaultListeningCategory(asg.title);
      if (!explicit) return titleDefault;
      const normExplicit = this._normalizeListeningTitlePrefix(explicit);
      if (normExplicit === 'سلاسل' || normExplicit === 'السلاسل' || normExplicit === 'سلسله' || normExplicit === 'السلسله') {
        return 'السلاسل';
      }
      if (explicit === 'مسموعات فردية' && titleDefault === 'السلاسل') {
        return 'السلاسل';
      }
      return explicit;
    }
    return explicit;
  },

  /**
   * Return distinct non-empty categories currently used by assignments of a specific type («مقروء» or «مسموع»)
   */
  getUsedCategoriesForType(assignments = [], targetType = 'مقروء') {
    const cleanType = String(targetType || '').trim();
    if (!this.supportsCategory(cleanType)) return [];
    const seen = new Set();
    const list = [];
    for (const asg of (Array.isArray(assignments) ? assignments : [])) {
      if (this.getAssignmentType(asg) !== cleanType) continue;
      const cat = this.getAssignmentCategory(asg);
      if (cat && !seen.has(cat)) {
        seen.add(cat);
        list.push(cat);
      }
    }
    if (cleanType === 'مسموع') {
      return this.sortFolderEntries('مسموع', list.map(name => [name, null])).map(([name]) => name);
    }
    return list;
  },

  /**
   * Return distinct non-empty categories currently used by «مقروء» assignments
   */
  getUsedReadingCategories(assignments = []) {
    return this.getUsedCategoriesForType(assignments, 'مقروء');
  },

  /**
   * Return folder/category suggestions from existing assignments (plus canonical listening defaults for «مسموع»)
   */
  getCategorySuggestions(assignments = [], targetType = 'مقروء') {
    const used = this.getUsedCategoriesForType(assignments, targetType);
    if (String(targetType || '').trim() === 'مسموع') {
      const merged = Array.from(new Set([...this.LISTENING_DEFAULT_FOLDERS, ...used]));
      return this.sortFolderEntries('مسموع', merged.map(name => [name, null])).map(([name]) => name);
    }
    return used;
  },

  /**
   * Backward-compatible alias returning existing categories for «مقروء» (or requested type)
   */
  getReadingCategorySuggestions(assignments = [], targetType = 'مقروء') {
    return this.getCategorySuggestions(assignments, targetType);
  },

  /**
   * Canonical level label for an assignment ('-' when left blank)
   */
  getAssignmentLevel(asg) {
    const raw = String(asg?.level || '').trim();
    return raw || '-';
  },

  /**
   * Check whether an assignment is published and visible to students
   */
  isPublished(asg) {
    if (!asg) return false;
    return asg.published !== false && asg.active !== false;
  },

  /**
   * Check whether an assignment is an unpublished draft
   */
  isDraft(asg) {
    return Boolean(asg && asg.published === false);
  },

  /**
   * Consistent sorting for assignments table
   */
  sortAssignments(list = []) {
    return [...(Array.isArray(list) ? list : [])].sort((a, b) => {
      const ordA = Number.isFinite(Number(a?.order)) ? Number(a.order) : 9999;
      const ordB = Number.isFinite(Number(b?.order)) ? Number(b.order) : 9999;
      if (ordA !== ordB) return ordA - ordB;
      const dateCmp = String(a?.startDate || '').localeCompare(String(b?.startDate || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(a?.id || '').localeCompare(String(b?.id || ''));
    });
  },

  /**
   * Return only published & active assignments sorted for the student registration table
   */
  getPublishedAssignments(assignments = []) {
    return this.sortAssignments((Array.isArray(assignments) ? assignments : []).filter(a => this.isPublished(a)));
  },

  /**
   * Return ordered list of distinct assignment types present in a list
   */
  getDistinctTypes(assignments = []) {
    const seen = new Set();
    const types = [];
    for (const asg of (Array.isArray(assignments) ? assignments : [])) {
      const t = this.getAssignmentType(asg);
      if (!seen.has(t)) {
        seen.add(t);
        types.push(t);
      }
    }
    return types;
  },

  /**
   * Distribute a total budget (100 points) evenly across a list of assignments
   * and evenly across each assignment's subtasks. Returns cloned objects.
   */
  distributePointsAcrossList(assignmentsList = [], totalBudget = 100) {
    const list = Array.isArray(assignmentsList) ? assignmentsList.filter(Boolean) : [];
    const count = list.length;
    if (count === 0) return [];
    const base = Math.floor(totalBudget / count);
    const remainder = totalBudget % count;

    return list.map((asg, idx) => {
      const allocatedPoints = base + (idx < remainder ? 1 : 0);
      const subtasks = Array.isArray(asg.subtasks) && asg.subtasks.length > 0
        ? this.distributeSubtaskPoints(asg.subtasks, allocatedPoints)
        : [{ id: `sub_${asg.id}_1`, title: asg.title || 'إنجاز التكليف', points: allocatedPoints }];
      return {
        ...asg,
        points: allocatedPoints,
        subtasks
      };
    });
  },

  /**
   * Compute balanced base points by distinct type so picking 1 assignment of each type sums to 100
   */
  applyTypeBalancedPoints(assignments = []) {
    const list = Array.isArray(assignments) ? assignments : [];
    if (list.length === 0) return list;
    const distinctTypes = this.getDistinctTypes(list);
    const typeCount = Math.max(distinctTypes.length, 1);
    const base = Math.floor(100 / typeCount);
    const remainder = 100 % typeCount;
    const typePointsMap = new Map();
    distinctTypes.forEach((t, idx) => {
      typePointsMap.set(t, base + (idx < remainder ? 1 : 0));
    });

    return list.map(asg => {
      const t = this.getAssignmentType(asg);
      const pts = typePointsMap.get(t) ?? base;
      const subtasks = Array.isArray(asg.subtasks) && asg.subtasks.length > 0
        ? this.distributeSubtaskPoints(asg.subtasks, pts)
        : [{ id: `sub_${asg.id}_1`, title: asg.title || 'إنجاز التكليف', points: pts }];
      return {
        ...asg,
        points: pts,
        subtasks
      };
    });
  },

  /**
   * Resolve a student's authoritative enrolled assignment IDs:
   * prioritizes confirmed assignment_registrations doc, clears on reopened cycle,
   * and falls back to users/{uid}.enrolledAssignmentIds.
   */
  getStudentEffectiveEnrolledIds(student, registration = null) {
    if (registration && typeof registration === 'object') {
      if (registration.reopened === true || registration.status === 'reopened') {
        return [];
      }
      if (registration.status === 'confirmed' && Array.isArray(registration.allAssignmentIds)) {
        return registration.allAssignmentIds.filter(Boolean);
      }
    }
    return Array.isArray(student?.enrolledAssignmentIds)
      ? student.enrolledAssignmentIds.filter(Boolean)
      : [];
  },

  /**
   * Check whether a student is enrolled in a specific assignment ID
   */
  isStudentEnrolledIn(student, assignmentId, registration = null) {
    if (!assignmentId) return false;
    if (!student && !registration) return false;
    const ids = this.getStudentEffectiveEnrolledIds(student, registration);
    return ids.includes(assignmentId);
  },

  /**
   * Evaluate a student's course-registration status against all assignments
   */
  getStudentRegistrationStatus(allAssignments = [], student = null) {
    const published = this.getPublishedAssignments(allAssignments);
    const availableTypes = this.getDistinctTypes(published);
    const publishedMap = new Map(published.map(a => [a.id, a]));

    const rawEnrolled = Array.isArray(student?.enrolledAssignmentIds) ? student.enrolledAssignmentIds : [];
    // Keep only enrolled IDs that still exist among published assignments (preserving type order)
    const validEnrolled = [];
    const seenIds = new Set();
    for (const id of rawEnrolled) {
      if (publishedMap.has(id) && !seenIds.has(id)) {
        seenIds.add(id);
        validEnrolled.push(publishedMap.get(id));
      }
    }

    // Sort enrolled assignments consistently by availableTypes order
    const typeIndexMap = new Map(availableTypes.map((t, i) => [t, i]));
    validEnrolled.sort((a, b) => {
      const idxA = typeIndexMap.get(this.getAssignmentType(a)) ?? 999;
      const idxB = typeIndexMap.get(this.getAssignmentType(b)) ?? 999;
      return idxA - idxB;
    });

    const enrolledIds = validEnrolled.map(a => a.id);
    const enrolledTypes = new Set(validEnrolled.map(a => this.getAssignmentType(a)));
    const missingTypes = availableTypes.filter(t => !enrolledTypes.has(t));
    const enrolledAssignments = this.distributePointsAcrossList(validEnrolled, 100);

    let status = 'registered';
    if (published.length === 0) {
      status = 'empty';
    } else if (enrolledIds.length === 0) {
      status = 'needs_registration';
    } else if (missingTypes.length > 0) {
      status = 'needs_completion';
    }

    return {
      status,
      published,
      availableTypes,
      enrolledIds,
      enrolledAssignments,
      enrolledTypes,
      missingTypes
    };
  },

  /**
   * Get the effective list of assignments for a student with 100 points evenly distributed
   * across their confirmed enrolled assignments and subtasks.
   * When a registration document is provided, overlays the student's saved snapshot (title/type/hours)
   * so later supervisor edits to the catalog do not alter the student's historical record.
   */
  getStudentEffectiveAssignments(allAssignments = [], student = null, registration = null) {
    const expiresMs = registration
      ? (typeof registration.reopenExpiresAtMs === 'number' && Number.isFinite(registration.reopenExpiresAtMs)
          ? registration.reopenExpiresAtMs
          : (registration.reopenExpiresAt ? new Date(registration.reopenExpiresAt).getTime() : null))
      : null;
    const isExpiredReopenWithChoices = Boolean(
      registration &&
      (registration.reopened === true || registration.status === 'reopened') &&
      registration.isNewCycle !== true &&
      Number.isFinite(expiresMs) &&
      Date.now() > expiresMs &&
      Array.isArray(registration.allAssignmentIds) &&
      registration.allAssignmentIds.length > 0
    );

    const hasConfirmedReg = Boolean(
      registration &&
      ((registration.status === 'confirmed' && registration.reopened !== true) || isExpiredReopenWithChoices) &&
      Array.isArray(registration.allAssignmentIds) &&
      registration.allAssignmentIds.length > 0
    );

    const targetIds = hasConfirmedReg
      ? registration.allAssignmentIds
      : (Array.isArray(student?.enrolledAssignmentIds) ? student.enrolledAssignmentIds : []);

    if (!student || targetIds.length === 0) {
      return [];
    }

    const typeIndexMap = new Map(this.ASSIGNMENT_TYPES.map((t, i) => [t, i]));
    const allMap = new Map((Array.isArray(allAssignments) ? allAssignments : []).map(a => [a.id, a]));

    const snapshotMap = new Map();
    if (hasConfirmedReg) {
      [
        ...(Array.isArray(registration.mandatoryItems) ? registration.mandatoryItems : []),
        ...(Array.isArray(registration.readingListeningItems) ? registration.readingListeningItems : []),
        ...(Array.isArray(registration.memorizationItems) ? registration.memorizationItems : [])
      ].forEach(item => {
        if (item && item.id) snapshotMap.set(item.id, item);
      });
    }

    const matched = [];
    const seen = new Set();
    for (const id of targetIds) {
      if (!id || seen.has(id)) continue;
      const catalogAsg = allMap.get(id);
      const snap = snapshotMap.get(id);
      if (catalogAsg && !this.isDraft(catalogAsg)) {
        seen.add(id);
        matched.push(snap ? {
          ...catalogAsg,
          title: snap.title || catalogAsg.title,
          assignmentType: snap.type || this.getAssignmentType(catalogAsg),
          hours: snap.hours ?? catalogAsg.hours
        } : catalogAsg);
      } else if (snap) {
        seen.add(id);
        matched.push({
          id: snap.id,
          title: snap.title,
          assignmentType: snap.type,
          hours: snap.hours,
          published: true,
          active: true,
          subtasks: [{ id: `sub_${snap.id}_1`, title: `إنجاز ${snap.title}`, points: 100 }]
        });
      }
    }

    matched.sort((a, b) => {
      const idxA = typeIndexMap.get(this.getAssignmentType(a)) ?? 999;
      const idxB = typeIndexMap.get(this.getAssignmentType(b)) ?? 999;
      return idxA - idxB;
    });

    return this.distributePointsAcrossList(matched, 100);
  },

  /**
   * Build Map<assignmentId, Array<student>> for supervisor enrollment counts & inspection.
   * Uses confirmed assignment_registrations (registrationsMap) as authoritative source
   * and falls back to student.enrolledAssignmentIds when no registration doc exists.
   */
  getEnrollmentMap(students = [], assignments = [], registrationsMap = null) {
    const map = new Map();
    (Array.isArray(assignments) ? assignments : []).forEach(a => {
      if (a?.id) map.set(a.id, []);
    });

    const regs = (registrationsMap && typeof registrationsMap === 'object') ? registrationsMap : {};
    const handledStudentIds = new Set();

    const addStudentAssignments = (studentObj, asgIds) => {
      if (!studentObj || !Array.isArray(asgIds) || asgIds.length === 0) return;
      const seen = new Set();
      asgIds.forEach(asgId => {
        if (!asgId || seen.has(asgId)) return;
        seen.add(asgId);
        if (!map.has(asgId)) map.set(asgId, []);
        map.get(asgId).push(studentObj);
      });
    };

    (Array.isArray(students) ? students : []).forEach(st => {
      if (!st) return;
      const sid = st.id || st.uid || '';
      if (sid) handledStudentIds.add(sid);
      const reg = (sid && regs[sid]) || (st.uid && regs[st.uid]) || null;
      const effectiveIds = this.getStudentEffectiveEnrolledIds(st, reg);
      addStudentAssignments(st, effectiveIds);
    });

    // Include any confirmed non-deleted registrant present in registrationsMap even if not yet in local students cache
    Object.entries(regs).forEach(([regStudentId, reg]) => {
      if (!reg || handledStudentIds.has(regStudentId)) return;
      if (isDeletedStudent(regStudentId)) return;
      if (reg.status !== 'confirmed' || reg.reopened === true || !Array.isArray(reg.allAssignmentIds)) return;
      const fallbackStudent = {
        id: regStudentId,
        name: reg.studentName || 'طالب مسجّل',
        mahadId: reg.mahadId || '',
        mahadName: reg.mahadName || '',
        enrolledAssignmentIds: reg.allAssignmentIds
      };
      addStudentAssignments(fallbackStudent, reg.allAssignmentIds);
    });

    return map;
  },

  /**
   * Get all assignments with Cloud Firestore synchronization and smart read-economy caching.
   * - Reuses live snapshot cache (0 reads) when subscribeToAssignments is active.
   * - Deduplicates concurrent calls and honors a 2-minute TTL unless forceRefresh: true.
   */
  async getAllAssignments({ forceRefresh = false } = {}) {
    const local = Storage.getAssignments() || [];

    if (!forceRefresh && (assignmentsLiveSynced || (assignmentsLastFetchedAt > 0 && Date.now() - assignmentsLastFetchedAt < ASSIGNMENTS_CACHE_TTL_MS && local.length > 0))) {
      return this.sortAssignments(local);
    }

    if (!auth.currentUser) {
      return this.sortAssignments(local);
    }

    if (!forceRefresh && assignmentsInFlight) {
      return assignmentsInFlight;
    }

    const fetchRemote = async () => {
      const snapshot = await getDocs(collection(db, 'assignments'));
      assignmentsLastFetchedAt = Date.now();
      if (!snapshot.empty) {
        const remoteAssignments = [];
        snapshot.forEach(docSnap => {
          remoteAssignments.push({ id: docSnap.id, ...docSnap.data() });
        });

        const sorted = this.sortAssignments(remoteAssignments);
        Storage.saveAssignments(sorted);
        return sorted;
      }
      // Firestore collection is genuinely empty: mirror empty list locally so deleted assignments never return
      Storage.saveAssignments([]);
      return [];
    };

    const timeoutMs = (local && local.length > 0) ? 800 : 2500;
    const timeout = new Promise((resolve) => setTimeout(() => resolve(this.sortAssignments(local)), timeoutMs));

    const run = Promise.race([fetchRemote(), timeout])
      .catch(() => this.sortAssignments(local))
      .finally(() => {
        if (assignmentsInFlight === run) assignmentsInFlight = null;
      });
    assignmentsInFlight = run;
    return run;
  },

  /**
   * Get assignment by ID — checks local cache first (0 Firestore reads),
   * and falls back to a single-document getDoc (1 read) only on cache miss.
   */
  async getAssignmentById(id) {
    if (!id) return null;
    const local = Storage.getAssignments() || [];
    const cached = local.find(a => a && a.id === id);
    if (cached) return cached;

    if (auth.currentUser) {
      try {
        const snap = await getDoc(doc(db, 'assignments', id));
        if (snap.exists()) {
          const item = { id: snap.id, ...snap.data() };
          Storage.saveAssignments(this.sortAssignments([...local, item]));
          return item;
        }
      } catch (_) {}
    }
    return null;
  },

  /**
   * Check if assignment is expired based on endDate
   */
  isExpired(assignment) {
    if (!assignment || !assignment.endDate) return false;
    return Utils.isDatePast(assignment.endDate);
  },

  /**
   * Persist unified schedule dates locally & in Firestore settings/schedule
   */
  async saveUnifiedScheduleSettings(startDate, endDate) {
    if (!startDate && !endDate) return;
    Storage.saveUnifiedSchedule({ startDate, endDate });
    if (auth.currentUser) {
      try {
        await setDoc(doc(db, 'settings', 'schedule'), {
          id: 'schedule',
          startDate: String(startDate || ''),
          endDate: String(endDate || ''),
          updatedAt: new Date().toISOString()
        }, { merge: true });
      } catch (err) {
        console.warn('Save unified schedule settings notice:', err);
      }
    }
  },

  /**
   * Get the unified schedule dates (prioritizing persisted schedule settings, then assignments, then default)
   */
  async getUnifiedDates() {
    const cached = Storage.getUnifiedSchedule();
    if (auth.currentUser) {
      try {
        const snap = await getDoc(doc(db, 'settings', 'schedule'));
        if (snap.exists()) {
          const data = snap.data() || {};
          if (data.startDate && data.endDate) {
            Storage.saveUnifiedSchedule({ startDate: data.startDate, endDate: data.endDate });
            return { startDate: data.startDate, endDate: data.endDate };
          }
        }
      } catch (_) {
        // Non-supervisor accounts or offline fallback cleanly to cached/assignments
      }
    }

    if (cached?.startDate && cached?.endDate) {
      return cached;
    }

    const assignments = await this.getAllAssignments();
    if (assignments.length > 0) {
      const startDate = assignments[0].startDate || '2026-09-01';
      const endDate = assignments[0].endDate || '2026-10-30';
      Storage.saveUnifiedSchedule({ startDate, endDate });
      return { startDate, endDate };
    }
    return {
      startDate: '2026-09-01',
      endDate: '2026-10-30'
    };
  },

  /**
   * Update and unify the start and end dates across all system assignments and settings
   */
  async updateUnifiedDates(startDate, endDate) {
    if (!startDate || !endDate) {
      throw new Error('يرجى تحديد تاريخي البداية والنهاية.');
    }
    if (startDate > endDate) {
      throw new Error('تاريخ البداية يجب أن يكون قبل تاريخ النهاية.');
    }

    await this.saveUnifiedScheduleSettings(startDate, endDate);

    const assignments = await this.getAllAssignments();
    assignments.forEach(asg => {
      asg.startDate = startDate;
      asg.endDate = endDate;
    });

    Storage.saveAssignments(assignments);
    if (assignments.length > 0) {
      await this.syncAssignmentsToFirestore(assignments);
    }

    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: assignments }));
    return { startDate, endDate, updatedCount: assignments.length };
  },

  /**
   * Alias for updateUnifiedDates (preserves each assignment's published/draft state)
   */
  async applyUnifiedDates(startDate, endDate) {
    return this.updateUnifiedDates(startDate, endDate);
  },

  /**
   * Hide/unpublish all catalog assignments from students (revert to drafts)
   */
  async unpublishCatalogFromStudents() {
    const existing = await this.getAllAssignments();
    if (existing.length === 0) {
      return { assignments: [], unpublishedCount: 0 };
    }

    const updated = existing.map(asg => ({
      ...asg,
      published: false
    }));

    Storage.saveAssignments(updated);
    await this.syncAssignmentsToFirestore(updated);

    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: updated }));
    return {
      assignments: updated,
      unpublishedCount: updated.length
    };
  },

  /**
   * Publish the supervisor's assignments table to students with the unified schedule
   * and evenly balanced type points (summing to 100 across distinct types).
   */
  async publishCatalogToStudents(startDate, endDate, sender = null) {
    if (!startDate || !endDate) {
      throw new Error('يرجى تحديد تاريخي البداية والنهاية للموعد الموحّد قبل النشر.');
    }
    if (startDate > endDate) {
      throw new Error('تاريخ البداية يجب أن يكون قبل تاريخ النهاية.');
    }

    await this.saveUnifiedScheduleSettings(startDate, endDate);

    const existing = await this.getAllAssignments();
    if (existing.length === 0) {
      throw new Error('أضف تكليفاً واحداً على الأقل في الجدول قبل النشر للطلاب.');
    }

    const newlyPublished = existing.filter(a => this.isDraft(a));
    const prepared = existing.map((asg, idx) => {
      const normalizedType = this.getAssignmentType(asg);
      return {
        ...asg,
        assignmentType: normalizedType,
        category: this.sanitizeCategory(asg.category, normalizedType),
        level: String(asg.level || '').trim(),
        startDate,
        endDate,
        published: true,
        active: asg.published === false ? true : (asg.active !== false),
        order: Number.isFinite(Number(asg.order)) ? Number(asg.order) : (idx + 1)
      };
    });

    const balanced = this.applyTypeBalancedPoints(prepared);
    Storage.saveAssignments(balanced);
    await this.syncAssignmentsToFirestore(balanced);

    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: balanced }));

    const publishedActive = balanced.filter(a => this.isPublished(a));
    const notificationResult = await NotificationService.triggerCatalogPublishedNotification(
      publishedActive,
      sender,
      newlyPublished
    ).catch(() => ({ sent: false, reason: 'error' }));

    return {
      assignments: balanced,
      publishedCount: publishedActive.length,
      typesCount: this.getDistinctTypes(publishedActive).length,
      notificationResult
    };
  },

  /**
   * Distribute a total amount of points evenly among subtasks of an assignment
   */
  distributeSubtaskPoints(subtasks, totalPoints) {
    if (!subtasks || subtasks.length === 0) return [];
    const count = subtasks.length;
    const base = Math.floor(totalPoints / count);
    const remainder = totalPoints % count;

    return subtasks.map((st, idx) => ({
      ...st,
      points: base + (idx < remainder ? 1 : 0)
    }));
  },

  /**
   * Clean payload strictly matching firestore.rules isValidAssignment keys
   */
  buildFirestorePayload(asg) {
    const normalizedType = this.getAssignmentType(asg);
    const cleanCategory = this.sanitizeCategory(asg.category, normalizedType);
    const cleanSubtasks = Array.isArray(asg.subtasks)
      ? asg.subtasks.map((st, idx) => ({
          id: String(st?.id || `sub_${asg.id}_${idx + 1}`),
          title: String(st?.title || '').trim(),
          points: Math.max(0, Number(st?.points) || 0),
          ...(st?.allowImageUpload ? { allowImageUpload: true } : {})
        }))
      : [];
    const imageRequiredSubtaskIds = cleanSubtasks
      .filter(st => st.allowImageUpload === true)
      .map(st => st.id);
    const payload = {
      id: String(asg.id),
      title: String(asg.title || '').trim(),
      assignmentType: normalizedType,
      category: cleanCategory,
      level: String(asg.level || '').trim(),
      published: asg.published !== false,
      order: Number.isFinite(Number(asg.order)) ? Number(asg.order) : 0,
      description: String(asg.description || '').trim(),
      sourceType: String(asg.sourceType || (asg.sourceUrl ? 'link' : 'none')),
      sourceUrl: String(asg.sourceUrl || '').trim(),
      startDate: String(asg.startDate || ''),
      endDate: String(asg.endDate || ''),
      points: Math.max(0, Number(asg.points) || 0),
      active: asg.active !== false,
      subtasks: cleanSubtasks,
      imageRequiredSubtaskIds,
      updatedAt: new Date().toISOString()
    };
    // Lets Firestore rules check required images with one set comparison instead of looping over subtasks
    payload.imageRequiredSubtaskIds = payload.subtasks.filter(st => st.allowImageUpload).map(st => st.id);
    const parsedHours = this.getAssignmentHours(asg);
    if (parsedHours !== null) {
      payload.hours = parsedHours;
    }
    return payload;
  },

  /**
   * Helper to write an array of assignments to Firestore in parallel
   */
  async syncAssignmentsToFirestore(assignments) {
    if (!auth.currentUser || !assignments || assignments.length === 0) return;
    try {
      const promises = assignments.map(asg => {
        return setDoc(doc(db, 'assignments', asg.id), this.buildFirestorePayload(asg));
      });
      await Promise.all(promises);
    } catch (err) {
      console.warn('Firestore assignments batch sync notice:', err);
    }
  },

  /**
   * Create a new assignment (requires title, one of the 4 official types, and positive decimal hours)
   */
  async createAssignment(data) {
    const assignments = await this.getAllAssignments();
    const newId = 'asg_' + Date.now() + '_' + Math.random().toString(36).substring(2, 6);
    const unified = await this.getUnifiedDates();

    const cleanTitle = String(data.title || '').trim();
    if (!cleanTitle) throw new Error('يرجى إدخال اسم التكليف.');

    const cleanType = String(data.assignmentType || '').trim();
    if (!this.isValidAssignmentType(cleanType)) {
      throw new Error('يرجى اختيار نوع التكليف (المسار الإلزامي / مقروء / مسموع / محفوظ).');
    }

    const parsedHours = this.parsePositiveHours(data.hours);
    if (parsedHours === null) {
      throw new Error('يرجى إدخال الوزن بالساعات كرقم موجب أكبر من صفر (مثال: 1.5 أو 3).');
    }

    const cleanLevel = String(data.level || '').trim();
    const cleanCategory = this.sanitizeCategory(data.category, cleanType);

    let subtasks = (Array.isArray(data.subtasks) ? data.subtasks : [])
      .filter(st => st && String(st.title || '').trim())
      .map((st, idx) => ({
        id: st.id || `sub_${newId}_${idx + 1}`,
        title: String(st.title).trim(),
        points: Number(st.points) || 0,
        ...(st.allowImageUpload ? { allowImageUpload: true } : {})
      }));

    if (subtasks.length === 0) {
      subtasks = [{
        id: `sub_${newId}_1`,
        title: `إنجاز ${cleanTitle}`,
        points: 100
      }];
    }

    const maxOrder = assignments.reduce((max, a) => Math.max(max, Number(a.order) || 0), 0);
    const isPublishedNow = data.published === true;

    const newAssignment = {
      id: newId,
      title: cleanTitle,
      assignmentType: cleanType,
      category: cleanCategory,
      hours: parsedHours,
      level: cleanLevel,
      published: isPublishedNow,
      order: Number.isFinite(Number(data.order)) ? Number(data.order) : (maxOrder + 1),
      description: String(data.description || '').trim(),
      sourceType: data.sourceType || (data.sourceUrl ? 'link' : 'none'),
      sourceUrl: String(data.sourceUrl || '').trim(),
      startDate: data.startDate || unified.startDate,
      endDate: data.endDate || unified.endDate,
      points: Number(data.points) || 100,
      active: data.active !== false,
      subtasks
    };

    if (auth.currentUser) {
      await setDoc(doc(db, 'assignments', newId), this.buildFirestorePayload(newAssignment));
    }

    const finalList = [...assignments, newAssignment];
    Storage.saveAssignments(finalList);
    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: finalList }));

    if (newAssignment.published !== false && newAssignment.active !== false) {
      NotificationService.triggerNewAssignmentNotification(newAssignment).catch(() => {});
    }
    return newAssignment;
  },

  /**
   * Update an existing assignment
   */
  async updateAssignment(id, data) {
    const assignments = await this.getAllAssignments();
    const index = assignments.findIndex(a => a.id === id);
    if (index === -1) throw new Error('التكليف غير موجود');

    const cleanTitle = String(data.title || '').trim();
    if (!cleanTitle) throw new Error('يرجى إدخال اسم التكليف.');

    const cleanType = String(data.assignmentType !== undefined ? data.assignmentType : assignments[index].assignmentType || '').trim();
    if (!this.isValidAssignmentType(cleanType)) {
      throw new Error('يرجى اختيار نوع التكليف من الأنواع المعتمدة (المسار الإلزامي / مقروء / مسموع / محفوظ).');
    }

    const parsedHours = this.parsePositiveHours(data.hours !== undefined ? data.hours : assignments[index].hours);
    if (parsedHours === null) {
      throw new Error('يرجى إدخال الوزن بالساعات كرقم موجب أكبر من صفر (مثال: 1.5 أو 3).');
    }

    const cleanLevel = String(data.level !== undefined ? data.level : (assignments[index].level || '')).trim();
    const rawCategory = data.category !== undefined ? data.category : (assignments[index].category || '');
    const cleanCategory = this.sanitizeCategory(rawCategory, cleanType);

    let subtasks = (Array.isArray(data.subtasks) ? data.subtasks : (assignments[index].subtasks || []))
      .filter(st => st && String(st.title || '').trim())
      .map((st, idx) => ({
        id: st.id || `sub_${id}_${idx + 1}`,
        title: String(st.title).trim(),
        points: Number(st.points) || 0,
        ...(st.allowImageUpload ? { allowImageUpload: true } : {})
      }));

    if (subtasks.length === 0) {
      subtasks = [{ id: `sub_${id}_1`, title: `إنجاز ${cleanTitle}`, points: 100 }];
    }

    const updatedAssignment = {
      ...assignments[index],
      title: cleanTitle,
      assignmentType: cleanType,
      category: cleanCategory,
      hours: parsedHours,
      level: cleanLevel,
      published: data.published !== undefined ? Boolean(data.published) : (assignments[index].published !== false),
      order: Number.isFinite(Number(data.order)) ? Number(data.order) : (Number(assignments[index].order) || (index + 1)),
      description: String(data.description !== undefined ? data.description : (assignments[index].description || '')).trim(),
      sourceType: data.sourceType || (data.sourceUrl ? 'link' : 'none'),
      sourceUrl: String(data.sourceUrl !== undefined ? data.sourceUrl : (assignments[index].sourceUrl || '')).trim(),
      startDate: data.startDate || assignments[index].startDate,
      endDate: data.endDate || assignments[index].endDate,
      points: Number(data.points) || assignments[index].points || 100,
      active: data.active !== undefined ? Boolean(data.active) : (assignments[index].active !== false),
      subtasks
    };

    if (auth.currentUser) {
      await setDoc(doc(db, 'assignments', id), this.buildFirestorePayload(updatedAssignment));
    }

    assignments[index] = updatedAssignment;
    Storage.saveAssignments(assignments);
    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: assignments }));
    return updatedAssignment;
  },

  /**
   * Delete assignment by ID
   */
  async deleteAssignment(id) {
    if (auth.currentUser) {
      await deleteDoc(doc(db, 'assignments', id));
    }
    let assignments = await this.getAllAssignments();
    assignments = assignments.filter(a => a.id !== id);
    Storage.saveAssignments(assignments);
    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: assignments }));
    return true;
  },

  /**
   * Toggle published/active visibility for a single assignment
   */
  async toggleActive(id) {
    const assignments = await this.getAllAssignments();
    const assignment = assignments.find(a => a.id === id);
    if (!assignment) throw new Error('التكليف غير موجود');

    if (assignment.published === false) {
      assignment.published = true;
      assignment.active = true;
    } else {
      assignment.active = !assignment.active;
    }

    Storage.saveAssignments(assignments);

    if (auth.currentUser) {
      try {
        await setDoc(doc(db, 'assignments', id), this.buildFirestorePayload(assignment));
      } catch (err) {
        console.warn('Firestore toggleActive notice:', err);
      }
    }

    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: assignments }));
    return this.isPublished(assignment);
  },

  /**
   * Explicitly set published/draft state for a single assignment
   */
  async setPublishedState(id, shouldPublish) {
    const assignments = await this.getAllAssignments();
    const index = assignments.findIndex(a => a.id === id);
    if (index === -1) throw new Error('التكليف غير موجود');

    const publishFlag = Boolean(shouldPublish);
    const updated = {
      ...assignments[index],
      published: publishFlag,
      active: publishFlag ? true : (assignments[index].active !== false)
    };

    if (auth.currentUser) {
      await setDoc(doc(db, 'assignments', id), this.buildFirestorePayload(updated));
    }

    assignments[index] = updated;
    Storage.saveAssignments(assignments);
    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: assignments }));
    return updated;
  },

  /**
   * Bulk set published/draft state for multiple assignments using batched Firestore writes
   */
  async bulkSetPublishedState(ids = [], shouldPublish = true) {
    const idSet = new Set((Array.isArray(ids) ? ids : []).filter(Boolean));
    if (idSet.size === 0) return { updatedCount: 0 };

    const assignments = await this.getAllAssignments();
    const publishFlag = Boolean(shouldPublish);
    const changed = [];

    const nextList = assignments.map(asg => {
      if (!idSet.has(asg.id)) return asg;
      const updated = {
        ...asg,
        published: publishFlag,
        active: publishFlag ? true : (asg.active !== false)
      };
      changed.push(updated);
      return updated;
    });

    if (changed.length === 0) return { updatedCount: 0 };

    if (auth.currentUser) {
      for (let i = 0; i < changed.length; i += 400) {
        const batch = writeBatch(db);
        const slice = changed.slice(i, i + 400);
        slice.forEach(item => {
          batch.set(doc(db, 'assignments', item.id), this.buildFirestorePayload(item));
        });
        await batch.commit();
      }
    }

    Storage.saveAssignments(nextList);
    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: nextList }));
    return { updatedCount: changed.length };
  },

  /**
   * Bulk update hours weight for multiple assignments using batched Firestore writes
   */
  async bulkUpdateHours(ids = [], rawHours) {
    const parsedHours = this.parsePositiveHours(rawHours);
    if (parsedHours === null) {
      throw new Error('يرجى إدخال وزن صحيح بالساعات (رقم موجب أكبر من صفر، مثال: 1.5 أو 3).');
    }

    const idSet = new Set((Array.isArray(ids) ? ids : []).filter(Boolean));
    if (idSet.size === 0) return { updatedCount: 0 };

    const assignments = await this.getAllAssignments();
    const changed = [];

    const nextList = assignments.map(asg => {
      if (!idSet.has(asg.id)) return asg;
      const updated = { ...asg, hours: parsedHours };
      changed.push(updated);
      return updated;
    });

    if (changed.length === 0) return { updatedCount: 0 };

    if (auth.currentUser) {
      for (let i = 0; i < changed.length; i += 400) {
        const batch = writeBatch(db);
        const slice = changed.slice(i, i + 400);
        slice.forEach(item => {
          batch.set(doc(db, 'assignments', item.id), this.buildFirestorePayload(item));
        });
        await batch.commit();
      }
    }

    Storage.saveAssignments(nextList);
    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: nextList }));
    return { updatedCount: changed.length, hours: parsedHours };
  },

  /**
   * Bulk delete multiple assignments using batched Firestore writes
   */
  async bulkDeleteAssignments(ids = []) {
    const idSet = new Set((Array.isArray(ids) ? ids : []).filter(Boolean));
    if (idSet.size === 0) return { deletedCount: 0 };

    const idArr = Array.from(idSet);
    if (auth.currentUser) {
      for (let i = 0; i < idArr.length; i += 400) {
        const batch = writeBatch(db);
        const slice = idArr.slice(i, i + 400);
        slice.forEach(id => {
          batch.delete(doc(db, 'assignments', id));
        });
        await batch.commit();
      }
    }

    const existing = await this.getAllAssignments();
    const remaining = existing.filter(a => !idSet.has(a.id));
    Storage.saveAssignments(remaining);
    window.dispatchEvent(new CustomEvent('assignments-updated', { detail: remaining }));
    return { deletedCount: idArr.length };
  },

  /**
   * Real-time subscription to assignments collection
   */
  subscribeToAssignments(callback) {
    if (assignmentsUnsubscribe) {
      assignmentsUnsubscribe();
      assignmentsUnsubscribe = null;
      assignmentsLiveSynced = false;
    }

    let lastAssignmentsHash = '';
    const buildHash = (records) => JSON.stringify(records.map(r =>
      `${r.id}:${r.title}:${r.assignmentType || ''}:${r.category || ''}:${r.level || ''}:${r.published !== false}:${r.active !== false}:${r.order || 0}:${r.points}:${r.startDate}:${r.endDate}:${(r.subtasks || []).length}:${r.updatedAt || ''}`
    ));

    try {
      assignmentsUnsubscribe = onSnapshot(collection(db, 'assignments'), (snapshot) => {
        const records = [];
        snapshot.forEach(docSnap => {
          records.push({ id: docSnap.id, ...docSnap.data() });
        });
        const sorted = this.sortAssignments(records);
        assignmentsLiveSynced = true;
        assignmentsLastFetchedAt = Date.now();

        const newHash = buildHash(sorted);
        if (newHash !== lastAssignmentsHash) {
          lastAssignmentsHash = newHash;
          Storage.saveAssignments(sorted);
          if (callback) callback(sorted);
        }
      }, () => {
        // Fallback silently to local cache without console noise
      });
    } catch (_) {
      // Handled silently
    }

    const handleLocalUpdate = () => {
      const records = this.sortAssignments(Storage.getAssignments() || []);
      const newHash = buildHash(records);
      if (newHash !== lastAssignmentsHash) {
        lastAssignmentsHash = newHash;
        if (callback) callback(records);
      }
    };
    window.addEventListener('assignments-updated', handleLocalUpdate);

    return () => {
      assignmentsLiveSynced = false;
      if (assignmentsUnsubscribe) {
        assignmentsUnsubscribe();
        assignmentsUnsubscribe = null;
      }
      window.removeEventListener('assignments-updated', handleLocalUpdate);
    };
  },

  /**
   * Empty catalog is valid in production; never re-seed deleted sample assignments automatically
   */
  async seedInitialFirestoreData() {
    return;
  }
};
