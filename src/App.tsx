import React, { useState, useEffect, useRef, useCallback, Suspense, lazy } from 'react';
import { Routes, Route, Navigate, useNavigate } from 'react-router-dom';
import { Toaster } from 'react-hot-toast';
import { UserSession } from './types';
import {
  clearVerifiedAdminCache,
  getStoredSupabaseAuthEmail,
  getSupabase,
  getSupabaseSessionBounded,
  isRetryableSupabaseAuthError,
  isVerifiedAdminCached,
  readLastPortal,
  verifySupabaseAdminEmail,
  writeLastPortal,
  writeVerifiedAdminCache,
} from './lib/supabase';
import toast from 'react-hot-toast';
import {
  clearPinSession,
  getStoredSignedToken,
  isLocalInactivityExpired,
  parseSignedTokenPayload,
  PIN_TOKEN_REFRESH_INTERVAL_MS,
  queuePendingPinAudit,
  saveSignedPinSession,
  touchLocalActivity,
  verifyStoredPinSession,
} from './utils/pinSession';

// Route-level code splitting for fast initial load
const CalendarApp = lazy(() => import('./CalendarApp').then(m => ({ default: m.CalendarApp })));
const HonorCalendarApp = lazy(() => import('./HonorCalendarApp').then(m => ({ default: m.HonorCalendarApp })));
const PinLogin = lazy(() => import('./components/PinLogin').then(m => ({ default: m.PinLogin })));
const AdminLogin = lazy(() => import('./components/AdminLogin').then(m => ({ default: m.AdminLogin })));
const ModernEventCardLab = lazy(() => import('./components/modern-cards/ModernEventCardLab').then(m => ({ default: m.ModernEventCardLab })));
const FichasCocinaPublicView = lazy(() => import('./components/FichasCocinaPublicView').then(m => ({ default: m.FichasCocinaPublicView })));
const ReparticionCocinerosView = lazy(() => import('./components/ReparticionCocinerosView').then(m => ({ default: m.ReparticionCocinerosView })));

const PIN_AUDIT_SESSION_KEY = 'calendario_pin_audit_logged';
const PIN_RESUME_AUDIT_THRESHOLD_MS = 15 * 60 * 1000; // 15 min fuera => auditar nuevo ingreso al retomar PWA/pestaña
const ADMIN_ROUTES = new Set(['/admin', '/calendario-honor', '/reparticion']);

function isAdminRoutePath(pathname: string): boolean {
  return ADMIN_ROUTES.has(pathname);
}

function hasOAuthCallbackInUrl(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.location.hash.includes('access_token=') ||
    window.location.hash.includes('refresh_token=') ||
    new URLSearchParams(window.location.search).has('code')
  );
}

function isAuditSessionDue(storageKey: string, thresholdMs: number, now = Date.now()): boolean {
  try {
    const raw = sessionStorage.getItem(storageKey);
    if (!raw) return true;
    const lastTs = Number(raw);
    if (!Number.isFinite(lastTs)) return true;
    return now - lastTs >= thresholdMs;
  } catch {
    return true;
  }
}

export default function App() {

  const [session, setSession] = useState<UserSession | null>(null);
  const [loading, setLoading] = useState(true);
  const navigate = useNavigate();
  const navigateRef = useRef(navigate);
  const sessionRef = useRef<UserSession | null>(null);
  const lastTokenRefreshRef = useRef<number>(Date.now());
  const lastActivityTouchRef = useRef<number>(0);
  const offlineFallbackPendingVerifyRef = useRef<boolean>(false);
  const pendingAdminRetryRef = useRef<boolean>(false);

  useEffect(() => {
    navigateRef.current = navigate;
  }, [navigate]);

  useEffect(() => {
    sessionRef.current = session;
  }, [session]);

  const expirePinSession = useCallback((message: string) => {
    clearPinSession();
    offlineFallbackPendingVerifyRef.current = false;
    setSession((prev) => (prev && prev.role !== 'admin' ? null : prev));
    toast.error(message);
    navigateRef.current('/');
  }, []);

  useEffect(() => {
    let isMounted = true;
    let authSubscription: { unsubscribe: () => void } | null = null;
    let retryTimerId: number | null = null;
    let initialBootComplete = false;
    let inFlightAdminEmail: string | null = null;
    let inFlightAdminPromise: Promise<'authorized' | 'unauthorized' | 'network_error' | 'none'> | null = null;
    let lastAdminVerifiedAt = 0;

    const recordAdminAuditOnce = (email: string) => {
      try {
        const auditKey = `admin_audit_${email}`;
        if (!sessionStorage.getItem(auditKey)) {
          sessionStorage.setItem(auditKey, 'true');
          import('./lib/supabase').then(({ logLoginAttempt }) => {
            logLoginAttempt({
              client_name: email,
              role: 'admin',
              method: 'google',
              status: 'success',
            });
          });
        }
      } catch {
        // Ignore sessionStorage errors
      }
    };

    const verifyAndApplyGoogleAdmin = async (
      supabase: NonNullable<ReturnType<typeof getSupabase>>,
      email: string,
      options?: { redirectFromRoot?: boolean; forceRecheck?: boolean }
    ): Promise<'authorized' | 'unauthorized' | 'network_error' | 'none'> => {
      const normalizedEmail = email.trim().toLowerCase();
      const now = Date.now();

      // Al volver de segundo plano, GoTrueClient re-emite SIGNED_IN cada vez que la pestaña toma foco;
      // si este mismo admin ya está activo y verificado recientemente, evitar consultas redundantes.
      if (
        !options?.forceRecheck &&
        sessionRef.current?.role === 'admin' &&
        sessionRef.current.name?.toLowerCase() === normalizedEmail &&
        now - lastAdminVerifiedAt < 5 * 60 * 1000
      ) {
        return 'authorized';
      }

      if (inFlightAdminPromise && inFlightAdminEmail === normalizedEmail) {
        return inFlightAdminPromise;
      }

      inFlightAdminEmail = normalizedEmail;
      inFlightAdminPromise = (async () => {
        const outcome = await verifySupabaseAdminEmail(supabase, email);
        if (!isMounted) return 'none';

        if (outcome.status === 'authorized') {
          pendingAdminRetryRef.current = Boolean(outcome.fromCache);
          if (!outcome.fromCache) {
            lastAdminVerifiedAt = Date.now();
            writeVerifiedAdminCache(outcome.email);
            recordAdminAuditOnce(outcome.email);
          }
          writeLastPortal('admin');
          sessionRef.current = { role: 'admin', name: outcome.email };
          setSession({ role: 'admin', name: outcome.email });

          // Solo redirigir desde la raíz pública ('/'), nunca expulsar de rutas independientes (/reparticion, /admin, etc.)
          if (options?.redirectFromRoot !== false && window.location.pathname === '/') {
            navigateRef.current('/admin', { replace: true });
          }
          return 'authorized';
        }

        if (outcome.status === 'unauthorized') {
          // Confirmado sin error de red: el correo realmente NO está en admin_emails
          pendingAdminRetryRef.current = false;
          clearVerifiedAdminCache();
          if (readLastPortal() === 'admin') {
            writeLastPortal(null);
          }
          await supabase.auth.signOut();
          if (!isMounted) return 'unauthorized';
          sessionRef.current = null;
          setSession((prev) => (prev?.role === 'admin' ? null : prev));
          toast.error('Acceso denegado. Tu correo no está en la Lista Blanca.');
          import('./lib/supabase').then(({ logLoginAttempt }) => {
            logLoginAttempt({
              client_name: outcome.email,
              role: 'admin',
              method: 'google',
              status: 'failed',
              failure_reason: 'Correo no autorizado en lista blanca',
            });
          });
          return 'unauthorized';
        }

        // Error de red/temporal: NUNCA cerrar la sesión de Google (signOut) ni borrar tokens
        if (sessionRef.current?.role === 'admin' && sessionRef.current.name?.toLowerCase() === normalizedEmail) {
          pendingAdminRetryRef.current = true;
          return 'network_error';
        }
        pendingAdminRetryRef.current = true;
        return 'network_error';
      })();

      try {
        return await inFlightAdminPromise;
      } finally {
        if (inFlightAdminEmail === normalizedEmail) {
          inFlightAdminEmail = null;
          inFlightAdminPromise = null;
        }
      }
    };

    const tryRestorePinSession = async (): Promise<boolean> => {
      // SEGURIDAD: 'admin' NUNCA se restaura desde localStorage. Requiere Google OAuth / Supabase Auth.
      const existingToken = getStoredSignedToken();
      if (!existingToken) return false;

      const shouldAuditOpen = isAuditSessionDue(PIN_AUDIT_SESSION_KEY, PIN_RESUME_AUDIT_THRESHOLD_MS);
      const result = await verifyStoredPinSession({ auditOpen: shouldAuditOpen });
      if (!isMounted) return false;

      if (result.valid && result.session) {
        if (shouldAuditOpen || !result.offlineFallback) {
          try {
            sessionStorage.setItem(PIN_AUDIT_SESSION_KEY, String(Date.now()));
          } catch {}
        }
        lastTokenRefreshRef.current = Date.now();
        lastActivityTouchRef.current = Date.now();
        offlineFallbackPendingVerifyRef.current = Boolean(result.offlineFallback);
        sessionRef.current = result.session;
        setSession(result.session);
        return true;
      }

      if (result.reason === 'inactivity_expired') {
        toast.error('Tu sesión expiró por 30 días de inactividad. Ingresa tu PIN nuevamente.');
      } else if (result.reason === 'invalid_signature') {
        toast.error('Sesión inválida o modificada. Ingresa tu PIN nuevamente.');
      }
      return false;
    };

    const restoreProvisionalOfflineAdmin = (
      email: string,
      redirectFromRoot: boolean
    ): boolean => {
      if (!isVerifiedAdminCached(email)) return false;
      pendingAdminRetryRef.current = true;
      writeLastPortal('admin');
      sessionRef.current = { role: 'admin', name: email };
      setSession({ role: 'admin', name: email });
      if (redirectFromRoot && window.location.pathname === '/') {
        navigateRef.current('/admin', { replace: true });
      }
      return true;
    };

    const handleInvalidatedAdminSession = (wasServerRejected: boolean): 'unauthorized' | 'none' => {
      clearVerifiedAdminCache();
      if (readLastPortal() === 'admin') {
        writeLastPortal(null);
      }
      if (sessionRef.current?.role === 'admin') {
        pendingAdminRetryRef.current = false;
        sessionRef.current = null;
        setSession(null);
        toast.error('Tu sesión de Google expiró. Inicia sesión nuevamente.');
      }
      return wasServerRejected ? 'unauthorized' : 'none';
    };

    const tryRestoreGoogleAdmin = async (
      supabase: NonNullable<ReturnType<typeof getSupabase>>,
      redirectFromRoot: boolean
    ): Promise<'authorized' | 'unauthorized' | 'network_error' | 'none'> => {
      const storedEmail = getStoredSupabaseAuthEmail();
      const hasCachedAdmin = Boolean(storedEmail && isVerifiedAdminCached(storedEmail));
      const initialTimeoutMs =
        hasCachedAdmin ? 2500 : storedEmail || hasOAuthCallbackInUrl() ? 5500 : 2500;

      const bounded = await getSupabaseSessionBounded(supabase, initialTimeoutMs);
      if (!isMounted) return 'none';

      let supaSession = bounded.session;
      let getSessionError = bounded.error;

      // Si otro tab completó la rotación durante el arranque (AuthRefreshDiscardedError), releer almacenamiento
      if (!supaSession && getSessionError?.name === 'AuthRefreshDiscardedError') {
        const reread = await getSupabaseSessionBounded(supabase, 2000);
        if (!isMounted) return 'none';
        if (!reread.timedOut) {
          supaSession = reread.session;
          getSessionError = reread.error;
        }
      }

      // Si getSession quedó en backoff de red interno (hasta 30s), no bloquear el arranque:
      // restaurar provisionalmente si existe respaldo verificado y completar la validación cuando termine en segundo plano.
      if (bounded.timedOut) {
        bounded.settledPromise.then(({ data, error }) => {
          if (!isMounted) return;
          if (data?.session?.user?.email) {
            verifyAndApplyGoogleAdmin(supabase, data.session.user.email, {
              redirectFromRoot: false,
              forceRecheck: true,
            });
            return;
          }
          const latestStoredEmail = getStoredSupabaseAuthEmail();
          if ((error && !isRetryableSupabaseAuthError(error)) || (!error && !latestStoredEmail)) {
            handleInvalidatedAdminSession(Boolean(error));
          } else {
            pendingAdminRetryRef.current = true;
          }
        }).catch(() => {});

        if (storedEmail && restoreProvisionalOfflineAdmin(storedEmail, redirectFromRoot)) {
          return 'authorized';
        }
        pendingAdminRetryRef.current = true;
        return 'network_error';
      }

      // Si hubo error de red rápido (sin timeout) y aún existe respaldo local, esperar brevemente y reintentar una vez.
      if (!supaSession && getSessionError && isRetryableSupabaseAuthError(getSessionError) && typeof navigator !== 'undefined' && navigator.onLine !== false) {
        await new Promise((resolve) => globalThis.setTimeout(resolve, 350));
        if (!isMounted) return 'none';
        const retryBounded = await getSupabaseSessionBounded(supabase, 2000);
        if (!isMounted) return 'none';
        if (!retryBounded.timedOut) {
          supaSession = retryBounded.session;
          getSessionError = retryBounded.error;
        }
      }

      if (!isMounted) return 'none';

      if (supaSession?.user?.email) {
        return verifyAndApplyGoogleAdmin(supabase, supaSession.user.email, {
          redirectFromRoot,
          forceRecheck: true,
        });
      }

      const freshStoredEmail = getStoredSupabaseAuthEmail();
      if (getSessionError && isRetryableSupabaseAuthError(getSessionError)) {
        if (freshStoredEmail && restoreProvisionalOfflineAdmin(freshStoredEmail, redirectFromRoot)) {
          return 'authorized';
        }
        pendingAdminRetryRef.current = true;
        return 'network_error';
      }

      // Si había sesión provisional y al volver internet el servidor confirmó que el refresh token murió
      if (getSessionError || !freshStoredEmail) {
        return handleInvalidatedAdminSession(Boolean(getSessionError));
      }

      if (restoreProvisionalOfflineAdmin(freshStoredEmail, redirectFromRoot)) {
        return 'authorized';
      }
      return 'none';
    };

    const retryPendingAdminIfNeeded = async () => {
      if (!isMounted || !pendingAdminRetryRef.current) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const supabase = getSupabase();
      if (!supabase) return;
      await tryRestoreGoogleAdmin(supabase, isAdminRoutePath(window.location.pathname) || !sessionRef.current);
    };

    const initSession = async () => {
      const supabase = getSupabase();
      const lastPortal = readLastPortal();
      const hasStoredAdminSession = Boolean(getStoredSupabaseAuthEmail());
      const preferAdminFirst =
        isAdminRoutePath(window.location.pathname) ||
        hasOAuthCallbackInUrl() ||
        (window.location.pathname === '/' && hasStoredAdminSession && lastPortal !== 'pin');

      if (preferAdminFirst && supabase) {
        const redirectFromRoot = window.location.pathname === '/';
        const adminResult = await tryRestoreGoogleAdmin(supabase, redirectFromRoot);
        if (!isMounted) return;
        if (adminResult !== 'authorized' && !isAdminRoutePath(window.location.pathname) && !hasOAuthCallbackInUrl()) {
          await tryRestorePinSession();
        }
      } else {
        const pinRestored = await tryRestorePinSession();
        if (!isMounted) return;
        if (!pinRestored && supabase) {
          await tryRestoreGoogleAdmin(supabase, true);
        }
      }

      if (!isMounted) return;
      initialBootComplete = true;

      if (supabase) {
        // Registrar siempre el listener de Supabase Auth aunque se haya restaurado PIN inicialmente
        const { data: authListener } = supabase.auth.onAuthStateChange(async (event, currentSession) => {
          if (!isMounted) return;

          if (event === 'INITIAL_SESSION' && initialBootComplete) {
            // Ya evaluado en tryRestoreGoogleAdmin / initSession
            if (currentSession?.user?.email && !sessionRef.current && isAdminRoutePath(window.location.pathname)) {
              await verifyAndApplyGoogleAdmin(supabase, currentSession.user.email, { redirectFromRoot: false });
            }
            return;
          }

          if (
            (event === 'SIGNED_IN' || event === 'TOKEN_REFRESHED') &&
            currentSession?.user?.email
          ) {
            const onAdminRoute = isAdminRoutePath(window.location.pathname) || hasOAuthCallbackInUrl();
            const isPinSessionActiveOnPublicRoot =
              sessionRef.current && sessionRef.current.role !== 'admin' && !onAdminRoute;

            if (isPinSessionActiveOnPublicRoot) {
              return;
            }

            // En TOKEN_REFRESHED, si ya estamos autenticados y verificados en línea como este admin, no reconsultar cada hora
            if (
              event === 'TOKEN_REFRESHED' &&
              !pendingAdminRetryRef.current &&
              sessionRef.current?.role === 'admin' &&
              sessionRef.current.name?.toLowerCase() === currentSession.user.email.toLowerCase()
            ) {
              return;
            }

            await verifyAndApplyGoogleAdmin(supabase, currentSession.user.email, {
              redirectFromRoot: !sessionRef.current || sessionRef.current.role === 'admin',
            });
          } else if (event === 'SIGNED_OUT') {
            pendingAdminRetryRef.current = false;
            lastAdminVerifiedAt = 0;
            clearVerifiedAdminCache();
            if (readLastPortal() === 'admin') {
              writeLastPortal(null);
            }
            if (sessionRef.current?.role === 'admin') {
              sessionRef.current = null;
              setSession(null);
            }
          }
        });
        authSubscription = authListener.subscription;
      }

      if (pendingAdminRetryRef.current) {
        retryTimerId = window.setTimeout(() => {
          retryPendingAdminIfNeeded();
        }, 2000);
      }

      if (isMounted) {
        setLoading(false);
      }
    };

    const handlePendingAdminWake = () => {
      if (document.visibilityState === 'visible' || typeof navigator === 'undefined' || navigator.onLine) {
        retryPendingAdminIfNeeded();
      }
    };

    window.addEventListener('online', handlePendingAdminWake);
    document.addEventListener('visibilitychange', handlePendingAdminWake);

    initSession();
    return () => {
      isMounted = false;
      if (retryTimerId !== null) {
        window.clearTimeout(retryTimerId);
      }
      window.removeEventListener('online', handlePendingAdminWake);
      document.removeEventListener('visibilitychange', handlePendingAdminWake);
      authSubscription?.unsubscribe();
    };
  }, []);

  // Vigilancia continua de inactividad (30 días), manipulación de localStorage y revalidación al reconectar
  useEffect(() => {
    if (!session || session.role === 'admin') return;

    const verifyActiveSession = async (forceServerCheck = false, auditOpen = false) => {
      const token = getStoredSignedToken();
      const payload = token ? parseSignedTokenPayload(token) : null;
      if (!token || !payload) {
        expirePinSession('Sesión inválida o manipulada. Ingresa tu PIN nuevamente.');
        return;
      }

      if (isLocalInactivityExpired(payload)) {
        expirePinSession('Tu sesión se cerró automáticamente tras 30 días de inactividad.');
        return;
      }

      const now = Date.now();
      const needsRefresh =
        forceServerCheck ||
        offlineFallbackPendingVerifyRef.current ||
        now - lastTokenRefreshRef.current >= PIN_TOKEN_REFRESH_INTERVAL_MS;

      if (navigator.onLine && needsRefresh) {
        const res = await verifyStoredPinSession({ auditOpen });
        if (res.valid && res.session) {
          try {
            if (!res.offlineFallback) {
              sessionStorage.setItem(PIN_AUDIT_SESSION_KEY, String(Date.now()));
            }
          } catch {}
          lastTokenRefreshRef.current = Date.now();
          offlineFallbackPendingVerifyRef.current = Boolean(res.offlineFallback);
          const sessionIdentityChanged =
            res.session.id !== session.id ||
            res.session.role !== session.role ||
            res.session.name !== session.name ||
            JSON.stringify(res.session.allowedLocales || []) !== JSON.stringify(session.allowedLocales || []);
          if (sessionIdentityChanged) {
            setSession(res.session);
          }
        } else if (res.reason === 'inactivity_expired') {
          expirePinSession('Tu sesión se cerró automáticamente tras 30 días de inactividad.');
        } else if (res.reason === 'invalid_signature' || res.reason === 'missing') {
          expirePinSession('Sesión inválida o manipulada. Ingresa tu PIN nuevamente.');
        } else if (res.reason === 'network_blocked') {
          offlineFallbackPendingVerifyRef.current = true;
        }
      } else if (!navigator.onLine && auditOpen) {
        const clientKey = payload.id || payload.name;
        if (clientKey) {
          queuePendingPinAudit(clientKey, now);
        }
        try {
          sessionStorage.setItem(PIN_AUDIT_SESSION_KEY, String(now));
        } catch {}
        offlineFallbackPendingVerifyRef.current = true;
      }
    };

    const handleActivity = () => {
      const now = Date.now();
      if (now - lastActivityTouchRef.current < 60_000) return;

      const token = getStoredSignedToken();
      const payload = token ? parseSignedTokenPayload(token) : null;
      if (!token || !payload) {
        expirePinSession('Sesión inválida o manipulada. Ingresa tu PIN nuevamente.');
        return;
      }

      if (isLocalInactivityExpired(payload, now)) {
        expirePinSession('Tu sesión se cerró automáticamente tras 30 días de inactividad.');
        return;
      }

      const inactiveLongEnough =
        lastActivityTouchRef.current > 0 &&
        now - lastActivityTouchRef.current >= PIN_RESUME_AUDIT_THRESHOLD_MS;

      lastActivityTouchRef.current = now;
      touchLocalActivity(now);

      if (
        navigator.onLine &&
        (offlineFallbackPendingVerifyRef.current ||
          inactiveLongEnough ||
          now - lastTokenRefreshRef.current >= PIN_TOKEN_REFRESH_INTERVAL_MS)
      ) {
        verifyActiveSession(
          inactiveLongEnough || offlineFallbackPendingVerifyRef.current,
          inactiveLongEnough
        );
      } else if (!navigator.onLine && inactiveLongEnough) {
        verifyActiveSession(false, true);
      }
    };

    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === 'calendario_session') {
        if (!e.newValue) {
          offlineFallbackPendingVerifyRef.current = false;
          setSession((prev) => (prev && prev.role !== 'admin' ? null : prev));
          navigateRef.current('/');
          return;
        }
        verifyActiveSession(true);
      } else if (e.key === 'calendario_pin_last_activity') {
        verifyActiveSession(true);
      }
    };

    const handleVisibilityOrOnline = (evt?: Event) => {
      const isOnlineEvent = evt?.type === 'online';
      if (document.visibilityState === 'visible' || isOnlineEvent) {
        const now = Date.now();
        const awayLongEnough =
          now - Math.max(lastActivityTouchRef.current, lastTokenRefreshRef.current) >= PIN_RESUME_AUDIT_THRESHOLD_MS;
        const staleOrPending =
          offlineFallbackPendingVerifyRef.current ||
          awayLongEnough ||
          now - lastTokenRefreshRef.current >= 5 * 60 * 1000;
        if (navigator.onLine) {
          verifyActiveSession(staleOrPending, awayLongEnough);
        } else if (awayLongEnough) {
          verifyActiveSession(false, true);
        }
      }
    };

    const intervalId = window.setInterval(() => verifyActiveSession(false), 5 * 60 * 1000);
    window.addEventListener('pointerdown', handleActivity, { passive: true });
    window.addEventListener('keydown', handleActivity, { passive: true });
    window.addEventListener('touchstart', handleActivity, { passive: true });
    window.addEventListener('scroll', handleActivity, { passive: true });
    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('online', handleVisibilityOrOnline);
    document.addEventListener('visibilitychange', handleVisibilityOrOnline);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener('pointerdown', handleActivity);
      window.removeEventListener('keydown', handleActivity);
      window.removeEventListener('touchstart', handleActivity);
      window.removeEventListener('scroll', handleActivity);
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('online', handleVisibilityOrOnline);
      document.removeEventListener('visibilitychange', handleVisibilityOrOnline);
    };
  }, [session, expirePinSession]);

  const handlePinLogin = (newSession: UserSession) => {
    if (newSession.role === 'admin' || !newSession.sessionToken) {
      toast.error('Acceso de administrador requiere inicio de sesión con Google.');
      return;
    }
    const now = Date.now();
    try {
      sessionStorage.setItem(PIN_AUDIT_SESSION_KEY, String(now));
    } catch {}
    lastTokenRefreshRef.current = now;
    lastActivityTouchRef.current = now;
    offlineFallbackPendingVerifyRef.current = false;
    saveSignedPinSession(newSession.sessionToken, now);
    writeLastPortal('pin');
    sessionRef.current = newSession;
    setSession(newSession);
    navigate('/');
  };

  const handleLogout = async () => {
    const supabase = getSupabase();
    if (session?.role === 'admin' && supabase) {
      await supabase.auth.signOut();
    }
    try {
      sessionStorage.removeItem(PIN_AUDIT_SESSION_KEY);
    } catch {}
    offlineFallbackPendingVerifyRef.current = false;
    pendingAdminRetryRef.current = false;
    clearVerifiedAdminCache();
    writeLastPortal(null);
    clearPinSession();
    sessionRef.current = null;
    setSession(null);
    navigate('/');
  };

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-950">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
      </div>
    );
  }

  return (
    <>
      <Toaster position="top-right" />
      <Suspense fallback={
        <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-950">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
        </div>
      }>
        <Routes>
          {/* PUBLIC / VIEWER ROUTE */}
          <Route 
            path="/" 
            element={
              session && ['viewer', 'dueño', 'cocinero', 'mozo'].includes(session.role) ? (
                <HonorCalendarApp session={session} onLogout={handleLogout} />
              ) : session && session.role === 'admin' ? (
                <Navigate to="/admin" replace />
              ) : (
                <PinLogin onLogin={handlePinLogin} />
              )
            } 
          />
          
          {/* ADMIN ROUTE */}
          <Route 
            path="/admin" 
            element={
              session && session.role === 'admin' ? (
                <CalendarApp session={session} onLogout={handleLogout} />
              ) : session && ['viewer', 'dueño', 'cocinero', 'mozo'].includes(session.role) ? (
                <Navigate to="/" replace />
              ) : (
                <AdminLogin />
              )
            } 
          />
          
          {/* HONOR CALENDAR ROUTE (EXPERIMENTAL) */}
          <Route 
            path="/calendario-honor" 
            element={
              session && session.role === 'admin' ? (
                <HonorCalendarApp session={session} onLogout={handleLogout} />
              ) : session && ['viewer', 'dueño', 'cocinero', 'mozo'].includes(session.role) ? (
                <Navigate to="/" replace />
              ) : (
                <AdminLogin />
              )
            } 
          />
          
          {/* Fallback route */}
          {/* Fichas de Cocina A4 (Ruta pública accesible desde móvil sin login) */}
          <Route path="/fichas-cocina" element={<FichasCocinaPublicView />} />
          <Route path="/fichas" element={<FichasCocinaPublicView />} />
          <Route path="/laboratorio-cards" element={<ModernEventCardLab />} />
          <Route
            path="/reparticion"
            element={
              session && session.role === 'admin' ? (
                <ReparticionCocinerosView />
              ) : session && ['viewer', 'dueño', 'cocinero', 'mozo'].includes(session.role) ? (
                <Navigate to="/" replace />
              ) : (
                <AdminLogin redirectPath="/reparticion" />
              )
            }
          />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  );
}
