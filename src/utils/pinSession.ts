import { UserSession } from '../types';

export const PIN_INACTIVITY_MS = 30 * 24 * 60 * 60 * 1000; // 30 días
export const PIN_TOKEN_REFRESH_INTERVAL_MS = 60 * 60 * 1000; // Renovar firma en servidor cada 1 hora de actividad
export const PIN_MAX_ATTEMPTS = 5;
export const PIN_LOCKOUT_MS = 10 * 60 * 1000; // 10 minutos
const PIN_VERIFY_TIMEOUT_MS = 6000;

export const PIN_SESSION_KEY = 'calendario_session';
export const PIN_ACTIVITY_KEY = 'calendario_pin_last_activity';
export const PIN_GUARD_KEY = 'calendario_pin_guard';
export const PIN_PENDING_AUDITS_KEY = 'calendario_pending_pin_audits_v1';

const MAX_PENDING_PIN_AUDITS = 30;
const PENDING_AUDIT_DEDUP_MS = 2 * 60 * 1000;

export interface PendingPinAudit {
  clientId: string;
  enteredAt: number;
}

const ALLOWED_PIN_ROLES = new Set(['viewer', 'dueño', 'cocinero', 'mozo']);

interface StoredSignedSession {
  token: string;
}

export interface PinGuardState {
  failedAttempts: number;
  lockoutUntil: number;
}

function decodeBase64UrlJson(segment: string): any | null {
  try {
    const base64 = segment.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const json = new TextDecoder().decode(bytes);
    return JSON.parse(json);
  } catch {
    return null;
  }
}

/**
 * Extrae el payload estructural de un token firmado sin confiar ciegamente en él
 * para autenticación online (usado para chequear formato/caducidad y soporte offline).
 */
export function parseSignedTokenPayload(token: string): (UserSession & { lastActive: number; exp: number }) | null {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !parts[1] || parts[1].length < 32) return null;

  const parsed = decodeBase64UrlJson(parts[0]);
  if (!parsed || typeof parsed !== 'object' || !ALLOWED_PIN_ROLES.has(parsed.role)) {
    return null;
  }

  const lastActive = Number(parsed.lastActive);
  const exp = Number(parsed.exp);
  if (!Number.isFinite(lastActive) || !Number.isFinite(exp)) {
    return null;
  }

  return {
    id: String(parsed.id || ''),
    name: String(parsed.name || ''),
    role: parsed.role,
    allowedLocales: Array.isArray(parsed.allowedLocales) ? parsed.allowedLocales.map(String) : [],
    lastActive,
    exp,
    sessionToken: token,
  };
}

export function getStoredSignedToken(): string | null {
  try {
    const raw = localStorage.getItem(PIN_SESSION_KEY);
    if (!raw) return null;
    const parsed: Partial<StoredSignedSession> = JSON.parse(raw);
    if (!parsed || typeof parsed.token !== 'string' || !parsed.token.includes('.')) {
      // Rechazar cualquier sesión antigua sin firma o manipulada en localStorage
      localStorage.removeItem(PIN_SESSION_KEY);
      return null;
    }
    return parsed.token;
  } catch {
    localStorage.removeItem(PIN_SESSION_KEY);
    return null;
  }
}

export function saveSignedPinSession(token: string, now = Date.now()): void {
  try {
    localStorage.setItem(PIN_SESSION_KEY, JSON.stringify({ token }));
    localStorage.setItem(PIN_ACTIVITY_KEY, String(now));
  } catch {
    // Ignore storage quota errors
  }
}

export function clearPinSession(): void {
  try {
    localStorage.removeItem(PIN_SESSION_KEY);
    localStorage.removeItem(PIN_ACTIVITY_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function touchLocalActivity(now = Date.now()): void {
  try {
    localStorage.setItem(PIN_ACTIVITY_KEY, String(now));
  } catch {
    // Ignore storage errors
  }
}

export function getLastLocalActivity(): number | null {
  try {
    const raw = localStorage.getItem(PIN_ACTIVITY_KEY);
    if (!raw) return null;
    const val = Number(raw);
    return Number.isFinite(val) ? val : null;
  } catch {
    return null;
  }
}

export function isLocalInactivityExpired(tokenPayload?: { lastActive: number; exp: number } | null, now = Date.now()): boolean {
  const localLast = getLastLocalActivity();
  if (localLast !== null && now - localLast > PIN_INACTIVITY_MS) {
    return true;
  }
  if (tokenPayload) {
    if (now > tokenPayload.exp || now - tokenPayload.lastActive > PIN_INACTIVITY_MS) {
      return true;
    }
  }
  return false;
}

export interface VerifySessionResult {
  valid: boolean;
  session?: UserSession;
  token?: string;
  offlineFallback?: boolean;
  reason?: 'missing' | 'invalid_signature' | 'inactivity_expired' | 'network_blocked';
}

export function readPendingPinAudits(clientId?: string, now = Date.now()): PendingPinAudit[] {
  try {
    const raw = localStorage.getItem(PIN_PENDING_AUDITS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const minAllowedTs = now - PIN_INACTIVITY_MS;
    return parsed
      .filter(
        (item): item is PendingPinAudit =>
          Boolean(item) &&
          typeof item.clientId === 'string' &&
          item.clientId.length > 0 &&
          typeof item.enteredAt === 'number' &&
          Number.isFinite(item.enteredAt) &&
          item.enteredAt >= minAllowedTs &&
          item.enteredAt <= now + 60_000 &&
          (!clientId || item.clientId === clientId)
      )
      .sort((a, b) => a.enteredAt - b.enteredAt)
      .slice(-MAX_PENDING_PIN_AUDITS);
  } catch {
    return [];
  }
}

function writePendingPinAudits(entries: PendingPinAudit[]): void {
  try {
    if (entries.length === 0) {
      localStorage.removeItem(PIN_PENDING_AUDITS_KEY);
    } else {
      localStorage.setItem(
        PIN_PENDING_AUDITS_KEY,
        JSON.stringify(entries.slice(-MAX_PENDING_PIN_AUDITS))
      );
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function queuePendingPinAudit(clientId: string, enteredAt = Date.now()): PendingPinAudit[] {
  if (!clientId) return [];
  const referenceNow = Math.max(Date.now(), enteredAt);
  const existing = readPendingPinAudits(undefined, referenceNow);
  const hasRecentSameClient = existing.some(
    (item) =>
      item.clientId === clientId &&
      Math.abs(enteredAt - item.enteredAt) < PENDING_AUDIT_DEDUP_MS
  );
  if (hasRecentSameClient) return existing;

  const updated = [...existing, { clientId, enteredAt }]
    .sort((a, b) => a.enteredAt - b.enteredAt)
    .slice(-MAX_PENDING_PIN_AUDITS);
  writePendingPinAudits(updated);
  return updated;
}

export function removeSyncedPendingPinAudits(clientId: string, syncedTimestamps: number[]): void {
  if (!clientId || syncedTimestamps.length === 0) return;
  const syncedSet = new Set(syncedTimestamps);
  const remaining = readPendingPinAudits().filter(
    (item) => !(item.clientId === clientId && syncedSet.has(item.enteredAt))
  );
  writePendingPinAudits(remaining);
}

/**
 * Valida la sesión PIN contra el servidor (/api/pin-auth) verificando firma HMAC y ventana de 30 días.
 * Si el dispositivo está realmente sin internet, permite continuidad offline si el token estructural no expiró.
 */
export async function verifyStoredPinSession(options?: { auditOpen?: boolean }): Promise<VerifySessionResult> {
  const token = getStoredSignedToken();
  if (!token) {
    clearPinSession();
    return { valid: false, reason: 'missing' };
  }

  const localPayload = parseSignedTokenPayload(token);
  if (!localPayload) {
    clearPinSession();
    return { valid: false, reason: 'invalid_signature' };
  }

  if (isLocalInactivityExpired(localPayload)) {
    clearPinSession();
    return { valid: false, reason: 'inactivity_expired' };
  }

  const clientKey = localPayload.id || localPayload.name;
  const buildOfflineFallback = (): VerifySessionResult => {
    if (options?.auditOpen && clientKey) {
      queuePendingPinAudit(clientKey, Date.now());
    }
    return {
      valid: true,
      token,
      session: localPayload,
      offlineFallback: true,
    };
  };

  const isOfflineNow = () => typeof navigator !== 'undefined' && navigator.onLine === false;

  if (isOfflineNow()) {
    return buildOfflineFallback();
  }

  const pendingAudits = clientKey ? readPendingPinAudits(clientKey) : [];
  const offlineEntries = pendingAudits.map((entry) => entry.enteredAt);
  const requestBody = JSON.stringify({
    action: 'verify',
    token,
    auditOpen: Boolean(options?.auditOpen),
    ...(offlineEntries.length > 0 ? { offlineEntries } : {}),
  });

  const postVerifyOnce = async (): Promise<Response> => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timeoutId = controller
      ? globalThis.setTimeout(() => controller.abort(), PIN_VERIFY_TIMEOUT_MS)
      : null;
    try {
      return await fetch('/api/pin-auth', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: requestBody,
        ...(controller ? { signal: controller.signal } : {}),
      });
    } finally {
      if (timeoutId !== null) {
        globalThis.clearTimeout(timeoutId);
      }
    }
  };

  try {
    let res: Response | null = null;
    try {
      res = await postVerifyOnce();
    } catch {
      res = null;
    }

    // Reintentar una vez tras breve pausa ante fallos transitorios (ej. despertar el móvil o cold start)
    if ((!res || res.status >= 500) && !isOfflineNow()) {
      await new Promise((resolve) => setTimeout(resolve, 350));
      try {
        res = await postVerifyOnce();
      } catch {
        res = null;
      }
    }

    if (res && res.ok) {
      const data = await res.json();
      if (data?.valid && data?.token && data?.session) {
        if (
          clientKey &&
          Array.isArray(data.syncedOfflineTimestamps) &&
          data.syncedOfflineTimestamps.length > 0
        ) {
          removeSyncedPendingPinAudits(clientKey, data.syncedOfflineTimestamps);
        }
        saveSignedPinSession(data.token);
        return {
          valid: true,
          token: data.token,
          session: {
            ...data.session,
            sessionToken: data.token,
          },
        };
      }
    }

    if (res && (res.status === 401 || res.status === 403)) {
      const errData = await res.json().catch(() => ({}));
      clearPinSession();
      return {
        valid: false,
        reason: errData?.reason === 'inactivity_expired' ? 'inactivity_expired' : 'invalid_signature',
      };
    }

    // Ante corte de red, timeout, 5xx o caída temporal del endpoint (sin rechazo 401/403),
    // mantener la sesión local firmada si no expiró la ventana de 30 días y revalidar al reconectar.
    return buildOfflineFallback();
  } catch {
    return buildOfflineFallback();
  }
}

// ==========================================
// GUARDIA PERSISTENTE ANTI-FUERZA BRUTA (5 INTENTOS)
// ==========================================

export function readPinGuardState(now = Date.now()): PinGuardState {
  try {
    const raw = localStorage.getItem(PIN_GUARD_KEY);
    if (!raw) return { failedAttempts: 0, lockoutUntil: 0 };
    const parsed = JSON.parse(raw);
    const failedAttempts = Math.max(0, Math.min(PIN_MAX_ATTEMPTS, Number(parsed?.failedAttempts) || 0));
    const lockoutUntil = Number(parsed?.lockoutUntil) || 0;

    if (lockoutUntil > 0 && lockoutUntil <= now) {
      const clean = { failedAttempts: 0, lockoutUntil: 0 };
      localStorage.setItem(PIN_GUARD_KEY, JSON.stringify(clean));
      return clean;
    }

    return { failedAttempts, lockoutUntil };
  } catch {
    return { failedAttempts: 0, lockoutUntil: 0 };
  }
}

export function applyServerLockout(lockoutSeconds: number, now = Date.now()): PinGuardState {
  const safeSeconds = Math.max(1, Number(lockoutSeconds) || 0);
  const next: PinGuardState = {
    failedAttempts: 0,
    lockoutUntil: now + safeSeconds * 1000,
  };
  try {
    localStorage.setItem(PIN_GUARD_KEY, JSON.stringify(next));
  } catch {}
  return next;
}

export function recordPinFailureLocally(now = Date.now()): { state: PinGuardState; lockedNow: boolean; lockoutSeconds: number } {
  const current = readPinGuardState(now);
  if (current.lockoutUntil > now) {
    return {
      state: current,
      lockedNow: true,
      lockoutSeconds: Math.ceil((current.lockoutUntil - now) / 1000),
    };
  }

  const nextFailures = current.failedAttempts + 1;
  if (nextFailures >= PIN_MAX_ATTEMPTS) {
    const lockoutUntil = now + PIN_LOCKOUT_MS;
    const nextState: PinGuardState = { failedAttempts: 0, lockoutUntil };
    try {
      localStorage.setItem(PIN_GUARD_KEY, JSON.stringify(nextState));
    } catch {}
    return {
      state: nextState,
      lockedNow: true,
      lockoutSeconds: Math.ceil(PIN_LOCKOUT_MS / 1000),
    };
  }

  const nextState: PinGuardState = { failedAttempts: nextFailures, lockoutUntil: 0 };
  try {
    localStorage.setItem(PIN_GUARD_KEY, JSON.stringify(nextState));
  } catch {}
  return { state: nextState, lockedNow: false, lockoutSeconds: 0 };
}

export function clearPinGuardState(): void {
  try {
    localStorage.removeItem(PIN_GUARD_KEY);
  } catch {}
}
