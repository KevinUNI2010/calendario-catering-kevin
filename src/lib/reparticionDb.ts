import { Local, StaffAssignment, StaffMember, StaffRole } from '../types';
import {
  fetchSupabaseLocales,
  getStoredSupabaseAuthEmail,
  getSupabase,
  getSupabaseSessionBounded,
  isRetryableSupabaseAuthError,
  isSupabaseConfigured,
  isVerifiedAdminCached,
  verifySupabaseAdminEmail,
} from './supabase';

export type ReparticionDbMode = 'live' | 'missing_tables' | 'needs_auth' | 'local_only';

const STAFF_CACHE_KEY = 'reparticion_staff_cache_v2';
const ASSIGNMENTS_CACHE_KEY = 'reparticion_assignments_cache_v2';

export const CORE_LOCAL_ORDER = [
  'VILLA SANTIAGO',
  'CRISTALES',
  'GLADIOLOS',
  'ESTELAR',
  'ARYES',
  'PEDREGAL',
];

export const DEFAULT_FALLBACK_LOCALES: Local[] = [
  { id: '11111111-1111-4111-a111-111111111111', name: 'VILLA SANTIAGO', colorId: '#ED1C24' },
  { id: '22222222-2222-4222-a222-222222222222', name: 'CRISTALES', colorId: '#0072BC' },
  { id: '44444444-4444-4444-a444-444444444444', name: 'GLADIOLOS', colorId: '#4FB3F6' },
  { id: '55555555-5555-4555-a555-555555555555', name: 'ESTELAR', colorId: '#8E44AD' },
  { id: '33333333-3333-4333-a333-333333333333', name: 'ARYES', colorId: '#00A651' },
  { id: 'c49d15df-79b4-418f-bed5-4208f5a9da46', name: 'PEDREGAL', colorId: '#F9C80E' },
];

export const INITIAL_WAITER_SEED_NAMES = [
  'Colla',
  'Diego',
  'Antoni',
  'Grecia',
  'Astrid',
  'Kelly',
  'Gemelo 1',
  'Gemelo 2',
  'Tommy',
  'Prima de Tommy',
  'Alexa',
  'Treicy',
  'Shantal',
  'Nicolas',
  'Mishel',
  'Amiga de Antoni',
  'Adams',
];

export const INITIAL_COOK_SEED_NAMES = [
  'José',
  'Pepe',
  'Luis',
  'Rosa',
  'Mateo',
  'José D.',
  'Carlos',
  'María',
  'Juan',
  'Ana',
  'Pedro',
  'Lucía',
  'Gabriel',
  'Elena',
  'Marco',
];

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

export function getLocalDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function shiftDateKey(dateKey: string, deltaDays: number): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1);
  date.setDate(date.getDate() + deltaDays);
  return getLocalDateKey(date);
}

export function createSeedStaffMembers(): StaffMember[] {
  const waiters: StaffMember[] = INITIAL_WAITER_SEED_NAMES.map((name, idx) => ({
    id: `10000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`,
    name,
    role: 'mozo',
    phone: '',
    photoUrl: '',
    notes: '',
    isActive: true,
    extraData: {},
  }));

  const cooks: StaffMember[] = INITIAL_COOK_SEED_NAMES.map((name, idx) => ({
    id: `20000000-0000-4000-8000-${String(idx + 1).padStart(12, '0')}`,
    name,
    role: 'cocinero',
    phone: '',
    photoUrl: '',
    notes: '',
    isActive: true,
    extraData: {},
  }));

  return [...waiters, ...cooks];
}

export function readLocalStaffCache(): StaffMember[] {
  try {
    const raw = localStorage.getItem(STAFF_CACHE_KEY);
    if (!raw) {
      const seed = createSeedStaffMembers();
      localStorage.setItem(STAFF_CACHE_KEY, JSON.stringify(seed));
      return seed;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : createSeedStaffMembers();
  } catch {
    return createSeedStaffMembers();
  }
}

function writeLocalStaffCache(members: StaffMember[]): void {
  try {
    localStorage.setItem(STAFF_CACHE_KEY, JSON.stringify(members));
  } catch {
    // Ignore storage quota errors
  }
}

function readAllAssignmentsCache(): Record<string, StaffAssignment[]> {
  try {
    const raw = localStorage.getItem(ASSIGNMENTS_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeAssignmentsCacheForDate(workDate: string, list: StaffAssignment[]): void {
  try {
    const all = readAllAssignmentsCache();
    all[workDate] = list;
    localStorage.setItem(ASSIGNMENTS_CACHE_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota errors
  }
}

export function readLocalAssignmentsForDate(workDate: string): StaffAssignment[] {
  const all = readAllAssignmentsCache();
  return Array.isArray(all[workDate]) ? all[workDate] : [];
}

export function sortLocalesByBusinessOrder(locales: Local[]): Local[] {
  return [...locales].sort((a, b) => {
    const aUpper = a.name.toUpperCase().trim();
    const bUpper = b.name.toUpperCase().trim();
    const idxA = CORE_LOCAL_ORDER.findIndex((k) => aUpper.includes(k));
    const idxB = CORE_LOCAL_ORDER.findIndex((k) => bUpper.includes(k));
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return a.name.localeCompare(b.name, 'es');
  });
}

function mapRowToStaffMember(row: any): StaffMember {
  return {
    id: row.id,
    name: row.name || '',
    role: row.role === 'cocinero' ? 'cocinero' : 'mozo',
    phone: row.phone || '',
    photoUrl: row.photo_url || '',
    notes: row.notes || '',
    isActive: row.is_active !== false,
    extraData:
      row.extra_data && typeof row.extra_data === 'object' && !Array.isArray(row.extra_data)
        ? row.extra_data
        : {},
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapStaffMemberToRow(member: StaffMember) {
  return {
    id: member.id,
    name: member.name.trim(),
    role: member.role,
    phone: (member.phone || '').trim(),
    photo_url: (member.photoUrl || '').trim(),
    notes: (member.notes || '').trim(),
    is_active: member.isActive,
    extra_data: member.extraData || {},
    updated_at: new Date().toISOString(),
  };
}

function mapRowToAssignment(row: any): StaffAssignment {
  return {
    id: row.id,
    workDate: String(row.work_date || '').slice(0, 10),
    staffId: row.staff_id,
    localId: row.local_id,
    assignedRole: row.assigned_role === 'cocinero' ? 'cocinero' : 'mozo',
    x: Number(row.pos_x ?? 50),
    y: Number(row.pos_y ?? 50),
    notes: row.notes || '',
    updatedAt: row.updated_at,
  };
}

function isMissingTableError(error: any): boolean {
  if (!error) return false;
  const code = String(error.code || '');
  const msg = String(error.message || '').toLowerCase();
  return (
    code === 'PGRST205' ||
    code === '42P01' ||
    msg.includes('could not find the table') ||
    msg.includes('does not exist')
  );
}

export async function checkAdminSupabaseSession(): Promise<{
  isAdmin: boolean;
  email?: string;
}> {
  const sb = getSupabase();
  if (!sb || !isSupabaseConfigured()) return { isAdmin: false };
  try {
    const storedEmail = getStoredSupabaseAuthEmail();
    const timeoutMs = storedEmail && !isVerifiedAdminCached(storedEmail) ? 4500 : 2500;
    const bounded = await getSupabaseSessionBounded(sb, timeoutMs);
    const email = bounded.session?.user?.email;
    if (!email) {
      if (bounded.timedOut || (bounded.error && isRetryableSupabaseAuthError(bounded.error))) {
        if (storedEmail && isVerifiedAdminCached(storedEmail)) {
          return { isAdmin: true, email: storedEmail };
        }
      }
      return { isAdmin: false };
    }

    const outcome = await verifySupabaseAdminEmail(sb, email);
    return {
      isAdmin: outcome.status === 'authorized',
      email: outcome.email,
    };
  } catch {
    const storedEmail = getStoredSupabaseAuthEmail();
    if (storedEmail && isVerifiedAdminCached(storedEmail)) {
      return { isAdmin: true, email: storedEmail };
    }
    return { isAdmin: false };
  }
}

export async function loadReparticionInitialData(workDate: string): Promise<{
  mode: ReparticionDbMode;
  adminEmail?: string;
  locales: Local[];
  staff: StaffMember[];
  assignments: StaffAssignment[];
}> {
  const rawLocales = await fetchSupabaseLocales();
  const locales = sortLocalesByBusinessOrder(
    rawLocales && rawLocales.length > 0 ? rawLocales : DEFAULT_FALLBACK_LOCALES
  );

  const sb = getSupabase();
  if (!sb || !isSupabaseConfigured()) {
    return {
      mode: 'local_only',
      locales,
      staff: readLocalStaffCache(),
      assignments: readLocalAssignmentsForDate(workDate),
    };
  }

  const adminCheck = await checkAdminSupabaseSession();

  try {
    const staffRes = await sb
      .from('staff_members')
      .select('*')
      .order('created_at', { ascending: true });

    if (staffRes.error) {
      if (isMissingTableError(staffRes.error)) {
        return {
          mode: 'missing_tables',
          adminEmail: adminCheck.email,
          locales,
          staff: readLocalStaffCache(),
          assignments: readLocalAssignmentsForDate(workDate),
        };
      }
      throw staffRes.error;
    }

    if (!adminCheck.isAdmin) {
      return {
        mode: 'needs_auth',
        locales,
        staff: readLocalStaffCache(),
        assignments: readLocalAssignmentsForDate(workDate),
      };
    }

    let staffList = (staffRes.data || []).map(mapRowToStaffMember);

    // Si las tablas están recién creadas y vacías, sembrar los 17 mozos + 15 cocineros iniciales
    if (staffList.length === 0) {
      const seedRows = createSeedStaffMembers().map((m) => ({
        name: m.name,
        role: m.role,
        phone: m.phone || '',
        photo_url: m.photoUrl || '',
        notes: m.notes || '',
        is_active: true,
        extra_data: {},
      }));
      const insertRes = await sb.from('staff_members').insert(seedRows).select('*');
      if (!insertRes.error && insertRes.data) {
        staffList = insertRes.data.map(mapRowToStaffMember);
      }
    }

    const assignRes = await sb
      .from('staff_assignments')
      .select('*')
      .eq('work_date', workDate);

    if (assignRes.error) {
      if (isMissingTableError(assignRes.error)) {
        return {
          mode: 'missing_tables',
          adminEmail: adminCheck.email,
          locales,
          staff: staffList.length > 0 ? staffList : readLocalStaffCache(),
          assignments: readLocalAssignmentsForDate(workDate),
        };
      }
      throw assignRes.error;
    }

    const assignments = (assignRes.data || []).map(mapRowToAssignment);
    writeLocalStaffCache(staffList);
    writeAssignmentsCacheForDate(workDate, assignments);

    return {
      mode: 'live',
      adminEmail: adminCheck.email,
      locales,
      staff: staffList,
      assignments,
    };
  } catch (err) {
    console.warn('Error loading reparticion from Supabase, falling back to local cache:', err);
    return {
      mode: adminCheck.isAdmin ? 'local_only' : 'needs_auth',
      adminEmail: adminCheck.email,
      locales,
      staff: readLocalStaffCache(),
      assignments: readLocalAssignmentsForDate(workDate),
    };
  }
}

export async function loadAssignmentsForDate(
  workDate: string,
  mode: ReparticionDbMode
): Promise<StaffAssignment[]> {
  if (mode !== 'live') {
    return readLocalAssignmentsForDate(workDate);
  }
  const sb = getSupabase();
  if (!sb) return readLocalAssignmentsForDate(workDate);

  try {
    const { data, error } = await sb
      .from('staff_assignments')
      .select('*')
      .eq('work_date', workDate);
    if (error) throw error;
    const list = (data || []).map(mapRowToAssignment);
    writeAssignmentsCacheForDate(workDate, list);
    return list;
  } catch (err) {
    console.warn('Error fetching assignments by date:', err);
    return readLocalAssignmentsForDate(workDate);
  }
}

export async function saveStaffMemberDb(
  member: StaffMember,
  mode: ReparticionDbMode
): Promise<{ ok: boolean; saved: StaffMember }> {
  const normalized: StaffMember = {
    ...member,
    id: member.id || generateUuid(),
    name: member.name.trim(),
    phone: (member.phone || '').trim(),
    photoUrl: (member.photoUrl || '').trim(),
    notes: (member.notes || '').trim(),
    extraData: member.extraData || {},
    updatedAt: new Date().toISOString(),
  };

  // Actualizar caché local primero
  const localStaff = readLocalStaffCache();
  const exists = localStaff.some((m) => m.id === normalized.id);
  const nextLocal = exists
    ? localStaff.map((m) => (m.id === normalized.id ? normalized : m))
    : [...localStaff, normalized];
  writeLocalStaffCache(nextLocal);

  if (mode !== 'live') {
    return { ok: true, saved: normalized };
  }

  const sb = getSupabase();
  if (!sb) return { ok: false, saved: normalized };

  try {
    const { data, error } = await sb
      .from('staff_members')
      .upsert(mapStaffMemberToRow(normalized))
      .select('*')
      .single();

    if (error) throw error;
    const mapped = mapRowToStaffMember(data);
    return { ok: true, saved: mapped };
  } catch (err) {
    console.error('Error saving staff member to Supabase:', err);
    return { ok: false, saved: normalized };
  }
}

export async function deleteStaffMemberDb(
  staffId: string,
  mode: ReparticionDbMode
): Promise<boolean> {
  const nextLocal = readLocalStaffCache().filter((m) => m.id !== staffId);
  writeLocalStaffCache(nextLocal);

  // Limpiar asignaciones locales de ese empleado
  const allAssign = readAllAssignmentsCache();
  Object.keys(allAssign).forEach((dateKey) => {
    allAssign[dateKey] = (allAssign[dateKey] || []).filter((a) => a.staffId !== staffId);
  });
  try {
    localStorage.setItem(ASSIGNMENTS_CACHE_KEY, JSON.stringify(allAssign));
  } catch {}

  if (mode !== 'live') return true;
  const sb = getSupabase();
  if (!sb) return false;

  try {
    const { error } = await sb.from('staff_members').delete().eq('id', staffId);
    if (error) throw error;
    return true;
  } catch (err) {
    console.error('Error deleting staff member:', err);
    return false;
  }
}

export async function saveAssignmentDb(
  assignment: StaffAssignment,
  mode: ReparticionDbMode
): Promise<boolean> {
  const current = readLocalAssignmentsForDate(assignment.workDate);
  const filtered = current.filter((a) => a.staffId !== assignment.staffId);
  const next = [...filtered, { ...assignment, updatedAt: new Date().toISOString() }];
  writeAssignmentsCacheForDate(assignment.workDate, next);

  if (mode !== 'live') return true;
  const sb = getSupabase();
  if (!sb) return false;

  try {
    const { error } = await sb.from('staff_assignments').upsert(
      {
        work_date: assignment.workDate,
        staff_id: assignment.staffId,
        local_id: assignment.localId,
        assigned_role: assignment.assignedRole,
        pos_x: assignment.x,
        pos_y: assignment.y,
        notes: assignment.notes || '',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'work_date,staff_id' }
    );
    if (error) throw error;
    return true;
  } catch (err) {
    console.error('Error upserting staff assignment:', err);
    return false;
  }
}

export async function removeAssignmentDb(
  workDate: string,
  staffId: string,
  mode: ReparticionDbMode
): Promise<boolean> {
  const next = readLocalAssignmentsForDate(workDate).filter((a) => a.staffId !== staffId);
  writeAssignmentsCacheForDate(workDate, next);

  if (mode !== 'live') return true;
  const sb = getSupabase();
  if (!sb) return false;

  try {
    const { error } = await sb
      .from('staff_assignments')
      .delete()
      .eq('work_date', workDate)
      .eq('staff_id', staffId);
    if (error) throw error;
    return true;
  } catch (err) {
    console.error('Error removing staff assignment:', err);
    return false;
  }
}

export async function clearAssignmentsForDateDb(
  workDate: string,
  mode: ReparticionDbMode
): Promise<boolean> {
  writeAssignmentsCacheForDate(workDate, []);

  if (mode !== 'live') return true;
  const sb = getSupabase();
  if (!sb) return false;

  try {
    const { error } = await sb
      .from('staff_assignments')
      .delete()
      .eq('work_date', workDate);
    if (error) throw error;
    return true;
  } catch (err) {
    console.error('Error clearing date assignments:', err);
    return false;
  }
}

export async function copyAssignmentsBetweenDatesDb(
  fromDate: string,
  toDate: string,
  staffList: StaffMember[],
  mode: ReparticionDbMode
): Promise<StaffAssignment[]> {
  const sourceAssignments = await loadAssignmentsForDate(fromDate, mode);
  if (sourceAssignments.length === 0) return [];

  const activeMap = new Map<string, StaffMember>(
    staffList.filter((m) => m.isActive).map((m) => [m.id, m])
  );

  const copied: StaffAssignment[] = [];
  for (const src of sourceAssignments) {
    const member = activeMap.get(src.staffId);
    if (!member) continue;
    copied.push({
      workDate: toDate,
      staffId: member.id,
      localId: src.localId,
      assignedRole: member.role, // Usa el rol vigente del empleado hoy
      x: src.x,
      y: src.y,
      notes: src.notes || '',
      updatedAt: new Date().toISOString(),
    });
  }

  if (copied.length === 0) return [];
  writeAssignmentsCacheForDate(toDate, copied);

  if (mode === 'live') {
    const sb = getSupabase();
    if (sb) {
      try {
        await sb.from('staff_assignments').delete().eq('work_date', toDate);
        const rows = copied.map((a) => ({
          work_date: a.workDate,
          staff_id: a.staffId,
          local_id: a.localId,
          assigned_role: a.assignedRole,
          pos_x: a.x,
          pos_y: a.y,
          notes: a.notes || '',
          updated_at: a.updatedAt,
        }));
        const { error } = await sb.from('staff_assignments').insert(rows);
        if (error) throw error;
      } catch (err) {
        console.error('Error copying assignments in Supabase:', err);
      }
    }
  }

  return copied;
}

export function subscribeReparticionRealtime(
  workDate: string,
  callbacks: {
    onStaffChange: () => void;
    onAssignmentsChange: (changedDate?: string) => void;
  }
): (() => void) | null {
  const sb = getSupabase();
  if (!sb || !isSupabaseConfigured()) return null;

  try {
    const channel = sb
      .channel(`realtime:reparticion:${workDate}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'staff_members' },
        () => {
          callbacks.onStaffChange();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'staff_assignments' },
        (payload) => {
          const rowDate =
            (payload.new as any)?.work_date || (payload.old as any)?.work_date;
          if (!rowDate || String(rowDate).slice(0, 10) === workDate) {
            callbacks.onAssignmentsChange(rowDate ? String(rowDate).slice(0, 10) : undefined);
          }
        }
      )
      .subscribe();

    return () => {
      sb.removeChannel(channel);
    };
  } catch (err) {
    console.warn('Could not subscribe to reparticion realtime:', err);
    return null;
  }
}

export function syncStaffCache(members: StaffMember[]): void {
  writeLocalStaffCache(members);
}

export function syncAssignmentsCache(workDate: string, assignments: StaffAssignment[]): void {
  writeAssignmentsCacheForDate(workDate, assignments);
}

export function formatRoleLabel(role: StaffRole): string {
  return role === 'cocinero' ? 'Cocinero' : 'Mozo';
}
