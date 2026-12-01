import { CalendarEvent, Local, MenuOptions } from '../types';
import { getSupabase } from '../lib/supabase';
import { formatISO } from './dateUtils';

export function buildScannedEventDraft(
  baseDate: Date,
  locales: Local[],
  evidencePhoto: string
): Partial<CalendarEvent> {
  return {
    startDate: formatISO(baseDate, 9, 0),
    endDate: formatISO(baseDate, 11, 0),
    localId: locales[0]?.id || '',
    localName: locales[0]?.name || '',
    colorId: locales[0]?.colorId || 'peacock',
    isTimePending: true,
    evidencePhoto,
    hasEvidencePhoto: true,
    dish: {
      proteina: '',
      ensalada: '',
      salsa: '',
      guarnicion: '',
      carbohidrato: '',
      servilleta: '',
      servilletas: [],
      cantidadPlatos: 0,
      evidencePhoto,
    },
  };
}

export interface ScannedFichaData {
  localId?: string;
  localName?: string;
  title?: string;
  date?: string | null;
  time?: string | null;
  isTimePending: boolean;
  isDatePending: boolean;
  proteina?: string;
  salsa?: string;
  carbohidrato?: string;
  guarnicion?: string;
  ensalada?: string;
  servilletas: string[];
  platosContratadosFormula?: string;
  platosConfirmadosFormula?: string;
  platosServidosFormula?: string;
  description?: string;
  warnings: string[];
}

export async function scanFichaWithAI(params: {
  imageBase64: string;
  locales: Local[];
  menuOptions: MenuOptions;
  fallbackDate?: string;
}): Promise<ScannedFichaData> {
  const supabase = getSupabase();
  const { data: authData } = (await supabase?.auth.getSession()) || {};
  const accessToken = authData?.session?.access_token;

  if (!accessToken) {
    throw new Error('Debes iniciar sesión como Administrador con Google para usar el escáner IA.');
  }

  const res = await fetch('/api/scan-ficha', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${accessToken}`,
    },
    body: JSON.stringify({
      imageBase64: params.imageBase64,
      locales: params.locales.map((l) => ({ id: l.id, name: l.name })),
      menuOptions: params.menuOptions,
      defaultYear: new Date().getFullYear(),
      fallbackDate: params.fallbackDate,
    }),
  });

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || !payload?.ok || !payload?.data) {
    throw new Error(payload?.error || `Error escaneando ficha (HTTP ${res.status}).`);
  }

  return payload.data as ScannedFichaData;
}
