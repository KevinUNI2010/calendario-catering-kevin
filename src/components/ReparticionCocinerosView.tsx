import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  RotateCcw,
  Sparkles,
  Sun,
  Moon,
  ChefHat,
  UtensilsCrossed,
  X,
  Users,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Copy,
  Database,
  Pencil,
  ArrowLeftRight,
  Plus,
  Loader2,
  Check,
  RefreshCw,
  LogIn,
  MapPin,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { Local, StaffAssignment, StaffMember, StaffRole } from '../types';
import { darkenHex, getEventColor } from '../utils/colorUtils';
import {
  CORE_LOCAL_ORDER,
  DEFAULT_FALLBACK_LOCALES,
  ReparticionDbMode,
  clearAssignmentsForDateDb,
  copyAssignmentsBetweenDatesDb,
  deleteStaffMemberDb,
  getLocalDateKey,
  loadAssignmentsForDate,
  loadReparticionInitialData,
  readLocalAssignmentsForDate,
  readLocalStaffCache,
  removeAssignmentDb,
  saveAssignmentDb,
  saveStaffMemberDb,
  shiftDateKey,
  sortLocalesByBusinessOrder,
  subscribeReparticionRealtime,
  syncAssignmentsCache,
  syncStaffCache,
} from '../lib/reparticionDb';
import { getSupabase } from '../lib/supabase';
import { StaffCrudModal } from './reparticion/StaffCrudModal';

interface PillTone {
  bg: string;
  darkBg: string;
  border: string;
  text: string;
  darkText: string;
  iconBg: string;
}

type DropTarget =
  | { kind: 'local'; localId: string; role: StaffRole }
  | { kind: 'unassigned'; role: StaffRole }
  | null;

interface ActiveDrag {
  staffId: string;
  role: StaffRole;
  startX: number;
  startY: number;
  pointerX: number;
  pointerY: number;
  offsetX: number;
  offsetY: number;
  hasMoved: boolean;
  hoveredTarget: DropTarget;
}

const ACTIVE_DATE_SESSION_KEY = 'reparticion_active_work_date_v1';

const COOK_TONES: PillTone[] = [
  { bg: '#EFF6FF', darkBg: '#1E3A8A', border: '#60A5FA', text: '#1E3A8A', darkText: '#DBEAFE', iconBg: '#DBEAFE' },
  { bg: '#ECFDF5', darkBg: '#064E3B', border: '#34D399', text: '#065F46', darkText: '#D1FAE5', iconBg: '#D1FAE5' },
  { bg: '#F5F3FF', darkBg: '#4C1D95', border: '#A78BFA', text: '#5B21B6', darkText: '#EDE9FE', iconBg: '#EDE9FE' },
  { bg: '#ECFEFF', darkBg: '#164E63', border: '#22D3EE', text: '#155E75', darkText: '#CFFAFE', iconBg: '#CFFAFE' },
  { bg: '#EEF2FF', darkBg: '#312E81', border: '#818CF8', text: '#3730A3', darkText: '#E0E7FF', iconBg: '#E0E7FF' },
];

const WAITER_TONES: PillTone[] = [
  { bg: '#FFF7ED', darkBg: '#7C2D12', border: '#FB923C', text: '#9A3412', darkText: '#FFEDD5', iconBg: '#FFEDD5' },
  { bg: '#FEFCE8', darkBg: '#713F12', border: '#FACC15', text: '#854D0E', darkText: '#FEF9C3', iconBg: '#FEF9C3' },
  { bg: '#FFF1F2', darkBg: '#881337', border: '#FB7185', text: '#9F1239', darkText: '#FFE4E6', iconBg: '#FFE4E6' },
  { bg: '#FDF2F8', darkBg: '#831843', border: '#F472B6', text: '#9D174D', darkText: '#FCE7F3', iconBg: '#FCE7F3' },
  { bg: '#FEF3C7', darkBg: '#78350F', border: '#F59E0B', text: '#92400E', darkText: '#FEF3C7', iconBg: '#FDE68A' },
];

function getInitialWorkDate(): string {
  try {
    const saved = sessionStorage.getItem(ACTIVE_DATE_SESSION_KEY);
    if (saved && /^\d{4}-\d{2}-\d{2}$/.test(saved)) {
      return saved;
    }
  } catch {}
  return getLocalDateKey();
}

function getToneForMember(member: StaffMember): PillTone {
  let hash = 0;
  for (let i = 0; i < member.id.length; i++) {
    hash = (hash * 31 + member.id.charCodeAt(i)) >>> 0;
  }
  const palette = member.role === 'cocinero' ? COOK_TONES : WAITER_TONES;
  return palette[hash % palette.length];
}

function getNextOrderIndex(siblings: StaffAssignment[]): number {
  if (siblings.length === 0) return 1;
  const maxOrder = siblings.reduce((max, item) => Math.max(max, Number(item.x) || 0), 0);
  // Mantener dentro del rango seguro de NUMERIC(5,2) en PostgreSQL
  return maxOrder >= 900 ? siblings.length + 1 : Math.round(maxOrder) + 1;
}

function isSameDropTarget(a: DropTarget, b: DropTarget): boolean {
  if (!a || !b) return a === b;
  if (a.kind !== b.kind || a.role !== b.role) return false;
  if (a.kind === 'local' && b.kind === 'local') {
    return a.localId === b.localId;
  }
  return true;
}

function formatReadableWorkDate(dateKey: string): string {
  const today = getLocalDateKey();
  const tomorrow = shiftDateKey(today, 1);
  const yesterday = shiftDateKey(today, -1);

  const [y, m, d] = dateKey.split('-').map(Number);
  const dateObj = new Date(y, (m || 1) - 1, d || 1);
  const formatted = dateObj.toLocaleDateString('es-PE', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
  });

  if (dateKey === today) return `Hoy · ${formatted}`;
  if (dateKey === tomorrow) return `Mañana · ${formatted}`;
  if (dateKey === yesterday) return `Ayer · ${formatted}`;
  return formatted;
}

function hexToRgba(hex: string, alpha: number): string {
  let clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    clean = clean.split('').map((c) => c + c).join('');
  }
  if (clean.length !== 6) return `rgba(59, 130, 246, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  if ([r, g, b].some(Number.isNaN)) return `rgba(59, 130, 246, ${alpha})`;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

interface StaffPillProps {
  member: StaffMember;
  isDarkMode: boolean;
  isSelected: boolean;
  isGhost?: boolean;
  isFloating?: boolean;
  onPointerDown?: (e: React.PointerEvent<HTMLDivElement>, member: StaffMember) => void;
  onToggleSelect?: (staffId: string) => void;
}

/**
 * Chip/cápsula estilo botón "Suscribirse" (rounded-full) para que los nombres
 * sean 100% legibles en móvil y se ordenen automáticamente en fila.
 */
const StaffPill: React.FC<StaffPillProps> = ({
  member,
  isDarkMode,
  isSelected,
  isGhost = false,
  isFloating = false,
  onPointerDown,
  onToggleSelect,
}) => {
  const tone = getToneForMember(member);
  const bg = isDarkMode ? tone.darkBg : tone.bg;
  const textColor = isDarkMode ? tone.darkText : tone.text;
  const roleLabel = member.role === 'cocinero' ? 'Cocinero' : 'Mozo';

  return (
    <div
      role="button"
      tabIndex={isFloating ? -1 : 0}
      aria-label={`${roleLabel} ${member.name}`}
      aria-pressed={isSelected}
      title={member.phone ? `${member.name} • ${member.phone}` : member.name}
      onPointerDown={onPointerDown ? (e) => onPointerDown(e, member) : undefined}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={
        onToggleSelect
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                onToggleSelect(member.id);
              }
            }
          : undefined
      }
      style={{
        backgroundColor: bg,
        borderColor: tone.border,
        color: textColor,
        touchAction: 'none',
      }}
      className={[
        'inline-flex items-center gap-1.5 sm:gap-2 rounded-full border-[1.5px]',
        'h-9 sm:h-9 pl-1.5 pr-3 sm:pl-2 sm:pr-3.5 max-w-full select-none',
        'transition-transform duration-150 ease-out',
        isFloating
          ? 'scale-105 shadow-2xl ring-4 ring-blue-500/30 cursor-grabbing'
          : 'cursor-grab active:cursor-grabbing shadow-xs hover:shadow-md hover:scale-[1.03]',
        isSelected && !isFloating
          ? 'ring-3 ring-blue-600 ring-offset-1 dark:ring-offset-slate-900 scale-[1.03]'
          : '',
        isGhost ? 'opacity-25 scale-95' : 'opacity-100',
      ].join(' ')}
    >
      {member.photoUrl ? (
        <img
          src={member.photoUrl}
          alt={member.name}
          draggable={false}
          className="w-6 h-6 rounded-full object-cover shrink-0 pointer-events-none border border-white/60"
        />
      ) : (
        <span
          style={
            !isDarkMode
              ? { backgroundColor: tone.iconBg }
              : { backgroundColor: 'rgba(255,255,255,0.14)' }
          }
          className="w-6 h-6 rounded-full flex items-center justify-center shrink-0"
        >
          {member.role === 'cocinero' ? (
            <ChefHat className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <UtensilsCrossed className="w-3.5 h-3.5" aria-hidden="true" />
          )}
        </span>
      )}

      <span className="text-xs sm:text-[13px] font-bold leading-none whitespace-nowrap truncate">
        {member.name}
      </span>
    </div>
  );
};

export const ReparticionCocinerosView: React.FC = () => {
  const [workDate, setWorkDate] = useState<string>(() => getInitialWorkDate());
  const [dbMode, setDbMode] = useState<ReparticionDbMode>('local_only');
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [locales, setLocales] = useState<Local[]>(() =>
    sortLocalesByBusinessOrder(DEFAULT_FALLBACK_LOCALES)
  );
  const [showAllLocales, setShowAllLocales] = useState<boolean>(false);
  const [mobilePoolTab, setMobilePoolTab] = useState<'all' | 'mozo' | 'cocinero'>('all');

  const [staff, setStaff] = useState<StaffMember[]>(() => readLocalStaffCache());
  const [assignments, setAssignments] = useState<StaffAssignment[]>(() =>
    readLocalAssignmentsForDate(getInitialWorkDate())
  );

  const [selectedStaffId, setSelectedStaffId] = useState<string | null>(null);
  const [activeDrag, setActiveDrag] = useState<ActiveDrag | null>(null);
  const [confirmClear, setConfirmClear] = useState<boolean>(false);

  const [isCrudOpen, setIsCrudOpen] = useState<boolean>(false);
  const [crudEditMemberId, setCrudEditMemberId] = useState<string | null>(null);
  const [crudCreateRole, setCrudCreateRole] = useState<StaffRole | null>(null);
  const [isSqlModalOpen, setIsSqlModalOpen] = useState<boolean>(false);
  const [sqlContent, setSqlContent] = useState<string>('');
  const [copiedSql, setCopiedSql] = useState<boolean>(false);
  const [isLoggingIn, setIsLoggingIn] = useState<boolean>(false);

  const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
    return (
      document.documentElement.classList.contains('dark') ||
      localStorage.getItem('calendario_dark_theme') === 'true'
    );
  });

  const localZoneBoxRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const unassignedZoneRefs = useRef<Record<StaffRole, HTMLDivElement | null>>({
    cocinero: null,
    mozo: null,
  });
  const activeDragRef = useRef<ActiveDrag | null>(null);

  const assignmentsRef = useRef<StaffAssignment[]>(assignments);
  const staffRef = useRef<StaffMember[]>(staff);
  const dbModeRef = useRef<ReparticionDbMode>(dbMode);
  const workDateRef = useRef<string>(workDate);

  assignmentsRef.current = assignments;
  staffRef.current = staff;
  dbModeRef.current = dbMode;
  workDateRef.current = workDate;

  useEffect(() => {
    activeDragRef.current = activeDrag;
  }, [activeDrag]);

  useEffect(() => {
    try {
      sessionStorage.setItem(ACTIVE_DATE_SESSION_KEY, workDate);
    } catch {}
  }, [workDate]);

  const refreshFromBackend = useCallback(async (targetDate: string) => {
    setIsLoading(true);
    try {
      const result = await loadReparticionInitialData(targetDate);
      dbModeRef.current = result.mode;
      setDbMode(result.mode);
      setLocales(result.locales);

      staffRef.current = result.staff;
      setStaff(result.staff);

      assignmentsRef.current = result.assignments;
      setAssignments(result.assignments);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshFromBackend(workDateRef.current);
  }, [refreshFromBackend]);

  useEffect(() => {
    const sb = getSupabase();
    if (!sb) return;
    const { data } = sb.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') {
        refreshFromBackend(workDateRef.current);
      }
    });
    return () => {
      data.subscription.unsubscribe();
    };
  }, [refreshFromBackend]);

  const prevLoadedDateRef = useRef<string>(workDate);
  useEffect(() => {
    if (prevLoadedDateRef.current === workDate) return;
    prevLoadedDateRef.current = workDate;
    setSelectedStaffId(null);
    setConfirmClear(false);
    loadAssignmentsForDate(workDate, dbModeRef.current).then((list) => {
      assignmentsRef.current = list;
      setAssignments(list);
    });
  }, [workDate]);

  useEffect(() => {
    if (dbMode !== 'live') return;

    const unsubscribe = subscribeReparticionRealtime(workDate, {
      onStaffChange: () => {
        loadReparticionInitialData(workDateRef.current).then((res) => {
          if (res.mode === 'live') {
            staffRef.current = res.staff;
            setStaff(res.staff);
            assignmentsRef.current = res.assignments;
            setAssignments(res.assignments);
          }
        });
      },
      onAssignmentsChange: () => {
        loadAssignmentsForDate(workDateRef.current, 'live').then((list) => {
          assignmentsRef.current = list;
          setAssignments(list);
        });
      },
    });

    return () => {
      unsubscribe?.();
    };
  }, [dbMode, workDate]);

  useEffect(() => {
    if (!confirmClear) return;
    const timer = window.setTimeout(() => setConfirmClear(false), 3200);
    return () => window.clearTimeout(timer);
  }, [confirmClear]);

  useEffect(() => {
    if (!isSqlModalOpen || sqlContent) return;
    fetch('/reparticion-schema.sql')
      .then((res) => (res.ok ? res.text() : ''))
      .then((text) => {
        if (text) setSqlContent(text);
      })
      .catch(() => {});
  }, [isSqlModalOpen, sqlContent]);

  const toggleTheme = () => {
    const nextDark = !isDarkMode;
    setIsDarkMode(nextDark);
    if (nextDark) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('calendario_dark_theme', 'true');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('calendario_dark_theme', 'false');
    }
  };

  const visibleLocales = useMemo(() => {
    if (showAllLocales || locales.length <= 6) return locales;
    const assignedLocalIds = new Set(assignments.map((a) => a.localId));
    return locales.filter((loc) => {
      const upper = loc.name.toUpperCase().trim();
      const isCore = CORE_LOCAL_ORDER.some((k) => upper.includes(k));
      return isCore || assignedLocalIds.has(loc.id);
    });
  }, [locales, assignments, showAllLocales]);

  const zoneKey = (localId: string, role: StaffRole) => `${localId}:${role}`;

  const findHoveredTarget = useCallback(
    (centerX: number, centerY: number, role: StaffRole): DropTarget => {
      for (const local of visibleLocales) {
        const box = localZoneBoxRefs.current[zoneKey(local.id, role)];
        if (!box) continue;
        const rect = box.getBoundingClientRect();
        if (
          centerX >= rect.left &&
          centerX <= rect.right &&
          centerY >= rect.top &&
          centerY <= rect.bottom
        ) {
          return { kind: 'local', localId: local.id, role };
        }
      }

      const pool = unassignedZoneRefs.current[role];
      if (pool) {
        const rect = pool.getBoundingClientRect();
        if (
          centerX >= rect.left &&
          centerX <= rect.right &&
          centerY >= rect.top &&
          centerY <= rect.bottom
        ) {
          return { kind: 'unassigned', role };
        }
      }

      return null;
    },
    [visibleLocales]
  );

  /**
   * Coloca o mueve al empleado en el local indicado ordenándolo automáticamente
   * al final de la fila ordenada (sin superposición ni posiciones sueltas).
   */
  const placeStaffInLocal = useCallback(
    async (staffId: string, role: StaffRole, localId: string) => {
      const currentDate = workDateRef.current;
      const currentMode = dbModeRef.current;
      const prev = assignmentsRef.current;
      const existing = prev.find((a) => a.staffId === staffId);

      // Si ya estaba en la misma zona del mismo local, mantener su orden
      if (existing && existing.localId === localId && existing.assignedRole === role) {
        return;
      }

      const siblings = prev.filter(
        (a) => a.localId === localId && a.assignedRole === role && a.staffId !== staffId
      );
      const nextOrder = getNextOrderIndex(siblings);

      const nextAssignment: StaffAssignment = {
        workDate: currentDate,
        staffId,
        localId,
        assignedRole: role,
        x: nextOrder,
        y: 50,
        updatedAt: new Date().toISOString(),
      };

      const updated = [...prev.filter((a) => a.staffId !== staffId), nextAssignment];
      assignmentsRef.current = updated;
      setAssignments(updated);
      syncAssignmentsCache(currentDate, updated);

      const ok = await saveAssignmentDb(nextAssignment, currentMode);
      if (!ok && currentMode === 'live') {
        toast.error('No se pudo guardar en Supabase. Revisa tu conexión.');
      }
    },
    []
  );

  const unassignStaff = useCallback(async (staffId: string) => {
    const currentDate = workDateRef.current;
    const currentMode = dbModeRef.current;
    const next = assignmentsRef.current.filter((a) => a.staffId !== staffId);
    assignmentsRef.current = next;
    setAssignments(next);
    syncAssignmentsCache(currentDate, next);
    await removeAssignmentDb(currentDate, staffId, currentMode);
  }, []);

  const handlePillPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>, member: StaffMember) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      e.stopPropagation();

      const rect = e.currentTarget.getBoundingClientRect();
      const centerX = rect.left + rect.width / 2;
      const centerY = rect.top + rect.height / 2;

      const initialDrag: ActiveDrag = {
        staffId: member.id,
        role: member.role,
        startX: e.clientX,
        startY: e.clientY,
        pointerX: e.clientX,
        pointerY: e.clientY,
        offsetX: e.clientX - centerX,
        offsetY: e.clientY - centerY,
        hasMoved: false,
        hoveredTarget: null,
      };

      activeDragRef.current = initialDrag;
      setActiveDrag(initialDrag);
    },
    []
  );

  useEffect(() => {
    if (!activeDrag) return;

    const handlePointerMove = (e: PointerEvent) => {
      const current = activeDragRef.current;
      if (!current) return;

      const dist = Math.hypot(e.clientX - current.startX, e.clientY - current.startY);
      const hasMoved = current.hasMoved || dist > 5;
      const centerX = e.clientX - current.offsetX;
      const centerY = e.clientY - current.offsetY;
      const hoveredTarget = hasMoved
        ? findHoveredTarget(centerX, centerY, current.role)
        : null;

      if (hasMoved) {
        if (e.clientY < 76) {
          window.scrollBy({ top: -14 });
        } else if (e.clientY > window.innerHeight - 76) {
          window.scrollBy({ top: 14 });
        }
      }

      const next: ActiveDrag = {
        ...current,
        pointerX: e.clientX,
        pointerY: e.clientY,
        hasMoved,
        hoveredTarget,
      };
      activeDragRef.current = next;
      setActiveDrag(next);
    };

    const handlePointerUp = (e: PointerEvent) => {
      const current = activeDragRef.current;
      activeDragRef.current = null;
      setActiveDrag(null);
      if (!current) return;

      if (!current.hasMoved) {
        setSelectedStaffId((prev) => (prev === current.staffId ? null : current.staffId));
        return;
      }

      setSelectedStaffId(null);
      const centerX = e.clientX - current.offsetX;
      const centerY = e.clientY - current.offsetY;
      const target = findHoveredTarget(centerX, centerY, current.role);

      if (target?.kind === 'unassigned') {
        unassignStaff(current.staffId);
      } else if (target?.kind === 'local') {
        placeStaffInLocal(current.staffId, current.role, target.localId);
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: true });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerUp);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerUp);
    };
  }, [Boolean(activeDrag), findHoveredTarget, placeStaffInLocal, unassignStaff]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedStaffId(null);
        setActiveDrag(null);
        activeDragRef.current = null;
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const activeStaff = useMemo(() => staff.filter((m) => m.isActive), [staff]);
  const assignmentByStaffId = useMemo(() => {
    const map = new Map<string, StaffAssignment>();
    assignments.forEach((a) => map.set(a.staffId, a));
    return map;
  }, [assignments]);

  const selectedMember = selectedStaffId
    ? activeStaff.find((m) => m.id === selectedStaffId) || null
    : null;
  const selectedAssignment = selectedMember
    ? assignmentByStaffId.get(selectedMember.id) || null
    : null;

  const handleZoneCanvasClick = (localId: string, zoneRole: StaffRole) => {
    if (!selectedMember) return;
    if (selectedMember.role !== zoneRole) {
      toast.error(
        selectedMember.role === 'cocinero'
          ? 'Los cocineros van en la zona superior de cada local'
          : 'Los mozos van en la zona inferior de cada local',
        { id: 'reparticion-status', position: 'bottom-center', duration: 1800 }
      );
      return;
    }
    placeStaffInLocal(selectedMember.id, zoneRole, localId);
    setSelectedStaffId(null);
  };

  const handleUnassignedPoolClick = (poolRole: StaffRole) => {
    if (!selectedMember || selectedMember.role !== poolRole) return;
    if (assignmentByStaffId.has(selectedMember.id)) {
      unassignStaff(selectedMember.id);
    }
    setSelectedStaffId(null);
  };

  // CRUD callbacks
  const handleSaveMember = async (member: StaffMember) => {
    const previous = staffRef.current.find((m) => m.id === member.id);
    const { saved } = await saveStaffMemberDb(member, dbMode);

    const prevStaff = staffRef.current;
    const exists = prevStaff.some((m) => m.id === saved.id);
    const nextStaff = exists
      ? prevStaff.map((m) => (m.id === saved.id ? saved : m))
      : [...prevStaff, saved];
    staffRef.current = nextStaff;
    setStaff(nextStaff);
    syncStaffCache(nextStaff);

    if (!saved.isActive && assignmentByStaffId.has(saved.id)) {
      await unassignStaff(saved.id);
      return;
    }

    const currentAssign = assignmentsRef.current.find((a) => a.staffId === saved.id);
    if (currentAssign && previous && previous.role !== saved.role) {
      const siblings = assignmentsRef.current.filter(
        (a) =>
          a.localId === currentAssign.localId &&
          a.assignedRole === saved.role &&
          a.staffId !== saved.id
      );
      const movedAssignment: StaffAssignment = {
        ...currentAssign,
        assignedRole: saved.role,
        x: getNextOrderIndex(siblings),
        y: 50,
        updatedAt: new Date().toISOString(),
      };
      const nextAssignments = assignmentsRef.current.map((a) =>
        a.staffId === saved.id ? movedAssignment : a
      );
      assignmentsRef.current = nextAssignments;
      setAssignments(nextAssignments);
      syncAssignmentsCache(workDate, nextAssignments);
      await saveAssignmentDb(movedAssignment, dbMode);
    }
  };

  const handleDeleteMember = async (staffId: string) => {
    await deleteStaffMemberDb(staffId, dbMode);
    const nextStaff = staffRef.current.filter((m) => m.id !== staffId);
    staffRef.current = nextStaff;
    setStaff(nextStaff);
    syncStaffCache(nextStaff);

    const nextAssign = assignmentsRef.current.filter((a) => a.staffId !== staffId);
    assignmentsRef.current = nextAssign;
    setAssignments(nextAssign);
    syncAssignmentsCache(workDate, nextAssign);

    if (selectedStaffId === staffId) {
      setSelectedStaffId(null);
    }
  };

  const handleQuickToggleRole = async (member: StaffMember) => {
    const nextRole: StaffRole = member.role === 'mozo' ? 'cocinero' : 'mozo';
    await handleSaveMember({ ...member, role: nextRole });
    toast.success(
      `${member.name} ahora es ${nextRole === 'cocinero' ? 'Cocinero' : 'Mozo'}`,
      { id: 'reparticion-status', position: 'bottom-center', duration: 1800 }
    );
  };

  const handleClearDay = async () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    setConfirmClear(false);
    assignmentsRef.current = [];
    setAssignments([]);
    syncAssignmentsCache(workDate, []);
    setSelectedStaffId(null);
    await clearAssignmentsForDateDb(workDate, dbMode);
    toast.success('Tablero del día limpiado', {
      id: 'reparticion-status',
      position: 'bottom-center',
      duration: 1800,
    });
  };

  const handleCopyPreviousDay = async () => {
    const prevDate = shiftDateKey(workDate, -1);
    const copied = await copyAssignmentsBetweenDatesDb(prevDate, workDate, staff, dbMode);
    if (copied.length === 0) {
      toast.error('No hay reparto guardado en el día anterior para copiar', {
        id: 'reparticion-status',
        position: 'bottom-center',
        duration: 2200,
      });
      return;
    }
    assignmentsRef.current = copied;
    setAssignments(copied);
    setSelectedStaffId(null);
    toast.success(`Copiados ${copied.length} empleados desde el día anterior`, {
      id: 'reparticion-status',
      position: 'bottom-center',
      duration: 2000,
    });
  };

  const handleAutoDistributeRemaining = async () => {
    if (visibleLocales.length === 0) return;
    const unassigned = activeStaff.filter((m) => !assignmentByStaffId.has(m.id));
    if (unassigned.length === 0) {
      toast('Todos los empleados activos ya están asignados hoy', {
        id: 'reparticion-status',
        position: 'bottom-center',
        duration: 1800,
      });
      return;
    }

    const nextList = [...assignmentsRef.current];
    const newlyAdded: StaffAssignment[] = [];

    (['cocinero', 'mozo'] as StaffRole[]).forEach((role) => {
      const roleUnassigned = unassigned.filter((m) => m.role === role);
      roleUnassigned.forEach((member, idx) => {
        const local = visibleLocales[idx % visibleLocales.length];
        const siblings = nextList.filter(
          (a) => a.localId === local.id && a.assignedRole === role
        );
        const created: StaffAssignment = {
          workDate,
          staffId: member.id,
          localId: local.id,
          assignedRole: role,
          x: getNextOrderIndex(siblings),
          y: 50,
          updatedAt: new Date().toISOString(),
        };
        nextList.push(created);
        newlyAdded.push(created);
      });
    });

    assignmentsRef.current = nextList;
    setAssignments(nextList);
    syncAssignmentsCache(workDate, nextList);
    await Promise.all(newlyAdded.map((item) => saveAssignmentDb(item, dbMode)));
    toast.success(`Repartidos ${newlyAdded.length} empleados en los ${visibleLocales.length} locales`, {
      id: 'reparticion-status',
      position: 'bottom-center',
      duration: 1800,
    });
  };

  const handleGoogleLoginHere = async () => {
    const sb = getSupabase();
    if (!sb) return;
    try {
      setIsLoggingIn(true);
      const { error } = await sb.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: window.location.origin + '/reparticion',
        },
      });
      if (error) {
        toast.error(error.message);
        setIsLoggingIn(false);
      }
    } catch (err: any) {
      toast.error(err?.message || 'Error iniciando sesión');
      setIsLoggingIn(false);
    }
  };

  const handleCopySql = () => {
    if (!sqlContent) return;
    navigator.clipboard.writeText(sqlContent);
    setCopiedSql(true);
    setTimeout(() => setCopiedSql(false), 2500);
  };

  const openCrudForCreate = (role: StaffRole | null = null) => {
    setCrudEditMemberId(null);
    setCrudCreateRole(role);
    setIsCrudOpen(true);
  };

  const openCrudForEdit = (memberId: string) => {
    setCrudCreateRole(null);
    setCrudEditMemberId(memberId);
    setIsCrudOpen(true);
  };

  const activeCooks = useMemo(
    () =>
      activeStaff
        .filter((m) => m.role === 'cocinero')
        .sort((a, b) => a.name.localeCompare(b.name, 'es')),
    [activeStaff]
  );
  const activeWaiters = useMemo(
    () =>
      activeStaff
        .filter((m) => m.role === 'mozo')
        .sort((a, b) => a.name.localeCompare(b.name, 'es')),
    [activeStaff]
  );
  const unassignedCooks = activeCooks.filter((m) => !assignmentByStaffId.has(m.id));
  const unassignedWaiters = activeWaiters.filter((m) => !assignmentByStaffId.has(m.id));
  const assignedCooksCount = activeCooks.length - unassignedCooks.length;
  const assignedWaitersCount = activeWaiters.length - unassignedWaiters.length;
  const totalAssigned = assignedCooksCount + assignedWaitersCount;

  const draggedMember = activeDrag?.hasMoved
    ? activeStaff.find((m) => m.id === activeDrag.staffId) || null
    : null;

  const pools = [
    {
      role: 'cocinero' as const,
      title: 'Cocineros Disponibles',
      shortTitle: 'Cocineros',
      subtitle: 'Arriba de cada local',
      items: unassignedCooks,
      Icon: ChefHat,
      badgeClass: 'bg-blue-100 text-blue-700 dark:bg-blue-950/70 dark:text-blue-300',
      activeRing: 'border-blue-500 bg-blue-50/80 dark:bg-blue-950/30 ring-4 ring-blue-500/15',
    },
    {
      role: 'mozo' as const,
      title: 'Mozos Disponibles',
      shortTitle: 'Mozos',
      subtitle: 'Abajo de cada local',
      items: unassignedWaiters,
      Icon: UtensilsCrossed,
      badgeClass: 'bg-orange-100 text-orange-700 dark:bg-orange-950/70 dark:text-orange-300',
      activeRing: 'border-orange-500 bg-orange-50/80 dark:bg-orange-950/30 ring-4 ring-orange-500/15',
    },
  ];

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 text-slate-900 dark:text-slate-100 flex flex-col">
      {/* Cabecera compacta Mobile-First */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-3 sm:px-6 py-2 sm:py-2.5">
        <div className="max-w-7xl mx-auto flex flex-col gap-2">
          {/* Fila 1: Título + Estado + Acciones */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <Link
                to="/admin"
                className="p-1.5 sm:p-2 -ml-1 rounded-xl text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
                title="Volver al calendario"
              >
                <ArrowLeft className="w-5 h-5" />
              </Link>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                  <h1 className="text-sm sm:text-lg font-extrabold tracking-tight text-slate-900 dark:text-white truncate">
                    Repartición
                  </h1>

                  {dbMode === 'live' && (
                    <span className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                      <span className="w-1.5 h-1.5 sm:w-2 sm:h-2 rounded-full bg-emerald-500 animate-pulse" />
                      <span>Supabase</span>
                    </span>
                  )}

                  {dbMode === 'missing_tables' && (
                    <button
                      type="button"
                      onClick={() => setIsSqlModalOpen(true)}
                      className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-full bg-amber-100 hover:bg-amber-200 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-700"
                    >
                      <Database className="w-3 h-3" />
                      <span>Ver SQL</span>
                    </button>
                  )}

                  {dbMode === 'needs_auth' && (
                    <button
                      type="button"
                      onClick={handleGoogleLoginHere}
                      disabled={isLoggingIn}
                      className="inline-flex items-center gap-1 text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-full bg-blue-50 hover:bg-blue-100 dark:bg-blue-950/60 text-blue-800 dark:text-blue-300 border border-blue-200 dark:border-blue-800"
                    >
                      <LogIn className="w-3 h-3" />
                      <span>{isLoggingIn ? '...' : 'Conectar nube'}</span>
                    </button>
                  )}

                  {dbMode === 'local_only' && (
                    <span className="text-[10px] sm:text-[11px] font-bold px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                      Local
                    </span>
                  )}
                </div>
                <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">
                  Cocineros: {assignedCooksCount}/{activeCooks.length} • Mozos: {assignedWaitersCount}/{activeWaiters.length}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2">
              <button
                type="button"
                onClick={() => openCrudForCreate(null)}
                className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-full text-xs font-extrabold bg-slate-900 hover:bg-slate-800 dark:bg-white dark:hover:bg-slate-200 text-white dark:text-slate-900 shadow-xs transition-colors"
              >
                <Users className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Editar Empleados ({staff.length})</span>
                <span className="sm:hidden">Personal ({staff.length})</span>
              </button>

              <button
                type="button"
                onClick={handleAutoDistributeRemaining}
                className="inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-full text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-xs transition-colors"
                title="Distribuir automáticamente los empleados disponibles"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Reparto rápido</span>
              </button>

              <button
                type="button"
                onClick={handleClearDay}
                disabled={totalAssigned === 0}
                className={[
                  'inline-flex items-center gap-1 px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-full text-xs font-bold border transition-colors disabled:opacity-45',
                  confirmClear
                    ? 'bg-rose-600 hover:bg-rose-700 text-white border-rose-600'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700',
                ].join(' ')}
                title="Vaciar repartición del día"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span className={confirmClear ? 'inline' : 'hidden sm:inline'}>
                  {confirmClear ? 'Confirmar' : 'Vaciar'}
                </span>
              </button>

              <button
                type="button"
                onClick={toggleTheme}
                className="p-1.5 sm:p-2 rounded-full bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 transition-colors"
                title={isDarkMode ? 'Cambiar a tema claro' : 'Cambiar a tema oscuro'}
              >
                {isDarkMode ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
              </button>
            </div>
          </div>

          {/* Fila 2: Fecha + Copiar ayer + Locales */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-slate-100 dark:border-slate-800/80 text-xs">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setWorkDate((d) => shiftDateKey(d, -1))}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700"
                title="Día anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <label className="relative inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-bold text-slate-800 dark:text-slate-100 cursor-pointer">
                <Calendar className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
                <span className="capitalize text-[11px] sm:text-xs">
                  {formatReadableWorkDate(workDate)}
                </span>
                <input
                  type="date"
                  value={workDate}
                  onChange={(e) => e.target.value && setWorkDate(e.target.value)}
                  className="absolute inset-0 opacity-0 cursor-pointer"
                  aria-label="Seleccionar fecha de repartición"
                />
              </label>

              <button
                type="button"
                onClick={() => setWorkDate((d) => shiftDateKey(d, 1))}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700"
                title="Día siguiente"
              >
                <ChevronRight className="w-4 h-4" />
              </button>

              {workDate !== getLocalDateKey() && (
                <button
                  type="button"
                  onClick={() => setWorkDate(getLocalDateKey())}
                  className="px-2 py-1 rounded-lg font-bold bg-blue-50 text-blue-700 dark:bg-blue-950/60 dark:text-blue-300 text-[11px]"
                >
                  Hoy
                </button>
              )}

              <button
                type="button"
                onClick={handleCopyPreviousDay}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg font-bold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 text-[11px]"
                title="Copiar la repartición del día anterior"
              >
                <Copy className="w-3 h-3" />
                <span>Copiar ayer</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              {locales.length > 6 && (
                <button
                  type="button"
                  onClick={() => setShowAllLocales((v) => !v)}
                  className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg font-bold border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 text-[11px]"
                >
                  <MapPin className="w-3 h-3" />
                  <span>
                    {visibleLocales.length}/{locales.length}
                  </span>
                </button>
              )}

              <button
                type="button"
                onClick={() => refreshFromBackend(workDate)}
                disabled={isLoading}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 hover:text-slate-800 dark:hover:text-white"
                title="Sincronizar ahora"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Contenido principal */}
      <main
        className={[
          'flex-1 max-w-7xl w-full mx-auto px-2.5 sm:px-6 py-3 sm:py-4 flex flex-col gap-3 sm:gap-4',
          selectedMember ? 'pb-48 sm:pb-36' : 'pb-8',
        ].join(' ')}
      >
        {/* Filtro rápido solo en móvil para no ocupar demasiada altura con ambas bandejas */}
        <div className="flex lg:hidden items-center justify-between gap-2 bg-white dark:bg-slate-900 p-1.5 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xs">
          <div className="flex items-center gap-1 flex-1">
            {([
              {
                key: 'all' as const,
                label: `Todos (${unassignedCooks.length + unassignedWaiters.length})`,
              },
              { key: 'mozo' as const, label: `Mozos (${unassignedWaiters.length})` },
              { key: 'cocinero' as const, label: `Cocineros (${unassignedCooks.length})` },
            ]).map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setMobilePoolTab(tab.key)}
                className={[
                  'flex-1 py-1.5 px-2 rounded-xl text-[11px] font-extrabold transition-colors whitespace-nowrap',
                  mobilePoolTab === tab.key
                    ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-300',
                ].join(' ')}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Bandejas de personal disponible */}
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-2.5 sm:gap-4">
          {pools.map((pool) => {
            const isHiddenOnMobile =
              mobilePoolTab !== 'all' && mobilePoolTab !== pool.role;

            const isPoolHovered = Boolean(
              activeDrag?.hasMoved &&
                isSameDropTarget(activeDrag.hoveredTarget, {
                  kind: 'unassigned',
                  role: pool.role,
                })
            );
            const isWrongPool = Boolean(
              activeDrag?.hasMoved && activeDrag.role !== pool.role
            );

            return (
              <div
                key={pool.role}
                ref={(el) => {
                  unassignedZoneRefs.current[pool.role] = el;
                }}
                onClick={() => handleUnassignedPoolClick(pool.role)}
                className={[
                  isHiddenOnMobile ? 'hidden lg:block' : 'block',
                  'rounded-2xl border-2 p-2.5 sm:p-3.5 transition-all duration-150',
                  isPoolHovered
                    ? pool.activeRing
                    : 'border-dashed border-slate-300 dark:border-slate-700 bg-white/95 dark:bg-slate-900/90',
                  isWrongPool ? 'opacity-55' : 'opacity-100',
                ].join(' ')}
              >
                <div className="flex items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <div
                      className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${pool.badgeClass}`}
                    >
                      <pool.Icon className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0">
                      <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-wider text-slate-800 dark:text-slate-100 truncate">
                        {pool.title} ({pool.items.length})
                      </h2>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {pool.subtitle} · Arrastra o toca para asignar
                      </p>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openCrudForCreate(pool.role);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 shrink-0 transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Agregar</span>
                  </button>
                </div>

                {isLoading && staff.length === 0 ? (
                  <div className="py-3 flex items-center justify-center gap-2 text-xs text-slate-400">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Cargando personal...</span>
                  </div>
                ) : pool.items.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                    {pool.items.map((member) => {
                      const isBeingDragged = Boolean(
                        activeDrag?.hasMoved && activeDrag.staffId === member.id
                      );
                      return (
                        <StaffPill
                          key={member.id}
                          member={member}
                          isDarkMode={isDarkMode}
                          isSelected={selectedStaffId === member.id}
                          isGhost={isBeingDragged}
                          onPointerDown={handlePillPointerDown}
                          onToggleSelect={(id) =>
                            setSelectedStaffId((prev) => (prev === id ? null : id))
                          }
                        />
                      );
                    })}
                  </div>
                ) : (
                  <div className="py-1.5 text-center text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    Todos asignados en esta fecha. Arrastra uno aquí para regresarlo.
                  </div>
                )}
              </div>
            );
          })}
        </section>

        {/* Tablero de Locales: Mobile-first 1 col -> Tablet 2 cols -> Desktop 3x2 */}
        <section
          aria-label="Tablero de repartición de locales"
          className="rounded-2xl sm:rounded-3xl border-2 sm:border-[3px] border-slate-700 dark:border-slate-500 bg-white dark:bg-slate-900 shadow-lg overflow-hidden"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 bg-slate-700 dark:bg-slate-600 gap-[2px]">
            {visibleLocales.map((local) => {
              const colorObj = getEventColor(local.colorId);
              const localColor = colorObj.bg;

              const cardDiffusedBg = isDarkMode
                ? `radial-gradient(circle at 22% 20%, ${hexToRgba(localColor, 0.22)} 0%, transparent 62%), radial-gradient(circle at 82% 85%, ${hexToRgba(localColor, 0.16)} 0%, transparent 65%), linear-gradient(175deg, ${hexToRgba(localColor, 0.14)} 0%, rgba(15, 23, 42, 0.96) 55%, ${hexToRgba(localColor, 0.12)} 100%)`
                : `radial-gradient(circle at 22% 18%, ${hexToRgba(localColor, 0.17)} 0%, transparent 60%), radial-gradient(circle at 82% 85%, ${hexToRgba(localColor, 0.14)} 0%, transparent 62%), linear-gradient(175deg, ${hexToRgba(localColor, 0.13)} 0%, rgba(255, 255, 255, 0.96) 52%, ${hexToRgba(localColor, 0.11)} 100%)`;

              const headerDiffusedBg = isDarkMode
                ? `linear-gradient(90deg, ${hexToRgba(localColor, 0.34)} 0%, ${hexToRgba(localColor, 0.14)} 100%)`
                : `linear-gradient(90deg, ${hexToRgba(localColor, 0.22)} 0%, ${hexToRgba(localColor, 0.08)} 100%)`;

              const localAssignments = assignments.filter((a) => a.localId === local.id);

              const getOrderedItems = (role: StaffRole) =>
                localAssignments
                  .filter((a) => a.assignedRole === role)
                  .map((a) => ({
                    assignment: a,
                    member: activeStaff.find((m) => m.id === a.staffId),
                  }))
                  .filter(
                    (item): item is { assignment: StaffAssignment; member: StaffMember } =>
                      Boolean(item.member)
                  )
                  .sort(
                    (a, b) =>
                      a.assignment.x - b.assignment.x ||
                      a.member.name.localeCompare(b.member.name, 'es')
                  );

              const cookItems = getOrderedItems('cocinero');
              const waiterItems = getOrderedItems('mozo');

              const renderHalfZone = (
                role: StaffRole,
                items: Array<{ assignment: StaffAssignment; member: StaffMember }>,
                isBottom: boolean
              ) => {
                const key = zoneKey(local.id, role);
                const isHovered = Boolean(
                  activeDrag?.hasMoved &&
                    isSameDropTarget(activeDrag.hoveredTarget, {
                      kind: 'local',
                      localId: local.id,
                      role,
                    })
                );
                const isWrongZone = Boolean(
                  activeDrag?.hasMoved && activeDrag.role !== role
                );
                const isSelectableTarget = selectedMember?.role === role;
                const label = role === 'cocinero' ? 'Cocineros' : 'Mozos';

                return (
                  <div
                    ref={(el) => {
                      localZoneBoxRefs.current[key] = el;
                    }}
                    onClick={() => handleZoneCanvasClick(local.id, role)}
                    style={{
                      borderTopColor: isBottom ? hexToRgba(localColor, 0.32) : undefined,
                      boxShadow: isHovered ? `inset 0 0 0 3px ${localColor}` : undefined,
                      backgroundColor: isHovered
                        ? hexToRgba(localColor, isDarkMode ? 0.18 : 0.14)
                        : undefined,
                    }}
                    className={[
                      'flex flex-col flex-1 transition-all duration-150 relative',
                      isBottom ? 'border-t-2 border-dashed' : '',
                      isWrongZone ? 'opacity-50' : 'opacity-100',
                      isSelectableTarget ? 'cursor-pointer' : '',
                    ].join(' ')}
                  >
                    <div
                      style={{ borderBottomColor: hexToRgba(localColor, 0.16) }}
                      className="flex items-center justify-between px-2.5 sm:px-3 py-1 bg-white/45 dark:bg-slate-900/45 backdrop-blur-[2px] border-b"
                    >
                      <div className="flex items-center gap-1.5 min-w-0">
                        {role === 'cocinero' ? (
                          <ChefHat className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                        ) : (
                          <UtensilsCrossed className="w-3.5 h-3.5 text-orange-600 dark:text-orange-400 shrink-0" />
                        )}
                        <span className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-slate-700 dark:text-slate-200 truncate">
                          {label}
                        </span>
                      </div>

                      <span
                        className={[
                          'text-[10px] font-extrabold px-1.5 py-0.5 rounded-full leading-none',
                          role === 'cocinero'
                            ? 'bg-blue-100/90 text-blue-700 dark:bg-blue-950/90 dark:text-blue-300'
                            : 'bg-orange-100/90 text-orange-700 dark:bg-orange-950/90 dark:text-orange-300',
                        ].join(' ')}
                      >
                        {items.length}
                      </span>
                    </div>

                    {/* Contenedor auto-ordenado en filas limpias */}
                    <div className="flex-1 min-h-[76px] sm:min-h-[96px] lg:min-h-[112px] p-2.5 sm:p-3 flex flex-wrap items-start content-start gap-1.5 sm:gap-2">
                      {items.length === 0 ? (
                        <div className="w-full flex items-center justify-center py-2 pointer-events-none">
                          <span
                            style={{
                              borderColor: isHovered
                                ? localColor
                                : hexToRgba(localColor, 0.35),
                            }}
                            className={[
                              'inline-flex items-center justify-center px-3.5 py-1.5 rounded-full border-2 border-dashed text-[11px] font-bold transition-transform bg-white/45 dark:bg-slate-900/35',
                              isHovered
                                ? 'scale-105 text-slate-900 dark:text-white'
                                : 'text-slate-500/85 dark:text-slate-400/85',
                            ].join(' ')}
                          >
                            {isSelectableTarget
                              ? `Toca para asignar a ${label.toLowerCase()}`
                              : `Arrastra ${label.toLowerCase()} aquí`}
                          </span>
                        </div>
                      ) : (
                        items.map(({ member }) => {
                          const isBeingDragged = Boolean(
                            activeDrag?.hasMoved && activeDrag.staffId === member.id
                          );
                          return (
                            <StaffPill
                              key={member.id}
                              member={member}
                              isDarkMode={isDarkMode}
                              isSelected={selectedStaffId === member.id}
                              isGhost={isBeingDragged}
                              onPointerDown={handlePillPointerDown}
                              onToggleSelect={(id) =>
                                setSelectedStaffId((prev) => (prev === id ? null : id))
                              }
                            />
                          );
                        })
                      )}
                    </div>
                  </div>
                );
              };

              return (
                <div
                  key={local.id}
                  style={{
                    backgroundColor: isDarkMode ? '#0f172a' : '#ffffff',
                    backgroundImage: cardDiffusedBg,
                  }}
                  className="flex flex-col"
                >
                  <div
                    style={{
                      backgroundImage: headerDiffusedBg,
                      borderBottomColor: hexToRgba(localColor, 0.25),
                    }}
                    className="flex items-center justify-between px-3 sm:px-3.5 py-2 border-b gap-2"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full shrink-0 shadow-xs"
                        style={{ backgroundColor: localColor }}
                      />
                      <h3 className="text-xs sm:text-sm font-black tracking-wide text-slate-900 dark:text-white truncate">
                        {local.name}
                      </h3>
                    </div>

                    <span
                      className="text-[11px] font-extrabold px-2 py-0.5 rounded-full shrink-0 bg-white/85 dark:bg-slate-950/75 shadow-2xs"
                      style={{ color: isDarkMode ? localColor : darkenHex(localColor, 0.22) }}
                    >
                      {cookItems.length + waiterItems.length}
                    </span>
                  </div>

                  {renderHalfZone('cocinero', cookItems, false)}
                  {renderHalfZone('mozo', waiterItems, true)}
                </div>
              );
            })}
          </div>
        </section>
      </main>

      {/* Barra flotante inferior Mobile-First (asignar con 1 toque sin tener que arrastrar lejos) */}
      {selectedMember && (
        <div className="fixed bottom-3 inset-x-3 sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-xl z-40 rounded-2xl bg-white/95 dark:bg-slate-900/95 backdrop-blur-md border-2 border-blue-500 shadow-2xl p-3 space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <StaffPill
                member={selectedMember}
                isDarkMode={isDarkMode}
                isSelected={false}
              />
              {selectedMember.phone && (
                <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {selectedMember.phone}
                </span>
              )}
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => openCrudForEdit(selectedMember.id)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-bold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700"
              >
                <Pencil className="w-3 h-3" />
                <span>Editar</span>
              </button>

              <button
                type="button"
                onClick={() => handleQuickToggleRole(selectedMember)}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-full text-[11px] font-bold bg-indigo-600 hover:bg-indigo-700 text-white"
                title="Convertir entre Mozo y Cocinero"
              >
                <ArrowLeftRight className="w-3 h-3" />
                <span>{selectedMember.role === 'mozo' ? 'A Cocinero' : 'A Mozo'}</span>
              </button>

              {selectedAssignment && (
                <button
                  type="button"
                  onClick={() => {
                    unassignStaff(selectedMember.id);
                    setSelectedStaffId(null);
                  }}
                  className="px-2.5 py-1.5 rounded-full text-[11px] font-bold bg-rose-100 hover:bg-rose-200 text-rose-800 dark:bg-rose-950 dark:text-rose-200"
                >
                  Quitar
                </button>
              )}

              <button
                type="button"
                onClick={() => setSelectedStaffId(null)}
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-white"
                aria-label="Cancelar selección"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {visibleLocales.map((local) => {
              const color = getEventColor(local.colorId).bg;
              const isCurrent = selectedAssignment?.localId === local.id;
              return (
                <button
                  key={local.id}
                  type="button"
                  onClick={() => {
                    placeStaffInLocal(selectedMember.id, selectedMember.role, local.id);
                    setSelectedStaffId(null);
                  }}
                  style={{
                    borderColor: isCurrent ? color : hexToRgba(color, 0.45),
                    backgroundColor: hexToRgba(color, isDarkMode ? 0.2 : 0.12),
                  }}
                  className={[
                    'px-2 py-2 rounded-xl border text-[11px] font-extrabold truncate transition-transform active:scale-95',
                    isCurrent ? 'ring-2 ring-blue-500' : '',
                  ].join(' ')}
                >
                  {local.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Cápsula flotante siguiendo al puntero/dedo */}
      {draggedMember && activeDrag && (
        <div
          style={{
            left: activeDrag.pointerX - activeDrag.offsetX,
            top: activeDrag.pointerY - activeDrag.offsetY,
            transform: 'translate(-50%, -50%)',
          }}
          className="fixed z-50 pointer-events-none"
        >
          <StaffPill
            member={draggedMember}
            isDarkMode={isDarkMode}
            isSelected={false}
            isFloating
          />
        </div>
      )}

      {/* Modal CRUD de Empleados */}
      <StaffCrudModal
        isOpen={isCrudOpen}
        onClose={() => setIsCrudOpen(false)}
        staff={staff}
        initialEditMemberId={crudEditMemberId}
        initialCreateRole={crudCreateRole}
        onSaveMember={handleSaveMember}
        onDeleteMember={handleDeleteMember}
        onQuickToggleRole={handleQuickToggleRole}
      />

      {/* Modal para copiar e instalar las tablas en Supabase */}
      {isSqlModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-xs"
          onClick={() => setIsSqlModalOpen(false)}
        >
          <div
            className="w-full max-w-xl bg-white dark:bg-slate-900 rounded-2xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[85vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-950 dark:text-amber-300 flex items-center justify-center">
                  <Database className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm sm:text-base text-slate-900 dark:text-white">
                    Crear tablas de Repartición en Supabase
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Ejecuta este SQL una sola vez en tu SQL Editor de Supabase
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setIsSqlModalOpen(false)}
                className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 overflow-y-auto space-y-3 text-xs">
              <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                Copia el script SQL (también guardado en <code>public/reparticion-schema.sql</code> y <code>supabase-schema.sql</code>), pégalo en el <strong>SQL Editor</strong> de Supabase y presiona <strong>Run</strong>.
              </p>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={handleCopySql}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-bold bg-slate-900 hover:bg-slate-800 dark:bg-white dark:text-slate-900 text-white"
                >
                  {copiedSql ? (
                    <Check className="w-3.5 h-3.5 text-emerald-400 dark:text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>{copiedSql ? '¡SQL Copiado!' : 'Copiar SQL de Repartición'}</span>
                </button>

                <button
                  type="button"
                  onClick={async () => {
                    setIsSqlModalOpen(false);
                    await refreshFromBackend(workDate);
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl font-bold bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Ya lo ejecuté, conectar ahora</span>
                </button>
              </div>

              <pre className="p-3 rounded-xl bg-slate-950 text-slate-200 text-[11px] overflow-x-auto max-h-60 font-mono leading-relaxed">
                {sqlContent || 'Cargando script SQL...'}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ReparticionCocinerosView;
