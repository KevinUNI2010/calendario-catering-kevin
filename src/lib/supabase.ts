import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { CalendarEvent, Local, UserSession, LoginAuditLog } from '../types';
import { normalizeLocalDateString } from '../utils/dateUtils';
import { saveSingleEventPhotoToIDB, deleteEventEvidenceFromIDB } from '../utils/offlineStorage';
import { detectDevice, fetchClientIp } from '../utils/deviceDetector';

// Supabase Client and Sync helpers for Vercel & Supabase
const env = (import.meta as any).env || {};
const supabaseUrl = env.VITE_SUPABASE_URL as string | undefined;
const supabaseAnonKey = env.VITE_SUPABASE_ANON_KEY as string | undefined;

let client: SupabaseClient | null = null;

function getSupabaseAuthStorageKey(): string | null {
  if (!supabaseUrl || !supabaseUrl.startsWith('http')) return null;
  try {
    const projectRef = new URL(supabaseUrl).hostname.split('.')[0];
    return projectRef ? `sb-${projectRef}-auth-token` : null;
  } catch {
    return null;
  }
}

const AUTH_DISPOSABLE_CACHE_KEYS = [
  'calendario_audit_logs_cache_v1',
  'calendario_latest_logins_cache_v1',
  'calendario_access_clients_cache_v1',
  'calendario_access_admins_cache_v1',
  'calendario_cached_events',
  'calendario_cached_menu_options',
  'reparticion_staff_cache_v1',
  'reparticion_assignments_cache_v1',
];

function createResilientAuthStorage() {
  if (typeof window === 'undefined') return undefined;
  return {
    getItem(key: string): string | null {
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string): void {
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // Liberar cachés descartables si el almacenamiento alcanzó su límite (QuotaExceededError)
        // para garantizar que el refresh_token rotado de Supabase nunca falle al guardarse.
        for (const disposableKey of AUTH_DISPOSABLE_CACHE_KEYS) {
          try {
            window.localStorage.removeItem(disposableKey);
          } catch {}
        }
        try {
          window.localStorage.setItem(key, value);
        } catch (retryErr) {
          console.warn('No se pudo persistir la sesión en localStorage:', retryErr);
        }
      }
    },
    removeItem(key: string): void {
      try {
        window.localStorage.removeItem(key);
      } catch {}
    },
  };
}

export function getSupabase(): SupabaseClient | null {
  if (client) return client;
  if (supabaseUrl && supabaseAnonKey && supabaseUrl.startsWith('http')) {
    try {
      const storageKey = getSupabaseAuthStorageKey();
      const authStorage = createResilientAuthStorage();
      client = createClient(supabaseUrl, supabaseAnonKey, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          detectSessionInUrl: true,
          ...(storageKey ? { storageKey } : {}),
          ...(authStorage ? { storage: authStorage } : {}),
        },
      });
    } catch (e) {
      console.warn('Failed to initialize Supabase client:', e);
      return null;
    }
  }
  return client;
}

export function isSupabaseConfigured(): boolean {
  return Boolean(
    supabaseUrl &&
    supabaseAnonKey &&
    supabaseUrl.startsWith('http') &&
    !supabaseUrl.includes('xyzcompany')
  );
}

// Convert DB snake_case row to CalendarEvent
export function mapRowToEvent(row: any): CalendarEvent {
  const cleanStartDate = normalizeLocalDateString(row.start_date);
  const cleanEndDate = normalizeLocalDateString(row.end_date || row.start_date);

  // Reconstruir objeto dish si vino desde la consulta ligera de campos aplanados
  let dish = row.dish;
  if (!dish && (row.proteina || row.salsa || row.carbohidrato || row.ensalada || row.guarnicion || row.platosContratadosFormula || row.cantidadPlatos !== undefined || row.platosConfirmados !== undefined || row.platosServidos !== undefined || row.platosConfirmadosFormula || row.platosServidosFormula)) {
    const parseNum = (val: any) => typeof val === 'number' ? val : (val !== undefined && val !== null && !isNaN(Number(val)) ? Number(val) : undefined);
    dish = {
      proteina: row.proteina || '',
      salsa: row.salsa || '',
      carbohidrato: row.carbohidrato || '',
      ensalada: row.ensalada || '',
      guarnicion: row.guarnicion || '',
      servilleta: row.servilleta || '',
      servilletas: Array.isArray(row.servilletas) ? row.servilletas : (row.servilleta ? [row.servilleta] : []),
      cantidadPlatos: typeof row.cantidadPlatos === 'number' ? row.cantidadPlatos : (typeof row.platosContratados === 'number' ? row.platosContratados : 0),
      platosContratados: parseNum(row.platosContratados),
      platosContratadosFormula: row.platosContratadosFormula || '',
      platosConfirmados: parseNum(row.platosConfirmados),
      platosConfirmadosFormula: row.platosConfirmadosFormula || '',
      platosServidos: parseNum(row.platosServidos),
      platosServidosFormula: row.platosServidosFormula || '',
      isTimePending: Boolean(row.isTimePending),
      isDatePending: Boolean(row.isDatePending),
      evidencePhoto: row.evidencePhoto || undefined,
    };
  }

  const evidencePhoto = row.dish?.evidencePhoto || row.evidencePhoto || row.evidence_photo || undefined;
  const hasEvidencePhoto = Boolean(row.hasEvidencePhoto || evidencePhoto);

  return {
    id: row.id,
    title: row.title,
    description: row.description || '',
    localId: row.local_id,
    localName: row.local_name,
    colorId: row.color_id || 'peacock',
    startDate: cleanStartDate,
    endDate: cleanEndDate,
    allDay: Boolean(row.all_day),
    attendees: Array.isArray(row.attendees) ? row.attendees : [],
    reminders: Array.isArray(row.reminders) ? row.reminders : [],
    notes: row.notes || '',
    dish: dish || undefined,
    evidencePhoto,
    hasEvidencePhoto,
    status: row.status || 'confirmed',
    createdBy: row.created_by || 'kevin.zambrano.inteligencia@gmail.com',
    updatedAt: row.updated_at || new Date().toISOString(),
    isTimePending: Boolean(row.is_time_pending ?? dish?.isTimePending ?? row.isTimePending),
    isDatePending: Boolean(row.is_date_pending ?? dish?.isDatePending ?? row.isDatePending),
  };
}

// Convert CalendarEvent to DB snake_case row
export function mapEventToRow(event: CalendarEvent): any {
  const isTimePending = Boolean(event.isTimePending ?? event.dish?.isTimePending);
  const isDatePending = Boolean(event.isDatePending ?? event.dish?.isDatePending);
  const dishData = event.dish ? {
    ...event.dish,
    isTimePending,
    isDatePending,
    evidencePhoto: event.evidencePhoto || event.dish.evidencePhoto || undefined,
  } : {
    isTimePending,
    isDatePending,
    evidencePhoto: event.evidencePhoto || undefined,
  };

  return {
    id: event.id,
    title: event.title,
    description: event.description,
    local_id: (event.localId && event.localId.length === 36) ? event.localId : null,
    local_name: event.localName,
    color_id: event.colorId,
    start_date: normalizeLocalDateString(event.startDate),
    end_date: normalizeLocalDateString(event.endDate || event.startDate),
    all_day: event.allDay,
    attendees: event.attendees,
    reminders: event.reminders,
    notes: event.notes,
    dish: dishData,
    status: event.status,
    created_by: event.createdBy,
    updated_at: new Date().toISOString(),
  };
}

export function mapRowToLocal(row: any): Local {
  return {
    id: row.id,
    name: row.name,
    colorId: row.color_id || 'peacock',
  };
}

export async function fetchSupabaseEvents(session?: UserSession): Promise<CalendarEvent[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    // Consulta optimizada ultra ligera: descarga todos los datos del evento y menú
    // excluyendo las fotos pesadas en base64 (reduce el payload de 11.5 MB a solo ~88 KB)
    const fields = [
      'id', 'title', 'description', 'start_date', 'end_date', 'all_day',
      'color_id', 'local_id', 'local_name', 'status', 'created_by', 'notes',
      'attendees', 'reminders', 'created_at', 'updated_at',
      'dish->salsa', 'dish->ensalada', 'dish->proteina', 'dish->guarnicion',
      'dish->carbohidrato', 'dish->servilleta', 'dish->servilletas',
      'dish->cantidadPlatos', 'dish->platosContratados', 'dish->platosContratadosFormula',
      'dish->platosConfirmados', 'dish->platosConfirmadosFormula',
      'dish->platosServidos', 'dish->platosServidosFormula',
      'dish->isTimePending', 'dish->isDatePending'
    ].join(',');

    let query = sb.from('events').select(fields).order('start_date', { ascending: true });
    
    // Si la sesión no es admin y tiene locales restringidos, filtrar por local_id
    if (session && session.role !== 'admin' && session.allowedLocales && session.allowedLocales.length > 0) {
      query = query.in('local_id', session.allowedLocales);
    }

    // Ejecutar en paralelo la consulta de eventos ligeros y la lista de IDs con foto (~3 KB)
    const [eventsRes, photosRes] = await Promise.all([
      query,
      sb.from('events').select('id').not('dish->evidencePhoto', 'is', null)
    ]);

    if (eventsRes.error) {
      console.warn('Lightweight query failed, fallback to standard select:', eventsRes.error.message);
      let fallbackQuery = sb.from('events').select('*').order('start_date', { ascending: true });
      if (session && session.role !== 'admin' && session.allowedLocales && session.allowedLocales.length > 0) {
        fallbackQuery = fallbackQuery.in('local_id', session.allowedLocales);
      }
      const { data, error } = await fallbackQuery;
      if (error) throw error;
      return (data || []).map(mapRowToEvent);
    }

    if (!eventsRes.data) return [];

    const photoIdSet = new Set(
      photosRes.data ? photosRes.data.map((r: any) => r.id) : []
    );

    return eventsRes.data.map((row: any) => {
      const evt = mapRowToEvent(row);
      if (photoIdSet.has(evt.id)) {
        evt.hasEvidencePhoto = true;
      }
      return evt;
    });
  } catch (err) {
    console.warn('Supabase fetch events failed:', err);
    return null;
  }
}

/**
 * Descarga bajo demanda la foto de evidencia de un evento específico (~150 KB)
 * cuando el usuario abre el modal o solicita ver la evidencia.
 */
export async function fetchSupabaseEventEvidence(eventId: string): Promise<string | null> {
  const sb = getSupabase();
  if (!sb || !eventId) return null;
  try {
    const { data, error } = await sb
      .from('events')
      .select('dish->evidencePhoto')
      .eq('id', eventId)
      .maybeSingle();

    if (error || !data) return null;
    return (data as any).evidencePhoto || null;
  } catch (err) {
    console.warn('Could not fetch single event evidence:', err);
    return null;
  }
}

export async function fetchSupabaseLocales(): Promise<Local[] | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.from('locales').select('*').order('name', { ascending: true });
    if (error) throw error;
    if (!data) return [];
    return data.map(mapRowToLocal);
  } catch (err) {
    console.warn('Supabase fetch locales failed:', err);
    return null;
  }
}

export async function fetchSupabaseClientByPin(pin: string): Promise<any | null> {
  const sb = getSupabase();
  if (!sb) return null;
  const cleanPin = pin.trim();
  if (!cleanPin || cleanPin.length < 4) return null;

  try {
    // Verificación segura mediante RPC (Bóveda Segura sin exponer la tabla clients)
    const { data: rpcData, error: rpcError } = await sb.rpc('verify_client_pin', { p_pin: cleanPin });
    if (rpcError) {
      console.warn('Verificación de cliente falló:', rpcError.message);
      return null;
    }
    return rpcData || null;
  } catch (err) {
    console.warn('Supabase fetch client failed:', err);
    return null;
  }
}

export interface SupabaseMutationResult {
  ok: boolean;
  errorMessage?: string;
  isAuthError?: boolean;
  isNetworkError?: boolean;
}

function classifySupabaseMutationError(err: any): Omit<SupabaseMutationResult, 'ok'> {
  const code = String(err?.code || '');
  const message = String(err?.message || err?.details || 'Error al guardar en Supabase');
  const isNetworkError = isDeviceOffline() || isRetryableSupabaseAuthError(err);
  const isAuthError =
    !isNetworkError &&
    (isJwtOrAuthRejection(err) || code === '42501' || /row-level security|permission denied/i.test(message));

  if (isAuthError) {
    return {
      isAuthError: true,
      isNetworkError: false,
      errorMessage: 'Tu sesión de administrador expiró o no tiene permisos. Vuelve a iniciar sesión con Google.',
    };
  }
  if (isNetworkError) {
    return {
      isAuthError: false,
      isNetworkError: true,
      errorMessage: 'Sin conexión estable con Supabase.',
    };
  }
  return {
    isAuthError: false,
    isNetworkError: false,
    errorMessage: message,
  };
}

export async function upsertSupabaseLocalDetailed(local: Local): Promise<SupabaseMutationResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false, errorMessage: 'Supabase no está configurado.' };
  if (isDeviceOffline()) return { ok: false, isNetworkError: true, errorMessage: 'Sin conexión.' };

  const payload = {
    id: local.id,
    name: local.name,
    color_id: local.colorId,
  };

  try {
    let { error } = await sb.from('locales').upsert(payload);
    if (error && isJwtOrAuthRejection(error)) {
      try {
        await sb.auth.refreshSession();
        const retry = await sb.from('locales').upsert(payload);
        error = retry.error;
      } catch {}
    }
    if (error) {
      console.warn('Supabase upsert local failed:', error);
      return { ok: false, ...classifySupabaseMutationError(error) };
    }
    return { ok: true };
  } catch (err) {
    console.warn('Supabase upsert local failed:', err);
    return { ok: false, ...classifySupabaseMutationError(err) };
  }
}

export async function upsertSupabaseLocal(local: Local): Promise<boolean> {
  const res = await upsertSupabaseLocalDetailed(local);
  return res.ok;
}

export async function fetchSupabaseMenuOptions(): Promise<any | null> {
  const sb = getSupabase();
  if (!sb) return null;
  try {
    const { data, error } = await sb.from('menu_items').select('*').eq('is_active', true);
    if (error) throw error;
    
    const options: any = {
      proteinas: [],
      ensaladas: [],
      salsas: [],
      guarniciones: [],
      carbohidratos: [],
      servilletas: []
    };

    if (data) {
      data.forEach((item: any) => {
        if (options[item.category]) {
          options[item.category].push(item.name);
        }
      });
    }

    return options;
  } catch (err) {
    console.warn('Supabase fetch menu options failed:', err);
    return null;
  }
}

export async function upsertSupabaseMenuOptions(options: any): Promise<boolean> {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    // Delete existing
    await sb.from('menu_items').delete().not('id', 'is', null);

    const newItems: any[] = [];
    Object.keys(options).forEach(category => {
      if (Array.isArray(options[category])) {
        options[category].forEach((name: string) => {
          newItems.push({ name, category, is_active: true });
        });
      }
    });

    if (newItems.length > 0) {
      const { error } = await sb.from('menu_items').insert(newItems);
      if (error) throw error;
    }
    return true;
  } catch (err) {
    console.warn('Supabase upsert menu options failed:', err);
    return false;
  }
}

export async function upsertSupabaseEventDetailed(
  event: CalendarEvent,
  options?: { isNewEvent?: boolean; fallbackLocal?: Local }
): Promise<SupabaseMutationResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false, errorMessage: 'Supabase no está configurado.' };
  try {
    const isExplicitlyDeleted = event.evidencePhoto === null || event.dish?.evidencePhoto === null;
    let evidencePhotoToSave = event.evidencePhoto || event.dish?.evidencePhoto;

    // Si el evento es existente y no trae la foto cargada en memoria, preservamos la foto existente en Supabase.
    if (!options?.isNewEvent && !isExplicitlyDeleted && !evidencePhotoToSave && event.id && !isDeviceOffline()) {
      try {
        const existingPhoto = await fetchSupabaseEventEvidence(event.id);
        if (existingPhoto) {
          evidencePhotoToSave = existingPhoto;
        }
      } catch (e) {
        console.warn('Could not check existing photo for event:', event.id, e);
      }
    }

    const finalPhoto = isExplicitlyDeleted ? undefined : (evidencePhotoToSave || undefined);

    const safeEvent: CalendarEvent = {
      ...event,
      evidencePhoto: finalPhoto,
      dish: event.dish ? {
        ...event.dish,
        evidencePhoto: finalPhoto,
      } : undefined,
      hasEvidencePhoto: isExplicitlyDeleted ? false : Boolean(finalPhoto || event.hasEvidencePhoto),
    };

    const syncLocalPhotoIDB = () => {
      if (finalPhoto && typeof finalPhoto === 'string') {
        saveSingleEventPhotoToIDB(event.id, finalPhoto).catch(() => {});
      } else if (isExplicitlyDeleted) {
        deleteEventEvidenceFromIDB(event.id).catch(() => {});
      }
    };

    if (isDeviceOffline()) {
      syncLocalPhotoIDB();
      return { ok: false, isNetworkError: true, errorMessage: 'Sin conexión.' };
    }

    const row = mapEventToRow(safeEvent);
    let { error } = await sb.from('events').upsert(row);

    // Si el JWT venció durante la sesión, refrescar y reintentar una vez
    if (error && isJwtOrAuthRejection(error)) {
      try {
        await sb.auth.refreshSession();
        const retry = await sb.from('events').upsert(row);
        error = retry.error;
      } catch {}
    }

    // Si falla por FK de local_id (ej. local recién creado que no subió a Supabase aún), subir el local y reintentar
    if (error && String(error.code || '') === '23503' && options?.fallbackLocal && row.local_id) {
      const localRes = await upsertSupabaseLocalDetailed(options.fallbackLocal);
      if (localRes.ok) {
        const retryAfterLocal = await sb.from('events').upsert(row);
        error = retryAfterLocal.error;
      }
    }

    if (error) {
      console.warn('Supabase upsert event failed:', error);
      syncLocalPhotoIDB();
      return { ok: false, ...classifySupabaseMutationError(error) };
    }

    syncLocalPhotoIDB();
    return { ok: true };
  } catch (err) {
    console.warn('Supabase upsert event failed:', err);
    return { ok: false, ...classifySupabaseMutationError(err) };
  }
}

export async function upsertSupabaseEvent(event: CalendarEvent): Promise<boolean> {
  const res = await upsertSupabaseEventDetailed(event);
  return res.ok;
}

export async function fetchSupabaseEventUpdatedAt(
  id: string
): Promise<{ exists: boolean; updatedAtMs: number | null } | null> {
  const sb = getSupabase();
  if (!sb || !id || isDeviceOffline()) return null;
  try {
    const { data, error } = await sb
      .from('events')
      .select('id, updated_at')
      .eq('id', id)
      .maybeSingle();
    if (error) return null;
    if (!data) return { exists: false, updatedAtMs: null };
    const parsed = data.updated_at ? Date.parse(String(data.updated_at)) : NaN;
    return { exists: true, updatedAtMs: Number.isFinite(parsed) ? parsed : null };
  } catch {
    return null;
  }
}

export async function deleteSupabaseEventDetailed(id: string): Promise<SupabaseMutationResult> {
  const sb = getSupabase();
  if (!sb) return { ok: false, errorMessage: 'Supabase no está configurado.' };
  if (isDeviceOffline()) return { ok: false, isNetworkError: true, errorMessage: 'Sin conexión.' };
  try {
    let { error } = await sb.from('events').delete().eq('id', id);
    if (error && isJwtOrAuthRejection(error)) {
      try {
        await sb.auth.refreshSession();
        const retry = await sb.from('events').delete().eq('id', id);
        error = retry.error;
      } catch {}
    }
    if (error) {
      console.warn('Supabase delete event failed:', error);
      return { ok: false, ...classifySupabaseMutationError(error) };
    }
    return { ok: true };
  } catch (err) {
    console.warn('Supabase delete event failed:', err);
    return { ok: false, ...classifySupabaseMutationError(err) };
  }
}

export async function deleteSupabaseEvent(id: string): Promise<boolean> {
  const res = await deleteSupabaseEventDetailed(id);
  return res.ok;
}

export function subscribeSupabaseEvents(
  onInsert: (event: CalendarEvent) => void,
  onUpdate: (event: CalendarEvent) => void,
  onDelete: (id: string) => void
): (() => void) | null {
  const sb = getSupabase();
  if (!sb) return null;

  try {
    const channel = sb
      .channel('realtime:events')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'events' },
        (payload) => {
          if (payload.new) {
            onInsert(mapRowToEvent(payload.new));
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'events' },
        (payload) => {
          if (payload.new) {
            onUpdate(mapRowToEvent(payload.new));
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'DELETE', schema: 'public', table: 'events' },
        (payload) => {
          if (payload.old && payload.old.id) {
            onDelete(payload.old.id);
          }
        }
      )
      .subscribe();

    return () => {
      sb.removeChannel(channel);
    };
  } catch (err) {
    console.warn('Failed to subscribe to Supabase channel', err);
    return null;
  }
}


const ACCESS_CACHE_KEYS = {
  CLIENTS: 'calendario_access_clients_cache_v1',
  ADMINS: 'calendario_access_admins_cache_v1',
  AUDIT_LOGS: 'calendario_audit_logs_cache_v1',
  LATEST_LOGINS: 'calendario_latest_logins_cache_v1',
  UPDATED_AT: 'calendario_audit_cache_updated_at_v1',
} as const;

function isDeviceOffline(): boolean {
  return typeof navigator !== 'undefined' && navigator.onLine === false;
}

function readAccessCache<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeAccessCache<T>(key: string, value: T, trackAuditTimestamp = false): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
    if (trackAuditTimestamp) {
      window.localStorage.setItem(ACCESS_CACHE_KEYS.UPDATED_AT, new Date().toISOString());
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function getAccessAuditCacheUpdatedAt(): string | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage.getItem(ACCESS_CACHE_KEYS.UPDATED_AT);
  } catch {
    return null;
  }
}

export async function fetchSupabaseClients() {
  const sb = getSupabase();
  if (!sb || isDeviceOffline()) return readAccessCache<any[]>(ACCESS_CACHE_KEYS.CLIENTS, []);
  try {
    const { data, error } = await sb.from('clients').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    const rows = data || [];
    writeAccessCache(ACCESS_CACHE_KEYS.CLIENTS, rows);
    return rows;
  } catch (err) {
    console.warn('Supabase fetch clients failed:', err);
    return readAccessCache<any[]>(ACCESS_CACHE_KEYS.CLIENTS, []);
  }
}

export async function upsertSupabaseClient(client: any) {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb.from('clients').upsert({
      id: client.id,
      name: client.name,
      pin: client.pin,
      allowed_locales: client.allowed_locales,
      role: client.role || 'dueño'
    });
    if (error) throw error;
    return true;
  } catch (err) {
    console.warn('Supabase upsert client failed:', err);
    return false;
  }
}

export async function deleteSupabaseClient(id: string) {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb.from('clients').delete().eq('id', id);
    if (error) throw error;
    return true;
  } catch (err) {
    console.warn('Supabase delete client failed:', err);
    return false;
  }
}

export async function fetchSupabaseAdmins() {
  const sb = getSupabase();
  if (!sb || isDeviceOffline()) return readAccessCache<any[]>(ACCESS_CACHE_KEYS.ADMINS, []);
  try {
    const { data, error } = await sb.from('admin_emails').select('*').order('created_at', { ascending: false });
    if (error) throw error;
    const rows = data || [];
    writeAccessCache(ACCESS_CACHE_KEYS.ADMINS, rows);
    return rows;
  } catch (err) {
    console.warn('Supabase fetch admins failed:', err);
    return readAccessCache<any[]>(ACCESS_CACHE_KEYS.ADMINS, []);
  }
}

export async function upsertSupabaseAdmin(email: string) {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb.from('admin_emails').upsert({ email });
    if (error) throw error;
    return true;
  } catch (err) {
    console.warn('Supabase upsert admin failed:', err);
    return false;
  }
}

export async function deleteSupabaseAdmin(id: string) {
  const sb = getSupabase();
  if (!sb) return false;
  try {
    const { error } = await sb.from('admin_emails').delete().eq('id', id);
    if (error) throw error;
    return true;
  } catch (err) {
    console.warn('Supabase delete admin failed:', err);
    return false;
  }
}

// ==========================================
// AUDITORÍA DE INICIOS DE SESIÓN (LOGIN AUDIT)
// ==========================================

export interface LogLoginParams {
  client_id?: string | null;
  client_name: string;
  role: string;
  method?: 'pin' | 'google';
  status?: 'success' | 'failed';
  failure_reason?: string;
}

/**
 * Registra de manera 100% silenciosa y en segundo plano un intento o éxito de login.
 * No bloquea la ejecución de la app ni muestra alertas al usuario.
 */
export function logLoginAttempt(params: LogLoginParams): void {
  const sb = getSupabase();
  if (!sb) return;

  // Ejecución en segundo plano completamente asíncrona
  (async () => {
    try {
      const { deviceName, userAgent } = detectDevice();
      const ip = await fetchClientIp();

      await sb.from('login_audit_logs').insert({
        client_id: params.client_id || null,
        client_name: params.client_name,
        role: params.role || 'viewer',
        method: params.method || 'pin',
        status: params.status || 'success',
        failure_reason: params.failure_reason || null,
        device: deviceName,
        user_agent: userAgent,
        ip_address: ip || null,
      });
    } catch (e) {
      console.warn('Fallo silencioso al registrar auditoría:', e);
    }
  })();
}

/**
 * Obtiene los registros de auditoría más recientes ordenados del más nuevo al más antiguo.
 * Consulta por separado el historial de empleados/PIN y el de administradores para evitar
 * que las aperturas frecuentes del administrador desplacen u oculten los ingresos del personal.
 */
export async function fetchLoginAuditLogs(limit = 200): Promise<LoginAuditLog[]> {
  const sb = getSupabase();
  if (!sb || isDeviceOffline()) {
    return readAccessCache<LoginAuditLog[]>(ACCESS_CACHE_KEYS.AUDIT_LOGS, []).slice(0, limit);
  }
  try {
    const [staffRes, adminRes] = await Promise.all([
      sb
        .from('login_audit_logs')
        .select('*')
        .neq('role', 'admin')
        .order('created_at', { ascending: false })
        .limit(limit),
      sb
        .from('login_audit_logs')
        .select('*')
        .eq('role', 'admin')
        .order('created_at', { ascending: false })
        .limit(80),
    ]);

    if (staffRes.error) throw staffRes.error;
    if (adminRes.error) throw adminRes.error;

    const mergedMap = new Map<string, LoginAuditLog>();
    for (const row of [...(staffRes.data || []), ...(adminRes.data || [])]) {
      const log = row as LoginAuditLog;
      if (log.id && !mergedMap.has(log.id)) {
        mergedMap.set(log.id, log);
      }
    }

    const sorted = Array.from(mergedMap.values()).sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
    writeAccessCache(ACCESS_CACHE_KEYS.AUDIT_LOGS, sorted, true);
    return sorted;
  } catch (err) {
    console.warn('fetchLoginAuditLogs failed:', err);
    return readAccessCache<LoginAuditLog[]>(ACCESS_CACHE_KEYS.AUDIT_LOGS, []).slice(0, limit);
  }
}

/**
 * Obtiene el último acceso exitoso registrado de cada cliente/usuario y administrador.
 * Consulta por separado empleados (role != 'admin') y admins para evitar que el volumen
 * de logs de administradores oculte el último ingreso de cocineros, mozos o dueños.
 * Retorna un mapa: { [client_id]: LoginAuditLog, [client_name]: LoginAuditLog }
 */
export async function fetchLatestClientLogins(): Promise<Record<string, LoginAuditLog>> {
  const sb = getSupabase();
  if (!sb || isDeviceOffline()) {
    return readAccessCache<Record<string, LoginAuditLog>>(ACCESS_CACHE_KEYS.LATEST_LOGINS, {});
  }
  try {
    const [staffRes, adminRes] = await Promise.all([
      sb
        .from('login_audit_logs')
        .select('*')
        .eq('status', 'success')
        .neq('role', 'admin')
        .order('created_at', { ascending: false })
        .limit(500),
      sb
        .from('login_audit_logs')
        .select('*')
        .eq('status', 'success')
        .eq('role', 'admin')
        .order('created_at', { ascending: false })
        .limit(100),
    ]);

    if (staffRes.error) throw staffRes.error;
    if (adminRes.error) throw adminRes.error;

    const map: Record<string, LoginAuditLog> = {};
    const rows = [...(staffRes.data || []), ...(adminRes.data || [])];
    for (const log of rows) {
      if (log.client_id && !map[log.client_id]) {
        map[log.client_id] = log as LoginAuditLog;
      }
      if (log.client_name && !map[log.client_name]) {
        map[log.client_name] = log as LoginAuditLog;
      }
    }
    writeAccessCache(ACCESS_CACHE_KEYS.LATEST_LOGINS, map, true);
    return map;
  } catch (err) {
    console.warn('fetchLatestClientLogins failed:', err);
    return readAccessCache<Record<string, LoginAuditLog>>(ACCESS_CACHE_KEYS.LATEST_LOGINS, {});
  }
}

// ==============================================================================
// PERSISTENCIA RESILIENTE DE SESIÓN ADMIN (CACHÉ VERIFICADA + PORTAL ACTIVO)
// ==============================================================================

const ADMIN_VERIFIED_CACHE_KEY = 'calendario_verified_admin_cache_v1';
const LAST_PORTAL_KEY = 'calendario_last_portal_v1';
const ADMIN_VERIFIED_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 días

interface VerifiedAdminCacheEntry {
  email: string;
  verifiedAt: number;
}

export function readLastPortal(): 'admin' | 'pin' | null {
  if (typeof window === 'undefined') return null;
  try {
    const val = window.localStorage.getItem(LAST_PORTAL_KEY);
    return val === 'admin' || val === 'pin' ? val : null;
  } catch {
    return null;
  }
}

export function writeLastPortal(portal: 'admin' | 'pin' | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!portal) {
      window.localStorage.removeItem(LAST_PORTAL_KEY);
    } else {
      window.localStorage.setItem(LAST_PORTAL_KEY, portal);
    }
  } catch {
    // Ignore storage quota errors
  }
}

export function readVerifiedAdminCache(now = Date.now()): VerifiedAdminCacheEntry | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(ADMIN_VERIFIED_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<VerifiedAdminCacheEntry>;
    if (!parsed?.email || typeof parsed.email !== 'string') return null;
    const verifiedAt = Number(parsed.verifiedAt);
    if (!Number.isFinite(verifiedAt) || now - verifiedAt > ADMIN_VERIFIED_CACHE_TTL_MS) {
      window.localStorage.removeItem(ADMIN_VERIFIED_CACHE_KEY);
      return null;
    }
    return { email: parsed.email.trim(), verifiedAt };
  } catch {
    return null;
  }
}

export function isVerifiedAdminCached(email: string, now = Date.now()): boolean {
  const cached = readVerifiedAdminCache(now);
  if (!cached || !email) return false;
  return cached.email.toLowerCase() === email.trim().toLowerCase();
}

export function writeVerifiedAdminCache(email: string, now = Date.now()): void {
  if (typeof window === 'undefined' || !email) return;
  try {
    window.localStorage.setItem(
      ADMIN_VERIFIED_CACHE_KEY,
      JSON.stringify({ email: email.trim(), verifiedAt: now })
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function clearVerifiedAdminCache(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.removeItem(ADMIN_VERIFIED_CACHE_KEY);
  } catch {
    // Ignore storage errors
  }
}

/**
 * Lee de respaldo el correo de una sesión Supabase ya almacenada localmente
 * únicamente para sobrevivir microcortes o despertar sin red cuando el JWT de 1h venció.
 */
export function getStoredSupabaseAuthEmail(): string | null {
  if (typeof window === 'undefined') return null;
  const storageKey = getSupabaseAuthStorageKey();
  if (!storageKey) return null;
  try {
    const raw = window.localStorage.getItem(storageKey);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    const email = parsed?.user?.email;
    const refreshToken = parsed?.refresh_token;
    if (typeof email === 'string' && email.trim() && typeof refreshToken === 'string' && refreshToken.trim()) {
      return email.trim();
    }
    return null;
  } catch {
    return null;
  }
}

export function isRetryableSupabaseAuthError(error: any): boolean {
  if (!error) return false;
  if (isDeviceOffline()) return true;
  const name = String(error?.name || '');
  const status = Number(error?.status);
  const msg = String(error?.message || '');
  if (
    name === 'AuthRetryableFetchError' ||
    name === 'AuthRefreshDiscardedError' ||
    name === 'AuthUnknownError' ||
    status === 0 ||
    status >= 500 ||
    status === 408 ||
    status === 429
  ) {
    return true;
  }
  if (status >= 400 && status < 500) return false;
  return /fetch|network|timeout|abort|load failed|connection|failed to fetch/i.test(msg);
}

function isJwtOrAuthRejection(error: any): boolean {
  if (!error) return false;
  const status = Number(error?.status);
  const code = String(error?.code || '');
  const msg = String(error?.message || '');
  return (
    status === 401 ||
    status === 403 ||
    code === 'PGRST301' ||
    /jwt|expired|invalid token|unauthorized/i.test(msg)
  );
}

export type AdminVerificationOutcome =
  | { status: 'authorized'; email: string; fromCache?: boolean }
  | { status: 'unauthorized'; email: string }
  | { status: 'network_error'; email: string };

/**
 * Envuelve supabase.auth.getSession() con un límite de tiempo acotado para evitar
 * que el backoff exponencial interno de GoTrue (hasta 30s) congele la pantalla inicial
 * cuando la red falla al despertar el dispositivo.
 */
export async function getSupabaseSessionBounded(
  supabase: SupabaseClient,
  timeoutMs = 2500
): Promise<{
  session: any | null;
  error: any | null;
  timedOut: boolean;
  settledPromise: Promise<{ data: { session: any | null }; error: any | null }>;
}> {
  const settledPromise = supabase.auth.getSession();
  const effectiveTimeout = isDeviceOffline() ? 150 : timeoutMs;

  const raced = await Promise.race([
    settledPromise.then((res) => ({ kind: 'done' as const, res })),
    new Promise<{ kind: 'timeout' }>((resolve) =>
      globalThis.setTimeout(() => resolve({ kind: 'timeout' }), effectiveTimeout)
    ),
  ]);

  if (raced.kind === 'done') {
    return {
      session: raced.res.data.session,
      error: raced.res.error,
      timedOut: false,
      settledPromise,
    };
  }

  return { session: null, error: null, timedOut: true, settledPromise };
}

export async function verifySupabaseAdminEmail(
  supabase: SupabaseClient,
  email: string,
  options?: { allowOfflineCache?: boolean }
): Promise<AdminVerificationOutcome> {
  const allowCache = options?.allowOfflineCache !== false;

  const fallbackFromCacheOrNetworkError = (targetEmail: string): AdminVerificationOutcome => {
    if (allowCache && isVerifiedAdminCached(targetEmail)) {
      return { status: 'authorized', email: targetEmail, fromCache: true };
    }
    return { status: 'network_error', email: targetEmail };
  };

  if (isDeviceOffline()) {
    return fallbackFromCacheOrNetworkError(email);
  }

  // 1. Asegurar que existe un access_token de usuario vigente antes de consultar admin_emails.
  //    Si supabase-js no obtiene token, PostgREST usaría la anon key y RLS devolvería [] (HTTP 200) sin error.
  let activeAccessToken: string | null = null;
  let effectiveEmail = email;
  try {
    const { data: { session }, error: sessErr } = await supabase.auth.getSession();
    const expiresAtMs = session?.expires_at ? session.expires_at * 1000 : 0;
    if (session?.access_token && expiresAtMs > Date.now() + 10_000) {
      activeAccessToken = session.access_token;
      effectiveEmail = session.user?.email || email;
    } else if (!sessErr || isRetryableSupabaseAuthError(sessErr)) {
      const { data: refreshed } = await supabase.auth.refreshSession();
      if (refreshed?.session?.access_token) {
        activeAccessToken = refreshed.session.access_token;
        effectiveEmail = refreshed.session.user?.email || email;
      } else if (session?.access_token) {
        activeAccessToken = session.access_token;
        effectiveEmail = session.user?.email || email;
      }
    }
  } catch {
    // Continuar hacia fallback de caché o error temporal
  }

  if (!activeAccessToken) {
    return fallbackFromCacheOrNetworkError(effectiveEmail);
  }

  const { data: adminData, error: adminError } = await supabase
    .from('admin_emails')
    .select('email')
    .ilike('email', effectiveEmail)
    .maybeSingle();

  let finalData = adminData;
  let finalError = adminError;

  if (finalError) {
    console.warn('Error inicial verificando admin_emails, reintentando:', finalError);
    if (isJwtOrAuthRejection(finalError)) {
      try {
        const { data: refreshed } = await supabase.auth.refreshSession();
        if (refreshed?.session?.access_token) {
          activeAccessToken = refreshed.session.access_token;
          effectiveEmail = refreshed.session.user?.email || effectiveEmail;
        }
      } catch {
        // Ignorar fallo transitorio de refresco
      }
    } else {
      await new Promise((resolve) => globalThis.setTimeout(resolve, 350));
    }

    const retryRes = await supabase
      .from('admin_emails')
      .select('email')
      .ilike('email', effectiveEmail)
      .maybeSingle();
    finalData = retryRes.data;
    finalError = retryRes.error;
  }

  if (finalError) {
    console.warn('Error temporal verificando admin_emails (se conserva sesión Supabase):', finalError);
    return fallbackFromCacheOrNetworkError(effectiveEmail);
  }

  if (finalData) {
    writeVerifiedAdminCache(effectiveEmail);
    return { status: 'authorized', email: effectiveEmail };
  }

  // 2. Antes de aceptar "no está en admin_emails" (HTTP 200 con null), confirmar que la consulta no cayó a anon.
  try {
    const { data: { session: postSession } } = await supabase.auth.getSession();
    const tokenToVerify = postSession?.access_token || activeAccessToken;
    if (!tokenToVerify) {
      return fallbackFromCacheOrNetworkError(effectiveEmail);
    }

    const { data: userCheck, error: userErr } = await supabase.auth.getUser(tokenToVerify);
    if (userErr || !userCheck?.user?.email) {
      // JWT inválido o error de red durante getUser(): intentar refrescar una vez antes de rendirse
      if (userErr && isJwtOrAuthRejection(userErr)) {
        const { data: refreshed } = await supabase.auth.refreshSession().catch(() => ({ data: { session: null } }));
        if (refreshed?.session?.access_token) {
          const emailAfterRefresh = refreshed.session.user?.email || effectiveEmail;
          const recheck = await supabase
            .from('admin_emails')
            .select('email')
            .ilike('email', emailAfterRefresh)
            .maybeSingle();
          if (!recheck.error && recheck.data) {
            writeVerifiedAdminCache(emailAfterRefresh);
            return { status: 'authorized', email: emailAfterRefresh };
          }
          if (!recheck.error && !recheck.data) {
            clearVerifiedAdminCache();
            return { status: 'unauthorized', email: emailAfterRefresh };
          }
        }
      }
      return fallbackFromCacheOrNetworkError(effectiveEmail);
    }

    // Confirmado: el usuario tiene un JWT válido autenticado y NO figura en admin_emails
    clearVerifiedAdminCache();
    return { status: 'unauthorized', email: userCheck.user.email };
  } catch {
    return fallbackFromCacheOrNetworkError(effectiveEmail);
  }
}
