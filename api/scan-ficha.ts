import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';

export interface ScanLocalOption {
  id: string;
  name: string;
}

export interface ScanMenuOptions {
  proteinas?: string[];
  salsas?: string[];
  carbohidratos?: string[];
  guarniciones?: string[];
  ensaladas?: string[];
  servilletas?: string[];
}

export interface ScannedFichaResult {
  localId?: string;
  localName?: string;
  title?: string;
  date?: string | null; // YYYY-MM-DD
  time?: string | null; // HH:mm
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

function normalizeComparable(val: string): string {
  return val
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchCatalogOption(raw: string | null | undefined, options: string[] = []): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const lowerNorm = normalizeComparable(trimmed);
  if (
    !lowerNorm ||
    lowerNorm === 'null' ||
    lowerNorm === 'none' ||
    lowerNorm === 'por confirmar' ||
    lowerNorm === 'pendiente' ||
    lowerNorm.startsWith('sin ')
  ) {
    return '';
  }

  // 1. Exact case-insensitive / accent-insensitive match
  for (const opt of options) {
    const optClean = opt.split('|')[0].trim();
    if (normalizeComparable(optClean) === lowerNorm) {
      return opt;
    }
  }

  // 2. Partial containment match (prefer longest matching option)
  let bestMatch = '';
  let bestScore = 0;
  const inputWords = new Set(lowerNorm.split(' ').filter(Boolean));

  for (const opt of options) {
    const optClean = opt.split('|')[0].trim();
    const optNorm = normalizeComparable(optClean);
    if (!optNorm) continue;

    if (optNorm.includes(lowerNorm) || lowerNorm.includes(optNorm)) {
      const score = Math.min(optNorm.length, lowerNorm.length) + 10;
      if (score > bestScore) {
        bestScore = score;
        bestMatch = opt;
      }
      continue;
    }

    const optWords = optNorm.split(' ').filter(Boolean);
    const overlap = optWords.filter((w) => inputWords.has(w)).length;
    if (overlap > 0 && overlap >= Math.ceil(optWords.length / 2)) {
      const score = overlap * 5;
      if (score > bestScore) {
        bestScore = score;
        bestMatch = opt;
      }
    }
  }

  return bestMatch || trimmed;
}

function cleanPlateFormula(raw: string | number | null | undefined): string {
  if (raw === null || raw === undefined) return '';
  let str = String(raw).trim();
  if (!str) return '';
  // Quitar la parte "= 152" si vino junto con "19x8 = 152"
  const eqIdx = str.indexOf('=');
  if (eqIdx > 0) {
    str = str.slice(0, eqIdx).trim();
  }
  // Quitar prefijos como "Degustación:" o "Pedidos:"
  str = str.replace(/^(degustaci[oó]n|pedidos|servidos)\s*:\s*/i, '').trim();
  return str;
}

function cleanTime24h(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === 'null' || trimmed.includes('confirmar') || trimmed === '?') return null;

  const match = trimmed.match(/(\d{1,2})\s*[:h.]\s*(\d{2})\s*(a\.?\s*m\.?|p\.?\s*m\.?)?/i);
  if (!match) {
    const hourOnly = trimmed.match(/^(\d{1,2})\s*(a\.?\s*m\.?|p\.?\s*m\.?)$/i);
    if (!hourOnly) return null;
    let h = parseInt(hourOnly[1], 10);
    const period = hourOnly[2].replace(/[^ap]/gi, '').toLowerCase();
    if (period === 'p' && h < 12) h += 12;
    if (period === 'a' && h === 12) h = 0;
    if (h < 0 || h > 23) return null;
    return `${String(h).padStart(2, '0')}:00`;
  }

  let h = parseInt(match[1], 10);
  const m = parseInt(match[2], 10);
  const period = match[3] ? match[3].replace(/[^ap]/gi, '').toLowerCase() : '';
  if (period === 'p' && h < 12) h += 12;
  if (period === 'a' && h === 12) h = 0;
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

function cleanIsoDate(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const match = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return match ? `${match[1]}-${match[2]}-${match[3]}` : null;
}

export function normalizeScannedFicha(
  parsed: any,
  locales: ScanLocalOption[] = [],
  menuOptions: ScanMenuOptions = {}
): ScannedFichaResult {
  const warnings: string[] = Array.isArray(parsed?.warnings)
    ? parsed.warnings.filter((w: any) => typeof w === 'string' && w.trim()).map((w: string) => w.trim())
    : [];

  // Match local contra catálogo real
  let matchedLocal: ScanLocalOption | undefined;
  const rawLocal = typeof parsed?.localName === 'string' ? parsed.localName.trim() : '';
  if (rawLocal && locales.length > 0) {
    const matchedName = matchCatalogOption(
      rawLocal,
      locales.map((l) => l.name)
    );
    matchedLocal = locales.find(
      (l) => normalizeComparable(l.name) === normalizeComparable(matchedName)
    );
    if (!matchedLocal) {
      warnings.push(`No se reconoció exactamente el local "${rawLocal}". Verifica la selección.`);
    }
  }

  // Match platos contra catálogo
  const proteina = matchCatalogOption(parsed?.proteina, menuOptions.proteinas || []);
  const salsa = matchCatalogOption(parsed?.salsa, menuOptions.salsas || []);
  const carbohidrato = matchCatalogOption(parsed?.carbohidrato, menuOptions.carbohidratos || []);
  const guarnicion = matchCatalogOption(parsed?.guarnicion, menuOptions.guarniciones || []);
  const ensalada = matchCatalogOption(parsed?.ensalada, menuOptions.ensaladas || []);

  // Match servilletas (hasta 2) preservando formato "Nombre|#hex"
  const rawServs: string[] = Array.isArray(parsed?.servilletas)
    ? parsed.servilletas
    : typeof parsed?.servilleta === 'string' && parsed.servilleta.trim()
      ? [parsed.servilleta]
      : [];

  const servilletas: string[] = [];
  for (const s of rawServs) {
    if (typeof s !== 'string' || !s.trim()) continue;
    const matchedServ = matchCatalogOption(s, menuOptions.servilletas || []);
    if (matchedServ && !servilletas.includes(matchedServ)) {
      servilletas.push(matchedServ);
    }
    if (servilletas.length >= 2) break;
  }

  const parsedTime = cleanTime24h(parsed?.time);
  const isTimePending = parsedTime === null ? true : Boolean(parsed?.isTimePending);

  return {
    localId: matchedLocal?.id,
    localName: matchedLocal?.name || rawLocal || undefined,
    title: typeof parsed?.title === 'string' ? parsed.title.trim() : undefined,
    date: cleanIsoDate(parsed?.date),
    time: parsedTime,
    isTimePending,
    isDatePending: Boolean(parsed?.isDatePending),
    proteina: proteina || undefined,
    salsa: salsa || undefined,
    carbohidrato: carbohidrato || undefined,
    guarnicion: guarnicion || undefined,
    ensalada: ensalada || undefined,
    servilletas,
    platosContratadosFormula: cleanPlateFormula(parsed?.platosContratadosFormula) || undefined,
    platosConfirmadosFormula: cleanPlateFormula(parsed?.platosConfirmadosFormula) || undefined,
    platosServidosFormula: cleanPlateFormula(parsed?.platosServidosFormula) || undefined,
    description: typeof parsed?.description === 'string' ? parsed.description.trim() : undefined,
    warnings,
  };
}

export async function processScanFicha(params: {
  imageBase64: string;
  imageMimeType?: string;
  locales?: ScanLocalOption[];
  menuOptions?: ScanMenuOptions;
  defaultYear?: number;
  fallbackDate?: string;
}): Promise<{ ok: boolean; result?: ScannedFichaResult; error?: string }> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return { ok: false, error: 'GEMINI_API_KEY no configurada en el servidor.' };
  }

  let base64Data = params.imageBase64.trim();
  let mimeType = params.imageMimeType || 'image/jpeg';

  const dataUrlMatch = base64Data.match(/^data:([^;]+);base64,(.+)$/);
  if (dataUrlMatch) {
    mimeType = dataUrlMatch[1];
    base64Data = dataUrlMatch[2];
  }

  const locales = Array.isArray(params.locales) ? params.locales : [];
  const menuOptions = params.menuOptions || {};
  const defaultYear = params.defaultYear || new Date().getFullYear();
  const cleanServilletasNames = (menuOptions.servilletas || []).map((s) => s.split('|')[0].trim());

  const systemInstruction = `
Eres un asistente especializado en digitalizar fichas de cocina manuscritas para Catering Kevin.
Recibirás la fotografía de UNA ficha impresa o anotación de cuaderno rellenada con lapicero o marcador.

ESTRUCTURA HABITUAL DE LA FICHA IMPRESA:
- Arriba izquierda: etiqueta "LOCAL" con recuadro ovalado (ej: Aryes, Cristales, Gladiolos, Estelar, Villa Santiago, Pedregal, Palacio blanco).
- Arriba derecha: pastilla de fecha corta (ej: "1 Dic", "30 Nov") y reloj con hora (si está vacío, la hora está por confirmar).
- Debajo del local: línea punteada para título o nombre del cliente/colegio (ej: "15 años", "Boda Pérez", "Colegio San Carlos").
- Debajo: etiqueta "PROTEÍNA" con recuadro grande (ej: "Pollo Enrollado", "Pollo Mexicana", "Pavita Falsa").
- Debajo: 4 íconos en este orden habitual:
  1. Mortero / bol: Salsa
  2. Tazón con granos: Carbohidrato (Arroz)
  3. Piña / papa: Guarnición
  4. Tazón de ensalada: Ensalada
- Debajo: cuadro punteado con ícono 📝 para Descripción / Observaciones de cocina.
- Abajo izquierda: "Servilleta:" (hasta 2 colores).
- Abajo derecha: "N.º DE PLATOS" (ej: "23x8", "19x8 = 152", "200", o distinguido en Degustación / Pedidos / Servidos).

REGLAS CRÍTICAS DE INTERPRETACIÓN INTELIGENTE:
1. CORRECCIÓN DE ESCRITURA RÁPIDA, ABREVIATURAS Y FALTAS DE ORTOGRAFÍA:
   Si el texto manuscrito tiene errores de tipeo, letras comidas o abreviaturas (ej. "piio rollado" -> "Pollo Enrollado", "p. mex" -> "Pollo Mexicana", "s. ostion" -> "Salsa de Ostión", "a. jardin" -> "Arroz a la Jardinera", "v. santiago" -> "VILLA SANTIAGO"), interpreta la intención y devuelve EXACTAMENTE el nombre oficial del catálogo de abajo.
2. CAMPOS FUERA DE SU LUGAR:
   Si el usuario escribió un ingrediente o dato en una línea distinta o en un margen (por ejemplo escribió una ensalada en la fila de guarnición, o el arroz en el cuadro de proteína, o la fórmula "23x8" en una esquina), clasifica cada dato en la categoría que le corresponde por su significado culinario y por el catálogo.
3. CATÁLOGOS OFICIALES DEL SISTEMA:
   - Locales válidos: ${JSON.stringify(locales.map((l) => l.name))}
   - Proteínas válidas: ${JSON.stringify(menuOptions.proteinas || [])}
   - Salsas válidas: ${JSON.stringify(menuOptions.salsas || [])}
   - Carbohidratos válidos: ${JSON.stringify(menuOptions.carbohidratos || [])}
   - Guarniciones válidas: ${JSON.stringify(menuOptions.guarniciones || [])}
   - Ensaladas válidas: ${JSON.stringify(menuOptions.ensaladas || [])}
   - Servilletas válidas: ${JSON.stringify(cleanServilletasNames)}
4. FECHAS Y HORAS:
   - Año por defecto si la ficha no lo muestra: ${defaultYear}.
   - Si no hay fecha visible, usa ${params.fallbackDate ? `"${params.fallbackDate}"` : 'null'}. Devuelve "date" en formato "YYYY-MM-DD" o null.
   - Devuelve "time" en formato 24h "HH:mm" (ej: "6:00 p. m." -> "18:00"). Si la casilla de hora está en blanco o ilegible, devuelve "time": null e "isTimePending": true.
5. CANTIDAD DE PLATOS:
   - En "platosContratadosFormula" pon solo la fórmula o número sin "= total" (ej. si dice "19x8 = 152", pon "19x8"; si dice "200", pon "200").
   - Si especifica explícitamente "Pedidos: X" o "Servidos: Y", colócalos en "platosConfirmadosFormula" y "platosServidosFormula".
6. TEXTO LIBRE FIEL:
   - Para "title" y "description", transcribe fielmente nombres propios, colegios, teléfonos o notas especiales de cocina (ej. "Arroz en circular", "Papas bien cocidas").
7. NO INVENTES DATOS: Si una casilla está vacía o en blanco, devuelve null o "" (y "servilletas": []). Si una palabra está muy borrosa y tienes duda, pon tu mejor lectura y añade una nota corta en "warnings".

RESPUESTA OBLIGATORIA EN JSON PURO:
{
  "localName": string | null,
  "title": string | null,
  "date": "YYYY-MM-DD" | null,
  "time": "HH:mm" | null,
  "isTimePending": boolean,
  "isDatePending": boolean,
  "proteina": string | null,
  "salsa": string | null,
  "carbohidrato": string | null,
  "guarnicion": string | null,
  "ensalada": string | null,
  "servilletas": string[],
  "platosContratadosFormula": string | null,
  "platosConfirmadosFormula": string | null,
  "platosServidosFormula": string | null,
  "description": string | null,
  "warnings": string[]
}
`;

  const payload = {
    systemInstruction: { parts: [{ text: systemInstruction }] },
    contents: [
      {
        role: 'user',
        parts: [
          { text: 'Extrae todos los datos manuscritos e impresos de esta ficha de catering en JSON.' },
          {
            inlineData: {
              mimeType,
              data: base64Data,
            },
          },
        ],
      },
    ],
    generationConfig: {
      responseMimeType: 'application/json',
      temperature: 0.1,
    },
  };

  let rawText = '';
  let lastError: any = null;
  const modelCandidates = ['gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'];

  for (const modelName of modelCandidates) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${apiKey}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });

        if (res.ok) {
          const json: any = await res.json();
          rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
          if (rawText) break;
        } else {
          const errData: any = await res.json().catch(() => ({}));
          lastError = errData?.error?.message || `HTTP ${res.status}`;
          if ((res.status === 503 || res.status === 429) && attempt < 2) {
            await new Promise((r) => setTimeout(r, 800));
            continue;
          }
          break;
        }
      } catch (e: any) {
        lastError = e?.message || String(e);
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 800));
          continue;
        }
        break;
      }
    }
    if (rawText) break;
  }

  if (!rawText) {
    return { ok: false, error: `No se pudo leer la imagen con IA (${lastError || 'error desconocido'}).` };
  }

  let parsed: any;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    return { ok: false, error: 'La respuesta de la IA no tuvo un formato estructurado válido.' };
  }

  const normalized = normalizeScannedFicha(parsed, locales, menuOptions);
  return { ok: true, result: normalized };
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Método no permitido. Se requiere POST.' });
  }

  try {
    const authHeader = req.headers.authorization || (req.headers as any)['Authorization'];
    const token =
      typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
        ? authHeader.slice(7).trim()
        : null;

    if (!token) {
      return res.status(401).json({
        ok: false,
        error: 'No autorizado. Debes iniciar sesión como Administrador con Google.',
      });
    }

    const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const supabaseKey = process.env.VITE_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseKey) {
      return res.status(500).json({ ok: false, error: 'Configuración de Supabase incompleta.' });
    }

    const sb = createClient(supabaseUrl, supabaseKey);
    const { data: { user }, error: userError } = await sb.auth.getUser(token);

    if (userError || !user || !user.email) {
      return res.status(401).json({
        ok: false,
        error: 'Sesión expirada o inválida. Vuelve a iniciar sesión como Administrador.',
      });
    }

    const { data: adminRecord, error: adminErr } = await sb
      .from('admin_emails')
      .select('email')
      .ilike('email', user.email)
      .maybeSingle();

    if (adminErr || !adminRecord) {
      return res.status(403).json({
        ok: false,
        error: 'Acceso denegado. Solo Administradores autorizados pueden escanear fichas.',
      });
    }

    let body = req.body;
    if (typeof body === 'string') {
      try {
        body = JSON.parse(body);
      } catch {
        body = {};
      }
    }

    const { imageBase64, imageMimeType, locales, menuOptions, defaultYear, fallbackDate } = body || {};

    if (!imageBase64 || typeof imageBase64 !== 'string') {
      return res.status(400).json({ ok: false, error: 'Falta la imagen de la ficha a escanear.' });
    }

    if (imageBase64.length > 10 * 1024 * 1024) {
      return res.status(400).json({ ok: false, error: 'La imagen es demasiado pesada (máx. 10 MB).' });
    }

    const scanOutput = await processScanFicha({
      imageBase64,
      imageMimeType,
      locales,
      menuOptions,
      defaultYear,
      fallbackDate,
    });

    if (!scanOutput.ok || !scanOutput.result) {
      return res.status(502).json({ ok: false, error: scanOutput.error || 'Error analizando imagen.' });
    }

    return res.status(200).json({ ok: true, data: scanOutput.result });
  } catch (err: any) {
    console.error('Error en /api/scan-ficha:', err);
    return res.status(500).json({ ok: false, error: err?.message || 'Error interno del servidor.' });
  }
}
