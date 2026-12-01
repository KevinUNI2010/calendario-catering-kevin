import React, { useState } from 'react';
import { FileText, Printer, Download, Eye, Calendar, Sparkles, ArrowLeft } from 'lucide-react';
import { Link } from 'react-router-dom';

type PreviewKey = 'nov30' | 'dic01' | 'dic08' | 'dic17' | 'dic23' | 'dic30';

const PREVIEW_TABS: Array<{ key: PreviewKey; label: string; src: string }> = [
  { key: 'nov30', label: '30 Nov (Hoy)', src: '/fichas-cocina-30nov.png' },
  { key: 'dic01', label: '1 Dic (Plantilla)', src: '/fichas-cocina-01dic.png' },
  { key: 'dic08', label: '8 Dic (Notas 📝)', src: '/fichas-cocina-08dic.png' },
  { key: 'dic17', label: '17 Dic (6 eventos)', src: '/fichas-cocina-17dic.png' },
  { key: 'dic23', label: '23 Dic (6 eventos)', src: '/fichas-cocina-23dic.png' },
  { key: 'dic30', label: '30 Dic (4 eventos)', src: '/fichas-cocina-30dic.png' },
];

export const FichasCocinaPublicView: React.FC = () => {
  const [selectedPreview, setSelectedPreview] = useState<PreviewKey>('nov30');
  const activeTab = PREVIEW_TABS.find((t) => t.key === selectedPreview) || PREVIEW_TABS[0];

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-800 dark:text-slate-100 flex flex-col">
      {/* Top Header */}
      <header className="sticky top-0 z-30 bg-white/90 dark:bg-slate-900/90 backdrop-blur-md border-b border-slate-200 dark:border-slate-800 px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Link
            to="/"
            className="p-2 -ml-1 rounded-xl text-slate-500 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
            title="Volver al inicio"
          >
            <ArrowLeft className="w-5 h-5" />
          </Link>
          <div>
            <h1 className="text-base sm:text-lg font-black text-slate-900 dark:text-white flex items-center gap-2">
              <span>📋 Fichas de Cocina A4</span>
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/50 text-blue-700 dark:text-blue-300">
                32 Páginas
              </span>
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              30 de Noviembre al 31 de Diciembre • 117 Eventos • Catering Kevin
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <a
            href="/fichas-cocina.pdf"
            download="Fichas_Cocina_30_Nov_al_31_Dic.pdf"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white shadow-sm transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Descargar</span> PDF
          </a>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-4xl w-full mx-auto p-4 sm:p-6 space-y-6">
        {/* Hero Card */}
        <div className="bg-gradient-to-br from-blue-600 via-indigo-600 to-sky-700 rounded-3xl p-5 sm:p-7 text-white shadow-lg relative overflow-hidden">
          <div className="relative z-10 space-y-3">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/15 backdrop-blur-md text-xs font-bold tracking-wide uppercase">
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              Desde Hoy al 31 de Diciembre
            </div>
            <h2 className="text-2xl sm:text-3xl font-black tracking-tight leading-tight">
              Fichas de Cocina A4 (30 Nov al 31 Dic)
            </h2>
            <p className="text-sm text-blue-100 max-w-xl leading-relaxed">
              32 páginas A4 (1 hoja por día) con margen izquierdo amplio (16 mm) listo para imprimir y anillar, fecha +4 px más grande, íconos sobre fondo blanco, notas de cocina 📝 y recuadros vacíos listos como plantilla para rellenar.
            </p>

            {/* Action buttons */}
            <div className="pt-2 flex flex-wrap gap-3">
              <a
                href="/fichas-cocina.pdf"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-white text-slate-900 font-extrabold text-sm shadow-md hover:bg-blue-50 transition-all active:scale-95"
              >
                <FileText className="w-4 h-4 text-rose-600" />
                Abrir PDF en Celular
              </a>

              <a
                href="/fichas-cocina.html"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-2xl bg-white/20 hover:bg-white/30 text-white font-bold text-sm backdrop-blur-md border border-white/25 transition-all active:scale-95"
              >
                <Printer className="w-4 h-4" />
                Ver Plantilla Web HTML
              </a>
            </div>
          </div>
        </div>

        {/* Resumen de días clave */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs">
          <h3 className="text-sm font-extrabold text-slate-900 dark:text-white uppercase tracking-wider mb-3 flex items-center gap-2">
            <Calendar className="w-4 h-4 text-blue-500" />
            Resumen de las 32 Páginas A4 (117 Eventos)
          </h3>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
            <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900">
              <div className="text-blue-500 font-bold">Lun 30 Nov (Hoy)</div>
              <div className="font-extrabold text-blue-900 dark:text-blue-200">2 eventos (Aryes, Cristales)</div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
              <div className="text-slate-400 font-medium">Mar 1 Dic</div>
              <div className="font-bold text-slate-600 dark:text-slate-300">0 eventos (Plantilla)</div>
            </div>
            <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900">
              <div className="text-blue-500 font-bold">2 al 7 Dic</div>
              <div className="font-extrabold text-blue-900 dark:text-blue-200">19 eventos programados</div>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900">
              <div className="text-emerald-600 font-bold">Mar 8 Dic ⭐</div>
              <div className="font-extrabold text-emerald-900 dark:text-emerald-200">6 eventos completos</div>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900">
              <div className="text-emerald-600 font-bold">Jue 17 Dic ⭐</div>
              <div className="font-extrabold text-emerald-900 dark:text-emerald-200">6 eventos completos</div>
            </div>
            <div className="p-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900">
              <div className="text-emerald-600 font-bold">Mié 23 Dic ⭐</div>
              <div className="font-extrabold text-emerald-900 dark:text-emerald-200">6 eventos completos</div>
            </div>
            <div className="p-2.5 rounded-xl bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900">
              <div className="text-blue-500 font-bold">25 al 30 Dic</div>
              <div className="font-extrabold text-blue-900 dark:text-blue-200">19 eventos programados</div>
            </div>
            <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-100 dark:border-slate-800">
              <div className="text-slate-400 font-medium">Jue 31 Dic</div>
              <div className="font-bold text-slate-600 dark:text-slate-300">0 eventos (En blanco)</div>
            </div>
          </div>
        </div>

        {/* Visual Previews on mobile */}
        <div className="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 sm:p-5 shadow-xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-extrabold text-slate-900 dark:text-white uppercase tracking-wider flex items-center gap-2">
                <Eye className="w-4 h-4 text-indigo-500" />
                Vista Previa de la Hoja
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Toca una pestaña para revisar la hoja antes de imprimir:
              </p>
            </div>

            <div className="flex items-center gap-1.5 sm:gap-2 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl overflow-x-auto max-w-full">
              {PREVIEW_TABS.map((tab) => (
                <button
                  key={tab.key}
                  onClick={() => setSelectedPreview(tab.key)}
                  className={`px-2.5 sm:px-3 py-1.5 rounded-lg text-xs font-bold transition-all whitespace-nowrap ${
                    selectedPreview === tab.key
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {/* Image Container with high quality */}
          <div className="border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden bg-slate-100 dark:bg-slate-950 flex justify-center p-2 sm:p-4">
            <img
              src={activeTab.src}
              alt="Vista previa ficha de cocina"
              className="max-h-[750px] w-auto object-contain rounded-lg shadow-md"
            />
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="border-t border-slate-200 dark:border-slate-800 py-4 text-center text-xs text-slate-400 dark:text-slate-600">
        Catering Kevin • Sistema de Fichas de Cocina A4
      </footer>
    </div>
  );
};
