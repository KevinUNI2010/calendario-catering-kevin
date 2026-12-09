import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  Plus,
  Search,
  ChefHat,
  UtensilsCrossed,
  Pencil,
  Trash2,
  ArrowLeftRight,
  Phone,
  Camera,
  Check,
  UserPlus,
  Loader2,
  ArrowLeft,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { StaffMember, StaffRole } from '../../types';
import { generateUuid } from '../../lib/reparticionDb';
import { useEscapeKey } from '../../hooks/useEscapeKey';

interface StaffCrudModalProps {
  isOpen: boolean;
  onClose: () => void;
  staff: StaffMember[];
  initialEditMemberId?: string | null;
  initialCreateRole?: StaffRole | null;
  onSaveMember: (member: StaffMember) => Promise<void>;
  onDeleteMember: (staffId: string) => Promise<void>;
  onQuickToggleRole: (member: StaffMember) => Promise<void>;
}

type FilterTab = 'all' | 'mozo' | 'cocinero' | 'inactive';

interface ExtraFieldRow {
  key: string;
  value: string;
}

const SUGGESTED_EXTRA_KEYS = ['DNI', 'Talla polo', 'Tarifa', 'Distrito'];

/**
 * Redimensiona y comprime una imagen subida a una miniatura circular liviana (180x180 JPEG)
 * para guardarla de forma rápida y sin saturar la base de datos.
 */
function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer la imagen'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Formato de imagen inválido'));
      img.onload = () => {
        const size = 180;
        const canvas = document.createElement('canvas');
        canvas.width = size;
        canvas.height = size;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas no disponible'));
          return;
        }
        const minSide = Math.min(img.width, img.height);
        const sx = (img.width - minSide) / 2;
        const sy = (img.height - minSide) / 2;
        ctx.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
        resolve(canvas.toDataURL('image/jpeg', 0.8));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

function extraDataToRows(extra?: Record<string, string>): ExtraFieldRow[] {
  if (!extra) return [];
  return Object.entries(extra).map(([key, value]) => ({
    key,
    value: String(value ?? ''),
  }));
}

function rowsToExtraData(rows: ExtraFieldRow[]): Record<string, string> {
  const result: Record<string, string> = {};
  for (const row of rows) {
    const cleanKey = row.key.trim();
    if (cleanKey) {
      result[cleanKey] = row.value.trim();
    }
  }
  return result;
}

export const StaffCrudModal: React.FC<StaffCrudModalProps> = ({
  isOpen,
  onClose,
  staff,
  initialEditMemberId,
  initialCreateRole,
  onSaveMember,
  onDeleteMember,
  onQuickToggleRole,
}) => {
  useEscapeKey(onClose, isOpen);

  const [search, setSearch] = useState('');
  const [filterTab, setFilterTab] = useState<FilterTab>('all');
  const [mobilePane, setMobilePane] = useState<'list' | 'form'>('list');

  // Estado del formulario (crear o editar)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [role, setRole] = useState<StaffRole>('mozo');
  const [phone, setPhone] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [notes, setNotes] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [extraRows, setExtraRows] = useState<ExtraFieldRow[]>([]);

  const [isSaving, setIsSaving] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const loadMemberIntoForm = (member: StaffMember) => {
    setEditingId(member.id);
    setName(member.name);
    setRole(member.role);
    setPhone(member.phone || '');
    setPhotoUrl(member.photoUrl || '');
    setNotes(member.notes || '');
    setIsActive(member.isActive);
    setExtraRows(extraDataToRows(member.extraData));
    setConfirmDeleteId(null);
    setMobilePane('form');
  };

  const resetFormForCreate = (defaultRole: StaffRole = 'mozo') => {
    setEditingId(null);
    setName('');
    setRole(defaultRole);
    setPhone('');
    setPhotoUrl('');
    setNotes('');
    setIsActive(true);
    setExtraRows([]);
    setConfirmDeleteId(null);
    setMobilePane('form');
  };

  useEffect(() => {
    if (!isOpen) return;
    setConfirmDeleteId(null);
    if (initialEditMemberId) {
      const target = staff.find((m) => m.id === initialEditMemberId);
      if (target) {
        loadMemberIntoForm(target);
        return;
      }
    }
    if (initialCreateRole) {
      resetFormForCreate(initialCreateRole);
      return;
    }
    setMobilePane('list');
    // Si no se eligió nadie, preseleccionar creación limpia en desktop
    resetFormForCreate('mozo');
    setMobilePane('list');
  }, [isOpen, initialEditMemberId, initialCreateRole]);

  const counts = useMemo(() => {
    const active = staff.filter((m) => m.isActive);
    return {
      all: active.length,
      mozo: active.filter((m) => m.role === 'mozo').length,
      cocinero: active.filter((m) => m.role === 'cocinero').length,
      inactive: staff.filter((m) => !m.isActive).length,
    };
  }, [staff]);

  const filteredStaff = useMemo(() => {
    const q = search.trim().toLowerCase();
    return staff
      .filter((m) => {
        if (filterTab === 'inactive') return !m.isActive;
        if (!m.isActive) return false;
        if (filterTab === 'mozo' || filterTab === 'cocinero') {
          return m.role === filterTab;
        }
        return true;
      })
      .filter((m) => {
        if (!q) return true;
        const extraMatch = Object.values(m.extraData || {}).some((v) =>
          String(v).toLowerCase().includes(q)
        );
        return (
          m.name.toLowerCase().includes(q) ||
          (m.phone || '').toLowerCase().includes(q) ||
          (m.notes || '').toLowerCase().includes(q) ||
          extraMatch
        );
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  }, [staff, filterTab, search]);

  if (!isOpen) return null;

  const handlePhotoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageFile(file);
      setPhotoUrl(compressed);
    } catch (err: any) {
      toast.error(err?.message || 'Error al procesar la imagen');
    } finally {
      e.target.value = '';
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      toast.error('Ingresa el nombre del empleado');
      return;
    }

    const existing = editingId ? staff.find((m) => m.id === editingId) : null;
    const payload: StaffMember = {
      id: editingId || generateUuid(),
      name: trimmedName,
      role,
      phone: phone.trim(),
      photoUrl: photoUrl.trim(),
      notes: notes.trim(),
      isActive,
      extraData: rowsToExtraData(extraRows),
      createdAt: existing?.createdAt,
      updatedAt: new Date().toISOString(),
    };

    try {
      setIsSaving(true);
      await onSaveMember(payload);
      toast.success(
        editingId
          ? `${trimmedName} actualizado (${role === 'cocinero' ? 'Cocinero' : 'Mozo'})`
          : `${trimmedName} agregado como ${role === 'cocinero' ? 'Cocinero' : 'Mozo'}`,
        { id: 'reparticion-status', position: 'bottom-center', duration: 2000 }
      );
      if (!editingId) {
        resetFormForCreate(role);
      } else {
        setEditingId(payload.id);
      }
      setMobilePane('list');
    } finally {
      setIsSaving(false);
    }
  };

  const handleQuickRoleSwitch = async (member: StaffMember) => {
    try {
      setTogglingId(member.id);
      await onQuickToggleRole(member);
      if (editingId === member.id) {
        setRole(member.role === 'mozo' ? 'cocinero' : 'mozo');
      }
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (member: StaffMember) => {
    await onDeleteMember(member.id);
    if (editingId === member.id) {
      resetFormForCreate(member.role);
    }
    setConfirmDeleteId(null);
    toast.success(`${member.name} eliminado`, {
      id: 'reparticion-status',
      position: 'bottom-center',
      duration: 1800,
    });
  };

  const addExtraRow = (presetKey = '') => {
    if (presetKey && extraRows.some((r) => r.key.toLowerCase() === presetKey.toLowerCase())) {
      return;
    }
    setExtraRows((prev) => [...prev, { key: presetKey, value: '' }]);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-4 bg-black/55 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl bg-white dark:bg-slate-900 rounded-2xl sm:rounded-3xl shadow-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera del Modal */}
        <div className="flex items-center justify-between px-4 sm:px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900">
          <div className="flex items-center gap-2.5 min-w-0">
            {mobilePane === 'form' && (
              <button
                type="button"
                onClick={() => setMobilePane('list')}
                className="md:hidden p-1.5 -ml-1 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800"
                title="Volver a la lista"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <div>
              <h2 className="text-base sm:text-lg font-extrabold text-slate-900 dark:text-white truncate">
                Gestionar Personal (Cocineros y Mozos)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Crea, edita, sube foto/teléfono o cambia entre Mozo y Cocinero al instante
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-full text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 hover:bg-slate-200/70 dark:hover:bg-slate-800 transition-colors"
            aria-label="Cerrar gestión de personal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Cuerpo: Lista a la izquierda, Formulario a la derecha */}
        <div className="flex-1 overflow-hidden grid grid-cols-1 md:grid-cols-[1.15fr_1fr] divide-y md:divide-y-0 md:divide-x divide-slate-200 dark:divide-slate-800">
          {/* PANEL LISTA */}
          <div
            className={[
              'flex flex-col min-h-0 overflow-hidden',
              mobilePane === 'list' ? 'flex' : 'hidden md:flex',
            ].join(' ')}
          >
            {/* Buscador + Botón Nuevo */}
            <div className="p-3 sm:p-4 border-b border-slate-100 dark:border-slate-800 space-y-2.5">
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Buscar por nombre, teléfono o nota..."
                    className="w-full pl-9 pr-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => resetFormForCreate(filterTab === 'cocinero' ? 'cocinero' : 'mozo')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-bold bg-blue-600 hover:bg-blue-700 text-white shadow-xs shrink-0 transition-colors"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Nuevo</span>
                </button>
              </div>

              {/* Pestañas de filtro */}
              <div className="flex flex-wrap gap-1.5">
                {([
                  { key: 'all' as const, label: `Activos (${counts.all})` },
                  { key: 'mozo' as const, label: `Mozos (${counts.mozo})` },
                  { key: 'cocinero' as const, label: `Cocineros (${counts.cocinero})` },
                  { key: 'inactive' as const, label: `Inactivos (${counts.inactive})` },
                ]).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setFilterTab(tab.key)}
                    className={[
                      'px-2.5 py-1 rounded-lg text-[11px] font-bold transition-colors',
                      filterTab === tab.key
                        ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                        : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700',
                    ].join(' ')}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Lista scrollable */}
            <div className="flex-1 overflow-y-auto p-3 sm:p-4 space-y-2">
              {filteredStaff.length === 0 ? (
                <div className="py-10 text-center text-xs sm:text-sm text-slate-400 dark:text-slate-500">
                  No se encontraron empleados con ese filtro.
                </div>
              ) : (
                filteredStaff.map((member) => {
                  const isEditingThis = editingId === member.id;
                  const isMozo = member.role === 'mozo';
                  const extraEntries = Object.entries(member.extraData || {});

                  return (
                    <div
                      key={member.id}
                      onClick={() => loadMemberIntoForm(member)}
                      className={[
                        'group rounded-xl border p-2.5 flex items-center justify-between gap-2.5 cursor-pointer transition-all',
                        isEditingThis
                          ? 'border-blue-500 bg-blue-50/70 dark:bg-blue-950/30 ring-2 ring-blue-500/20'
                          : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 hover:border-slate-300 dark:hover:border-slate-700 hover:bg-slate-50/60 dark:hover:bg-slate-800/50',
                        !member.isActive ? 'opacity-65' : '',
                      ].join(' ')}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        {member.photoUrl ? (
                          <img
                            src={member.photoUrl}
                            alt={member.name}
                            className={[
                              'w-10 h-10 rounded-full object-cover border-2 shrink-0',
                              isMozo ? 'border-orange-400' : 'border-blue-400',
                            ].join(' ')}
                          />
                        ) : (
                          <div
                            className={[
                              'w-10 h-10 rounded-full border-2 flex items-center justify-center shrink-0',
                              isMozo
                                ? 'bg-cyan-50 border-cyan-300 text-cyan-700 dark:bg-cyan-950/60 dark:border-cyan-700 dark:text-cyan-300'
                                : 'bg-orange-50 border-orange-300 text-orange-700 dark:bg-orange-950/60 dark:border-orange-700 dark:text-orange-300',
                            ].join(' ')}
                          >
                            {isMozo ? (
                              <UtensilsCrossed className="w-4 h-4" />
                            ) : (
                              <ChefHat className="w-4 h-4" />
                            )}
                          </div>
                        )}

                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs sm:text-sm font-extrabold text-slate-900 dark:text-white truncate">
                              {member.name}
                            </span>
                            <span
                              className={[
                                'text-[10px] font-bold px-1.5 py-0.5 rounded-full',
                                isMozo
                                  ? 'bg-cyan-100 text-cyan-800 dark:bg-cyan-900/50 dark:text-cyan-300'
                                  : 'bg-orange-100 text-orange-800 dark:bg-orange-900/50 dark:text-orange-300',
                              ].join(' ')}
                            >
                              {isMozo ? 'Mozo' : 'Cocinero'}
                            </span>
                            {!member.isActive && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-slate-200 text-slate-600 dark:bg-slate-800 dark:text-slate-400">
                                Inactivo
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 flex-wrap">
                            {member.phone && (
                              <span className="inline-flex items-center gap-1">
                                <Phone className="w-3 h-3" />
                                {member.phone}
                              </span>
                            )}
                            {member.notes && (
                              <span className="truncate max-w-[160px]">{member.notes}</span>
                            )}
                            {extraEntries.slice(0, 2).map(([k, v]) => (
                              <span
                                key={k}
                                className="px-1.5 py-0.2 rounded bg-slate-100 dark:bg-slate-800 text-[10px]"
                              >
                                {k}: {v}
                              </span>
                            ))}
                          </div>
                        </div>
                      </div>

                      {/* Botones rápidos por fila */}
                      <div
                        className="flex items-center gap-1 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          disabled={togglingId === member.id}
                          onClick={() => handleQuickRoleSwitch(member)}
                          title={
                            isMozo ? 'Convertir en Cocinero' : 'Convertir en Mozo'
                          }
                          className="p-1.5 rounded-lg text-slate-500 hover:text-indigo-700 hover:bg-indigo-50 dark:hover:bg-indigo-950/50 dark:hover:text-indigo-300 transition-colors"
                        >
                          {togglingId === member.id ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <ArrowLeftRight className="w-3.5 h-3.5" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => loadMemberIntoForm(member)}
                          title={`Editar a ${member.name}`}
                          className="p-1.5 rounded-lg text-slate-500 hover:text-blue-700 hover:bg-blue-50 dark:hover:bg-blue-950/50 dark:hover:text-blue-300 transition-colors"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>

                        {confirmDeleteId === member.id ? (
                          <button
                            type="button"
                            onClick={() => handleDelete(member)}
                            className="px-2 py-1 rounded-lg text-[10px] font-extrabold bg-rose-600 hover:bg-rose-700 text-white"
                          >
                            Confirmar
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(member.id)}
                            title={`Eliminar a ${member.name}`}
                            className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:bg-rose-950/50 dark:hover:text-rose-400 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* PANEL FORMULARIO (CREAR / EDITAR) */}
          <form
            onSubmit={handleSubmit}
            className={[
              'flex flex-col min-h-0 overflow-y-auto p-4 sm:p-5 space-y-4 bg-slate-50/40 dark:bg-slate-950/40',
              mobilePane === 'form' ? 'flex' : 'hidden md:flex',
            ].join(' ')}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white">
                {editingId ? `Editar empleado: ${name || '...'}` : 'Agregar nuevo empleado'}
              </h3>
              {editingId && (
                <button
                  type="button"
                  onClick={() => resetFormForCreate(role)}
                  className="text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline"
                >
                  + Crear otro
                </button>
              )}
            </div>

            {/* Foto + Nombre */}
            <div className="flex items-center gap-3.5">
              <div className="relative shrink-0">
                {photoUrl ? (
                  <img
                    src={photoUrl}
                    alt={name || 'Foto'}
                    className={[
                      'w-16 h-16 rounded-full object-cover border-2',
                      role === 'mozo' ? 'border-orange-400' : 'border-blue-500',
                    ].join(' ')}
                  />
                ) : (
                  <div
                    className={[
                      'w-16 h-16 rounded-full border-2 flex items-center justify-center',
                      role === 'mozo'
                        ? 'bg-cyan-50 border-cyan-300 text-cyan-600 dark:bg-cyan-950/50 dark:border-cyan-700'
                        : 'bg-orange-50 border-orange-300 text-orange-600 dark:bg-orange-950/50 dark:border-orange-700',
                    ].join(' ')}
                  >
                    {role === 'mozo' ? (
                      <UtensilsCrossed className="w-6 h-6" />
                    ) : (
                      <ChefHat className="w-6 h-6" />
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Subir foto desde dispositivo"
                  className="absolute -bottom-1 -right-1 p-1.5 rounded-full bg-slate-900 text-white dark:bg-white dark:text-slate-900 shadow-md hover:scale-105 transition-transform"
                >
                  <Camera className="w-3.5 h-3.5" />
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  onChange={handlePhotoSelect}
                  className="hidden"
                />
              </div>

              <div className="flex-1 min-w-0 space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Nombre del empleado *
                </label>
                <input
                  type="text"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Ej: Colla, Gemelo 1, Prima de Tommy..."
                  required
                  className="w-full px-3 py-2 text-sm font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                {photoUrl && (
                  <button
                    type="button"
                    onClick={() => setPhotoUrl('')}
                    className="text-[11px] font-semibold text-rose-600 hover:underline"
                  >
                    Quitar foto
                  </button>
                )}
              </div>
            </div>

            {/* Selector de Rol: Mozo <-> Cocinero */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Cargo / Rol (puedes convertirlo en cualquier momento)
              </label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setRole('cocinero')}
                  className={[
                    'flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border-2 text-xs font-extrabold transition-all',
                    role === 'cocinero'
                      ? 'border-orange-500 bg-orange-50 text-orange-800 dark:bg-orange-950/60 dark:text-orange-200 shadow-xs'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400',
                  ].join(' ')}
                >
                  <ChefHat className="w-4 h-4" />
                  <span>Cocinero (Arriba)</span>
                </button>
                <button
                  type="button"
                  onClick={() => setRole('mozo')}
                  className={[
                    'flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl border-2 text-xs font-extrabold transition-all',
                    role === 'mozo'
                      ? 'border-cyan-500 bg-cyan-50 text-cyan-800 dark:bg-cyan-950/60 dark:text-cyan-200 shadow-xs'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-400',
                  ].join(' ')}
                >
                  <UtensilsCrossed className="w-4 h-4" />
                  <span>Mozo (Abajo)</span>
                </button>
              </div>
            </div>

            {/* Teléfono y URL de foto opcional */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                  Teléfono / WhatsApp
                </label>
                <input
                  type="tel"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  placeholder="Ej: 999 888 777"
                  className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                  URL de foto (o usa la cámara)
                </label>
                <input
                  type="text"
                  value={photoUrl.startsWith('data:') ? 'Imagen cargada localmente' : photoUrl}
                  onChange={(e) => setPhotoUrl(e.target.value)}
                  readOnly={photoUrl.startsWith('data:')}
                  placeholder="https://..."
                  className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            {/* Notas */}
            <div>
              <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-1">
                Notas rápidas
              </label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Ej: Viene con Antoni, disponibilidad fines de semana..."
                className="w-full px-3 py-2 text-xs sm:text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>

            {/* Datos adicionales extensibles (extra_data JSONB) */}
            <div className="space-y-2 pt-1 border-t border-slate-200 dark:border-slate-800">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Datos extra (opcional)
                </span>
                <button
                  type="button"
                  onClick={() => addExtraRow('')}
                  className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 dark:text-blue-400 hover:underline"
                >
                  <Plus className="w-3 h-3" />
                  Agregar campo
                </button>
              </div>

              <div className="flex flex-wrap gap-1">
                {SUGGESTED_EXTRA_KEYS.map((k) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => addExtraRow(k)}
                    className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-slate-100 hover:bg-slate-200 dark:bg-slate-800 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300"
                  >
                    + {k}
                  </button>
                ))}
              </div>

              {extraRows.map((row, idx) => (
                <div key={idx} className="flex items-center gap-1.5">
                  <input
                    type="text"
                    value={row.key}
                    onChange={(e) =>
                      setExtraRows((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, key: e.target.value } : item))
                      )
                    }
                    placeholder="Campo (ej: DNI)"
                    className="w-1/3 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                  />
                  <input
                    type="text"
                    value={row.value}
                    onChange={(e) =>
                      setExtraRows((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item))
                      )
                    }
                    placeholder="Valor"
                    className="flex-1 px-2.5 py-1.5 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-white"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setExtraRows((prev) => prev.filter((_, i) => i !== idx))
                    }
                    className="p-1.5 rounded-lg text-slate-400 hover:text-rose-600"
                    title="Quitar campo"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>

            {/* Estado activo/inactivo */}
            <label className="flex items-center gap-2.5 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
              <input
                type="checkbox"
                checked={isActive}
                onChange={(e) => setIsActive(e.target.checked)}
                className="w-4 h-4 rounded accent-blue-600"
              />
              <span>Visible en el tablero diario (Activo)</span>
            </label>

            {/* Botón Guardar */}
            <div className="pt-2 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl text-xs font-bold border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                Cerrar
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl text-xs font-extrabold bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm disabled:opacity-50 transition-colors"
              >
                {isSaving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Check className="w-3.5 h-3.5" />
                )}
                <span>{editingId ? 'Guardar cambios' : 'Agregar empleado'}</span>
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  );
};
