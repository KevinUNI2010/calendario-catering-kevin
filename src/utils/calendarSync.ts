import { CalendarEvent, Local } from '../types';
import {
  deleteSupabaseEventDetailed,
  fetchSupabaseEventUpdatedAt,
  isSupabaseConfigured,
  upsertSupabaseEventDetailed,
  upsertSupabaseLocalDetailed,
} from '../lib/supabase';
import {
  getOfflineQueue,
  QueuedAction,
  queueOfflineAction,
  STORAGE_KEYS,
} from './offlineStorage';
import { notify } from './toastHelper';

/**
 * Detecta IDs de locales recién llegados que aún no estaban registrados en el filtro
 * del usuario (sin re-marcar locales que el usuario desactivó manualmente en la sesión).
 */
export function collectNewLocaleIds(locales: Local[], knownIds: Set<string>): string[] {
  const added: string[] = [];
  for (const loc of locales) {
    if (loc.id && !knownIds.has(loc.id)) {
      knownIds.add(loc.id);
      added.push(loc.id);
    }
  }
  return added;
}

export function resolveMatchedLocalForEvent(event: CalendarEvent, locales: Local[]): {
  normalizedEvent: CalendarEvent;
  matchedLocal?: Local;
} {
  const byId = event.localId ? locales.find((l) => l.id === event.localId) : undefined;
  if (byId) {
    return {
      normalizedEvent: {
        ...event,
        localName: event.localName || byId.name,
        colorId: event.colorId || byId.colorId,
      },
      matchedLocal: byId,
    };
  }
  const normalizeName = (s: string) => s.trim().replace(/\s+/g, ' ').toLowerCase();
  const targetName = event.localName ? normalizeName(event.localName) : '';
  const byName = targetName
    ? locales.find((l) => normalizeName(l.name) === targetName)
    : undefined;
  if (byName) {
    return {
      normalizedEvent: { ...event, localId: byName.id, localName: byName.name, colorId: byName.colorId || event.colorId },
      matchedLocal: byName,
    };
  }
  return { normalizedEvent: event };
}

export async function syncCalendarEventMutation(
  event: CalendarEvent,
  options: { isNew: boolean; locales: Local[] }
): Promise<{ ok: boolean; normalizedEvent: CalendarEvent }> {
  const { normalizedEvent, matchedLocal } = resolveMatchedLocalForEvent(event, options.locales);

  if (!isSupabaseConfigured()) {
    notify.success('Guardado', options.isNew ? 'Evento creado exitosamente' : 'Evento actualizado exitosamente');
    return { ok: true, normalizedEvent };
  }

  const res = await upsertSupabaseEventDetailed(normalizedEvent, {
    isNewEvent: options.isNew,
    fallbackLocal: matchedLocal,
  });

  if (res.ok) {
    notify.success('Guardado', options.isNew ? 'Evento creado exitosamente' : 'Evento actualizado exitosamente');
    return { ok: true, normalizedEvent };
  }

  if (res.isNetworkError) {
    queueOfflineAction({
      type: options.isNew ? 'create' : 'update',
      payload: normalizedEvent,
    });
    notify.warning(
      'Guardado en este dispositivo',
      'Sin conexión estable. Se subirá a Supabase al recuperar internet.'
    );
    return { ok: true, normalizedEvent };
  }

  notify.error(
    'No se pudo guardar en Supabase',
    res.errorMessage || 'Verifica tu sesión e intenta nuevamente.'
  );
  return { ok: false, normalizedEvent };
}

export async function syncLocalMutation(local: Local, isNew: boolean): Promise<boolean> {
  if (!isSupabaseConfigured()) {
    notify.success('Guardado', isNew ? 'Local creado correctamente' : 'Local actualizado correctamente');
    return true;
  }

  const res = await upsertSupabaseLocalDetailed(local);
  if (res.ok) {
    notify.success('Guardado', isNew ? 'Local creado correctamente' : 'Local actualizado correctamente');
    return true;
  }

  if (res.isNetworkError) {
    notify.warning(
      'Guardado localmente',
      'El local se sincronizará con Supabase al recuperar internet.'
    );
    return true;
  }

  notify.error(
    'No se pudo guardar el local en Supabase',
    res.errorMessage || 'Verifica tu sesión de administrador.'
  );
  return false;
}

export async function syncDeleteEventMutation(id: string): Promise<boolean> {
  if (!isSupabaseConfigured()) {
    notify.success('Eliminado', 'Evento eliminado correctamente');
    return true;
  }

  const res = await deleteSupabaseEventDetailed(id);
  if (res.ok) {
    notify.success('Eliminado', 'Evento eliminado correctamente');
    return true;
  }

  if (res.isNetworkError) {
    queueOfflineAction({
      type: 'delete',
      payload: { id },
      source: 'offline-sync-v2',
    });
    notify.warning(
      'Eliminado en este dispositivo',
      'Sin conexión estable. Se eliminará en Supabase al recuperar internet.'
    );
    return true;
  }

  notify.error(
    'No se pudo eliminar en Supabase',
    res.errorMessage || 'Verifica tu sesión e intenta nuevamente.'
  );
  return false;
}

let activeFlushPromise: Promise<void> | null = null;

export async function flushSupabaseOfflineQueue(locales: Local[]): Promise<void> {
  if (!isSupabaseConfigured()) return;
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
  if (activeFlushPromise) return activeFlushPromise;

  activeFlushPromise = (async () => {
    const rawQueue = getOfflineQueue();
    if (rawQueue.length === 0) return;

    // Descartar acciones heredadas sin marca 'offline-sync-v2' (antes se encolaban incluso online por falta de WebSocket)
    // para evitar sobrescribir datos actuales con copias antiguas o re-ejecutar deletes históricos.
    const validQueue = rawQueue.filter((item) => item?.source === 'offline-sync-v2');
    if (validQueue.length === 0) {
      try {
        localStorage.removeItem(STORAGE_KEYS.OFFLINE_QUEUE);
      } catch {}
      return;
    }

    // Quedarse solo con la última acción pendiente por ID de evento para evitar pisar ediciones consecutivas.
    const dedupedReversed: QueuedAction[] = [];
    const seenEventIds = new Set<string>();
    for (let i = validQueue.length - 1; i >= 0; i--) {
      const item = validQueue[i];
      const eventId = item?.payload?.id ? String(item.payload.id) : '';
      if (!eventId || seenEventIds.has(eventId)) continue;
      seenEventIds.add(eventId);
      dedupedReversed.push(item);
    }
    const queue = dedupedReversed.reverse();

    const remaining: QueuedAction[] = [];

    for (const item of queue) {
      try {
        if (item.type === 'create' || item.type === 'update') {
          const { normalizedEvent, matchedLocal } = resolveMatchedLocalForEvent(item.payload, locales);
          const serverInfo = await fetchSupabaseEventUpdatedAt(normalizedEvent.id);
          if (
            serverInfo?.exists &&
            serverInfo.updatedAtMs !== null &&
            serverInfo.updatedAtMs > (item.timestamp || 0) + 5000
          ) {
            // El servidor ya tiene una versión más reciente que esta acción offline: no sobrescribir.
            continue;
          }

          const res = await upsertSupabaseEventDetailed(normalizedEvent, {
            isNewEvent: item.type === 'create',
            fallbackLocal: matchedLocal,
          });
          if (!res.ok) {
            remaining.push(item);
          }
        } else if (item.type === 'delete') {
          const res = await deleteSupabaseEventDetailed(item.payload.id);
          if (!res.ok) {
            remaining.push(item);
          }
        }
      } catch {
        remaining.push(item);
      }
    }

    try {
      if (remaining.length === 0) {
        localStorage.removeItem(STORAGE_KEYS.OFFLINE_QUEUE);
      } else {
        localStorage.setItem(STORAGE_KEYS.OFFLINE_QUEUE, JSON.stringify(remaining));
      }
    } catch {
      // Ignore storage errors
    }
  })().finally(() => {
    activeFlushPromise = null;
  });

  return activeFlushPromise;
}
