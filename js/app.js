/**
 * Main Application Orchestrator for Platform «مرحلة التأهيل»
 * Pure HTML, CSS & Vanilla JavaScript architecture.
 * Ready for future Firebase Authentication & Cloud Firestore integration.
 */

import { Storage } from './storage.js';
import { Auth } from './auth.js';
import { UserService } from './userService.js';
import { AssignmentService } from './assignmentService.js';
import { AssignmentRegistrationService } from './assignmentRegistrationService.js';
import { StudentRegistrationWizard } from './studentRegistrationWizard.js';
import { ProgressService } from './progressService.js';
import { StudentView } from './student.js';
import { SupervisorView } from './supervisor.js';
import { AttendanceView } from './attendance.js';
import { AttendanceService } from './attendanceService.js';
import { NotificationService } from './notificationService.js';
import { ExamPortalView } from './examPortal.js';
import { TechSupportService } from './techSupportService.js';
import { TechSupportView } from './techSupportView.js';
import { Utils } from './utils.js';

export const App = {
  currentUser: null,
  activeSection: 'home',

  async init() {
    Storage.init();
    TechSupportService.initGlobalErrorCapture();
    this.initPWAInstall();

    // Safe section refresh with modal guard, input protection, and debouncing
    let sectionRemountTimer = null;
    const safeMountCurrentSection = (allowedSections = []) => {
      // 1. Never re-mount if a modal is currently open or visible
      const openModal = document.querySelector('[id$="-modal"]:not(.hidden), [id$="-modal"][style*="display: flex"], [id$="-modal"][style*="display: block"]');
      if (openModal) return;

      // 2. Never re-mount if user is typing in an input/select/textarea
      const activeEl = document.activeElement;
      if (activeEl && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName)) {
        return;
      }

      // 3. Check section match
      if (allowedSections.length > 0 && !allowedSections.includes(this.activeSection)) {
        return;
      }

      // 4. Preserve General Supervisor Notifications & Active Exam Editing/Taking workspaces from disruptive full remounts
      if (this.activeSection === 'notifications' || (this.activeSection === 'dashboard' && SupervisorView.activeTab === 'notifications')) {
        return;
      }
      if (this.activeSection === 'exams' && (ExamPortalView.editingExam || ExamPortalView.activeStudentExamId)) {
        return;
      }

      clearTimeout(sectionRemountTimer);
      sectionRemountTimer = setTimeout(() => {
        // Re-check modal status right before remount
        const modalCheck = document.querySelector('[id$="-modal"]:not(.hidden), [id$="-modal"][style*="display: flex"], [id$="-modal"][style*="display: block"]');
        if (!modalCheck) {
          if (this.currentUser?.role === 'supervisor' && this.activeSection === 'dashboard' && document.getElementById('sup-content-body')) {
            SupervisorView.refreshLiveDataSilently();
          } else if (this.currentUser?.role === 'tech_support' && document.getElementById('ts-console-root')) {
            TechSupportView.refreshLiveDataSilently();
          } else {
            this.mountCurrentSection();
          }
        }
      }, 650);
    };

    // Setup role-based realtime subscriptions manager (Read-economy architecture)
    this.realtimeUnsubs = [];
    const setupSubscriptionsForUser = (user) => {
      // Clean up any existing listeners
      if (this.realtimeUnsubs && this.realtimeUnsubs.length > 0) {
        this.realtimeUnsubs.forEach(unsub => {
          try { if (typeof unsub === 'function') unsub(); } catch (_) {}
        });
        this.realtimeUnsubs = [];
      }

      if (!user) return;

      if (user.role === 'supervisor') {
        const u1 = UserService.subscribeToStudents(() => {
          safeMountCurrentSection(['students', 'assignments', 'hub', 'dashboard']);
        });
        const u2 = AssignmentService.subscribeToAssignments(() => {
          safeMountCurrentSection(['assignments', 'hub', 'dashboard']);
        });
        const u3 = ProgressService.subscribeToProgress(() => {
          safeMountCurrentSection(['students', 'hub', 'dashboard']);
        });
        const u4 = AttendanceService.subscribeToAttendance(() => {
          safeMountCurrentSection(['hub', 'dashboard']);
          if (window.AttendanceView && typeof window.AttendanceView.refreshDataSilently === 'function') {
            window.AttendanceView.refreshDataSilently();
          }
        });
        const u7 = AssignmentRegistrationService.subscribeToConfig(() => {
          safeMountCurrentSection(['assignments', 'hub', 'dashboard']);
        });
        const u8 = AssignmentRegistrationService.subscribeToAllRegistrations(() => {
          safeMountCurrentSection(['students', 'assignments', 'hub', 'dashboard']);
        });
        // Exams & submissions are fetched on-demand with TTL cache when opening the exams section
        this.realtimeUnsubs.push(u1, u2, u3, u4, u7, u8);
      } else if (user.role === 'tech_support') {
        // Read-economy mode for Tech Support console:
        // Avoid 5 permanent whole-collection onSnapshot listeners (which caused 2x startup reads
        // and continuous real-time update charges on every student action). Data loads once with
        // TTL caching, updates locally after every Tech Support action (0 reads), and refreshes
        // explicitly via the «تحديث» button.
      } else if (user.role === 'mahad_supervisor') {
        const triggerLivePortalRefresh = () => {
          const portalRoot = document.getElementById('mahad-portal-root');
          if (portalRoot) {
            const openModal = document.querySelector('[id$="-modal"]:not(.hidden), [id$="-modal"][style*="display: flex"], [id$="-modal"][style*="display: block"]');
            const activeEl = document.activeElement;
            const isTyping = activeEl && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activeEl.tagName);
            if (openModal || isTyping) return;

            clearTimeout(sectionRemountTimer);
            sectionRemountTimer = setTimeout(() => {
              const modalCheck = document.querySelector('[id$="-modal"]:not(.hidden), [id$="-modal"][style*="display: flex"], [id$="-modal"][style*="display: block"]');
              if (!modalCheck) {
                SupervisorView.refreshLiveDataSilently();
                window.dispatchEvent(new CustomEvent('app-sync-status', {
                  detail: { status: 'synced', lastSyncTime: new Date().toISOString() }
                }));
              }
            }, 650);
          } else {
            safeMountCurrentSection(['mahad_portal']);
          }
        };

        const u1 = UserService.subscribeToStudents(triggerLivePortalRefresh);
        const u2 = AssignmentService.subscribeToAssignments(triggerLivePortalRefresh);
        const u3 = ProgressService.subscribeToProgress(triggerLivePortalRefresh);
        const u4 = AttendanceService.subscribeToAttendance(triggerLivePortalRefresh);
        const u5 = AssignmentRegistrationService.subscribeToAllRegistrations(triggerLivePortalRefresh);
        const handleCrossTabStorage = (e) => {
          if (!e.key || e.key.startsWith('taheel_')) {
            triggerLivePortalRefresh();
          }
        };
        window.addEventListener('storage', handleCrossTabStorage);
        const uStorage = () => window.removeEventListener('storage', handleCrossTabStorage);
        this.realtimeUnsubs.push(u1, u2, u3, u4, u5, uStorage);
      } else if (user.role === 'attendance' || user.role === 'attendanceAdmin') {
        const uAtt = AttendanceService.subscribeToAttendance(() => {
          if (window.AttendanceView && typeof window.AttendanceView.refreshDataSilently === 'function') {
            window.AttendanceView.refreshDataSilently();
          }
        });
        this.realtimeUnsubs.push(uAtt);
      } else if (user.role === 'student') {
        // Read-economy mode for high-concurrency students:
        // Only keep 1-doc registration status listener (+ capped inbox listener below).
        // Catalog, config, attendance, achievements, and exams load once on-demand with IndexedDB + TTL cache.
        let isFirstRegSnap = true;
        const uAsgReg = AssignmentRegistrationService.subscribeToStudentRegistration(
          AssignmentRegistrationService.getEffectiveStudentUid(user),
          (reg) => {
            const isConfirmedServerReg = AssignmentRegistrationService.isEffectivelyConfirmed(reg);
            const isReopenedServerReg = AssignmentRegistrationService.isEffectivelyReopened(reg);
            if (isFirstRegSnap) {
              isFirstRegSnap = false;
              // Do NOT swallow a mismatch between live server registration state and painted UI:
              // - Confirmed on server while UI shows wizard -> restore assignments immediately
              // - Reopened on server while UI shows confirmed dashboard -> open edit wizard immediately
              const shouldSyncNow =
                (isConfirmedServerReg && !StudentView._hasEnrolledAssignments) ||
                (isReopenedServerReg && StudentView._hasEnrolledAssignments);
              if (!shouldSyncNow) {
                return;
              }
            }
            if (this.currentUser && this.activeSection === 'home') {
              safeMountCurrentSection(['home']);
            }
          }
        );
        this.realtimeUnsubs.push(uAsgReg);
      }

      // Subscribe to targeted notifications (bounded with limit) & sync existing device permission
      // Skip for tech_support since the Tech Support console has no notifications inbox UI
      if (user.role !== 'tech_support') {
        const uNotif = NotificationService.subscribeToUserNotifications(user, () => {
          this.updateHeaderNotifBadge();
        });
        this.realtimeUnsubs.push(uNotif);
        NotificationService.syncExistingPermissionIfGranted(user);
      }
    };

    // Setup global auth listener with user change protection
    let lastRenderedUserId = undefined;
    Auth.onAuthStateChanged((user) => {
      const newUserId = user ? (user.id || user.uid) : null;
      if (newUserId === lastRenderedUserId) {
        return; // Prevent duplicate re-renders if user session hasn't changed
      }
      lastRenderedUserId = newUserId;
      this.currentUser = user;
      ExamPortalView.clearTimers();
      ExamPortalView.activeStudentExamId = null;
      ExamPortalView.activeStudentViewResultId = null;
      ExamPortalView.editingExam = null;
      ExamPortalView._previewingExam = false;
      ExamPortalView._recentSubmissionByExam = {};
      ExamPortalView._recentExamSnapshotById = {};
      ExamPortalView._lastSubmittedHiddenExamTitle = '';
      ExamPortalView._setFocusedShellMode?.(false);
      StudentRegistrationWizard.closeAll();
      if (user) {
        if (user.role === 'supervisor') {
          if (!this.activeSection || this.activeSection === 'home') this.activeSection = 'hub';
        } else if (user.role === 'tech_support') {
          this.activeSection = 'tech_support';
        } else if (user.role === 'mahad_supervisor') {
          if (this.activeSection !== 'exams') this.activeSection = 'mahad_portal';
        } else if (user.role === 'attendance' || user.role === 'attendanceAdmin') {
          if (!this.activeSection || this.activeSection === 'home') this.activeSection = 'attendance';
        } else {
          if (this.activeSection !== 'exams') this.activeSection = 'home';
          if (this.activeSection === 'exams') {
            StudentView.checkBlockingRegistrationGate(user);
          }
        }
      }
      setupSubscriptionsForUser(user);
      this.render();
    });

    window.addEventListener('online', () => {
      const banner = document.getElementById('offline-network-banner');
      if (banner) banner.classList.add('hidden');
      Utils.showToast('تمت استعادة الاتصال بالإنترنت ✓', 'success', 2500);
    });

    window.addEventListener('offline', () => {
      const banner = document.getElementById('offline-network-banner');
      if (banner) banner.classList.remove('hidden');
      Utils.showToast('انقطع الاتصال — يعمل النظام محلياً مع الحفظ التلقائي', 'warning', 3500);
    });

    this.setupSupportModalEvents();

    window.addEventListener('notifications-inbox-updated', () => {
      this.updateHeaderNotifBadge();
    });
    window.addEventListener('storage', (e) => {
      if (e.key === 'taheel_notif_seen_ids_v1' || e.key === 'taheel_notif_dismissed_ids_v1') {
        this.updateHeaderNotifBadge();
      }
    });

    // Fast-boot watchdog: ensure "جارٍ تهيئة منصة مرحلة التأهيل..." never hangs if auth takes too long
    setTimeout(() => {
      const root = document.getElementById('app-root');
      if (lastRenderedUserId === undefined && root && root.innerHTML.includes('جارٍ تهيئة منصة مرحلة التأهيل')) {
        this.render();
      }
    }, 2500);
  },

  /**
   * Main render dispatcher
   */
  async render() {
    const root = document.getElementById('app-root');
    if (!root) return;

    if (!this.currentUser) {
      this.renderLoginScreen(root);
    } else {
      this.renderAuthenticatedApp(root);
    }
  },

  /**
   * Render Login Screen
   */
  renderLoginScreen(root) {
    const customLogo = Storage.getLogoUrl();

    const logoMarkup = `
      <div class="relative z-20 -mb-9 sm:-mb-10 flex justify-center pointer-events-none select-none">
        <div class="w-32 h-32 sm:w-36 sm:h-36 flex items-center justify-center drop-shadow-sm">
          <img src="${customLogo}" alt="شعار مرحلة التأهيل" class="w-full h-full object-contain" style="filter: none;" />
        </div>
      </div>
    `;

    root.innerHTML = `
      <div class="min-h-screen w-full grid place-items-center p-4 sm:p-6 md:p-8 islamic-bg-soft relative overflow-hidden">
        <div class="w-full max-w-[390px] sm:max-w-[400px] flex flex-col items-center my-auto relative z-10">
          <!-- Integrated Overlapping Official Logo Badge -->
          <div class="w-full relative z-20">
            ${logoMarkup}
          </div>

          <!-- Login Card with Clean Royal Blue & Balanced Spacing matching reference design -->
          <div id="login-card-container" class="w-full bg-white rounded-3xl border border-stone-200/90 shadow-xl shadow-slate-900/5 pt-12 sm:pt-14 px-6 sm:px-7 pb-6 sm:pb-7 space-y-5 relative z-10 text-slate-900 fade-in-card">
            <div class="text-center pt-1 pb-1">
              <h2 class="text-2xl sm:text-[26px] font-black text-slate-900 text-center tracking-tight leading-tight">تسجيل الدخول</h2>
              <p class="text-xs sm:text-[13px] font-semibold text-slate-600 mt-1.5 text-center leading-relaxed">حللتم أهلًا ووطأتم سهلًا ، حيّا الله رجال التأهيل</p>
            </div>

            <!-- Inline Error Banner (Hidden by default) -->
            <div id="login-error-banner" class="hidden p-3 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs flex items-center gap-2">
              <svg class="w-4 h-4 shrink-0 text-red-600" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
              <span id="login-error-text">حدث خطأ أثناء تسجيل الدخول</span>
            </div>

            <!-- Email & Password Form -->
            <form id="login-form" class="space-y-4">
              <div>
                <label for="login-email" class="block text-xs font-bold text-slate-800 mb-1.5 text-right">
                  البريد الإلكتروني
                </label>
                <div class="relative">
                  <!-- Mail Icon Prefix (Right side in RTL) -->
                  <div class="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none flex items-center justify-center">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M3 8l7.89 5.26a2 2 0 002.22 0L21 8M5 19h14a2 2 0 002-2V7a2 2 0 00-2-2H5a2 2 0 00-2 2v10a2 2 0 002 2z"/></svg>
                  </div>
                  <!-- Input with LTR content direction & Arabic-aligned placeholder -->
                  <input type="text" id="login-email" dir="ltr" inputmode="email" class="login-input w-full min-h-[48px] text-sm py-3 pr-11 pl-4 text-left rounded-2xl bg-white border border-stone-200 focus:outline-hidden transition-all text-slate-900 shadow-2xs" placeholder="أدخل بريدك الإلكتروني" required autocomplete="email">
                </div>
              </div>

              <div>
                <label for="login-password" class="block text-xs font-bold text-slate-800 mb-1.5 text-right">
                  كلمة المرور
                </label>
                <div class="relative">
                  <!-- Lock Icon Prefix (Right side in RTL) -->
                  <div class="absolute right-3.5 top-1/2 -translate-y-1/2 text-stone-400 pointer-events-none flex items-center justify-center">
                    <svg class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z"/></svg>
                  </div>
                  <!-- Password Input with LTR content & Arabic-aligned placeholder -->
                  <input type="password" id="login-password" dir="ltr" class="login-input w-full min-h-[48px] text-sm py-3 pr-11 pl-11 text-left rounded-2xl bg-white border border-stone-200 focus:outline-hidden transition-all text-slate-900 shadow-2xs" placeholder="أدخل كلمة المرور" required autocomplete="current-password">
                  <!-- Eye Show/Hide Toggle (Left side in RTL) -->
                  <button type="button" id="btn-toggle-password" class="absolute left-2.5 top-1/2 -translate-y-1/2 p-2 text-stone-400 hover:text-slate-800 rounded-lg focus:outline-hidden focus:ring-2 focus:ring-blue-600/30 transition-colors cursor-pointer" aria-label="إظهار كلمة المرور" aria-pressed="false" title="إظهار / إخفاء كلمة المرور">
                    <svg id="pwd-icon-show" class="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"/><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M2.458 12C3.732 7.943 7.523 5 12 5c4.478 0 8.268 2.943 9.542 7-1.274 4.057-5.064 7-9.542 7-4.477 0-8.268-2.943-9.542-7z"/></svg>
                    <svg id="pwd-icon-hide" class="w-4 h-4 hidden" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M13.875 18.825A10.05 10.05 0 0112 19c-4.478 0-8.268-2.943-9.543-7a9.97 9.97 0 011.563-3.029m5.858.908a3 3 0 114.243 4.243M9.878 9.878l4.242 4.242M9.88 9.88l-3.29-3.29m7.532 7.532l3.29 3.29M3 3l18 18"/></svg>
                  </button>
                </div>
              </div>

              <button type="submit" id="login-submit-btn" class="w-full min-h-[48px] py-3.5 px-4 rounded-2xl bg-[#1e3a8a] hover:bg-[#172554] active:scale-[0.99] text-white font-bold text-sm transition-all shadow-md shadow-blue-950/20 flex items-center justify-center gap-2 border border-[#1e3a8a] cursor-pointer focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-blue-700 focus-visible:ring-offset-2">
                <span id="login-submit-text">تسجيل الدخول</span>
                <svg id="login-submit-arrow" class="w-4 h-4 rotate-180" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3"/></svg>
              </button>
            </form>
          </div>

          <!-- Clean Footer with Direct Support Link & Install Prompt -->
          <div class="mt-6 sm:mt-7 text-center relative z-10 flex flex-col items-center gap-2">
            <button type="button" class="btn-pwa-install-action hidden text-xs font-bold text-blue-900 bg-blue-50/90 hover:bg-blue-100 border border-blue-200/90 px-3.5 py-2 rounded-xl items-center gap-1.5 transition-all shadow-2xs cursor-pointer active:scale-95" title="تثبيت تطبيق مرحلة التأهيل على الهاتف">
              <svg class="w-4 h-4 text-blue-700" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>
              <span>تثبيت «مرحلة التأهيل» على الهاتف</span>
            </button>
            <div class="text-sm font-semibold text-slate-700">منصة مرحلة التأهيل © 2026</div>
            <div class="flex items-center justify-center gap-3 flex-wrap">
              <button type="button" id="btn-login-support" class="text-xs text-[#1e3a8a] hover:text-[#172554] font-bold hover:underline cursor-pointer focus:outline-hidden rounded-md py-0.5">
                تواجه مشكلة في الدخول؟
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    // Hook Password Show/Hide toggle with proper accessibility states
    const togglePwdBtn = root.querySelector('#btn-toggle-password');
    const pwdInput = root.querySelector('#login-password');
    const iconShow = root.querySelector('#pwd-icon-show');
    const iconHide = root.querySelector('#pwd-icon-hide');

    if (togglePwdBtn && pwdInput) {
      togglePwdBtn.addEventListener('click', () => {
        const isPassword = pwdInput.type === 'password';
        if (isPassword) {
          pwdInput.type = 'text';
          iconShow.classList.add('hidden');
          iconHide.classList.remove('hidden');
          togglePwdBtn.setAttribute('aria-label', 'إخفاء كلمة المرور');
          togglePwdBtn.setAttribute('aria-pressed', 'true');
        } else {
          pwdInput.type = 'password';
          iconShow.classList.remove('hidden');
          iconHide.classList.add('hidden');
          togglePwdBtn.setAttribute('aria-label', 'إظهار كلمة المرور');
          togglePwdBtn.setAttribute('aria-pressed', 'false');
        }
      });
    }

    // Hook email & password form submission with loading state & tactile shake
    const form = root.querySelector('#login-form');
    const errBanner = root.querySelector('#login-error-banner');
    const errText = root.querySelector('#login-error-text');
    const cardContainer = root.querySelector('#login-card-container');
    const submitBtn = root.querySelector('#login-submit-btn');
    const submitText = root.querySelector('#login-submit-text');
    const submitArrow = root.querySelector('#login-submit-arrow');

    if (form) {
      form.addEventListener('submit', async (e) => {
        e.preventDefault();
        errBanner.classList.add('hidden');

        const email = document.getElementById('login-email').value.trim();
        const password = document.getElementById('login-password').value;

        // Set Loading State
        if (submitBtn) {
          submitBtn.disabled = true;
          submitBtn.classList.add('opacity-75', 'cursor-not-allowed');
        }
        if (submitArrow) submitArrow.classList.add('hidden');
        if (submitText) {
          submitText.innerHTML = `
            <span class="inline-flex items-center gap-2">
              <svg class="w-4 h-4 animate-spin text-white" viewBox="0 0 24 24" fill="none">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"></circle>
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8H4z"></path>
              </svg>
              <span>جارٍ تسجيل الدخول...</span>
            </span>
          `;
        }

        try {
          await Auth.loginWithEmail(email, password);
          Utils.showToast('تم تسجيل الدخول بنجاح', 'success');
        } catch (err) {
          // Reset Button State
          if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.classList.remove('opacity-75', 'cursor-not-allowed');
          }
          if (submitArrow) submitArrow.classList.remove('hidden');
          if (submitText) submitText.textContent = 'تسجيل الدخول';

          // Shake card animation for tactile feedback
          if (cardContainer) {
            cardContainer.classList.remove('shake-card');
            void cardContainer.offsetWidth; // trigger reflow
            cardContainer.classList.add('shake-card');
          }
          errText.textContent = err.message || 'فشل تسجيل الدخول، تحقق من البريد الإلكتروني وكلمة المرور.';
          errBanner.classList.remove('hidden');
          Utils.showToast(err.message || 'فشل تسجيل الدخول', 'error');
        }
      });
    }
  },

  /**
   * Render Main Application Shell
   */
  renderAuthenticatedApp(root) {
    const role = this.currentUser.role;
    const customLogo = Storage.getLogoUrl();

    let roleLabel = 'طالب';
    if (role === 'supervisor') {
      roleLabel = 'مشرف عام';
    } else if (role === 'tech_support') {
      roleLabel = 'الدعم الفني';
    } else if (role === 'mahad_supervisor') {
      roleLabel = 'مشرفو المحاضن';
    } else if (role === 'attendance' || role === 'attendanceAdmin') {
      roleLabel = 'مسؤول الحضور';
    }

    const headerLogoHtml = customLogo
      ? `<img src="${customLogo}" alt="الشعار" class="h-10 w-10 sm:h-14 sm:w-14 md:h-16 md:w-auto max-w-[120px] sm:max-w-[180px] rounded-xl object-contain bg-white border border-amber-200/60 p-1 shrink-0 shadow-2xs select-none pointer-events-none" />`
      : `<div class="w-10 h-10 sm:w-12 sm:h-12 rounded-xl bg-gradient-to-br from-blue-900 via-blue-950 to-blue-900 text-amber-300 flex items-center justify-center font-bold text-base sm:text-lg shrink-0 shadow-sm border border-amber-400/40 select-none pointer-events-none">ت</div>`;

    const colsClass = role === 'supervisor' ? 'grid-cols-5' : (role === 'student' || role === 'mahad_supervisor' ? 'grid-cols-2' : 'grid-cols-1');
    const showBottomNav = role === 'supervisor' || role === 'student' || role === 'mahad_supervisor';

    const showHeaderBack = role === 'supervisor' && this.activeSection !== 'hub';

    root.innerHTML = `
      <div id="app-shell-wrapper" class="min-h-screen flex flex-col site-pattern-bg text-slate-900 ${showBottomNav ? 'pb-24 md:pb-6' : 'pb-6'}">
        <!-- Top App Bar with Uniform max-w-5xl Architecture aligned with Content -->
        <header id="app-top-header" class="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-stone-200/80 px-3 sm:px-6 md:px-8 py-2.5 sm:py-3 shadow-xs">
          <div class="max-w-5xl mx-auto flex items-center justify-between gap-2 sm:gap-4">
            
            <!-- Zone 1: Back Arrow (sub-views) + Brand & Logo -->
            <div class="flex items-center gap-2 sm:gap-3 shrink-0 min-w-0">
              <button id="btn-header-back" type="button" class="${showHeaderBack ? 'flex' : 'hidden'} h-10 w-10 items-center justify-center rounded-xl text-slate-700 hover:text-blue-950 hover:bg-stone-100 active:scale-95 transition-all cursor-pointer shrink-0 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-600" aria-label="رجوع إلى الخيارات الرئيسية" title="رجوع إلى الخيارات الرئيسية">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M9 5l7 7-7 7"/></svg>
              </button>
              ${headerLogoHtml}
              <div class="flex flex-col justify-center shrink-0">
                <span class="text-base sm:text-lg md:text-xl font-black text-slate-900 tracking-tight leading-tight whitespace-nowrap">
                  مرحلة التأهيل
                </span>
                <span class="text-[10px] sm:text-xs mt-0.5 whitespace-nowrap font-bold text-[#92691f]">
                  دفعة التأهيل 48
                </span>
              </div>
            </div>

            <!-- Zone 2: Navigation Links for Desktop -->
            <div id="desktop-nav-links" class="hidden md:flex items-center gap-2">
              ${this.renderNavLinksHtml(role)}
            </div>

            <!-- Zone 3: Offline-Only Indicator & 3 Direct Header Action Icons -->
            <div class="flex items-center gap-1.5 sm:gap-2 shrink-0">
              <!-- Offline Status Pill (Hidden while online; shown ONLY on disconnect/error) -->
              <div id="global-sync-pill" class="${typeof navigator !== 'undefined' && !navigator.onLine ? 'flex' : 'hidden'} items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-50 border border-amber-300 text-[11px] font-bold text-amber-900 select-none shadow-2xs" title="لا يوجد اتصال بالإنترنت">
                <span id="global-sync-dot" class="inline-flex rounded-full h-2 w-2 bg-amber-600 shrink-0"></span>
                <span>غير متصل</span>
              </div>

              <!-- PWA Install Action Button (Auto-shows when installable on mobile) -->
              <button id="btn-pwa-install" type="button" class="btn-pwa-install-action hidden h-9 px-2.5 sm:px-3 items-center justify-center gap-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 active:scale-95 text-blue-900 border border-blue-200/90 shadow-2xs transition-all cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-500 shrink-0" aria-label="تثبيت مرحلة التأهيل" title="تثبيت تطبيق مرحلة التأهيل على هاتفك">
                <svg class="w-3.5 h-3.5 text-blue-700 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M4 16v1a3 3 0 003 3h10a3 3 0 003-3v-1m-4-4l-4 4m0 0l-4-4m4 4V4"/></svg>
                <span class="text-xs font-bold text-blue-900 hidden sm:inline">تثبيت</span>
              </button>

              <!-- 1. Notifications Bell Icon (Hidden for supervisor & tech_support) -->
              ${role !== 'supervisor' && role !== 'tech_support' ? `
                <button id="btn-header-notifications" type="button" class="relative h-9 w-9 sm:h-10 sm:w-10 flex items-center justify-center rounded-xl bg-stone-100/90 hover:bg-stone-200/80 active:scale-95 text-slate-700 hover:text-slate-950 border border-stone-200/90 shadow-2xs transition-all cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-600 shrink-0" aria-label="صندوق الإشعارات" title="صندوق الإشعارات">
                  <svg class="w-[18px] h-[18px] sm:w-5 sm:h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/>
                  </svg>
                  <span id="header-notif-ping" class="hidden pointer-events-none absolute -top-1.5 -left-1.5 h-5 w-5 rounded-full bg-rose-400 opacity-75 animate-ping"></span>
                  <span id="header-notif-badge" class="hidden pointer-events-none absolute -top-1.5 -left-1.5 min-w-[20px] h-5 px-1 rounded-full bg-rose-600 text-white text-[11px] font-black items-center justify-center shadow-sm ring-2 ring-white tabular-nums leading-none">0</span>
                </button>
              ` : ''}

              <!-- 2. More Menu (⋮) containing Logout -->
              <div class="relative shrink-0" id="header-more-wrap">
                <button
                  id="btn-header-more"
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded="false"
                  aria-controls="header-more-menu"
                  class="h-9 w-9 sm:h-10 sm:w-10 flex items-center justify-center rounded-xl bg-stone-100/90 hover:bg-stone-200/80 active:scale-95 text-slate-700 hover:text-slate-950 border border-stone-200/90 shadow-2xs transition-all cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-600"
                  aria-label="المزيد من الخيارات"
                  title="المزيد من الخيارات"
                >
                  <svg class="w-[18px] h-[18px] sm:w-5 sm:h-5" fill="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                    <circle cx="12" cy="5.5" r="1.75"/>
                    <circle cx="12" cy="12" r="1.75"/>
                    <circle cx="12" cy="18.5" r="1.75"/>
                  </svg>
                </button>
                <div
                  id="header-more-menu"
                  role="menu"
                  class="hidden absolute left-0 top-full mt-2 w-52 rounded-2xl bg-white border border-stone-200 shadow-xl py-1.5 z-50 text-right"
                >
                  <div class="px-3.5 py-2 border-b border-stone-100">
                    <div class="text-xs font-extrabold text-slate-900 truncate">${Utils.escapeHtml(this.currentUser?.name || '')}</div>
                    <div class="text-[11px] font-medium text-stone-500 mt-0.5">${roleLabel}</div>
                  </div>
                  <button
                    id="btn-logout"
                    type="button"
                    role="menuitem"
                    class="w-full px-3.5 py-2.5 min-h-[44px] flex items-center gap-2.5 text-xs font-bold text-rose-700 hover:bg-rose-50 transition-colors cursor-pointer text-right"
                  >
                    <svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                      <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1"/>
                    </svg>
                    <span>تسجيل الخروج</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </header>

        <!-- Offline / Slow Network Banner -->
        <div id="offline-network-banner" class="${typeof navigator !== 'undefined' && !navigator.onLine ? 'flex' : 'hidden'} bg-amber-600 text-white text-xs font-bold px-4 py-2 justify-center items-center gap-2 shadow-inner select-none transition-all">
          <svg class="w-4 h-4 shrink-0 animate-pulse" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M18.364 5.636a9 9 0 010 12.728m0 0l-2.829-2.829m2.829 2.829L21 21M15.536 8.464a5 5 0 010 7.072m0 0l-2.829-2.829m-4.243 4.243a9 9 0 01-12.728 0m0 0l2.829-2.829m-2.829 2.829L3 21M8.464 15.536a5 5 0 010-7.072m0 0l2.829 2.829"/></svg>
          <span>وضع عدم الاتصال / شبكة ضعيفة — يتم حفظ بياناتك ومزامنتها تلقائياً فور عودة الاتصال.</span>
        </div>

        <!-- Pull-to-Refresh Visual Indicator -->
        <div id="pull-to-refresh-indicator" class="overflow-hidden transition-all duration-200 flex items-center justify-center gap-2 text-xs font-bold text-blue-900 bg-stone-50/95 select-none" style="height: 0px; opacity: 0;" aria-live="polite">
          <svg id="ptr-spinner" class="w-4 h-4 text-blue-900 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15"/></svg>
          <span id="ptr-label">اسحب للتحديث</span>
        </div>

        <!-- Android & Apple iOS Notification Activation Prompt Host -->
        <div id="notif-activation-banner-host" class="max-w-5xl w-full mx-auto px-3 sm:px-6 md:px-8 empty:hidden pt-3 sm:pt-4"></div>

        <!-- Main Content Area with Perfectly Matched max-w-5xl Width -->
        <main class="flex-1 max-w-5xl w-full mx-auto px-3 sm:px-6 md:px-8 py-4 sm:py-6" id="main-view-container">
          <!-- Active view mounted here -->
        </main>

        <!-- Quiet Global Site Footer -->
        <footer id="app-global-footer" class="w-full max-w-5xl mx-auto px-4 py-5 mt-auto text-center relative z-10 border-t border-stone-200/70">
          <div class="text-xs font-medium text-stone-500">منصة مرحلة التأهيل © 2026</div>
        </footer>

        <!-- Mobile Bottom Navigation Bar (Shown for multi-tab supervisor view only) -->
        <nav id="mobile-bottom-nav" class="${showBottomNav ? 'md:hidden' : 'hidden'} fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-stone-200/90 shadow-lg px-2 py-1 bottom-nav-safe">
          <div class="grid ${colsClass} items-center justify-around max-w-md mx-auto">
            ${this.renderMobileTabsHtml(role)}
          </div>
        </nav>
      </div>
    `;

    if (this._headerMenuDocClickHandler) {
      document.removeEventListener('click', this._headerMenuDocClickHandler);
      this._headerMenuDocClickHandler = null;
    }

    // Header Back Arrow -> Return to Supervisor Hub
    root.querySelector('#btn-header-back')?.addEventListener('click', () => {
      this.switchSection('hub');
    });

    // Header More (⋮) Menu toggle & outside-click dismissal
    const moreBtn = root.querySelector('#btn-header-more');
    const moreMenu = root.querySelector('#header-more-menu');
    const closeMoreMenu = () => {
      if (!moreMenu || !moreBtn) return;
      moreMenu.classList.add('hidden');
      moreBtn.setAttribute('aria-expanded', 'false');
    };
    moreBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!moreMenu) return;
      const willOpen = moreMenu.classList.contains('hidden');
      moreMenu.classList.toggle('hidden', !willOpen);
      moreBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    });
    this._headerMenuDocClickHandler = (e) => {
      if (!e.target.closest?.('#header-more-wrap')) {
        closeMoreMenu();
      }
    };
    document.addEventListener('click', this._headerMenuDocClickHandler);

    // Hook Logout with confirmation
    const handleLogout = async () => {
      closeMoreMenu();
      const confirmed = await Utils.confirm('هل ترغب في تسجيل الخروج من المنصة؟', 'تأكيد تسجيل الخروج');
      if (confirmed) {
        await Auth.logout();
      }
    };

    root.querySelector('#btn-logout')?.addEventListener('click', handleLogout);
    root.querySelectorAll('.btn-trigger-logout').forEach(btn => {
      btn.addEventListener('click', handleLogout);
    });

    // Hook desktop nav clicks
    root.querySelectorAll('#desktop-nav-links .nav-link-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        this.switchSection(btn.dataset.section);
      });
    });

    // Hook mobile bottom nav clicks
    root.querySelectorAll('#mobile-bottom-nav .mobile-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (btn.dataset.section) {
          this.switchSection(btn.dataset.section);
        }
      });
    });

    // Hook Global Cloud Sync Pill & Indicator
    this.initGlobalSync(root);

    // Hook Header Notifications Bell & Activation Banner
    root.querySelector('#btn-header-notifications')?.addEventListener('click', () => {
      this.openNotificationsInboxModal();
    });
    this.updateHeaderNotifBadge();
    this.renderNotificationActivationBanner();

    this.mountCurrentSection();
  },

  /**
   * Initialize Offline-Only Indicator & Mobile Pull-to-Refresh
   */
  initGlobalSync(root) {
    const syncPill = root.querySelector('#global-sync-pill');

    const setOfflineVisible = (isOffline) => {
      if (!syncPill) return;
      syncPill.classList.toggle('hidden', !isOffline);
      syncPill.classList.toggle('flex', Boolean(isOffline));
    };

    // Reflect real network connectivity only (hidden when online)
    setOfflineVisible(typeof navigator !== 'undefined' && !navigator.onLine);

    if (this._syncOnlineHandler) window.removeEventListener('online', this._syncOnlineHandler);
    if (this._syncOfflineHandler) window.removeEventListener('offline', this._syncOfflineHandler);
    if (this._syncStatusHandler) window.removeEventListener('app-sync-status', this._syncStatusHandler);

    this._syncOnlineHandler = () => setOfflineVisible(false);
    this._syncOfflineHandler = () => setOfflineVisible(true);
    this._syncStatusHandler = (e) => {
      const st = e.detail?.status;
      if (st === 'error' && typeof navigator !== 'undefined' && !navigator.onLine) {
        setOfflineVisible(true);
      } else if (st === 'synced') {
        setOfflineVisible(typeof navigator !== 'undefined' && !navigator.onLine);
      }
    };

    window.addEventListener('online', this._syncOnlineHandler);
    window.addEventListener('offline', this._syncOfflineHandler);
    window.addEventListener('app-sync-status', this._syncStatusHandler);

    // Pull-to-refresh touch gesture (mobile)
    this.initPullToRefresh(root);
  },

  initPullToRefresh(root) {
    if (this._ptrCleanup) {
      try { this._ptrCleanup(); } catch (_) {}
      this._ptrCleanup = null;
    }

    const indicator = root.querySelector('#pull-to-refresh-indicator');
    const spinner = root.querySelector('#ptr-spinner');
    const label = root.querySelector('#ptr-label');
    if (!indicator) return;

    let startY = 0;
    let pullDist = 0;
    let isTracking = false;
    let isRefreshing = false;
    const THRESHOLD = 68;

    const resetIndicator = () => {
      indicator.style.height = '0px';
      indicator.style.opacity = '0';
      if (spinner) {
        spinner.classList.remove('animate-spin');
        spinner.style.transform = '';
      }
      if (label) label.textContent = 'اسحب للتحديث';
    };

    const onTouchStart = (e) => {
      if (isRefreshing || e.touches.length !== 1) return;
      if (window.scrollY > 2) return;
      if (ExamPortalView.activeStudentExamId || StudentRegistrationWizard.isOpen()) return;
      const openModal = document.querySelector('[id$="-modal"]:not(.hidden), [id$="-modal"][style*="display: flex"], [id$="-modal"][style*="display: block"]');
      if (openModal) return;
      startY = e.touches[0].clientY;
      pullDist = 0;
      isTracking = true;
    };

    const onTouchMove = (e) => {
      if (!isTracking || isRefreshing) return;
      if (window.scrollY > 2) {
        isTracking = false;
        resetIndicator();
        return;
      }
      const dy = e.touches[0].clientY - startY;
      if (dy <= 0) {
        pullDist = 0;
        resetIndicator();
        return;
      }
      pullDist = Math.min(110, dy * 0.52);
      if (pullDist > 8) {
        indicator.style.height = `${Math.round(pullDist * 0.55)}px`;
        indicator.style.opacity = String(Math.min(1, pullDist / THRESHOLD));
        if (spinner) spinner.style.transform = `rotate(${Math.round(pullDist * 3)}deg)`;
        if (label) label.textContent = pullDist >= THRESHOLD ? 'أفلت للتحديث' : 'اسحب للتحديث';
      }
    };

    const onTouchEnd = async () => {
      if (!isTracking || isRefreshing) return;
      isTracking = false;
      if (pullDist >= THRESHOLD) {
        isRefreshing = true;
        indicator.style.height = '40px';
        indicator.style.opacity = '1';
        if (spinner) spinner.classList.add('animate-spin');
        if (label) label.textContent = 'جارٍ التحديث...';
        try {
          if (this.currentUser) {
            await this.mountCurrentSection({ forceRefresh: true });
          }
        } catch (err) {
          Utils.showToast('تعذّر التحديث: ' + (err?.message || 'تحقق من الاتصال'), 'error');
        } finally {
          setTimeout(() => {
            isRefreshing = false;
            resetIndicator();
          }, 280);
        }
      } else {
        resetIndicator();
      }
    };

    document.addEventListener('touchstart', onTouchStart, { passive: true });
    document.addEventListener('touchmove', onTouchMove, { passive: true });
    document.addEventListener('touchend', onTouchEnd, { passive: true });
    document.addEventListener('touchcancel', onTouchEnd, { passive: true });

    this._ptrCleanup = () => {
      document.removeEventListener('touchstart', onTouchStart);
      document.removeEventListener('touchmove', onTouchMove);
      document.removeEventListener('touchend', onTouchEnd);
      document.removeEventListener('touchcancel', onTouchEnd);
    };
  },

  renderNavLinksHtml(role) {
    if (role === 'student') {
      const isHome = this.activeSection !== 'exams';
      const isExams = this.activeSection === 'exams';
      return `
        <div class="flex items-center gap-1.5 p-1 bg-stone-100/80 rounded-xl border border-stone-200/80">
          <button data-section="home" class="nav-link-btn px-3.5 py-1.5 rounded-lg transition-all font-bold text-xs ${isHome ? 'text-blue-950 bg-white shadow-2xs border border-stone-200/80' : 'text-stone-600 hover:text-slate-900'} cursor-pointer flex items-center gap-1.5 whitespace-nowrap">
            <svg class="w-3.5 h-3.5 ${isHome ? 'text-blue-900' : 'text-stone-400'} shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/></svg>
            <span>لوحة التكاليف</span>
          </button>
          <button data-section="exams" class="nav-link-btn px-3.5 py-1.5 rounded-lg transition-all font-bold text-xs ${isExams ? 'text-blue-950 bg-white shadow-2xs border border-stone-200/80' : 'text-stone-600 hover:text-slate-900'} cursor-pointer flex items-center gap-1.5 whitespace-nowrap">
            <svg class="w-3.5 h-3.5 ${isExams ? 'text-blue-900' : 'text-stone-400'} shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
            <span>بوابة الاختبارات</span>
          </button>
        </div>
      `;
    } else if (role === 'supervisor') {
      const isHub = this.activeSection === 'hub';
      const isDashboard = this.activeSection === 'dashboard';
      const isNotifications = this.activeSection === 'notifications';
      const isAttendance = this.activeSection === 'attendance';
      const isExams = this.activeSection === 'exams';
      return `
        <div class="flex items-center gap-1 p-1 bg-stone-100/80 rounded-xl border border-stone-200/80">
          <button data-section="hub" class="nav-link-btn px-2.5 py-1.5 rounded-lg transition-all font-bold text-xs ${isHub ? 'text-blue-900 bg-white shadow-2xs border border-stone-200/80' : 'text-stone-600 hover:text-slate-900'} cursor-pointer flex items-center gap-1.5 whitespace-nowrap" title="الخيارات الرئيسية">
            <svg class="w-3.5 h-3.5 text-amber-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z"/></svg>
            <span>الخيارات الرئيسية</span>
          </button>
          <button data-section="dashboard" class="nav-link-btn px-2.5 py-1.5 rounded-lg transition-all font-bold text-xs ${isDashboard ? 'text-blue-900 bg-white shadow-2xs border border-stone-200/80' : 'text-stone-600 hover:text-slate-900'} cursor-pointer flex items-center gap-1.5 whitespace-nowrap" title="لوحة المتابعة وبيانات الطلاب">
            <svg class="w-3.5 h-3.5 text-blue-700 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"/></svg>
            <span>لوحة المتابعة</span>
          </button>
          <button data-section="exams" class="nav-link-btn px-2.5 py-1.5 rounded-lg transition-all font-bold text-xs ${isExams ? 'text-blue-900 bg-white shadow-2xs border border-stone-200/80' : 'text-stone-600 hover:text-slate-900'} cursor-pointer flex items-center gap-1.5 whitespace-nowrap" title="بوابة الإختبارات والترتيب">
            <svg class="w-3.5 h-3.5 text-emerald-700 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
            <span>بوابة الإختبارات</span>
          </button>
          <button data-section="notifications" class="nav-link-btn px-2.5 py-1.5 rounded-lg transition-all font-bold text-xs ${isNotifications ? 'text-blue-900 bg-white shadow-2xs border border-stone-200/80' : 'text-stone-600 hover:text-slate-900'} cursor-pointer flex items-center gap-1.5 whitespace-nowrap" title="مركز إدارة الإشعارات والتنبيهات">
            <svg class="w-3.5 h-3.5 text-amber-600 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/></svg>
            <span>الإشعارات</span>
          </button>
          <button data-section="attendance" class="nav-link-btn px-2.5 py-1.5 rounded-lg transition-all font-bold text-xs ${isAttendance ? 'text-blue-900 bg-white shadow-2xs border border-stone-200/80' : 'text-stone-600 hover:text-slate-900'} cursor-pointer flex items-center gap-1.5 whitespace-nowrap" title="سجل الحضور الأسبوعي">
            <svg class="w-3.5 h-3.5 text-sky-700 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"/></svg>
            <span>الحضور</span>
          </button>
        </div>
      `;
    } else if (role === 'mahad_supervisor') {
      const isPortal = this.activeSection !== 'exams';
      const isExams = this.activeSection === 'exams';
      return `
        <div class="flex items-center gap-1.5 p-1 bg-stone-100/80 rounded-xl border border-stone-200/80">
          <button data-section="mahad_portal" class="nav-link-btn px-3.5 py-1.5 rounded-lg transition-all font-bold text-xs ${isPortal ? 'text-blue-900 bg-white shadow-2xs border border-stone-200/80' : 'text-stone-600 hover:text-slate-900'} cursor-pointer flex items-center gap-1.5 whitespace-nowrap">
            <svg class="w-3.5 h-3.5 text-blue-800 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"/></svg>
            <span>الإحصائيات المباشرة</span>
          </button>
          <button data-section="exams" class="nav-link-btn px-3.5 py-1.5 rounded-lg transition-all font-bold text-xs ${isExams ? 'text-blue-900 bg-white shadow-2xs border border-stone-200/80' : 'text-stone-600 hover:text-slate-900'} cursor-pointer flex items-center gap-1.5 whitespace-nowrap">
            <svg class="w-3.5 h-3.5 text-emerald-700 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
            <span>ترتيب الإختبارات</span>
          </button>
        </div>
      `;
    } else if (role === 'tech_support') {
      return '';
    } else if (role === 'attendance' || role === 'attendanceAdmin') {
      return `
        <div class="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-sky-50 text-sky-900 border border-sky-200/90 font-bold text-xs sm:text-sm shadow-2xs">
          <svg class="w-4 h-4 text-sky-700" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"/></svg>
          <span>سجل رصد الحضور (الأحد، الثلاثاء، والخميسية)</span>
        </div>
      `;
    }
    return '';
  },

  renderMobileTabsHtml(role) {
    if (role === 'supervisor') {
      const isHub = this.activeSection === 'hub';
      const isDashboard = this.activeSection === 'dashboard';
      const isNotifications = this.activeSection === 'notifications';
      const isAttendance = this.activeSection === 'attendance';
      const isExams = this.activeSection === 'exams';
      return `
        <button data-section="hub" class="mobile-tab-btn min-h-[48px] flex flex-col items-center justify-center py-1 ${isHub ? 'text-blue-900 font-extrabold' : 'text-stone-500 hover:text-slate-900'} active:scale-95 transition-transform cursor-pointer">
          <div class="p-1 rounded-xl ${isHub ? 'bg-blue-50 text-blue-900 shadow-2xs' : ''}">
            <svg class="w-5 h-5 ${isHub ? 'text-blue-900' : 'text-stone-400'}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M4 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2V6zM14 6a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2V6zM4 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2H6a2 2 0 01-2-2v-2zM14 16a2 2 0 012-2h2a2 2 0 012 2v2a2 2 0 01-2 2h-2a2 2 0 01-2-2v-2z"/></svg>
          </div>
          <span class="text-[10px] mt-0.5 whitespace-nowrap ${isHub ? 'font-black text-blue-950' : 'font-medium'}">الرئيسية</span>
        </button>

        <button data-section="dashboard" class="mobile-tab-btn min-h-[48px] flex flex-col items-center justify-center py-1 ${isDashboard ? 'text-blue-900 font-extrabold' : 'text-stone-500 hover:text-slate-900'} active:scale-95 transition-transform cursor-pointer">
          <div class="p-1 rounded-xl ${isDashboard ? 'bg-blue-50 text-blue-900 shadow-2xs' : ''}">
            <svg class="w-5 h-5 ${isDashboard ? 'text-blue-900' : 'text-stone-400'}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"/></svg>
          </div>
          <span class="text-[10px] mt-0.5 whitespace-nowrap ${isDashboard ? 'font-black text-blue-950' : 'font-medium'}">لوحة المتابعة</span>
        </button>

        <button data-section="exams" class="mobile-tab-btn min-h-[48px] flex flex-col items-center justify-center py-1 ${isExams ? 'text-emerald-900 font-extrabold' : 'text-stone-500 hover:text-slate-900'} active:scale-95 transition-transform cursor-pointer">
          <div class="p-1 rounded-xl ${isExams ? 'bg-emerald-50 text-emerald-800 shadow-2xs' : ''}">
            <svg class="w-5 h-5 ${isExams ? 'text-emerald-800' : 'text-stone-400'}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
          </div>
          <span class="text-[10px] mt-0.5 whitespace-nowrap ${isExams ? 'font-black text-emerald-950' : 'font-medium'}">الاختبارات</span>
        </button>

        <button data-section="attendance" class="mobile-tab-btn min-h-[48px] flex flex-col items-center justify-center py-1 ${isAttendance ? 'text-blue-900 font-extrabold' : 'text-stone-500 hover:text-slate-900'} active:scale-95 transition-transform cursor-pointer">
          <div class="p-1 rounded-xl ${isAttendance ? 'bg-blue-50 text-blue-900 shadow-2xs' : ''}">
            <svg class="w-5 h-5 ${isAttendance ? 'text-blue-900' : 'text-stone-400'}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4"/></svg>
          </div>
          <span class="text-[10px] mt-0.5 whitespace-nowrap ${isAttendance ? 'font-black text-blue-950' : 'font-medium'}">التحضير</span>
        </button>

        <button data-section="notifications" class="mobile-tab-btn min-h-[48px] flex flex-col items-center justify-center py-1 ${isNotifications ? 'text-blue-900 font-extrabold' : 'text-stone-500 hover:text-slate-900'} active:scale-95 transition-transform cursor-pointer">
          <div class="relative p-1 rounded-xl ${isNotifications ? 'bg-blue-50 text-blue-900 shadow-2xs' : ''}">
            <svg class="w-5 h-5 ${isNotifications ? 'text-blue-900' : 'text-stone-400'}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/></svg>
            <span id="bottom-nav-notif-badge" class="hidden pointer-events-none absolute -top-1 -left-1 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[10px] font-black items-center justify-center shadow-2xs ring-2 ring-white tabular-nums leading-none">0</span>
          </div>
          <span class="text-[10px] mt-0.5 whitespace-nowrap ${isNotifications ? 'font-black text-blue-950' : 'font-medium'}">الإشعارات</span>
        </button>
      `;
    } else if (role === 'student') {
      const isHome = this.activeSection !== 'exams';
      const isExams = this.activeSection === 'exams';
      return `
        <button data-section="home" class="mobile-tab-btn min-h-[48px] flex flex-col items-center justify-center py-1 ${isHome ? 'text-blue-900 font-extrabold' : 'text-stone-500 hover:text-slate-900'} active:scale-95 transition-transform cursor-pointer">
          <div class="p-1 rounded-xl ${isHome ? 'bg-blue-50 text-blue-900 shadow-2xs' : ''}">
            <svg class="w-5 h-5 ${isHome ? 'text-blue-900' : 'text-stone-400'}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2"/></svg>
          </div>
          <span class="text-[11px] mt-0.5 whitespace-nowrap ${isHome ? 'font-black text-blue-950' : 'font-medium'}">لوحة التكاليف</span>
        </button>

        <button data-section="exams" class="mobile-tab-btn min-h-[48px] flex flex-col items-center justify-center py-1 ${isExams ? 'text-blue-950 font-extrabold' : 'text-stone-500 hover:text-slate-900'} active:scale-95 transition-transform cursor-pointer">
          <div class="p-1 rounded-xl ${isExams ? 'bg-blue-50 text-blue-900 shadow-2xs' : ''}">
            <svg class="w-5 h-5 ${isExams ? 'text-blue-900' : 'text-stone-400'}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
          </div>
          <span class="text-[11px] mt-0.5 whitespace-nowrap ${isExams ? 'font-black text-blue-950' : 'font-medium'}">بوابة الاختبارات</span>
        </button>
      `;
    } else if (role === 'mahad_supervisor') {
      const isPortal = this.activeSection !== 'exams';
      const isExams = this.activeSection === 'exams';
      return `
        <button data-section="mahad_portal" class="mobile-tab-btn min-h-[48px] flex flex-col items-center justify-center py-1 ${isPortal ? 'text-blue-950 font-extrabold' : 'text-stone-500 hover:text-slate-900'} active:scale-95 transition-transform cursor-pointer">
          <div class="p-1 rounded-xl ${isPortal ? 'bg-blue-50 text-blue-900 shadow-2xs' : ''}">
            <svg class="w-5 h-5 ${isPortal ? 'text-blue-900' : 'text-stone-400'}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z"/></svg>
          </div>
          <span class="text-[11px] mt-0.5 whitespace-nowrap ${isPortal ? 'font-black text-blue-950' : 'font-medium'}">الإحصائيات</span>
        </button>

        <button data-section="exams" class="mobile-tab-btn min-h-[48px] flex flex-col items-center justify-center py-1 ${isExams ? 'text-blue-950 font-extrabold' : 'text-stone-500 hover:text-slate-900'} active:scale-95 transition-transform cursor-pointer">
          <div class="p-1 rounded-xl ${isExams ? 'bg-blue-50 text-blue-900 shadow-2xs' : ''}">
            <svg class="w-5 h-5 ${isExams ? 'text-blue-900' : 'text-stone-400'}" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z"/></svg>
          </div>
          <span class="text-[11px] mt-0.5 whitespace-nowrap ${isExams ? 'font-black text-blue-950' : 'font-medium'}">الاختبارات</span>
        </button>
      `;
    }
    return '';
  },

  switchSection(section) {
    if (section !== 'exams') {
      ExamPortalView.clearTimers();
      ExamPortalView._setFocusedShellMode?.(false);
    }
    StudentRegistrationWizard.closeAll();
    this.activeSection = section;
    // Re-render desktop nav to reflect active states accurately
    const navContainer = document.getElementById('desktop-nav-links');
    if (navContainer && this.currentUser) {
      navContainer.innerHTML = this.renderNavLinksHtml(this.currentUser.role);
      navContainer.querySelectorAll('.nav-link-btn').forEach(btn => {
        btn.addEventListener('click', () => {
          this.switchSection(btn.dataset.section);
        });
      });
    }

    // Re-render mobile nav as well
    const mobileNavContainer = document.getElementById('mobile-bottom-nav');
    if (mobileNavContainer && this.currentUser) {
      const role = this.currentUser.role;
      const showBottomNav = role === 'supervisor' || role === 'student' || role === 'mahad_supervisor';
      const colsClass = role === 'supervisor' ? 'grid-cols-5' : 'grid-cols-2';
      mobileNavContainer.className = `${showBottomNav ? 'md:hidden' : 'hidden'} fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-stone-200/90 shadow-lg px-2 py-1 bottom-nav-safe`;

      if (showBottomNav) {
        mobileNavContainer.innerHTML = `
          <div class="grid ${colsClass} items-center justify-around max-w-md mx-auto">
            ${this.renderMobileTabsHtml(role)}
          </div>
        `;
        mobileNavContainer.querySelectorAll('.mobile-tab-btn').forEach(btn => {
          btn.addEventListener('click', () => {
            if (btn.dataset.section) {
              this.switchSection(btn.dataset.section);
            }
          });
        });
      }
    }

    this.mountCurrentSection();
  },

  /**
   * Mount the active view based on role and activeSection
   */
  async mountCurrentSection({ forceRefresh = false } = {}) {
    const container = document.getElementById('main-view-container');
    if (!container || !this.currentUser) return;

    const role = this.currentUser.role;

    // Update header back arrow visibility
    const headerBackBtn = document.getElementById('btn-header-back');
    if (headerBackBtn) {
      const showBack = role === 'supervisor' && this.activeSection !== 'hub';
      headerBackBtn.classList.toggle('hidden', !showBack);
      headerBackBtn.classList.toggle('flex', showBack);
    }

    // Hide global footer on notifications section to keep mobile screen clutter-free
    const globalFooter = document.getElementById('app-global-footer');
    if (globalFooter) {
      globalFooter.classList.toggle('hidden', role === 'supervisor' && this.activeSection === 'notifications');
    }

    if (this.activeSection !== 'exams' || (!ExamPortalView.editingExam && !ExamPortalView.activeStudentExamId)) {
      ExamPortalView._setFocusedShellMode?.(false);
    }

    // Security guard: Student cannot access supervisor or attendance
    if (role === 'student') {
      if (this.activeSection === 'exams') {
        await ExamPortalView.renderStudentPortal(container, this.currentUser);
      } else {
        this.activeSection = 'home';
        await StudentView.render(container, this.currentUser, { forceRefresh });
      }
    } else if (role === 'mahad_supervisor') {
      // Dedicated Live Statistics & Exam Rankings Portal exclusively for Mahad Supervisors
      if (this.activeSection === 'exams') {
        await ExamPortalView.renderSupervisorPortal(container, this.currentUser);
      } else {
        this.activeSection = 'mahad_portal';
        await SupervisorView.renderMahadSupervisorsPortal(container, { forceRefresh });
      }
    } else if (role === 'tech_support') {
      // Dedicated Technical Support Console
      this.activeSection = 'tech_support';
      await TechSupportView.render(container, this.currentUser, { forceRefresh });
    } else if (role === 'attendance' || role === 'attendanceAdmin') {
      // Security guard: Attendance officer is strictly directed to attendance only, never to hub or student data
      this.activeSection = 'attendance';
      await AttendanceView.render(container);
    } else if (role === 'supervisor') {
      if (this.activeSection === 'attendance') {
        container.innerHTML = `<div id="sup-sub-view-mount"></div>`;
        const subContainer = document.getElementById('sup-sub-view-mount');
        await AttendanceView.render(subContainer);
      } else if (this.activeSection === 'dashboard') {
        container.innerHTML = `<div id="sup-sub-view-mount"></div>`;
        const subContainer = document.getElementById('sup-sub-view-mount');
        await SupervisorView.render(subContainer, { forceRefresh });
      } else if (this.activeSection === 'exams') {
        container.innerHTML = `<div id="sup-sub-view-mount"></div>`;
        const subContainer = document.getElementById('sup-sub-view-mount');
        await ExamPortalView.renderSupervisorPortal(subContainer, this.currentUser);
      } else if (this.activeSection === 'notifications') {
        container.innerHTML = `<div id="sup-sub-view-mount"></div>`;
        const subContainer = document.getElementById('sup-sub-view-mount');
        await SupervisorView.renderStandaloneNotifications(subContainer);
      } else {
        // Default to hub
        this.activeSection = 'hub';
        if (headerBackBtn) {
          headerBackBtn.classList.add('hidden');
          headerBackBtn.classList.remove('flex');
        }
        await this.renderSupervisorHub(container);
      }
    }

    // Attach mobile role button listeners if present
    document.querySelectorAll('.btn-trigger-logout, #mobile-logout-btn').forEach(btn => {
      btn.addEventListener('click', async () => {
        const confirmed = await Utils.confirm('هل ترغب في تسجيل الخروج من المنصة؟', 'تأكيد تسجيل الخروج');
        if (confirmed) {
          await Auth.logout();
        }
      });
    });
  },

  /**
   * Render Supervisor Portal Hub: The Two Refined Gateway Cards
   * 1) «التحضير»
   * 2) «غرفة القيادة»
   */
  async renderSupervisorHub(container) {
    // Instant cache read for 0ms transition back to main options
    const localUsers = Storage.getUsers() || [];
    const localStudents = localUsers.filter(u => u && u.role === 'student');
    const studentCount = localStudents.length > 0 ? localStudents.length : 54;

    container.innerHTML = `
      <div class="max-w-5xl mx-auto space-y-6">
        <!-- Light Executive Hero Banner with High Contrast and Quick Status Metrics -->
        <section class="bg-white rounded-3xl p-5 sm:p-7 border border-stone-200/90 shadow-sm relative overflow-hidden">
          <div class="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-5">
            <div class="space-y-1.5">
              <div class="flex items-center gap-2 mb-1">
                <span class="text-xs font-bold text-blue-900 bg-blue-50 px-3 py-1 rounded-full border border-blue-200/80 flex items-center gap-1.5 shadow-2xs">
                  <span class="w-2 h-2 rounded-full bg-blue-700"></span>
                  <span>بوابة المشرف العام</span>
                </span>
              </div>
              <h1 class="text-xl sm:text-2xl lg:text-3xl font-black text-slate-900 tracking-tight">
                مرحبًا بك، ${Utils.escapeHtml(this.currentUser?.name || 'أخي المشرف')}
              </h1>
              <p class="text-xs sm:text-sm text-slate-600 font-medium">
                متابعة مثمرة لتقدم التكاليف و الحضور لمرحلة التأهيل
              </p>
            </div>

            <!-- Quick Metrics Strip for Executive Glance -->
            <div class="flex items-center gap-2.5 sm:gap-3 flex-wrap shrink-0">
              <div class="bg-stone-50 border border-stone-200/90 px-3.5 py-2.5 rounded-2xl text-center min-w-[90px] shadow-2xs">
                <span class="text-[10px] text-slate-500 font-bold block">المحاضن</span>
                <span class="text-sm font-black text-blue-950">7 محاضن</span>
              </div>
              <div class="bg-stone-50 border border-stone-200/90 px-3.5 py-2.5 rounded-2xl text-center min-w-[90px] shadow-2xs">
                <span class="text-[10px] text-slate-500 font-bold block">الطلاب الحاليين</span>
                <span id="hub-student-count-metric" class="text-sm font-black text-blue-950">${studentCount} طالب</span>
              </div>
            </div>
          </div>
        </section>

        <!-- The Four Gateway Cards Grid: Balanced 2x2 Executive Grid -->
        <div class="grid grid-cols-1 md:grid-cols-2 gap-5 lg:gap-6 pt-1">
          
          <!-- Big Card 1: التحضير (Right side in RTL) -->
          <div id="hub-card-attendance" class="group relative bg-white hover:bg-gradient-to-b hover:from-white hover:to-sky-50/40 rounded-3xl p-6 sm:p-7 border border-stone-200/90 hover:border-sky-400 shadow-md hover:shadow-xl hover:-translate-y-1 transition-all duration-200 cursor-pointer flex flex-col justify-between">
            <div class="space-y-4">
              <!-- Card Top Header -->
              <div class="flex items-center justify-between">
                <div class="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-br from-sky-500 to-blue-800 text-white flex items-center justify-center shadow-md shadow-sky-500/20 group-hover:scale-105 transition-transform shrink-0">
                  <svg class="w-7 h-7 sm:w-8 sm:h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
                  </svg>
                </div>
              </div>

              <div>
                <h2 class="text-xl sm:text-2xl font-black text-slate-900 group-hover:text-blue-900 transition-colors">
                  التحضير
                </h2>
                <p class="text-xs sm:text-sm text-slate-600 mt-2 leading-relaxed">
                  رصد حضور الطلّاب للقاءات و الخميسيات مع ميزة التقويم لتسهيل الرجوع للمعلومات.
                </p>
              </div>
            </div>

            <!-- Unified Solid Royal Action Button -->
            <div class="pt-6">
              <button type="button" id="btn-hub-goto-attendance" class="w-full min-h-[46px] py-3.5 px-5 rounded-2xl bg-blue-900 hover:bg-blue-950 active:scale-[0.99] text-white font-bold text-sm shadow-md shadow-blue-950/15 group-hover:shadow-lg flex items-center justify-center gap-2 transition-all cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2">
                <span>الانتقال إلى التحضير</span>
                <svg class="w-4 h-4 rotate-180 group-hover:-translate-x-1.5 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3"/></svg>
              </button>
            </div>
          </div>

          <!-- Big Card 2: غرفة القيادة (Center in RTL) -->
          <div id="hub-card-command" class="group relative bg-white hover:bg-gradient-to-b hover:from-white hover:to-amber-50/40 rounded-3xl p-6 sm:p-7 border border-stone-200/90 hover:border-amber-400 shadow-md hover:shadow-xl hover:-translate-y-1 transition-all duration-200 cursor-pointer flex flex-col justify-between">
            <div class="space-y-4">
              <!-- Card Top Header -->
              <div class="flex items-center justify-between">
                <div class="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-br from-slate-900 to-blue-950 text-amber-300 flex items-center justify-center shadow-md shadow-slate-950/20 group-hover:scale-105 transition-transform border border-amber-400/30 shrink-0">
                  <svg class="w-7 h-7 sm:w-8 sm:h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z" />
                  </svg>
                </div>
              </div>

              <div>
                <h2 class="text-xl sm:text-2xl font-black text-slate-900 group-hover:text-blue-950 transition-colors">
                  لوحة المتابعة
                </h2>
                <p class="text-xs sm:text-sm text-slate-600 mt-2 leading-relaxed">
                  متابعة سجلات الطلاب، ومقارنة أداء المحاضن، ونسب إنجاز التكاليف والمهام.
                </p>
              </div>
            </div>

            <!-- Unified Solid Royal Action Button -->
            <div class="pt-6">
              <button type="button" id="btn-hub-goto-command" class="w-full min-h-[46px] py-3.5 px-5 rounded-2xl bg-blue-900 hover:bg-blue-950 active:scale-[0.99] text-white font-bold text-sm shadow-md shadow-blue-950/15 group-hover:shadow-lg flex items-center justify-center gap-2 transition-all cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2">
                <span>الدخول إلى لوحة المتابعة</span>
                <svg class="w-4 h-4 rotate-180 group-hover:-translate-x-1.5 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3"/></svg>
              </button>
            </div>
          </div>

          <!-- Big Card 3: الإشعارات (3rd section right after غرفة القيادة) -->
          <div id="hub-card-notifications" class="group relative bg-white hover:bg-gradient-to-b hover:from-white hover:to-amber-50/40 rounded-3xl p-6 sm:p-7 border border-stone-200/90 hover:border-amber-400 shadow-md hover:shadow-xl hover:-translate-y-1 transition-all duration-200 cursor-pointer flex flex-col justify-between">
            <div class="space-y-4">
              <!-- Card Top Header -->
              <div class="flex items-center justify-between">
                <div class="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-br from-amber-500 to-amber-700 text-white flex items-center justify-center shadow-md shadow-amber-500/20 group-hover:scale-105 transition-transform shrink-0">
                  <svg class="w-7 h-7 sm:w-8 sm:h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
                  </svg>
                </div>
              </div>

              <div>
                <h2 class="text-xl sm:text-2xl font-black text-slate-900 group-hover:text-blue-950 transition-colors">
                  الإشعارات
                </h2>
                <p class="text-xs sm:text-sm text-slate-600 mt-2 leading-relaxed">
                  إرسال التنبيهات المخصصة للطلاب، وضبط الإشعارات التلقائية، ومتابعة سجل الإرسال والأجهزة المفعّلة.
                </p>
              </div>
            </div>

            <!-- Unified Solid Royal Action Button -->
            <div class="pt-6">
              <button type="button" id="btn-hub-goto-notifications" class="w-full min-h-[46px] py-3.5 px-5 rounded-2xl bg-blue-900 hover:bg-blue-950 active:scale-[0.99] text-white font-bold text-sm shadow-md shadow-blue-950/15 group-hover:shadow-lg flex items-center justify-center gap-2 transition-all cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2">
                <span>الدخول إلى الإشعارات</span>
                <svg class="w-4 h-4 rotate-180 group-hover:-translate-x-1.5 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3"/></svg>
              </button>
            </div>
          </div>

          <!-- Big Card 4: بوابة الإختبارات -->
          <div id="hub-card-exams" class="group relative bg-white hover:bg-gradient-to-b hover:from-white hover:to-emerald-50/40 rounded-3xl p-6 sm:p-7 border border-stone-200/90 hover:border-emerald-400 shadow-md hover:shadow-xl hover:-translate-y-1 transition-all duration-200 cursor-pointer flex flex-col justify-between">
            <div class="space-y-4">
              <!-- Card Top Header -->
              <div class="flex items-center justify-between">
                <div class="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-br from-emerald-600 to-teal-800 text-white flex items-center justify-center shadow-md shadow-emerald-600/20 group-hover:scale-105 transition-transform shrink-0">
                  <svg class="w-7 h-7 sm:w-8 sm:h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
                  </svg>
                </div>
              </div>

              <div>
                <h2 class="text-xl sm:text-2xl font-black text-slate-900 group-hover:text-emerald-950 transition-colors">
                  بوابة الإختبارات
                </h2>
                <p class="text-xs sm:text-sm text-slate-600 mt-2 leading-relaxed">
                  إعداد اختبارات التكاليف مع إحصائيات المجتازين
                </p>
              </div>
            </div>

            <!-- Unified Solid Royal Action Button -->
            <div class="pt-6">
              <button type="button" id="btn-hub-goto-exams" class="w-full min-h-[46px] py-3.5 px-5 rounded-2xl bg-blue-900 hover:bg-blue-950 active:scale-[0.99] text-white font-bold text-sm shadow-md shadow-blue-950/15 group-hover:shadow-lg flex items-center justify-center gap-2 transition-all cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2">
                <span>الدخول إلى بوابة الإختبارات</span>
                <svg class="w-4 h-4 rotate-180 group-hover:-translate-x-1.5 transition-transform" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M14 5l7 7m0 0l-7 7m7-7H3"/></svg>
              </button>
            </div>
          </div>

          <!-- Big Card 5: البوصلة القرآنية (رصاصي أنيق) -->
          <div id="hub-card-quran-compass" class="group relative bg-white hover:bg-gradient-to-b hover:from-white hover:to-slate-100/60 rounded-3xl p-6 sm:p-7 border border-stone-200/90 hover:border-slate-400 shadow-md hover:shadow-xl hover:-translate-y-1 transition-all duration-200 cursor-pointer flex flex-col justify-between">
            <div class="space-y-4">
              <!-- Card Top Header with Slate/Gray Icon & Status Badge -->
              <div class="flex items-center justify-between">
                <div class="w-14 h-14 sm:w-16 sm:h-16 rounded-2xl bg-gradient-to-br from-slate-600 via-stone-600 to-slate-800 text-stone-100 flex items-center justify-center shadow-md shadow-slate-700/20 group-hover:scale-105 transition-transform border border-slate-500/30 shrink-0">
                  <svg class="w-7 h-7 sm:w-8 sm:h-8" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 6.253v13m0-13C10.832 5.477 9.246 5 7.5 5S4.168 5.477 3 6.253v13C4.168 18.477 5.754 18 7.5 18s3.332.477 4.5 1.253m0-13C13.168 5.477 14.754 5 16.5 5c1.747 0 3.332.477 4.5 1.253v13C19.832 18.477 18.247 18 16.5 18c-1.746 0-3.332.477-4.5 1.253" />
                  </svg>
                </div>
                <span class="text-[11px] font-bold px-2.5 py-1 rounded-full bg-slate-100 text-slate-700 border border-slate-300/80 flex items-center gap-1.5 shadow-2xs">
                  <span class="w-2 h-2 rounded-full bg-slate-500 animate-pulse"></span>
                  <span>قريبًا</span>
                </span>
              </div>

              <div>
                <h2 class="text-xl sm:text-2xl font-black text-slate-900 group-hover:text-slate-800 transition-colors">
                  البوصلة القرآنية
                </h2>
                <p class="text-xs sm:text-sm text-slate-600 mt-2 leading-relaxed">
                  متابعة دقيقة للوضع القرآني و التفطّن للمتدهورين و معالجة الخلل و التقصير بالجانب القرآني
                </p>
              </div>
            </div>

            <!-- Unified Action Button in Gray / Slate Style -->
            <div class="pt-6">
              <button type="button" id="btn-hub-goto-quran-compass" class="w-full min-h-[46px] py-3.5 px-5 rounded-2xl bg-slate-700 hover:bg-slate-800 active:scale-[0.99] text-white font-bold text-sm shadow-md shadow-slate-900/15 group-hover:shadow-lg flex items-center justify-center gap-2 transition-all cursor-pointer focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-slate-500 focus-visible:ring-offset-2">
                <svg class="w-4 h-4 text-slate-300" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 8v4l3 3m6-3a9 9 0 11-18 0 9 9 0 0118 0z"/></svg>
                <span>قريبًا ... تحت التطوير</span>
              </button>
            </div>
          </div>
        </div>
      </div>
    `;

    // Hook card click events
    container.querySelector('#hub-card-attendance')?.addEventListener('click', () => {
      this.switchSection('attendance');
    });
    container.querySelector('#hub-card-command')?.addEventListener('click', () => {
      this.switchSection('dashboard');
    });
    container.querySelector('#hub-card-notifications')?.addEventListener('click', () => {
      this.switchSection('notifications');
    });
    container.querySelector('#hub-card-exams')?.addEventListener('click', () => {
      this.switchSection('exams');
    });
    const handleQuranCompassClick = (e) => {
      e?.stopPropagation();
      Utils.showToast('قسم «البوصلة القرآنية» تحت التطوير حاليًا وسيتاح قريبًا بإذن الله.', 'info', 3500);
    };
    container.querySelector('#hub-card-quran-compass')?.addEventListener('click', handleQuranCompassClick);
    container.querySelector('#btn-hub-goto-quran-compass')?.addEventListener('click', handleQuranCompassClick);

    // Asynchronously update student count in background without blocking UI
    UserService.getStudents().then(students => {
      const badge = container.querySelector('#hub-student-count-metric');
      if (badge && students && students.length) {
        badge.textContent = `${students.length} طالب`;
      }
    }).catch(() => {});
  },

  /**
   * Open Technical Support and Suggestions Modal
   */
  openSupportModal() {
    const forgotModal = document.getElementById('forgot-password-modal');
    if (!forgotModal) return;
    forgotModal.classList.remove('hidden');
    forgotModal.classList.add('active');
    forgotModal.style.display = 'flex';

    const copyIcon = document.getElementById('copy-icon');
    const checkIcon = document.getElementById('check-icon');
    const copyStatus = document.getElementById('copy-status');
    if (copyIcon && checkIcon) {
      copyIcon.classList.remove('hidden');
      checkIcon.classList.add('hidden');
    }
    if (copyStatus) {
      copyStatus.classList.add('opacity-0');
      copyStatus.classList.remove('opacity-100');
    }
  },

  /**
   * Close Technical Support and Suggestions Modal
   */
  closeSupportModal() {
    const forgotModal = document.getElementById('forgot-password-modal');
    if (!forgotModal) return;
    forgotModal.classList.add('hidden');
    forgotModal.classList.remove('active');
    forgotModal.style.display = 'none';
  },

  /**
   * Global Setup for Support & Suggestions Modal and Triggers
   */
  setupSupportModalEvents() {
    if (this._supportEventsInitialized) return;
    this._supportEventsInitialized = true;

    const forgotModal = document.getElementById('forgot-password-modal');
    const forgotClose = document.getElementById('forgot-pwd-close');
    const forgotCloseX = document.getElementById('forgot-pwd-x');
    const copyPhoneBtn = document.getElementById('btn-copy-phone');
    const copyIcon = document.getElementById('copy-icon');
    const checkIcon = document.getElementById('check-icon');
    const copyStatus = document.getElementById('copy-status');

    if (forgotClose) {
      forgotClose.addEventListener('click', () => this.closeSupportModal());
    }

    if (forgotCloseX) {
      forgotCloseX.addEventListener('click', () => this.closeSupportModal());
    }

    if (forgotModal) {
      forgotModal.addEventListener('click', (e) => {
        if (e.target === forgotModal) {
          this.closeSupportModal();
        }
      });
      window.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !forgotModal.classList.contains('hidden')) {
          this.closeSupportModal();
        }
      });
    }

    if (copyPhoneBtn) {
      copyPhoneBtn.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText('0536820848');
          if (copyIcon && checkIcon) {
            copyIcon.classList.add('hidden');
            checkIcon.classList.remove('hidden');
          }
          if (copyStatus) {
            copyStatus.classList.remove('opacity-0');
            copyStatus.classList.add('opacity-100');
          }
          Utils.showToast('تم النسخ ✓', 'success');
          setTimeout(() => {
            if (copyIcon && checkIcon) {
              copyIcon.classList.remove('hidden');
              checkIcon.classList.add('hidden');
            }
            if (copyStatus) {
              copyStatus.classList.add('opacity-0');
              copyStatus.classList.remove('opacity-100');
            }
          }, 2000);
        } catch (_) {
          Utils.showToast('0536820848', 'info');
        }
      });
    }

    // Global click delegation for all support buttons (.btn-open-support, #btn-login-support, #btn-site-support)
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('#btn-login-support, #btn-site-support, .btn-open-support');
      if (btn) {
        e.preventDefault();
        this.openSupportModal();
      }
    });
  },

  deferredInstallPrompt: null,

  /**
   * PWA Installation Management for Mobile & Desktop
   */
  initPWAInstall() {
    const isStandalone = window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator && window.navigator.standalone === true);
    
    const isIOS = /iphone|ipad|ipod/.test(navigator.userAgent.toLowerCase());

    const updateInstallButtons = (show) => {
      const btns = document.querySelectorAll('.btn-pwa-install-action');
      btns.forEach(btn => {
        if (show && !isStandalone) {
          btn.classList.remove('hidden');
          btn.classList.add('flex');
        } else {
          btn.classList.add('hidden');
          btn.classList.remove('flex');
        }
      });
    };

    if (isStandalone) {
      updateInstallButtons(false);
      return;
    }

    if (isIOS) {
      updateInstallButtons(true);
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      this.deferredInstallPrompt = e;
      updateInstallButtons(true);
    });

    window.addEventListener('appinstalled', () => {
      this.deferredInstallPrompt = null;
      updateInstallButtons(false);
      Utils.showToast('تم تثبيت تطبيق «مرحلة التأهيل» بنجاح على هاتفك!', 'success');
    });

    // Global listener for install buttons
    document.addEventListener('click', async (e) => {
      const btn = e.target.closest('.btn-pwa-install-action');
      if (!btn) return;
      e.preventDefault();

      if (this.deferredInstallPrompt) {
        this.deferredInstallPrompt.prompt();
        const choice = await this.deferredInstallPrompt.userChoice;
        if (choice.outcome === 'accepted') {
          Utils.showToast('جاري تثبيت «مرحلة التأهيل»...', 'info');
        }
        this.deferredInstallPrompt = null;
      } else if (isIOS) {
        this.openIOSInstallModal();
      } else {
        Utils.showToast('لتثبيت «مرحلة التأهيل»، افتح قائمة المتصفح (⋮) ثم اختر «تثبيت التطبيق» أو «إضافة إلى الشاشة الرئيسية».', 'info', 5000);
      }
    });

    const iosClose = document.getElementById('ios-install-close');
    if (iosClose) {
      iosClose.addEventListener('click', () => {
        this.closeIOSInstallModal();
      });
    }
  },

  openIOSInstallModal() {
    const modal = document.getElementById('ios-install-modal');
    if (modal) {
      modal.classList.remove('hidden');
      modal.style.display = 'flex';
    }
  },

  closeIOSInstallModal() {
    const modal = document.getElementById('ios-install-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.style.display = 'none';
    }
  },

  /**
   * Update Header Notification Bell Badge
   */
  updateHeaderNotifBadge() {
    const bellBtn = document.getElementById('btn-header-notifications');
    const badge = document.getElementById('header-notif-badge');
    const ping = document.getElementById('header-notif-ping');
    const unread = NotificationService.getUnreadCount();
    const hasUnread = unread > 0;
    const label = unread > 9 ? '9+' : String(unread);

    if (bellBtn) {
      bellBtn.classList.toggle('bg-stone-100/90', !hasUnread);
      bellBtn.classList.toggle('hover:bg-stone-200/80', !hasUnread);
      bellBtn.classList.toggle('text-slate-700', !hasUnread);
      bellBtn.classList.toggle('border-stone-200/90', !hasUnread);

      bellBtn.classList.toggle('bg-rose-50', hasUnread);
      bellBtn.classList.toggle('hover:bg-rose-100/90', hasUnread);
      bellBtn.classList.toggle('text-rose-700', hasUnread);
      bellBtn.classList.toggle('border-rose-300', hasUnread);

      const desc = hasUnread
        ? `صندوق الإشعارات — لديك ${unread} ${unread === 1 ? 'إشعار جديد' : (unread === 2 ? 'إشعاران جديدان' : 'إشعارات جديدة')}`
        : 'صندوق الإشعارات';
      bellBtn.setAttribute('aria-label', desc);
      bellBtn.setAttribute('title', desc);
    }

    if (ping) {
      ping.classList.toggle('hidden', !hasUnread);
      ping.classList.toggle('inline-flex', hasUnread);
    }

    if (badge) {
      badge.textContent = label;
      badge.classList.toggle('hidden', !hasUnread);
      badge.classList.toggle('inline-flex', hasUnread);
    }

    const bottomBadge = document.getElementById('bottom-nav-notif-badge');
    if (bottomBadge) {
      bottomBadge.textContent = label;
      bottomBadge.classList.toggle('hidden', !hasUnread);
      bottomBadge.classList.toggle('inline-flex', hasUnread);
    }
  },

  /**
   * Non-intrusive Android & Apple iOS Notification Activation Prompt Banner
   */
  renderNotificationActivationBanner() {
    const host = document.getElementById('notif-activation-banner-host');
    if (!host || !this.currentUser) return;
    if (window.__taheelExamFocusActive || ExamPortalView.activeStudentExamId) {
      host.innerHTML = '';
      return;
    }

    const env = NotificationService.getEnvironmentInfo();
    if (env.permission === 'granted' || env.permission === 'denied' || NotificationService.isBannerDismissed()) {
      host.innerHTML = '';
      return;
    }

    // Show guided prompt for iOS browser users or Android/Desktop/iOS-Standalone users
    if (!env.requiresIOSInstall && !env.canActivateNow) {
      host.innerHTML = '';
      return;
    }

    const isIOSBrowser = env.requiresIOSInstall;
    host.innerHTML = `
      <div id="notif-activation-banner" class="bg-gradient-to-l from-blue-950 via-blue-900 to-slate-900 text-white rounded-2xl p-3.5 sm:px-5 sm:py-3.5 border border-amber-400/40 shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div class="flex items-start sm:items-center gap-3">
          <div class="w-10 h-10 rounded-xl bg-amber-400/20 border border-amber-300/40 text-amber-300 flex items-center justify-center shrink-0">
            <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/></svg>
          </div>
          <div>
            <div class="text-xs sm:text-sm font-black text-white">
              ${isIOSBrowser ? 'تفعيل إشعارات الآيفون والآيباد (iOS)' : 'فعّل الإشعارات على جهازك الآن'}
            </div>
            <p class="text-[11px] sm:text-xs text-blue-100/90 mt-0.5 leading-relaxed">
              ${isIOSBrowser
                ? 'لتصلك تنبيهات التكاليف الجديدة والغياب على أجهزة Apple حتى والموقع مغلق، ثبّت التطبيق على الشاشة الرئيسية أولاً.'
                : 'احصل على تنبيهات فورية للتكاليف الجديدة والتذكير بالمهل والغياب على الأندرويد والآيفون.'}
            </p>
          </div>
        </div>

        <div class="flex items-center gap-2 shrink-0 self-end sm:self-center">
          <button type="button" id="btn-banner-activate-notif" class="px-3.5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 active:scale-95 text-slate-950 font-black text-xs shadow-xs transition-all cursor-pointer whitespace-nowrap">
            ${isIOSBrowser ? 'خطوات التثبيت والتفعيل' : 'تفعيل الإشعارات'}
          </button>
          <button type="button" id="btn-banner-dismiss-notif" class="w-8 h-8 rounded-xl bg-white/10 hover:bg-white/20 text-white/80 hover:text-white flex items-center justify-center transition-colors cursor-pointer text-base font-bold" title="إخفاء التذكير" aria-label="إخفاء">
            &times;
          </button>
        </div>
      </div>
    `;

    host.querySelector('#btn-banner-dismiss-notif')?.addEventListener('click', () => {
      NotificationService.dismissBanner();
      host.innerHTML = '';
    });

    host.querySelector('#btn-banner-activate-notif')?.addEventListener('click', async (e) => {
      if (isIOSBrowser) {
        this.openIOSInstallModal();
        return;
      }
      const btn = e.currentTarget;
      btn.disabled = true;
      btn.textContent = 'جارٍ التفعيل...';
      try {
        await NotificationService.enableNotificationsForUser(this.currentUser);
        Utils.showToast('تم تفعيل الإشعارات على جهازك بنجاح ✓', 'success');
        this.updateHeaderNotifBadge();
        host.innerHTML = '';
      } catch (err) {
        if (err.message === 'IOS_INSTALL_REQUIRED') {
          this.openIOSInstallModal();
        } else {
          Utils.showToast(err.message || 'تعذر تفعيل الإشعارات', 'error');
        }
        btn.disabled = false;
        btn.textContent = 'تفعيل الإشعارات';
      }
    });
  },

  /**
   * Open Notifications Inbox & Device Activation Modal
   */
  openNotificationsInboxModal() {
    if (window.__taheelExamFocusActive || ExamPortalView.activeStudentExamId) return;
    let modal = document.getElementById('notifications-inbox-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'notifications-inbox-modal';
      modal.className = 'modal-overlay hidden';
      modal.style.display = 'none';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      document.body.appendChild(modal);

      modal.addEventListener('click', (e) => {
        if (e.target === modal) this.closeNotificationsInboxModal();
      });
    }

    this._openedInboxIds = [];

    const renderModalBody = () => {
      const env = NotificationService.getEnvironmentInfo();
      const items = NotificationService.getInboxItems();
      const seenBeforeOpen = NotificationService.getSeenIds();

      // Track displayed items so closing the inbox clears them automatically, and mark seen + OS-shown immediately
      if (items.length > 0) {
        const ids = items.map(i => i.id);
        this._openedInboxIds = Array.from(new Set([...(this._openedInboxIds || []), ...ids]));
        NotificationService.markSeenIds(ids);
      }

      const platformLabel = env.isIOS ? 'Apple iOS' : (env.isAndroid ? 'Android' : 'المتصفح');
      let statusBlockHtml = '';

      if (env.permission === 'granted') {
        statusBlockHtml = `
          <div class="p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200/90 flex items-center gap-2.5">
            <span class="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
              <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2.2" d="M5 13l4 4L19 7"/></svg>
            </span>
            <div>
              <div class="text-xs sm:text-sm font-black text-emerald-950">الإشعارات مفعّلة على جهازك (${platformLabel})</div>
              <div class="text-[11px] text-emerald-800 mt-0.5">تصلك تنبيهات التكاليف والمواعيد والرسائل الإدارية مباشرة.</div>
            </div>
          </div>
        `;
      } else if (env.requiresIOSInstall) {
        statusBlockHtml = `
          <div class="p-3.5 rounded-2xl bg-amber-50 border border-amber-200/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="flex items-start gap-2.5">
              <span class="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 font-bold text-base">iOS</span>
              <div>
                <div class="text-xs sm:text-sm font-black text-amber-950">تثبيت التطبيق مطلوب لإشعارات الآيفون</div>
                <div class="text-[11px] text-amber-900 mt-0.5 leading-relaxed">أضف المنصة إلى الشاشة الرئيسية عبر زر المشاركة ثم افتحها لتفعيل الإشعارات.</div>
              </div>
            </div>
            <button type="button" id="btn-modal-ios-steps" class="px-3.5 py-2 rounded-xl bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs transition-all cursor-pointer shrink-0">
              عرض خطوات التثبيت
            </button>
          </div>
        `;
      } else if (env.permission === 'denied') {
        statusBlockHtml = `
          <div class="p-3.5 rounded-2xl bg-rose-50 border border-rose-200/90 flex items-start gap-2.5">
            <span class="w-9 h-9 rounded-xl bg-rose-600 text-white flex items-center justify-center shrink-0 font-bold">!</span>
            <div>
              <div class="text-xs sm:text-sm font-black text-rose-950">إذن الإشعارات محظور في المتصفح</div>
              <div class="text-[11px] text-rose-800 mt-0.5 leading-relaxed">لاستقبال التنبيهات على (${platformLabel})، افتح إعدادات الموقع في المتصفح أو إعدادات الهاتف وفعّل الإشعارات ثم أعد المحاولة.</div>
            </div>
          </div>
        `;
      } else {
        statusBlockHtml = `
          <div class="p-3.5 rounded-2xl bg-blue-50 border border-blue-200/90 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div class="flex items-center gap-2.5">
              <span class="w-9 h-9 rounded-xl bg-blue-900 text-amber-300 flex items-center justify-center shrink-0">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/></svg>
              </span>
              <div>
                <div class="text-xs sm:text-sm font-black text-blue-950">فعّل الإشعارات على جهازك (${platformLabel})</div>
                <div class="text-[11px] text-blue-900 mt-0.5">اضغط للتفعيل والسماح بوصول التنبيهات الفورية.</div>
              </div>
            </div>
            <button type="button" id="btn-modal-enable-notif" class="px-4 py-2 rounded-xl bg-blue-900 hover:bg-blue-950 text-white font-bold text-xs transition-all cursor-pointer shrink-0 shadow-xs">
              تفعيل الإشعارات الآن
            </button>
          </div>
        `;
      }

      const typeBadgeMap = {
        custom: { label: 'رسالة إدارية', cls: 'bg-blue-100 text-blue-900 border-blue-200' },
        auto_new_assignment: { label: 'تكليف جديد', cls: 'bg-emerald-100 text-emerald-900 border-emerald-200' },
        auto_absence: { label: 'تنبيه غياب', cls: 'bg-rose-100 text-rose-900 border-rose-200' },
        auto_excused: { label: 'تسجيل اعتذار', cls: 'bg-amber-100 text-amber-950 border-amber-200' },
        auto_deadline: { label: 'تذكير مهلة', cls: 'bg-amber-100 text-amber-950 border-amber-200' },
        auto_attendance: { label: 'موعد الجلسة', cls: 'bg-sky-100 text-sky-900 border-sky-200' }
      };

      const formatSenderLabel = (rawName) => {
        const clean = String(rawName || '').trim();
        if (!clean || clean === 'المشرف العام' || clean === 'الشيخ محمد الشواحي' || clean === 'الإدارة') {
          return 'محمد الشواحي';
        }
        return clean;
      };

      const inboxHtml = items.length === 0
        ? `
          <div class="py-10 text-center bg-stone-50 rounded-2xl border border-stone-200/80 space-y-1.5">
            <div class="text-2xl">🔔</div>
            <div class="text-xs sm:text-sm font-bold text-slate-700">لا توجد إشعارات جديدة حالياً</div>
            <p class="text-[11px] text-stone-500">ستظهر هنا أي تنبيهات جديدة للتكاليف والمواعيد والرسائل الموجهة إليك.</p>
          </div>
        `
        : items.map(n => {
            const badge = typeBadgeMap[n.type] || typeBadgeMap.custom;
            const isNew = !seenBeforeOpen.has(n.id);
            const dateStr = n.createdAt
              ? new Date(n.createdAt).toLocaleString('ar-SA', { dateStyle: 'medium', timeStyle: 'short' })
              : '';
            const senderDisplay = formatSenderLabel(n.senderName);
            return `
              <div class="p-3.5 rounded-2xl border ${isNew ? 'border-blue-300 bg-blue-50/40' : 'border-stone-200 bg-white'} space-y-1.5 transition-all">
                <div class="flex items-start justify-between gap-2">
                  <div class="flex items-center gap-2 min-w-0">
                    ${isNew ? '<span class="w-2 h-2 rounded-full bg-blue-600 shrink-0"></span>' : ''}
                    <h4 class="text-xs sm:text-sm font-black text-slate-900 truncate">${Utils.escapeHtml(n.title || '')}</h4>
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0">
                    <span class="text-[10px] font-bold px-2 py-0.5 rounded-md border ${badge.cls}">${badge.label}</span>
                    <button type="button" class="btn-dismiss-inbox-item w-6 h-6 rounded-lg text-stone-400 hover:text-slate-700 hover:bg-stone-100 flex items-center justify-center text-sm font-bold cursor-pointer" data-notif-id="${Utils.escapeHtml(n.id)}" title="إخفاء الإشعار" aria-label="إخفاء الإشعار">&times;</button>
                  </div>
                </div>
                <p class="text-xs text-slate-700 leading-relaxed whitespace-pre-line">${Utils.escapeHtml(n.body || '')}</p>
                <div class="flex items-center justify-between text-[10px] text-stone-400 pt-1">
                  <span>من: ${Utils.escapeHtml(senderDisplay)}</span>
                  <span class="tabular-nums">${Utils.escapeHtml(dateStr)}</span>
                </div>
              </div>
            `;
          }).join('');

      modal.innerHTML = `
        <div class="modal-dialog p-4 sm:p-6 max-w-xl w-[calc(100%-1.5rem)] max-h-[88vh] flex flex-col bg-white rounded-3xl border border-stone-200 shadow-2xl overflow-hidden">
          <div class="flex items-center justify-between pb-3 border-b border-stone-200 shrink-0">
            <div class="flex items-center gap-2.5">
              <span class="w-9 h-9 rounded-2xl bg-blue-900 text-amber-300 flex items-center justify-center shrink-0">
                <svg class="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9"/></svg>
              </span>
              <div>
                <h3 class="text-base sm:text-lg font-black text-slate-900">صندوق الإشعارات والتنبيهات</h3>
                <p class="text-[11px] text-stone-500">تختفي الإشعارات المقروءة تلقائياً بعد إغلاق الصندوق</p>
              </div>
            </div>
            <button type="button" id="notif-inbox-close" class="w-9 h-9 rounded-xl bg-stone-100 hover:bg-stone-200 text-stone-600 flex items-center justify-center text-lg font-bold cursor-pointer">&times;</button>
          </div>

          <div class="py-4 overflow-y-auto flex-1 space-y-4 pr-0.5">
            ${statusBlockHtml}
            <div class="space-y-2.5">
              <div class="flex items-center justify-between">
                <span class="text-xs font-black text-slate-800">الإشعارات الواردة (${items.length})</span>
                ${items.length > 0 ? '<button type="button" id="btn-clear-all-inbox" class="text-[11px] font-bold text-rose-600 hover:text-rose-700 px-2 py-1 rounded-lg hover:bg-rose-50 transition-colors cursor-pointer">مسح الكل</button>' : ''}
              </div>
              ${inboxHtml}
            </div>
          </div>
        </div>
      `;

      modal.querySelector('#notif-inbox-close')?.addEventListener('click', () => this.closeNotificationsInboxModal());
      modal.querySelector('#btn-clear-all-inbox')?.addEventListener('click', () => {
        const currentIds = NotificationService.getInboxItems().map(i => i.id);
        if (currentIds.length > 0) {
          NotificationService.dismissInboxIds(currentIds);
          this._openedInboxIds = [];
          renderModalBody();
        }
      });
      modal.querySelectorAll('.btn-dismiss-inbox-item').forEach(btn => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.notifId;
          if (id) {
            NotificationService.dismissInboxIds([id]);
            this._openedInboxIds = (this._openedInboxIds || []).filter(x => x !== id);
            renderModalBody();
          }
        });
      });
      modal.querySelector('#btn-modal-ios-steps')?.addEventListener('click', () => {
        this.closeNotificationsInboxModal();
        this.openIOSInstallModal();
      });
      modal.querySelector('#btn-modal-enable-notif')?.addEventListener('click', async (e) => {
        const btn = e.currentTarget;
        btn.disabled = true;
        btn.textContent = 'جارٍ التفعيل...';
        try {
          await NotificationService.enableNotificationsForUser(this.currentUser);
          Utils.showToast('تم تفعيل الإشعارات بنجاح ✓', 'success');
          this.updateHeaderNotifBadge();
          this.renderNotificationActivationBanner();
          renderModalBody();
        } catch (err) {
          if (err.message === 'IOS_INSTALL_REQUIRED') {
            this.closeNotificationsInboxModal();
            this.openIOSInstallModal();
          } else {
            Utils.showToast(err.message || 'تعذر تفعيل الإشعارات', 'error');
            btn.disabled = false;
            btn.textContent = 'تفعيل الإشعارات الآن';
          }
        }
      });
    };

    renderModalBody();
    modal.classList.remove('hidden');
    modal.style.display = 'flex';
  },

  closeNotificationsInboxModal() {
    if (Array.isArray(this._openedInboxIds) && this._openedInboxIds.length > 0) {
      NotificationService.dismissInboxIds(this._openedInboxIds);
      this._openedInboxIds = [];
    }
    const modal = document.getElementById('notifications-inbox-modal');
    if (modal) {
      modal.classList.add('hidden');
      modal.style.display = 'none';
    }
  }
};

// Make App globally accessible
window.App = App;

// Bootstrap on DOMContentLoaded or immediately if document is ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    App.init();
  });
} else {
  App.init();
}
