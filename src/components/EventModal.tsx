import { useEscapeKey } from '../hooks/useEscapeKey';
import React, { useState, useEffect, useRef } from 'react';
import { CalendarEvent, Local, ReminderConfig, DishSelection, MenuOptions, EventStatus } from '../types';
import { getEventColor } from '../utils/colorUtils';
import { parsePlateFormula } from '../utils/plateMath';
import { getSelectedServilletas, formatServilletasForSave } from '../utils/servilletaUtils';
import { notify } from '../utils/toastHelper';
import { fetchSupabaseEventEvidence } from '../lib/supabase';
import { getEventEvidenceFromIDB, saveSingleEventPhotoToIDB } from '../utils/offlineStorage';
import { scanFichaWithAI } from '../utils/scanFichaClient';
import { ImageCropperModal } from './ImageCropperModal';
import { EvidenceLightboxModal } from './EvidenceLightboxModal';
import { 
  X, 
  Clock, 
  Calendar as CalendarIcon, 
  Store, 
  MapPin, 
  AlignLeft, 
  Bell, 
  Mail, 
  Users, 
  Plus, 
  Trash2,
  Check,
  Utensils,
  Camera,
  Upload,
  Crop,
  Eye,
  FileText,
  Ban,
  AlertCircle,
  Sparkles,
  Loader2
} from 'lucide-react';

interface EventModalProps {
  isOpen: boolean;
  event: Partial<CalendarEvent> | null;
  locales: Local[];
  menuOptions: MenuOptions;
  onClose: () => void;
  onSave: (event: CalendarEvent) => Promise<boolean | void> | boolean | void;
  onDelete?: (id: string) => void;
  autoScanOnOpen?: boolean;
}

export const EventModal: React.FC<EventModalProps> = ({
  isOpen,
  event,
  locales,
  menuOptions,
  onClose,
  onSave,
  onDelete,
  autoScanOnOpen = false,
}) => {

  useEscapeKey(onClose, isOpen);

  const [title, setTitle] = useState(event?.title || '');
  const [localId, setLocalId] = useState(event?.localId || (locales[0]?.id || ''));
  const [customLocalName, setCustomLocalName] = useState(event?.localName || '');
  // Helper to format today's date for datetime-local
  const getFormattedNow = () => {
    const now = new Date();
    // Offset by local timezone to get correct YYYY-MM-DDTHH:mm
    const formatter = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false });
    const p = formatter.formatToParts(now);
    const get = (type: string) => (p.find(x => x.type === type) || {}).value || '';
    return `${get('year')}-${get('month')}-${get('day')}T${get('hour')}:${get('minute')}`;

  };

  const [startDate, setStartDate] = useState(
    event?.startDate ? event.startDate.substring(0, 16) : getFormattedNow()
  );
  const [allDay, setAllDay] = useState(event?.allDay || false);
  const [isTimePending, setIsTimePending] = useState<boolean>(() => {
    if (event?.isTimePending !== undefined) return event.isTimePending;
    if (event?.dish?.isTimePending !== undefined) return event.dish.isTimePending;
    // Si no tiene id (es un evento nuevo), por defecto Por confirmar
    return !event?.id;
  });
  const [isDatePending, setIsDatePending] = useState<boolean>(() => {
    if (event?.isDatePending !== undefined) return event.isDatePending;
    if (event?.dish?.isDatePending !== undefined) return event.dish.isDatePending;
    return false;
  });
  const [status, setStatus] = useState<EventStatus>(() => {
    if (event?.status === 'postponed' || event?.status === 'cancelled') {
      return event.status;
    }
    return event?.status || 'confirmed';
  });
  const [description, setDescription] = useState(event?.description || '');
  const [dish, setDish] = useState<DishSelection>(event?.dish || {
    proteina: '',
    ensalada: '',
    salsa: '',
    guarnicion: '',
    carbohidrato: '',
    servilleta: '',
    servilletas: [],
    cantidadPlatos: 0,
  });

  const [contratadosFormula, setContratadosFormula] = useState(
    event?.dish?.platosContratadosFormula ||
    (event?.dish?.platosContratados ? String(event.dish.platosContratados) : (event?.dish?.cantidadPlatos ? String(event.dish.cantidadPlatos) : ''))
  );
  const [confirmadosFormula, setConfirmadosFormula] = useState(
    event?.dish?.platosConfirmadosFormula ||
    (event?.dish?.platosConfirmados ? String(event.dish.platosConfirmados) : '')
  );
  const [servidosFormula, setServidosFormula] = useState(
    event?.dish?.platosServidosFormula ||
    (event?.dish?.platosServidos ? String(event.dish.platosServidos) : '')
  );
  const [evidencePhoto, setEvidencePhoto] = useState<string | null | undefined>(
    event?.dish?.evidencePhoto || event?.evidencePhoto
  );
  const [isLoadingEvidence, setIsLoadingEvidence] = useState(false);
  const [cropperOpen, setCropperOpen] = useState(false);
  const [rawImageForCropper, setRawImageForCropper] = useState<string>('');
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [isScanningFicha, setIsScanningFicha] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [scanResultBanner, setScanResultBanner] = useState<{ warnings: string[]; ok: boolean } | null>(null);

  const cameraInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cropperPurposeRef = useRef<'evidence' | 'scan'>('evidence');
  const hasAutoScannedRef = useRef(false);
  const localesRef = useRef<Local[]>(locales);
  localesRef.current = locales;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setRawImageForCropper(reader.result);
          setCropperOpen(true);
        }
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  };

  const runAiScanOnImage = async (imgBase64: string) => {
    if (!imgBase64 || isScanningFicha) return;
    setIsScanningFicha(true);
    setScanResultBanner(null);

    try {
      const currentFallbackDate =
        (startDate && startDate.substring(0, 10)) ||
        (event?.startDate && event.startDate.substring(0, 10)) ||
        getFormattedNow().substring(0, 10);

      const result = await scanFichaWithAI({
        imageBase64: imgBase64,
        locales,
        menuOptions,
        fallbackDate: currentFallbackDate,
      });

      if (result.localId) {
        setLocalId(result.localId);
        setCustomLocalName('');
      } else if (result.localName) {
        setLocalId('');
        setCustomLocalName(result.localName);
      }

      if (result.title) {
        setTitle(result.title);
      }

      setStartDate((prev) => {
        const curDate = prev ? prev.substring(0, 10) : getFormattedNow().substring(0, 10);
        const curTime = prev && prev.length >= 16 ? prev.substring(11, 16) : '09:00';
        const nextDate = result.date && /^\d{4}-\d{2}-\d{2}$/.test(result.date) ? result.date : curDate;
        const nextTime = result.time && /^\d{2}:\d{2}$/.test(result.time) ? result.time : curTime;
        return `${nextDate}T${nextTime}`;
      });
      setIsDatePending(Boolean(result.isDatePending));
      setIsTimePending(Boolean(result.isTimePending));

      setDish((prev) => {
        const servilletasUpdate =
          result.servilletas && result.servilletas.length > 0
            ? formatServilletasForSave(result.servilletas.slice(0, 2))
            : {};

        return {
          ...prev,
          proteina: result.proteina || prev.proteina || '',
          salsa: result.salsa || prev.salsa || '',
          carbohidrato: result.carbohidrato || prev.carbohidrato || '',
          guarnicion: result.guarnicion || prev.guarnicion || '',
          ensalada: result.ensalada || prev.ensalada || '',
          ...servilletasUpdate,
        };
      });

      if (result.platosContratadosFormula) {
        setContratadosFormula(result.platosContratadosFormula);
      }
      if (result.platosConfirmadosFormula) {
        setConfirmadosFormula(result.platosConfirmadosFormula);
      }
      if (result.platosServidosFormula) {
        setServidosFormula(result.platosServidosFormula);
      }
      if (result.description) {
        setDescription(result.description);
      }

      const warnings = Array.isArray(result.warnings) ? result.warnings : [];
      setScanResultBanner({ ok: true, warnings });
      if (warnings.length > 0) {
        notify.warning('Ficha escaneada con observaciones', 'Revisa los avisos antes de guardar el evento.');
      } else {
        notify.success('Ficha interpretada con IA', 'Verifica los campos y presiona Guardar Evento.');
      }
    } catch (err: any) {
      const message = err?.message || 'No se pudo leer la ficha con IA.';
      setScanResultBanner({ ok: false, warnings: [message] });
      notify.error('Error al escanear ficha', message);
    } finally {
      setIsScanningFicha(false);
    }
  };

  useEffect(() => {
    if (isOpen && event) {
      const currentLocales = localesRef.current;
      const matchedById = event.localId ? currentLocales.find(l => l.id === event.localId) : undefined;
      const matchedByName = !matchedById && event.localName
        ? currentLocales.find(l => l.name.trim().toLowerCase() === event.localName!.trim().toLowerCase())
        : undefined;
      setScanResultBanner(null);
      setIsSaving(false);
      setTitle(event.title || '');
      setLocalId(matchedById?.id || matchedByName?.id || (currentLocales[0]?.id || ''));
      setCustomLocalName(event.localName || '');
      setStartDate(event.startDate ? event.startDate.substring(0, 16) : getFormattedNow());
      setAllDay(event.allDay || false);
      const pendingTime = event.isTimePending !== undefined
        ? event.isTimePending
        : (event.dish?.isTimePending !== undefined
            ? event.dish.isTimePending
            : (!event.id ? true : false));
      setIsTimePending(pendingTime);
      const pendingDate = event.isDatePending !== undefined
        ? event.isDatePending
        : (event.dish?.isDatePending !== undefined
            ? event.dish.isDatePending
            : false);
      setIsDatePending(pendingDate);
      setStatus(event.status === 'postponed' || event.status === 'cancelled' ? event.status : (event.status || 'confirmed'));
      setDescription(event.description || '');
      setDish(event.dish || {
        proteina: '',
        ensalada: '',
        salsa: '',
        guarnicion: '',
        carbohidrato: '',
        servilleta: '',
        servilletas: [],
        cantidadPlatos: 0,
      });
      setContratadosFormula(
        event.dish?.platosContratadosFormula ||
        (event.dish?.platosContratados ? String(event.dish.platosContratados) : (event.dish?.cantidadPlatos ? String(event.dish.cantidadPlatos) : ''))
      );
      setConfirmadosFormula(
        event.dish?.platosConfirmadosFormula ||
        (event.dish?.platosConfirmados ? String(event.dish.platosConfirmados) : '')
      );
      setServidosFormula(
        event.dish?.platosServidosFormula ||
        (event.dish?.platosServidos ? String(event.dish.platosServidos) : '')
      );
      
      const initialPhoto = event.dish?.evidencePhoto || event.evidencePhoto;
      setEvidencePhoto(initialPhoto);

      // Si el evento tiene foto marcada en BD pero aún no se cargó el base64 pesado en memoria
      if (!initialPhoto && event.id && (event.hasEvidencePhoto || event.dish?.evidencePhoto || event.evidencePhoto)) {
        getEventEvidenceFromIDB(event.id).then((idbPhoto) => {
          if (idbPhoto) {
            setEvidencePhoto(idbPhoto);
            return;
          }
          setIsLoadingEvidence(true);
          fetchSupabaseEventEvidence(event.id!)
            .then((photo) => {
              if (photo) {
                setEvidencePhoto(photo);
                saveSingleEventPhotoToIDB(event.id!, photo);
              }
            })
            .catch(() => {})
            .finally(() => setIsLoadingEvidence(false));
        });
      }
    }
  }, [isOpen, event]);

  useEffect(() => {
    if (!isOpen) {
      hasAutoScannedRef.current = false;
      cropperPurposeRef.current = 'evidence';
      setScanResultBanner(null);
      setIsScanningFicha(false);
      return;
    }

    const initialPhoto = event?.dish?.evidencePhoto || event?.evidencePhoto;
    if (autoScanOnOpen && initialPhoto && !hasAutoScannedRef.current) {
      hasAutoScannedRef.current = true;
      runAiScanOnImage(initialPhoto);
    }
  }, [isOpen, autoScanOnOpen, event]);

  if (!isOpen || !event) return null;
  
  // Default values for deleted sections
  const attendees = event.attendees || [];
  const reminders = event.reminders || [];

  const selectedLocal = locales.find(l => l.id === localId);
  const selectedColor = getEventColor(selectedLocal ? selectedLocal.colorId : (event.colorId || 'peacock'));

  // Lista de horarios únicamente desde las 09:00 a. m. hasta las 23:30
  const TIME_OPTIONS = Array.from({ length: 30 }, (_, i) => {
    const tm = 9 * 60 + i * 30;
    const h = String(Math.floor(tm / 60)).padStart(2, '0');
    const m = tm % 60 === 0 ? '00' : '30';
    return `${h}:${m}`;
  });

  const eventDate = startDate ? startDate.substring(0, 10) : '';
  const eventTime = startDate && startDate.length >= 16 ? startDate.substring(11, 16) : '09:00';

  const handleDateChange = (newDate: string) => {
    if (newDate) {
      setStartDate(`${newDate}T${eventTime}`);
    }
  };

  const handleTimeChange = (newTime: string) => {
    const curDate = eventDate || getFormattedNow().substring(0, 10);
    setStartDate(`${curDate}T${newTime}`);
  };

  const selectedServilletas = getSelectedServilletas(dish);

  const handleToggleServilleta = (opt: string) => {
    const optName = opt.split('|')[0].trim();
    const isAlreadySelected = selectedServilletas.some(s => s.name === optName);

    if (isAlreadySelected) {
      const remaining = selectedServilletas
        .filter(s => s.name !== optName)
        .map(s => s.raw);
      const formatted = formatServilletasForSave(remaining);
      setDish({ ...dish, ...formatted });
    } else {
      if (selectedServilletas.length >= 2) {
        notify.warning('Máximo 2 servilletas', 'Puedes elegir hasta 2 servilletas diferentes. Deselecciona una primero si deseas cambiarla.');
        return;
      }
      const updated = [...selectedServilletas.map(s => s.raw), opt];
      const formatted = formatServilletasForSave(updated);
      setDish({ ...dish, ...formatted });
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isSaving || isScanningFicha) return;
    const finalLocalName = selectedLocal ? selectedLocal.name : (customLocalName || 'Local General');

    const parsedContratados = parsePlateFormula(contratadosFormula);
    const finalContratados = parsedContratados.isValid ? parsedContratados.total : 0;

    const parsedConfirmados = parsePlateFormula(confirmadosFormula);
    const finalConfirmados = parsedConfirmados.isValid && parsedConfirmados.total > 0 ? parsedConfirmados.total : undefined;

    const parsedServidos = parsePlateFormula(servidosFormula);
    const finalServidos = parsedServidos.isValid && parsedServidos.total > 0 ? parsedServidos.total : undefined;

    // Cascada definida:
    // 1. Platos Servidos (conteo final de sala)
    // 2. Si no hay servidos: toma confirmados (no aumentaron en sala)
    // 3. Si no hay confirmados: toma contratados (se mantuvo el contrato)
    const effectivePlates = (finalServidos !== undefined && finalServidos > 0)
      ? finalServidos
      : ((finalConfirmados !== undefined && finalConfirmados > 0)
        ? finalConfirmados
        : (finalContratados > 0 ? finalContratados : 0));

    const isPhotoDeleted = evidencePhoto === null;
    const finalEvidencePhoto = isPhotoDeleted 
      ? null 
      : (evidencePhoto !== undefined ? evidencePhoto : (event.evidencePhoto || event.dish?.evidencePhoto));
    const hasPhoto = isPhotoDeleted 
      ? false 
      : Boolean(finalEvidencePhoto || event.hasEvidencePhoto);

    const updatedDish: DishSelection = {
      ...dish,
      cantidadPlatos: effectivePlates,
      platosContratadosFormula: contratadosFormula.trim() || undefined,
      platosContratados: finalContratados > 0 ? finalContratados : undefined,
      platosConfirmadosFormula: confirmadosFormula.trim() || undefined,
      platosConfirmados: finalConfirmados,
      platosServidosFormula: servidosFormula.trim() || undefined,
      platosServidos: finalServidos,
      evidencePhoto: finalEvidencePhoto,
      isTimePending,
      isDatePending,
    };

    const finalStartDate = isTimePending ? `${eventDate}T00:00:00` : startDate;

    const updatedEvent: CalendarEvent = {
      id: event.id || crypto.randomUUID(),
      title: title.trim() || `Evento en ${finalLocalName}`,
      description,
      startDate: finalStartDate,
      endDate: event.endDate || finalStartDate,
      allDay,
      colorId: selectedLocal ? selectedLocal.colorId : 'peacock',
      localId: selectedLocal ? selectedLocal.id : '',
      localName: finalLocalName,
      status: status || 'confirmed',
      attendees,
      reminders,
      createdBy: event.createdBy || 'Usuario',
      updatedAt: new Date().toISOString(),
      notes: event.notes || '',
      dish: updatedDish,
      evidencePhoto: finalEvidencePhoto,
      hasEvidencePhoto: hasPhoto,
      isTimePending,
      isDatePending,
    };

    setIsSaving(true);
    try {
      const saved = await onSave(updatedEvent);
      if (saved !== false) {
        onClose();
      }
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <>
      <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/50 backdrop-blur-xs animate-in fade-in duration-200" onClick={onClose}>
      <div 
        id="event-form-modal"
        className="w-full max-w-4xl bg-white dark:bg-gray-900 rounded-2xl sm:rounded-3xl shadow-2xl border border-gray-200 dark:border-gray-800 overflow-hidden flex flex-col max-h-[92vh]"
       onClick={(e) => e.stopPropagation()}>
        {/* Header: Nuevo Evento en [ Aryes v ] */}
        <div className="flex items-center justify-between gap-2 px-3 sm:px-6 py-2.5 sm:py-3.5 border-b border-gray-200 dark:border-gray-800 bg-gray-50/50 dark:bg-gray-800/40">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span 
              className="w-3 h-3 rounded-full shadow-xs shrink-0 transition-colors"
              style={{ backgroundColor: selectedColor.bg }}
            />
            <h3 className="font-semibold text-gray-900 dark:text-white text-xs sm:text-base whitespace-nowrap shrink-0">
              {event.id ? 'Editar Evento en' : 'Nuevo Evento en'}
            </h3>
            <select
              id="event-local-select"
              value={selectedLocal ? localId : ''}
              onChange={(e) => {
                setLocalId(e.target.value);
                if (e.target.value) setCustomLocalName('');
              }}
              className="px-2 py-1 text-xs sm:text-sm font-bold rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500 cursor-pointer shadow-2xs hover:border-blue-400 transition truncate max-w-[120px] sm:max-w-xs min-w-0"
            >
              {!selectedLocal && (
                <option value="">
                  {customLocalName ? `Sin coincidencia: ${customLocalName}` : 'Seleccionar local...'}
                </option>
              )}
              {locales.map((loc) => (
                <option key={loc.id} value={loc.id}>
                  {loc.name}
                </option>
              ))}
            </select>
          </div>
          <button
            type="button"
            id="modal-close-btn"
            onClick={onClose}
            className="p-1 sm:p-1.5 text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 transition cursor-pointer shrink-0 ml-1"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex flex-col flex-1 min-h-0 overflow-hidden">
          <div className="p-5 sm:p-6 overflow-y-auto space-y-4 text-sm flex-1">

            {/* Banner compacto Escáner IA de Ficha */}
            <div className="p-3 rounded-2xl border border-indigo-200/80 dark:border-indigo-800/60 bg-indigo-50/70 dark:bg-indigo-950/25 flex flex-col gap-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <div className="w-7 h-7 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 shadow-2xs">
                    {isScanningFicha ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Sparkles className="w-4 h-4" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-indigo-950 dark:text-indigo-100 leading-tight">
                      {isScanningFicha ? 'Analizando ficha escrita a mano con IA...' : 'Escanear Ficha con IA'}
                    </div>
                    <div className="text-[11px] text-indigo-700/80 dark:text-indigo-300/80 leading-tight">
                      {isScanningFicha
                        ? 'Interpretando local, menú, platos y adjuntando la foto como evidencia.'
                        : 'Autocompleta el formulario desde una foto y la guarda como evidencia.'}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={isScanningFicha}
                    onClick={() => {
                      cropperPurposeRef.current = 'scan';
                      cameraInputRef.current?.click();
                    }}
                    className="px-2.5 py-1.5 text-[11px] font-semibold text-white bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 rounded-lg flex items-center gap-1.5 transition cursor-pointer shadow-2xs"
                  >
                    <Camera className="w-3.5 h-3.5" />
                    Tomar Foto
                  </button>
                  <button
                    type="button"
                    disabled={isScanningFicha}
                    onClick={() => {
                      cropperPurposeRef.current = 'scan';
                      fileInputRef.current?.click();
                    }}
                    className="px-2.5 py-1.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-200 bg-white dark:bg-gray-800 hover:bg-indigo-100/70 dark:hover:bg-gray-700 border border-indigo-200 dark:border-indigo-700 disabled:opacity-50 rounded-lg flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Subir Foto
                  </button>
                </div>
              </div>

              {scanResultBanner && (
                <div
                  className={`flex items-start justify-between gap-2 px-3 py-2 rounded-xl text-xs border ${
                    !scanResultBanner.ok
                      ? 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-700 dark:text-red-300'
                      : scanResultBanner.warnings.length > 0
                        ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200'
                        : 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-800 dark:text-emerald-200'
                  }`}
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="font-bold">
                      {!scanResultBanner.ok
                        ? 'Error al escanear ficha'
                        : scanResultBanner.warnings.length > 0
                          ? 'Ficha autocompletada (revisar observaciones):'
                          : 'Ficha autocompletada correctamente y adjuntada en Evidencia.'}
                    </div>
                    {scanResultBanner.warnings.length > 0 && (
                      <ul className="list-disc pl-4 space-y-0.5 text-[11px]">
                        {scanResultBanner.warnings.map((w, idx) => (
                          <li key={idx}>{w}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => setScanResultBanner(null)}
                    className="p-0.5 rounded hover:bg-black/5 dark:hover:bg-white/10 shrink-0 cursor-pointer"
                    title="Ocultar aviso"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          
            {/* Selector de Estado del Evento: Visible al editar un evento existente */}
            {Boolean(event?.id) && (
              <div className="p-3.5 sm:p-4 rounded-2xl border transition-all bg-gray-50/90 dark:bg-gray-800/40 border-gray-200 dark:border-gray-700/80">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-gray-800 dark:text-gray-200 uppercase tracking-wider flex items-center gap-1.5">
                      <AlertCircle className="w-4 h-4 text-amber-500" />
                      Estado del Evento
                    </span>
                    <span className="text-[11px] text-gray-500 dark:text-gray-400">
                      (Solo en edición)
                    </span>
                  </div>
                  {status === 'postponed' && (
                    <span className="text-[11px] font-black tracking-wide text-amber-800 dark:text-amber-200 bg-amber-100 dark:bg-amber-950/80 px-2.5 py-0.5 rounded-full border border-amber-300 dark:border-amber-700 flex items-center gap-1">
                      <X className="w-3.5 h-3.5 stroke-[3] text-amber-600" /> Con 'X' en el card (sin borrar la tarjeta)
                    </span>
                  )}
                  {status === 'cancelled' && (
                    <span className="text-[11px] font-black tracking-wide text-rose-800 dark:text-rose-200 bg-rose-100 dark:bg-rose-950/80 px-2.5 py-0.5 rounded-full border border-rose-300 dark:border-rose-700 flex items-center gap-1">
                      <Ban className="w-3.5 h-3.5 text-rose-600" /> Evento cancelado
                    </span>
                  )}
                  {status === 'confirmed' && (
                    <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800 flex items-center gap-1">
                      <Check className="w-3.5 h-3.5 text-emerald-600" /> Confirmado y activo
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {/* 1. Confirmado */}
                  <button
                    type="button"
                    onClick={() => setStatus('confirmed')}
                    className={`px-3 py-2.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 border cursor-pointer ${
                      status === 'confirmed'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm ring-2 ring-emerald-400/40'
                        : 'bg-white dark:bg-gray-800 text-gray-700 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:border-emerald-400 hover:bg-emerald-50/40'
                    }`}
                  >
                    <Check className="w-4 h-4 stroke-[2.5]" />
                    <span>Confirmado (Activo)</span>
                  </button>

                  {/* 2. Postergado */}
                  <button
                    type="button"
                    onClick={() => setStatus('postponed')}
                    className={`px-3 py-2.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 border cursor-pointer ${
                      status === 'postponed'
                        ? 'bg-amber-600 text-white border-amber-600 shadow-sm ring-2 ring-amber-400/50'
                        : 'bg-white dark:bg-gray-800 text-amber-700 dark:text-amber-400 border-gray-200 dark:border-gray-700 hover:border-amber-400 hover:bg-amber-50/40'
                    }`}
                  >
                    <X className="w-4 h-4 stroke-[3]" />
                    <span>Evento Postergado</span>
                  </button>

                  {/* 3. Cancelado */}
                  <button
                    type="button"
                    onClick={() => setStatus('cancelled')}
                    className={`px-3 py-2.5 rounded-xl text-xs font-bold transition flex items-center justify-center gap-2 border cursor-pointer ${
                      status === 'cancelled'
                        ? 'bg-rose-600 text-white border-rose-600 shadow-sm ring-2 ring-rose-400/50'
                        : 'bg-white dark:bg-gray-800 text-rose-700 dark:text-rose-400 border-gray-200 dark:border-gray-700 hover:border-rose-400 hover:bg-rose-50/40'
                    }`}
                  >
                    <Ban className="w-4 h-4 stroke-[2.5]" />
                    <span>Evento Cancelado</span>
                  </button>
                </div>
              </div>
            )}
          
          {/* Row with 3 fields: [ Titulo ] [ DIA ] [ HORA ] */}
          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
            
            {/* Título del Evento */}
            <div className="sm:col-span-6">
              <label className="block text-xs font-semibold text-gray-600 dark:text-gray-400 mb-1 flex items-center gap-1.5">
                <AlignLeft className="w-3.5 h-3.5 text-blue-500" />
                Título
              </label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Opcional. Ej: Boda de Pérez"
                className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500 transition-shadow"
              />
            </div>

            {/* Día (Date Picker) */}
            <div className="sm:col-span-3">
              <label className="block text-xs font-semibold text-gray-600 dark:text-gray-400 mb-1 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <CalendarIcon className="w-3.5 h-3.5 text-blue-500" />
                  Día
                </span>
                {isDatePending && (
                  <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded-full border border-amber-200/60 dark:border-amber-800/40">
                    Por confirmar
                  </span>
                )}
              </label>
              <div className="space-y-1.5">
                <input
                  type="date"
                  id="event-start-date"
                  value={eventDate}
                  onChange={(e) => handleDateChange(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500 transition-shadow cursor-pointer"
                  required
                />
                <label className="flex items-center gap-1.5 cursor-pointer text-[11px] text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 select-none">
                  <input
                    type="checkbox"
                    checked={isDatePending}
                    onChange={(e) => setIsDatePending(e.target.checked)}
                    className="w-3.5 h-3.5 rounded text-blue-600 focus:ring-blue-500 cursor-pointer"
                  />
                  <span>Día por confirmar / tentativo</span>
                </label>
              </div>
            </div>

            {/* Hora (Time Picker) */}
            <div className="sm:col-span-3">
              <label className="block text-xs font-semibold text-gray-600 dark:text-gray-400 mb-1 flex items-center justify-between">
                <span className="flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-blue-500" />
                  Hora
                </span>
                {isTimePending && (
                  <span className="text-[10px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/40 px-2 py-0.5 rounded-full border border-amber-200/60 dark:border-amber-800/40">
                    ❓:❓
                  </span>
                )}
              </label>
              <select
                id="event-start-time"
                value={isTimePending ? 'por_confirmar' : eventTime}
                onChange={(e) => {
                  if (e.target.value === 'por_confirmar') {
                    setIsTimePending(true);
                  } else {
                    setIsTimePending(false);
                    handleTimeChange(e.target.value);
                  }
                }}
                className={`w-full px-3 py-2 text-sm rounded-xl border transition-all cursor-pointer ${
                  isTimePending
                    ? 'border-amber-400 dark:border-amber-600 bg-amber-50/50 dark:bg-amber-950/20 text-amber-800 dark:text-amber-200 font-bold focus:ring-2 focus:ring-amber-400'
                    : 'border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-blue-500'
                }`}
                required
              >
                <option value="por_confirmar">🕒 ❓:❓ (Por confirmar)</option>
                <optgroup label="── Horarios disponibles ──">
                  {!TIME_OPTIONS.includes(eventTime) && eventTime && (
                    <option value={eventTime}>{eventTime}</option>
                  )}
                  {TIME_OPTIONS.map((time) => (
                    <option key={time} value={time}>
                      {time}
                    </option>
                  ))}
                </optgroup>
              </select>
            </div>

          </div>

          {/* Split Layout: Menu Builder (Left) & Details (Right) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5 pt-1">
            
            {/* Left: MENÚ */}
            <div className="md:col-span-2 bg-gray-50/50 dark:bg-gray-800/20 p-4 sm:p-5 rounded-2xl border border-gray-200 dark:border-gray-700 flex flex-col gap-3">
              <div>
                <label className="text-xs font-bold uppercase tracking-widest text-gray-800 dark:text-gray-200 flex items-center gap-2 border-b border-gray-200 dark:border-gray-700 pb-2.5 mb-3">
                  <Utensils className="w-4 h-4 text-orange-500" />
                  MENÚ
                </label>
              
              <div className="space-y-2.5">
                {/* Proteinas */}
                <div>
                  <span className="block text-[10px] font-bold text-gray-500 dark:text-gray-400 mb-1 uppercase tracking-wider">Proteínas</span>
                  <div className="flex flex-wrap gap-1.5">
                    {menuOptions.proteinas.map(opt => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setDish({ ...dish, proteina: dish.proteina === opt ? '' : opt })}
                        className={`px-2.5 py-1 text-xs font-medium rounded-full border transition cursor-pointer shadow-xs ${
                          dish.proteina === opt 
                            ? 'bg-orange-100 border-orange-300 text-orange-800 dark:bg-orange-900/40 dark:border-orange-700 dark:text-orange-300' 
                            : 'bg-white border-gray-200 text-gray-700 hover:border-gray-300 hover:bg-gray-50 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Salsas */}
                <div>
                  <span className="block text-[10px] font-bold text-gray-500 dark:text-gray-400 mb-1 uppercase tracking-wider">Salsas</span>
                  <div className="flex flex-wrap gap-1.5">
                    {menuOptions.salsas.map(opt => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setDish({ ...dish, salsa: dish.salsa === opt ? '' : opt })}
                        className={`px-2.5 py-1 text-xs font-medium rounded-full border transition cursor-pointer shadow-xs ${
                          dish.salsa === opt 
                            ? 'bg-yellow-100 border-yellow-300 text-yellow-800 dark:bg-yellow-900/40 dark:border-yellow-700 dark:text-yellow-300' 
                            : 'bg-white border-gray-200 text-gray-700 hover:border-gray-300 hover:bg-gray-50 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Carbohidratos */}
                <div>
                  <span className="block text-[10px] font-bold text-gray-500 dark:text-gray-400 mb-1 uppercase tracking-wider">Carbohidratos</span>
                  <div className="flex flex-wrap gap-1.5">
                    {menuOptions.carbohidratos.map(opt => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setDish({ ...dish, carbohidrato: dish.carbohidrato === opt ? '' : opt })}
                        className={`px-2.5 py-1 text-xs font-medium rounded-full border transition cursor-pointer shadow-xs ${
                          dish.carbohidrato === opt 
                            ? 'bg-blue-100 border-blue-300 text-blue-800 dark:bg-blue-900/40 dark:border-blue-700 dark:text-blue-300' 
                            : 'bg-white border-gray-200 text-gray-700 hover:border-gray-300 hover:bg-gray-50 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Guarniciones */}
                <div>
                  <span className="block text-[10px] font-bold text-gray-500 dark:text-gray-400 mb-1 uppercase tracking-wider">Guarniciones</span>
                  <div className="flex flex-wrap gap-1.5">
                    {menuOptions.guarniciones.map(opt => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setDish({ ...dish, guarnicion: dish.guarnicion === opt ? '' : opt })}
                        className={`px-2.5 py-1 text-xs font-medium rounded-full border transition cursor-pointer shadow-xs ${
                          dish.guarnicion === opt 
                            ? 'bg-purple-100 border-purple-300 text-purple-800 dark:bg-purple-900/40 dark:border-purple-700 dark:text-purple-300' 
                            : 'bg-white border-gray-200 text-gray-700 hover:border-gray-300 hover:bg-gray-50 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Ensaladas */}
                <div>
                  <span className="block text-[10px] font-bold text-gray-500 dark:text-gray-400 mb-1 uppercase tracking-wider">Ensaladas</span>
                  <div className="flex flex-wrap gap-1.5">
                    {menuOptions.ensaladas.map(opt => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setDish({ ...dish, ensalada: dish.ensalada === opt ? '' : opt })}
                        className={`px-2.5 py-1 text-xs font-medium rounded-full border transition cursor-pointer shadow-xs ${
                          dish.ensalada === opt 
                            ? 'bg-green-100 border-green-300 text-green-800 dark:bg-green-900/40 dark:border-green-700 dark:text-green-300' 
                            : 'bg-white border-gray-200 text-gray-700 hover:border-gray-300 hover:bg-gray-50 dark:bg-gray-800 dark:border-gray-700 dark:text-gray-300'
                        }`}
                      >
                        {opt}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {/* Descripción / Requerimientos de sala (dentro del panel MENÚ) */}
            <div className="pt-3 border-t border-gray-200 dark:border-gray-700/60 mt-3">
              <label className="block text-xs font-bold text-gray-700 dark:text-gray-300 mb-1 flex items-center gap-1.5 uppercase tracking-wider">
                <AlignLeft className="w-3.5 h-3.5 text-blue-500" />
                Descripción
              </label>
              <textarea
                id="event-description-input"
                rows={2}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Requerimientos de sala, observaciones operativas..."
                className="w-full px-3 py-2 text-sm rounded-xl border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:outline-hidden focus:ring-2 focus:ring-blue-500 resize-none transition-shadow"
              />
            </div>

            {/* CONTROL DE PLATOS Y RACIONES (3 ESTADOS EN UNA FILA) */}
            <div className="pt-3 border-t border-gray-200 dark:border-gray-700/60 mt-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="block text-xs font-bold text-gray-800 dark:text-gray-200 uppercase tracking-wider flex items-center gap-1.5">
                  <Utensils className="w-3.5 h-3.5 text-blue-500" />
                  Control de Platos
                </span>
                <span className="text-[10px] font-medium text-gray-400 dark:text-gray-500">
                  Acepta fórmulas (ej. 23×8) o números
                </span>
              </div>

              {/* 3 Estados en una sola fila */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {/* 1. Platos Degustación (Fórmula o número) */}
                <div className="bg-white dark:bg-gray-800/90 p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 shadow-2xs flex flex-col justify-between">
                  <div>
                    <label className="text-[11px] font-bold text-gray-800 dark:text-gray-200 flex items-center gap-1.5 mb-1 whitespace-nowrap">
                      <span className="w-2 h-2 rounded-full bg-blue-500 shrink-0"></span>
                      1. Degustación
                    </label>
                    <input
                      type="text"
                      value={contratadosFormula}
                      onChange={(e) => setContratadosFormula(e.target.value)}
                      placeholder="Ej. 23x8 o 150"
                      className="w-full bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg px-2.5 py-1.5 text-xs sm:text-sm font-semibold text-gray-900 dark:text-gray-100 focus:outline-hidden focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                  {contratadosFormula.trim() && (() => {
                    const parsed = parsePlateFormula(contratadosFormula);
                    return (
                      <div className="mt-1.5 text-[10px] leading-tight">
                        {parsed.isValid ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-semibold flex items-center gap-1">
                            ✓ Total: <strong>{parsed.total}</strong> {parsed.explanation.includes('=') && `(${parsed.explanation})`}
                          </span>
                        ) : (
                          <span className="text-amber-500 dark:text-amber-400 font-medium">
                            {parsed.explanation}
                          </span>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* 2. Platos Pedidos (Día del evento - Cocina) */}
                <div className="bg-white dark:bg-gray-800/90 p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 shadow-2xs flex flex-col justify-between">
                  <div>
                    <label className="text-[11px] font-bold text-gray-800 dark:text-gray-200 flex items-center gap-1.5 mb-1 whitespace-nowrap">
                      <span className="w-2 h-2 rounded-full bg-orange-500 shrink-0"></span>
                      2. Pedidos
                    </label>
                    <input
                      type="text"
                      value={confirmadosFormula}
                      onChange={(e) => setConfirmadosFormula(e.target.value)}
                      placeholder="Ej. 198 o 24*8"
                      className="w-full bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg px-2.5 py-1.5 text-xs sm:text-sm font-semibold text-gray-900 dark:text-gray-100 focus:outline-hidden focus:ring-2 focus:ring-orange-500"
                    />
                  </div>
                  {confirmadosFormula.trim() && (() => {
                    const parsed = parsePlateFormula(confirmadosFormula);
                    if (!parsed.isValid) {
                      return (
                        <div className="mt-1.5 text-[10px] text-amber-500 dark:text-amber-400 font-medium leading-tight">
                          {parsed.explanation}
                        </div>
                      );
                    }
                    const parsedContr = parsePlateFormula(contratadosFormula);
                    const diff = parsedContr.isValid ? parsed.total - parsedContr.total : 0;
                    return (
                      <div className="mt-1.5 text-[10px] flex flex-col gap-0.5 leading-tight">
                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                          ✓ Pedidos: <strong>{parsed.total}</strong>
                        </span>
                        {parsedContr.isValid && (
                          diff > 0 ? (
                            <span className="text-orange-600 dark:text-orange-400 font-medium">
                              ▲ +{diff} adicionales
                            </span>
                          ) : diff < 0 ? (
                            <span className="text-gray-500 dark:text-gray-400">
                              ▼ {diff} menos
                            </span>
                          ) : (
                            <span className="text-gray-500">Igual a degustación</span>
                          )
                        )}
                      </div>
                    );
                  })()}
                </div>

                {/* 3. Platos Servidos (Final en sala - Cobro) */}
                <div className="bg-white dark:bg-gray-800/90 p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 shadow-2xs flex flex-col justify-between">
                  <div>
                    <label className="text-[11px] font-bold text-gray-800 dark:text-gray-200 flex items-center gap-1.5 mb-1 whitespace-nowrap">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0"></span>
                      3. Servidos
                    </label>
                    <input
                      type="text"
                      value={servidosFormula}
                      onChange={(e) => setServidosFormula(e.target.value)}
                      placeholder="Ej. 230 o 25*8"
                      className="w-full bg-gray-50 dark:bg-gray-900 border border-gray-300 dark:border-gray-700 rounded-lg px-2.5 py-1.5 text-xs sm:text-sm font-semibold text-gray-900 dark:text-gray-100 focus:outline-hidden focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  {servidosFormula.trim() && (() => {
                    const parsed = parsePlateFormula(servidosFormula);
                    return (
                      <div className="mt-1.5 text-[10px] leading-tight">
                        {parsed.isValid ? (
                          <span className="text-emerald-600 dark:text-emerald-400 font-medium">
                            ✓ Servidos: <strong>{parsed.total}</strong>
                          </span>
                        ) : (
                          <span className="text-amber-500 dark:text-amber-400 font-medium">
                            {parsed.explanation}
                          </span>
                        )}
                      </div>
                    );
                  })()}
                </div>
              </div>
            </div>
          </div>

            {/* Right: DETAILS */}
            <div className="md:col-span-1 bg-gray-50/50 dark:bg-gray-800/20 p-5 rounded-2xl border border-gray-200 dark:border-gray-700 space-y-6">
              <label className="text-xs font-bold uppercase tracking-widest text-gray-800 dark:text-gray-200 flex items-center gap-2 border-b border-gray-200 dark:border-gray-700 pb-3">
                <AlignLeft className="w-4 h-4 text-gray-400" />
                DETALLES
              </label>

              {/* Servilletas with explicit color coding (Soporta hasta 2 diferentes) */}
              <div>
                <div className="flex items-center justify-between mb-2 gap-2 flex-wrap">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[10px] font-bold text-gray-500 dark:text-gray-400 uppercase tracking-wider">
                      Servilletas
                    </span>
                    <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                      selectedServilletas.length === 2
                        ? 'bg-blue-100 dark:bg-blue-950 text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800'
                        : selectedServilletas.length === 1
                          ? 'bg-gray-100 dark:bg-gray-800 text-gray-700 dark:text-gray-300'
                          : 'text-gray-400 dark:text-gray-500'
                    }`}>
                      {selectedServilletas.length}/2
                    </span>
                  </div>

                  {/* Badges de servilletas seleccionadas o Por confirmar si no hay ninguna */}
                  {selectedServilletas.length > 0 ? (
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {selectedServilletas.map((sel) => (
                        <span
                          key={sel.name}
                          className="text-[11px] font-bold text-blue-700 dark:text-blue-300 bg-blue-50 dark:bg-blue-950/70 pl-2 pr-1 py-0.5 rounded-full border border-blue-200 dark:border-blue-800 flex items-center gap-1 animate-in fade-in duration-150"
                        >
                          {sel.color && (
                            <span
                              className="w-2.5 h-2.5 rounded-full border border-black/10 dark:border-white/20 shrink-0"
                              style={{ backgroundColor: sel.color }}
                            />
                          )}
                          <span>{sel.name}</span>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleToggleServilleta(sel.raw);
                            }}
                            className="hover:bg-blue-200 dark:hover:bg-blue-800 rounded-full p-0.5 text-blue-600 dark:text-blue-300 transition-colors cursor-pointer"
                            title={`Quitar ${sel.name}`}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/60 px-2.5 py-0.5 rounded-full border border-amber-200 dark:border-amber-800 animate-in fade-in duration-150">
                      🎨❓
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap gap-2">
                  {menuOptions.servilletas?.map(opt => {
                    const [name, colorHex] = opt.split('|');
                    const isSelected = selectedServilletas.some(s => s.name === name);
                    const selectedIndex = selectedServilletas.findIndex(s => s.name === name);
                    const isWhite = colorHex?.toLowerCase() === '#ffffff' || colorHex?.toLowerCase() === '#fff' || name.toLowerCase() === 'blanco';

                    return (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => handleToggleServilleta(opt)}
                        className={`flex items-stretch overflow-hidden rounded-full border transition-all duration-150 cursor-pointer ${
                          isSelected
                            ? 'border-blue-600 dark:border-blue-400 bg-blue-50 dark:bg-blue-950/70 ring-2 ring-blue-500 ring-offset-2 dark:ring-offset-gray-900 shadow-md text-blue-900 dark:text-blue-100 font-bold scale-105 z-10'
                            : selectedServilletas.length >= 2
                              ? 'border-gray-200 dark:border-gray-700 bg-white dark:bg-[#1a1a1a] text-gray-400 dark:text-gray-500 hover:border-gray-300 opacity-60 hover:opacity-90'
                              : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-[#1a1a1a] text-gray-700 dark:text-gray-300 hover:border-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 opacity-80 hover:opacity-100'
                        }`}
                        title={isSelected ? `Deseleccionar ${name}` : selectedServilletas.length >= 2 ? 'Máximo 2 servilletas seleccionadas' : `Seleccionar ${name}`}
                      >
                        {colorHex && (
                          <div
                            className="w-6 shrink-0 flex items-center justify-center border-r border-black/10 dark:border-white/10"
                            style={{ backgroundColor: colorHex }}
                          >
                            {isSelected && (
                              <Check
                                className={`w-3.5 h-3.5 stroke-[3] drop-shadow ${isWhite ? 'text-gray-900' : 'text-white'}`}
                              />
                            )}
                          </div>
                        )}
                        <span className="px-3 py-1.5 text-xs font-semibold flex items-center gap-1.5">
                          {name}
                          {isSelected && selectedServilletas.length > 1 && (
                            <span className="text-[10px] font-bold text-blue-600 dark:text-blue-400 bg-blue-100 dark:bg-blue-900/60 w-4 h-4 rounded-full flex items-center justify-center">
                              {selectedIndex + 1}
                            </span>
                          )}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* EVIDENCIA / FOTO DE CUADERNO */}
              <div className="space-y-3 pt-2 border-t border-gray-200 dark:border-gray-700/60">
                <div className="flex items-center justify-between">
                  <span className="block text-[11px] font-bold text-gray-700 dark:text-gray-300 uppercase tracking-wider flex items-center gap-1.5">
                    <FileText className="w-3.5 h-3.5 text-blue-500" />
                    Evidencia / Cuaderno Físico
                  </span>
                  {evidencePhoto && (
                    <span className="text-[10px] font-semibold text-emerald-600 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800">
                      Adjuntada
                    </span>
                  )}
                </div>

                {/* Hidden file inputs */}
                <input
                  ref={cameraInputRef}
                  type="file"
                  accept="image/*"
                  capture="environment"
                  className="hidden"
                  onChange={handleFileChange}
                />
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={handleFileChange}
                />

                {isLoadingEvidence ? (
                  <div className="p-4 rounded-xl border border-dashed border-blue-200 dark:border-blue-800 bg-blue-50/50 dark:bg-blue-950/20 flex items-center justify-center gap-2 text-xs text-blue-600 dark:text-blue-400">
                    <div className="w-4 h-4 border-2 border-blue-600 border-t-transparent rounded-full animate-spin" />
                    <span>Cargando foto de evidencia del cuaderno...</span>
                  </div>
                ) : evidencePhoto ? (
                  <div className="bg-white dark:bg-gray-800/90 p-2.5 rounded-xl border border-gray-200 dark:border-gray-700 shadow-2xs space-y-2">
                    <div 
                      onClick={() => setLightboxOpen(true)}
                      className="relative group rounded-lg overflow-hidden border border-gray-200 dark:border-gray-700 bg-gray-100 dark:bg-gray-900 cursor-pointer aspect-16/10 flex items-center justify-center"
                    >
                      <img 
                        src={evidencePhoto} 
                        alt="Evidencia del cuaderno" 
                        className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                      />
                      <div className="absolute inset-0 bg-black/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2 text-white">
                        <Eye className="w-5 h-5 drop-shadow" />
                        <span className="text-xs font-semibold drop-shadow">Ver en grande</span>
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-1.5 pt-1 flex-wrap">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <button
                          type="button"
                          onClick={() => {
                            cropperPurposeRef.current = 'evidence';
                            setRawImageForCropper(evidencePhoto);
                            setCropperOpen(true);
                          }}
                          className="px-2.5 py-1.5 text-[11px] font-medium text-gray-700 dark:text-gray-200 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-lg flex items-center gap-1 transition cursor-pointer"
                        >
                          <Crop className="w-3.5 h-3.5 text-blue-500" />
                          Recortar
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            cropperPurposeRef.current = 'evidence';
                            cameraInputRef.current?.click();
                          }}
                          className="px-2.5 py-1.5 text-[11px] font-medium text-gray-700 dark:text-gray-200 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-lg flex items-center gap-1 transition cursor-pointer"
                        >
                          <Camera className="w-3.5 h-3.5 text-emerald-500" />
                          Reemplazar
                        </button>
                        <button
                          type="button"
                          disabled={isScanningFicha}
                          onClick={() => runAiScanOnImage(evidencePhoto)}
                          className="px-2.5 py-1.5 text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-900/50 border border-indigo-200 dark:border-indigo-800 disabled:opacity-50 rounded-lg flex items-center gap-1 transition cursor-pointer"
                          title="Interpretar esta foto con IA para rellenar el formulario"
                        >
                          {isScanningFicha ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Sparkles className="w-3.5 h-3.5 text-indigo-500" />
                          )}
                          Leer con IA
                        </button>
                      </div>

                      <button
                        type="button"
                        onClick={() => setEvidencePhoto(null)}
                        className="p-1.5 text-red-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition cursor-pointer"
                        title="Quitar foto"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        cropperPurposeRef.current = 'evidence';
                        cameraInputRef.current?.click();
                      }}
                      className="flex flex-col items-center justify-center gap-1.5 p-3 rounded-xl border border-dashed border-blue-300 dark:border-blue-700/60 bg-blue-50/50 dark:bg-blue-950/20 hover:bg-blue-100/50 dark:hover:bg-blue-900/30 text-blue-700 dark:text-blue-300 transition cursor-pointer group"
                    >
                      <div className="w-8 h-8 rounded-full bg-blue-100 dark:bg-blue-900/50 flex items-center justify-center group-hover:scale-110 transition-transform">
                        <Camera className="w-4 h-4 text-blue-600 dark:text-blue-400" />
                      </div>
                      <span className="text-xs font-semibold">Tomar Foto</span>
                      <span className="text-[10px] text-gray-500 dark:text-gray-400">Cámara móvil / web</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        cropperPurposeRef.current = 'evidence';
                        fileInputRef.current?.click();
                      }}
                      className="flex flex-col items-center justify-center gap-1.5 p-3 rounded-xl border border-dashed border-gray-300 dark:border-gray-700 bg-gray-50/50 dark:bg-gray-900/30 hover:bg-gray-100 dark:hover:bg-gray-800/50 text-gray-700 dark:text-gray-300 transition cursor-pointer group"
                    >
                      <div className="w-8 h-8 rounded-full bg-gray-200 dark:bg-gray-800 flex items-center justify-center group-hover:scale-110 transition-transform">
                        <Upload className="w-4 h-4 text-gray-600 dark:text-gray-400" />
                      </div>
                      <span className="text-xs font-semibold">Subir Archivo</span>
                      <span className="text-[10px] text-gray-500 dark:text-gray-400">Desde galería / PC</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
            </div>
          </div>

          {/* Modal Actions (Sticky/Pinned Footer) */}
          <div className="flex items-center justify-between px-6 py-3.5 border-t border-gray-200 dark:border-gray-800 bg-gray-50/90 dark:bg-gray-800/80 backdrop-blur-xs shrink-0">
            {event.id && onDelete ? (
              <button
                type="button"
                id="modal-delete-btn"
                onClick={() => {
                  if (confirm('¿Seguro que deseas eliminar este evento?')) {
                    onDelete(event.id!);
                    onClose();
                  }
                }}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-lg transition cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                Eliminar
              </button>
            ) : <div />}

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-medium rounded-lg border border-gray-300 dark:border-gray-700 bg-white dark:bg-gray-800 hover:bg-gray-100 dark:hover:bg-gray-700 transition cursor-pointer"
              >
                Cerrar
              </button>
              <button
                type="submit"
                id="save-event-submit-btn"
                disabled={isScanningFicha || isSaving}
                className="flex items-center gap-1.5 px-5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-lg shadow-sm transition cursor-pointer"
              >
                {isScanningFicha || isSaving ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                {isScanningFicha ? 'Escaneando...' : isSaving ? 'Guardando...' : 'Guardar Evento'}
              </button>
            </div>
          </div>

        </form>
      </div>
    </div>

      {/* Modal de Recorte y Rotación */}
      <ImageCropperModal
        isOpen={cropperOpen}
        imageSrc={rawImageForCropper}
        onConfirm={(croppedBase64) => {
          setEvidencePhoto(croppedBase64);
          setCropperOpen(false);
          if (cropperPurposeRef.current === 'scan') {
            cropperPurposeRef.current = 'evidence';
            runAiScanOnImage(croppedBase64);
          }
        }}
        onClose={() => {
          cropperPurposeRef.current = 'evidence';
          setCropperOpen(false);
        }}
      />

      {/* Modal Lightbox a pantalla completa para inspeccionar firmas/apuntes */}
      <EvidenceLightboxModal
        isOpen={lightboxOpen}
        imageSrc={evidencePhoto || ''}
        localName={selectedLocal ? selectedLocal.name : (customLocalName || 'Local General')}
        eventDate={startDate}
        eventTitle={title || 'Evidencia de Evento'}
        onClose={() => setLightboxOpen(false)}
      />
    </>
  );
};
