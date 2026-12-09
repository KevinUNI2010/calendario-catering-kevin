import React, { useState, useEffect, useRef, useMemo } from 'react';
import { CalendarEvent, Local, EmailLog, ViewMode, GOOGLE_CALENDAR_COLORS, UserSession } from './types';
import { 
  INITIAL_EVENTS, 
  DEFAULT_LOCALES,
  DEFAULT_MENU_OPTIONS 
} from './data/seedData';
import { 
  saveCachedEvents, 
  getCachedEvents, 
  getEventsFromIDB,
  saveCachedLocales, 
  getCachedLocales,
  saveCachedMenuOptions,
  getCachedMenuOptions,
  queueOfflineAction, 
  getOfflineQueue, 
  clearOfflineQueue,
  useOnlineStatus 
} from './utils/offlineStorage';
import { NotificationItem, notificationService } from './utils/notifications';
import { soundManager } from './utils/soundEffects';
import { formatISO, MONTH_NAMES_ES, isSameDay, formatEventTime, parseEventDate } from './utils/dateUtils';
import { notify } from './utils/toastHelper';

import { HonorNavbar } from './honor-components/HonorNavbar';
import { HonorSidebar } from './honor-components/HonorSidebar';
import { HonorMonthView } from './honor-components/HonorMonthView';
import { WeekView } from './components/WeekView';
import { DayView } from './components/DayView';
import { AgendaView } from './components/AgendaView';
import { LocalSummaryPopover } from './components/LocalSummaryPopover';
import { EventModal } from './components/EventModal';
import { LocalModal } from './components/LocalModal';
import { MenuSettingsModal } from './components/MenuSettingsModal';
import { ShareModal } from './components/ShareModal';
import { EmailOutboxModal } from './components/EmailOutboxModal';
import { NotificationsDrawer } from './components/NotificationsDrawer';
import { SupabaseModal } from './components/SupabaseModal';
import { DailyMenuSummaryModal } from './components/DailyMenuSummaryModal';
import { SummaryConfigModal } from './components/SummaryConfigModal';
import { AccessManagementModal } from './components/AccessManagementModal';
import { HonorDayDetailsModal } from './honor-components/HonorDayDetailsModal';
import { ScanFichaQuickModal } from './components/ScanFichaQuickModal';
import { buildScannedEventDraft } from './utils/scanFichaClient';
import { RagFloatingButton } from './components/rag/RagFloatingButton';
import { ReparticionFloatingButton } from './components/reparticion/ReparticionFloatingButton';
import { RagChatModal } from './components/rag/RagChatModal';
import { SyncStatusBanner, SyncState } from './components/SyncStatusBanner';
import { 
  isSupabaseConfigured, 
  fetchSupabaseEvents, 
  fetchSupabaseLocales,
  fetchSupabaseMenuOptions,
  upsertSupabaseEvent, 
  deleteSupabaseEvent, 
  upsertSupabaseLocal,
  upsertSupabaseMenuOptions,
  subscribeSupabaseEvents 
} from './lib/supabase';

interface CalendarAppProps {
  session: UserSession;
  onLogout: () => void;
}

export function HonorCalendarApp({ session, onLogout }: CalendarAppProps) {
  // Online/Offline status
  const isOnline = useOnlineStatus();

  // Calendar Date State (default to current date)
  const [currentDate, setCurrentDate] = useState<Date>(() => new Date());
  const [viewMode, setViewMode] = useState<ViewMode>('month');
  const [searchQuery, setSearchQuery] = useState('');
  const [isSidebarOpen, setIsSidebarOpen] = useState(() => typeof window !== 'undefined' ? window.innerWidth >= 1024 : true);

  // Data State
  const [events, setEvents] = useState<CalendarEvent[]>(() => {
    return getCachedEvents() || INITIAL_EVENTS;
  });
  
  const [allLocales, setAllLocales] = useState<Local[]>(() => {
    return getCachedLocales() || DEFAULT_LOCALES;
  });

  const [menuOptions, setMenuOptions] = useState(() => {
    return getCachedMenuOptions() || DEFAULT_MENU_OPTIONS;
  });

  // Filter locales if the user is a viewer
  const locales = useMemo(() => {
    if (session.role === 'admin') return allLocales;
    return allLocales.filter(l => session.allowedLocales?.includes(l.id));
  }, [allLocales, session]);

  // Filters State
  const [selectedLocalIds, setSelectedLocalIds] = useState<string[]>(() => locales.map(l => l.id));

  // Initial loading state: if cache is empty, display a non-blocking loading indicator
  const [isLoadingData, setIsLoadingData] = useState(() => {
    const cachedEvts = getCachedEvents();
    const cachedLocs = getCachedLocales();
    return !(cachedEvts && cachedEvts.length > 0 && cachedLocs && cachedLocs.length > 0);
  });
  const [syncState, setSyncState] = useState<SyncState>(() =>
    isSupabaseConfigured() && (typeof navigator === 'undefined' || navigator.onLine)
      ? 'syncing'
      : 'idle'
  );

  // Auto-sync selectedLocalIds whenever locales become available on first load
  useEffect(() => {
    if (locales.length > 0) {
      setSelectedLocalIds((prev) => {
        const hasValid = prev.some(id => locales.some(l => l.id === id));
        if (prev.length === 0 || !hasValid) {
          return locales.map(l => l.id);
        }
        return prev;
      });
    }
  }, [locales]);

  // Hydrate full events (including evidence photos) from IndexedDB offline store
  useEffect(() => {
    getEventsFromIDB().then((idbEvents) => {
      if (idbEvents && idbEvents.length > 0) {
        setEvents((prev) => {
          if (prev.length === 0) return idbEvents;
          const photoMap = new Map<string, string>();
          for (const ie of idbEvents) {
            const photo = ie.evidencePhoto || ie.dish?.evidencePhoto;
            if (photo) photoMap.set(ie.id, photo);
          }
          if (photoMap.size === 0) return prev;
          return prev.map(e => {
            const cachedPhoto = photoMap.get(e.id);
            if (cachedPhoto && !e.evidencePhoto && !e.dish?.evidencePhoto) {
              return {
                ...e,
                evidencePhoto: cachedPhoto,
                dish: e.dish ? { ...e.dish, evidencePhoto: cachedPhoto } : undefined,
                hasEvidencePhoto: true
              };
            }
            return e;
          });
        });
      }
    });
  }, []);

  // Notifications State
  const [notifications, setNotifications] = useState<NotificationItem[]>([
    {
      id: 'notif-welcome',
      title: 'Sistema en tiempo real activo',
      body: 'Calendario conectado y sincronizado con múltiples locales.',
      timestamp: new Date().toISOString(),
      read: false,
      type: 'system',
    }
  ]);

  // Modals & Popovers State
  const [selectedEventForSummary, setSelectedEventForSummary] = useState<CalendarEvent | null>(null);
  const [eventForEditModal, setEventForEditModal] = useState<Partial<CalendarEvent> | null>(null);
  const [isLocalModalOpen, setIsLocalModalOpen] = useState(false);
  const [localForEditModal, setLocalForEditModal] = useState<Local | null>(null);
  const [isSettingsModalOpen, setIsSettingsModalOpen] = useState(false);
  const [isAccessManagementOpen, setIsAccessManagementOpen] = useState(false);
  const [dailySummaryModalData, setDailySummaryModalData] = useState<{ isOpen: boolean, date: Date | null, endDate?: Date | null, events: CalendarEvent[], subtitle?: string }>({
    isOpen: false,
    date: null,
    endDate: null,
    events: []
  });
  const [honorDayModalData, setHonorDayModalData] = useState<{ isOpen: boolean, date: Date | null, events: CalendarEvent[] }>({
    isOpen: false,
    date: null,
    events: []
  });
  const [isSummaryConfigOpen, setIsSummaryConfigOpen] = useState(false);
  const [isRagChatOpen, setIsRagChatOpen] = useState(false);
  const [isQuickScanOpen, setIsQuickScanOpen] = useState(false);
  const [autoScanOnModalOpen, setAutoScanOnModalOpen] = useState(false);

  // Sync with Supabase Database and Realtime if credentials are provided (Vercel-ready)
  useEffect(() => {
    if (!isSupabaseConfigured() || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      setIsLoadingData(false);
      setSyncState('idle');
      return;
    }

    // Coordinated initial load from Supabase with safe timeout
    const safetyTimer = setTimeout(() => {
      setIsLoadingData(false);
    }, 2500);
    const syncSafetyTimer = setTimeout(() => {
      setSyncState((prev) => (prev === 'syncing' ? 'idle' : prev));
    }, 10000);

    Promise.all([
      fetchSupabaseLocales(),
      fetchSupabaseMenuOptions(),
      fetchSupabaseEvents(session)
    ]).then(([supaLocales, supaMenu, supaEvents]) => {
      clearTimeout(safetyTimer);
      clearTimeout(syncSafetyTimer);
      if (supaLocales !== null) {
        setAllLocales(supaLocales);
        saveCachedLocales(supaLocales);
        setSelectedLocalIds((prev) => {
          if (prev.length === 0) {
            const valid = session.role === 'admin' 
              ? supaLocales 
              : supaLocales.filter(l => session.allowedLocales?.includes(l.id));
            return valid.map(l => l.id);
          }
          return prev;
        });
      }
      if (supaMenu) {
        setMenuOptions(supaMenu);
        saveCachedMenuOptions(supaMenu);
      }
      if (supaEvents !== null) {
        setEvents((prev) => {
          const photoMap = new Map<string, string>();
          for (const pe of prev) {
            const photo = pe.evidencePhoto || pe.dish?.evidencePhoto;
            if (photo) photoMap.set(pe.id, photo);
          }
          if (photoMap.size === 0) return supaEvents;
          return supaEvents.map(se => {
            const cachedPhoto = photoMap.get(se.id);
            if (cachedPhoto) {
              return {
                ...se,
                evidencePhoto: cachedPhoto,
                dish: se.dish ? { ...se.dish, evidencePhoto: cachedPhoto } : undefined,
                hasEvidencePhoto: true
              };
            }
            return se;
          });
        });
        saveCachedEvents(supaEvents);
      }
      setIsLoadingData(false);
      setSyncState(supaEvents !== null ? 'synced' : 'error');
    }).catch((err) => {
      clearTimeout(safetyTimer);
      clearTimeout(syncSafetyTimer);
      console.warn('Error fetching Supabase data on first load:', err);
      setIsLoadingData(false);
      setSyncState('error');
    });

    // Realtime subscriptions
    const unsubscribe = subscribeSupabaseEvents(
      (newEvent) => {
        setEvents((prev) => {
          if (prev.some(e => e.id === newEvent.id)) return prev;
          const next = [...prev, newEvent];
          saveCachedEvents(next);
          return next;
        });
        soundManager.playQuickClick();
      },
      (updatedEvent) => {
        setEvents((prev) => {
          const next = prev.map(e => e.id === updatedEvent.id ? updatedEvent : e);
          saveCachedEvents(next);
          return next;
        });
        setSelectedEventForSummary((curr) => curr && curr.id === updatedEvent.id ? updatedEvent : curr);
      },
      (deletedId) => {
        setEvents((prev) => {
          const next = prev.filter(e => e.id !== deletedId);
          saveCachedEvents(next);
          return next;
        });
        setSelectedEventForSummary((curr) => curr && curr.id === deletedId ? null : curr);
      }
    );

    return () => {
      if (unsubscribe) unsubscribe();
    };
  }, []);

  // WebSocket reference
  const wsRef = useRef<WebSocket | null>(null);

  // Connect WebSocket for real-time collaboration

  // Flush queued actions when reconnected
  const flushOfflineQueue = async () => {
    const queue = getOfflineQueue();
    if (queue.length === 0) return;

    for (const item of queue) {
      try {
        if (item.type === 'create') {
          await fetch('/api/events', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(item.payload),
          });
        } else if (item.type === 'update') {
          await fetch(`/api/events/${item.payload.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(item.payload),
          });
        } else if (item.type === 'delete') {
          await fetch(`/api/events/${item.payload.id}`, {
            method: 'DELETE',
          });
        }
      } catch (e) {
        console.warn('Could not sync queued offline item', e);
      }
    }
    clearOfflineQueue();
  };

  // Automated In-App notification checker for upcoming events (every 20s)
  useEffect(() => {
    const interval = setInterval(() => {
      const now = new Date();
      events.forEach((event) => {
        if (!event.reminders) return;
        const start = new Date(event.startDate);
        const diffMinutes = Math.round((start.getTime() - now.getTime()) / (1000 * 60));

        event.reminders.forEach((rem) => {
          if (rem.type === 'notification' && !rem.sent && diffMinutes <= rem.minutesBefore && diffMinutes >= 0) {
            rem.sent = true;
            notificationService.notify(`🔔 Recordatorio: ${event.title}`, {
              body: `En ${event.localName} dentro de ${diffMinutes} min.`,
              playSound: true,
            });
            setNotifications((prev) => [
              {
                id: 'notif-' + Date.now(),
                title: `Recordatorio: ${event.title}`,
                body: `Inicia en ${event.localName} a las ${formatEventTime(event.startDate)}.`,
                timestamp: new Date().toISOString(),
                read: false,
                type: 'reminder',
                eventId: event.id,
              },
              ...prev,
            ]);
          }
        });
      });
    }, 20000);

    return () => clearInterval(interval);
  }, [events]);

  // Filtered events
  const filteredEvents = useMemo(() => {
    return events.filter((evt) => {
      // Local filter: only filter if locales are loaded and user has an active selection
      if (locales.length > 0 && selectedLocalIds.length > 0) {
        const isMatch = selectedLocalIds.some(id => {
          const loc = locales.find(l => l.id === id);
          return (
            evt.localId === id ||
            (loc && evt.localName && loc.name.toLowerCase() === evt.localName.toLowerCase())
          );
        });
        if (!isMatch) return false;
      }
      // Search query
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchesTitle = evt.title.toLowerCase().includes(q);
        const matchesLocal = (evt.localName || '').toLowerCase().includes(q);
        const matchesDesc = (evt.description || '').toLowerCase().includes(q);
        const matchesNotes = (evt.notes || '').toLowerCase().includes(q);
        return matchesTitle || matchesLocal || matchesDesc || matchesNotes;
      }
      return true;
    });
  }, [events, selectedLocalIds, searchQuery, locales]);

  // Date Navigation Handlers
  const handlePrevDate = () => {
    setCurrentDate((prev) => {
      const d = new Date(prev);
      if (viewMode === 'month') {
        d.setMonth(d.getMonth() - 1);
      } else if (viewMode === 'week') {
        d.setDate(d.getDate() - 7);
      } else {
        d.setDate(d.getDate() - 1);
      }
      return d;
    });
  };

  const handleNextDate = () => {
    setCurrentDate((prev) => {
      const d = new Date(prev);
      if (viewMode === 'month') {
        d.setMonth(d.getMonth() + 1);
      } else if (viewMode === 'week') {
        d.setDate(d.getDate() + 7);
      } else {
        d.setDate(d.getDate() + 1);
      }
      return d;
    });
  };

  const handleToday = () => {
    setCurrentDate(new Date()); 
  };

  const handleGenerateSummary = (start: Date, end: Date) => {
    // Filtrar eventos de ese rango
    const rangeEvents = filteredEvents.filter(e => {
      const eStart = new Date(e.startDate);
      const eEnd = new Date(e.endDate);
      return eStart <= end && eEnd >= start;
    });

    const formatDayMonth = (d: Date) => `${d.getDate()} ${MONTH_NAMES_ES[d.getMonth()].substring(0, 3)}`;

    setDailySummaryModalData({
      isOpen: true,
      date: start,
      endDate: end,
      events: rangeEvents,
      subtitle: `Del ${formatDayMonth(start)} al ${formatDayMonth(end)}`
    });
  };

  // Event Handlers
  const handleSelectEvent = (e: React.MouseEvent | null, event: CalendarEvent) => {
    if (e && e.stopPropagation) {
      e.stopPropagation();
    }
    // Abre el resumen rápido del evento individual seleccionado (tanto en agenda como al seleccionar evento)
    setSelectedEventForSummary(event);
  };

  const handleQuickUpdate = async (updatedFields: Partial<CalendarEvent>) => {
    if (!selectedEventForSummary) return;
    const updated: CalendarEvent = {
      ...selectedEventForSummary,
      ...updatedFields,
      updatedAt: new Date().toISOString(),
    };

    // Optimistic update
    setEvents((prev) => {
      const next = prev.map(e => e.id === updated.id ? updated : e);
      saveCachedEvents(next);
      return next;
    });
    setSelectedEventForSummary(updated);
    notify.success('Actualizado', 'Evento actualizado rápidamente');

    // Sync via Supabase if configured (for Vercel)
    if (isSupabaseConfigured()) {
      upsertSupabaseEvent(updated);
    }

    // Sync via WS or REST
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'event:update', payload: updated }));
    } else {
      queueOfflineAction({ type: 'update', payload: updated });
    }

    try {
      await fetch(`/api/events/${updated.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated),
      });
    } catch {}
  };

  const handleSaveFullEvent = async (event: CalendarEvent) => {
    const isNew = !events.some(e => e.id === event.id);

    // Sync via Supabase if configured (for Vercel)
    if (isSupabaseConfigured()) {
      await upsertSupabaseEvent(event);
    }

    if (isNew) {
      setEvents((prev) => {
        const next = [...prev, event];
        saveCachedEvents(next);
        return next;
      });
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'event:create', payload: event }));
      } else {
        queueOfflineAction({ type: 'create', payload: event });
      }
      notify.success('Guardado', 'Evento creado exitosamente');
      try {
        await fetch('/api/events', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(event),
        });
      } catch {}
    } else {
      setEvents((prev) => {
        const next = prev.map(e => e.id === event.id ? event : e);
        saveCachedEvents(next);
        return next;
      });
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'event:update', payload: event }));
      } else {
        queueOfflineAction({ type: 'update', payload: event });
      }
      notify.success('Guardado', 'Evento actualizado exitosamente');
      try {
        await fetch(`/api/events/${event.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(event),
        });
      } catch {}
    }
  };

  const handleDeleteEvent = async (id: string) => {
    setEvents((prev) => {
      const next = prev.filter(e => e.id !== id);
      saveCachedEvents(next);
      return next;
    });
    notify.success('Eliminado', 'Evento eliminado correctamente');

    // Sync via Supabase if configured (for Vercel)
    if (isSupabaseConfigured()) {
      deleteSupabaseEvent(id);
    }

    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'event:delete', payload: { id } }));
    } else {
      queueOfflineAction({ type: 'delete', payload: { id } });
    }

    try {
      await fetch(`/api/events/${id}`, { method: 'DELETE' });
    } catch {}
  };

  const handleSendInstantEmail = async (event: CalendarEvent) => {
    try {
      const res = await fetch('/api/emails/send-test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          eventId: event.id,
          recipient: event.attendees?.[0]?.email || 'kevin.zambrano.inteligencia@gmail.com',
          subject: `🔔 Recordatorio Inmediato: ${event.title} (${event.localName})`,
          customBody: `Aviso inmediato para el personal del local ${event.localName}.\n\nEvento: ${event.title}\nHorario: ${formatEventTime(event.startDate)} - ${formatEventTime(event.endDate)}\n\nDespachado manualmente desde Calendario de Locales.`,
        }),
      });
      const data = await res.json();
      notify.success('Enviado', 'Correo de aviso enviado exitosamente');
    } catch (e) {
      console.warn('Error sending email', e);
      notify.error('Error', 'Hubo un error al enviar el correo');
    }
  };

  const handleShareCalendar = async (email: string, role: string) => {
    try {
      await fetch('/api/share', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, role }),
      });
    } catch {}
  };

  const handleCreateEventOnDate = (date: Date) => {
    setAutoScanOnModalOpen(false);
    setEventForEditModal({
      startDate: formatISO(date, 9, 0),
      endDate: formatISO(date, 11, 0),
      localId: locales[0]?.id || 'loc-1',
      localName: locales[0]?.name || 'Local Centro Histórico',
      colorId: 'peacock',
      isTimePending: true, // Por defecto al crear nuevo evento: hora por confirmar
    });
  };

  const handleCreateEventOnDateHour = (date: Date, hour: number) => {
    setAutoScanOnModalOpen(false);
    setEventForEditModal({
      startDate: formatISO(date, hour, 0),
      endDate: formatISO(date, hour + 1, 30),
      localId: locales[0]?.id || 'loc-1',
      localName: locales[0]?.name || 'Local Centro Histórico',
      colorId: 'peacock',
      isTimePending: false, // Seleccionó un horario específico en la cuadrícula
    });
  };

  const handleSaveLocal = async (newLocal: Local) => {
    const isNew = !allLocales.some(l => l.id === newLocal.id);
    const updatedLocales = isNew 
      ? [...allLocales, newLocal] 
      : allLocales.map(l => l.id === newLocal.id ? newLocal : l);

    setAllLocales(updatedLocales);
    saveCachedLocales(updatedLocales);
    
    if (isNew) {
      setSelectedLocalIds([...selectedLocalIds, newLocal.id]);
      if (isSupabaseConfigured()) {
        await upsertSupabaseLocal(newLocal);
      }
    } else {
      // Si se editó el local, actualizar todos los eventos asociados
      const updatedEvents = events.map(e => {
        if (e.localId === newLocal.id) {
          return { ...e, colorId: newLocal.colorId, localName: newLocal.name };
        }
        return e;
      });
      setEvents(updatedEvents);
      saveCachedEvents(updatedEvents);
      
      if (isSupabaseConfigured()) {
        await upsertSupabaseLocal(newLocal);
        // Sincronizar en segundo plano los eventos actualizados
        updatedEvents.filter(e => e.localId === newLocal.id).forEach(e => upsertSupabaseEvent(e));
      }
    }
    notify.success('Guardado', isNew ? 'Local creado correctamente' : 'Local actualizado correctamente');
  };

  return (
    <div className="flex flex-col h-screen h-[100dvh] w-screen overflow-hidden bg-white dark:bg-gray-950 text-gray-900 dark:text-gray-100 font-sans transition-colors duration-200">
      
      {/* Top Navbar */}
      <HonorNavbar
        currentDate={currentDate}
        onPrevDate={handlePrevDate}
        onNextDate={handleNextDate}
        onToday={handleToday}
        viewMode={viewMode}
        onChangeViewMode={setViewMode}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
        onToggleSidebar={() => setIsSidebarOpen(!isSidebarOpen)}
        onWeeklySummary={() => setIsSummaryConfigOpen(true)}
        onScanFicha={session.role === 'admin' ? () => setIsQuickScanOpen(true) : undefined}
        role={session.role}
      />

      {/* Main Content Area */}
      <div className="flex flex-1 overflow-hidden relative">
        
        {/* Sidebar */}
        <HonorSidebar
          isOpen={isSidebarOpen}
          currentDate={currentDate}
          onSelectDate={(d) => setCurrentDate(d)}
          locales={locales}
          selectedLocalIds={selectedLocalIds}
          onToggleLocal={(id) => {
            setSelectedLocalIds((prev) =>
              prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
            );
          }}
          onOpenCreateModal={() => handleCreateEventOnDate(currentDate)}
          onClose={() => setIsSidebarOpen(false)}
          onAddLocal={() => {
            setLocalForEditModal(null);
            setIsLocalModalOpen(true);
          }}
          onEditLocal={(loc) => {
            setLocalForEditModal(loc);
            setIsLocalModalOpen(true);
          }}
          onOpenSettings={() => setIsSettingsModalOpen(true)}
          onOpenAccessManagement={() => setIsAccessManagementOpen(true)}
          role={session.role}
          userName={session.name}
          onLogout={onLogout}
        />

        {/* View Component */}
        <main className="flex-1 flex flex-col h-full overflow-hidden bg-white dark:bg-gray-900 relative">
          <SyncStatusBanner
            isOnline={isOnline}
            syncState={syncState}
            isBlockedByInitialLoader={isLoadingData && events.length === 0}
          />
          {isLoadingData && events.length === 0 && (
            <div className="absolute inset-0 z-20 bg-white/70 dark:bg-black/70 backdrop-blur-2xs flex flex-col items-center justify-center gap-3 animate-in fade-in duration-150">
              <div className="w-9 h-9 border-3 border-blue-600 border-t-transparent rounded-full animate-spin" />
              <span className="text-xs font-semibold text-gray-700 dark:text-gray-300">Cargando eventos...</span>
            </div>
          )}
          {viewMode === 'month' && (
            <HonorMonthView
              currentDate={currentDate}
              events={filteredEvents}
              onSelectEvent={handleSelectEvent}
              onCreateEventOnDate={handleCreateEventOnDate}
              onShowDaySummary={(date, events) => setHonorDayModalData({ isOpen: true, date, events })}
              role={session.role}
              locales={locales}
              onPrevDate={handlePrevDate}
              onNextDate={handleNextDate}
            />
          )}

          {viewMode === 'week' && (
            <WeekView
              currentDate={currentDate}
              events={filteredEvents}
              onSelectEvent={handleSelectEvent}
              onCreateEventOnDateHour={handleCreateEventOnDateHour}
            />
          )}

          {viewMode === 'day' && (
            <DayView
              currentDate={currentDate}
              events={filteredEvents}
              onSelectEvent={handleSelectEvent}
              onCreateEventOnHour={(h) => handleCreateEventOnDateHour(currentDate, h)}
            />
          )}

          {viewMode === 'agenda' && (
            <AgendaView
              events={filteredEvents}
              onSelectEvent={handleSelectEvent}
              onOpenFullEdit={(evt) => {
                setAutoScanOnModalOpen(false);
                setEventForEditModal(evt);
              }}
              onDeleteEvent={handleDeleteEvent}
              role={session.role}
            />
          )}
        </main>

      </div>

      {/* Offline Toast Banner */}
      {!isOnline && (
        <div className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white shadow-lg animate-in slide-in-from-bottom duration-200">
          <span className="h-2 w-2 rounded-full bg-white animate-pulse" />
          <span>Modo Sin Conexión — Los cambios de tus locales se sincronizarán al recuperar red.</span>
        </div>
      )}

      {/* Local Summary & Quick Edit Popover */}
      {selectedEventForSummary && (
        <LocalSummaryPopover
          event={selectedEventForSummary}
          local={locales.find(l => l.id === selectedEventForSummary.localId)}
          onClose={() => setSelectedEventForSummary(null)}
          onQuickUpdate={handleQuickUpdate}
          onOpenFullEdit={(evt) => {
            setSelectedEventForSummary(null);
            setAutoScanOnModalOpen(false);
            setEventForEditModal(evt);
          }}
          onDelete={handleDeleteEvent}
          role={session.role}
        />
      )}

      {/* Full Event Create / Edit Modal */}
      {Boolean(eventForEditModal) && eventForEditModal && (
        <EventModal
          isOpen={Boolean(eventForEditModal)}
          event={eventForEditModal}
          locales={locales}
          menuOptions={menuOptions}
          autoScanOnOpen={autoScanOnModalOpen}
          onClose={() => {
            setEventForEditModal(null);
            setAutoScanOnModalOpen(false);
          }}
          onSave={handleSaveFullEvent}
          onDelete={handleDeleteEvent}
        />
      )}

      {/* Escaneo rápido de Ficha (Opción A: 1 por ficha) - Solo Administradores */}
      {session.role === 'admin' && (
        <ScanFichaQuickModal
          isOpen={isQuickScanOpen}
          onClose={() => setIsQuickScanOpen(false)}
          onPhotoReady={(croppedBase64) => {
            setIsQuickScanOpen(false);
            setAutoScanOnModalOpen(true);
            setEventForEditModal(buildScannedEventDraft(currentDate, locales, croppedBase64));
          }}
        />
      )}

      {/* Add / Edit Local Modal */}
      {isLocalModalOpen && (
        <LocalModal
          isOpen={isLocalModalOpen}
          initialLocal={localForEditModal}
          onClose={() => {
            setIsLocalModalOpen(false);
            setLocalForEditModal(null);
          }}
          onSave={handleSaveLocal}
        />
      )}

      {/* Menu Settings Modal */}
      {isSettingsModalOpen && (
        <MenuSettingsModal
          isOpen={isSettingsModalOpen}
          onClose={() => setIsSettingsModalOpen(false)}
          menuOptions={menuOptions}
          onSave={async (newOptions) => {
            setMenuOptions(newOptions);
            saveCachedMenuOptions(newOptions);
            if (isSupabaseConfigured()) {
              await upsertSupabaseMenuOptions(newOptions);
            }
            notify.success('Actualizado', 'Opciones de menú guardadas');
          }}
        />
      )}
      {isSummaryConfigOpen && (
        <SummaryConfigModal
          isOpen={isSummaryConfigOpen}
          onClose={() => setIsSummaryConfigOpen(false)}
          onGenerate={handleGenerateSummary}
          initialDate={currentDate}
        />
      )}
      {dailySummaryModalData.isOpen && dailySummaryModalData.date && (
        <DailyMenuSummaryModal
          isOpen={dailySummaryModalData.isOpen}
          onClose={() => setDailySummaryModalData({ ...dailySummaryModalData, isOpen: false })}
          date={dailySummaryModalData.date}
          endDate={dailySummaryModalData.endDate}
          events={dailySummaryModalData.events}
          subtitle={dailySummaryModalData.subtitle}
          role={session.role}
        />
      )}
      {isAccessManagementOpen && (
        <AccessManagementModal
          locales={allLocales}
          onClose={() => setIsAccessManagementOpen(false)}
        />
      )}

      {honorDayModalData.isOpen && (
        <HonorDayDetailsModal
          isOpen={honorDayModalData.isOpen}
          onClose={() => setHonorDayModalData({ ...honorDayModalData, isOpen: false })}
          date={honorDayModalData.date}
          events={honorDayModalData.events}
          onSelectEvent={(event) => handleSelectEvent(null, event)}
          onCreateEvent={(date) => handleCreateEventOnDate(date)}
          role={session.role}
        />
      )}

      {/* Botones flotantes - Solo Administradores */}
      {session.role === 'admin' && (
        <>
          <ReparticionFloatingButton isHidden={isRagChatOpen} />

          <RagFloatingButton
            isOpen={isRagChatOpen}
            onClick={() => setIsRagChatOpen(true)}
            role={session.role}
          />

          {isRagChatOpen && (
            <RagChatModal
              isOpen={isRagChatOpen}
              onClose={() => setIsRagChatOpen(false)}
              session={session}
              events={events}
            />
          )}
        </>
      )}

    </div>
  );
}
