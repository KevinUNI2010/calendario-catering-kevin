import React from 'react';
import { ViewMode } from '../types';
import { MONTH_NAMES_ES } from '../utils/dateUtils';
import { 
  Menu, 
  ChevronLeft, 
  ChevronRight, 
  Search, 
  Plus,
  BarChart2,
  Sparkles,
  Camera
} from 'lucide-react';

interface NavbarProps {
  currentDate: Date;
  onPrevDate: () => void;
  onNextDate: () => void;
  onToday: () => void;
  viewMode: ViewMode;
  onChangeViewMode: (mode: ViewMode) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onToggleSidebar: () => void;
  onWeeklySummary: () => void;
  onScanFicha?: () => void;
  role?: string;
}

export const HonorNavbar: React.FC<NavbarProps> = ({
  currentDate,
  onPrevDate,
  onNextDate,
  onToday,
  viewMode,
  onChangeViewMode,
  searchQuery,
  onSearchChange,
  onToggleSidebar,
  onWeeklySummary,
  onScanFicha,
  role
}) => {
  const monthName = MONTH_NAMES_ES[currentDate.getMonth()];
  const year = currentDate.getFullYear();

  return (
    <header className="h-16 bg-[#f7f8fa] dark:bg-[#0c0c0c] px-2 sm:px-6 flex items-center justify-between gap-1.5 sm:gap-3 shrink-0 select-none z-30 pt-2 pb-1 overflow-x-auto scrollbar-none">
      
      {/* Left section: Hamburger, Logo, Title, Navigation */}
      <div className="flex items-center gap-1 sm:gap-4 shrink-0">
        <button
          type="button"
          id="sidebar-toggle-btn"
          onClick={onToggleSidebar}
          className="p-1.5 sm:p-2 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300 transition shrink-0 cursor-pointer"
          title="Menú principal"
        >
          <Menu className="w-5 h-5" />
        </button>

        {/* Brand */}
        <div className="flex items-center shrink-0">
          <div className="rounded-xl dark:bg-white dark:px-2 dark:py-0.5 dark:shadow-sm flex items-center justify-center transition-transform hover:scale-105 shrink-0">
            <img
              src="/logo-catering-kevin.svg"
              alt="Catering Kevin"
              className="h-8 sm:h-10 md:h-11 w-auto object-contain select-none cursor-pointer"
            />
          </div>
        </div>

        {/* Today & Date Changers */}
        <div className="flex items-center gap-0.5 sm:gap-2 ml-0.5 sm:ml-4 shrink-0">
          <button
            type="button"
            id="today-btn"
            onClick={onToday}
            className="px-2 sm:px-4 py-1 sm:py-1.5 text-[11px] sm:text-sm font-medium rounded-full bg-white dark:bg-[#1a1a1a] shadow-[0_2px_8px_rgba(0,0,0,0.04)] hover:shadow-[0_4px_12px_rgba(0,0,0,0.06)] text-gray-700 dark:text-gray-200 transition-all cursor-pointer"
          >
            Hoy
          </button>
          <div className="flex items-center">
            <button
              type="button"
              id="prev-date-btn"
              onClick={onPrevDate}
              className="p-1 sm:p-1.5 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300 transition cursor-pointer"
              title="Anterior"
            >
              <ChevronLeft className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
            <button
              type="button"
              id="next-date-btn"
              onClick={onNextDate}
              className="p-1 sm:p-1.5 rounded-full hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-600 dark:text-gray-300 transition cursor-pointer"
              title="Siguiente"
            >
              <ChevronRight className="w-4 h-4 sm:w-5 sm:h-5" />
            </button>
          </div>
          <h1 className="text-xs sm:text-lg lg:text-[20px] font-bold text-gray-900 dark:text-white capitalize whitespace-nowrap ml-0.5 sm:ml-2">
            {monthName} {year}
          </h1>
        </div>
      </div>

      {/* Middle section: Search bar */}
      <div className="hidden lg:flex items-center flex-1 max-w-md mx-4">
        <div className="relative w-full">
          <Search className="w-4 h-4 text-gray-400 absolute left-4 top-1/2 -translate-y-1/2" />
          <input
            id="calendar-search-input"
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Buscar turnos, eventos o locales..."
            className="w-full pl-11 pr-4 py-2 text-sm rounded-full bg-white dark:bg-[#1a1a1a] shadow-[0_2px_8px_rgba(0,0,0,0.03)] border-none focus:ring-2 focus:ring-[#2b6de3]/30 text-gray-900 dark:text-white placeholder-gray-400 focus:outline-none transition-all"
          />
        </div>
      </div>

      {/* Right section: Scan Ficha (Admin), View Mode, Summary */}
      <div className="flex items-center gap-1 sm:gap-2.5 shrink-0">
        
        {role === 'admin' && onScanFicha && (
          <button
            type="button"
            id="navbar-scan-ficha-btn"
            onClick={onScanFicha}
            className="flex items-center justify-center gap-1.5 p-1.5 sm:px-3 sm:py-1.5 text-xs font-semibold rounded-full sm:rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition cursor-pointer shrink-0 shadow-[0_2px_8px_rgba(37,99,235,0.22)]"
            title="Escanear Ficha con IA (Foto → Evento)"
          >
            <Camera className="w-4 h-4" />
            <span className="hidden sm:inline">Escanear Ficha</span>
          </button>
        )}

        {(role === 'admin' || role === 'dueño') && (
          <button
            type="button"
            onClick={onWeeklySummary}
            className="flex items-center justify-center gap-1.5 p-1.5 sm:px-3 sm:py-1.5 text-xs font-semibold rounded-full sm:rounded-lg bg-orange-100 text-orange-700 hover:bg-orange-200 dark:bg-orange-900/40 dark:text-orange-300 dark:hover:bg-orange-900/60 transition cursor-pointer shrink-0 shadow-[0_2px_8px_rgba(0,0,0,0.04)] sm:shadow-none"
            title="Resumen Mensual"
          >
            <BarChart2 className="w-4 h-4" />
            <span className="hidden sm:inline">Resumen Mensual</span>
          </button>
        )}

        {/* View Mode Dropdown */}
        <select
          id="view-mode-selector"
          value={viewMode}
          onChange={(e) => onChangeViewMode(e.target.value as ViewMode)}
          className="px-2 sm:px-4 py-1 sm:py-1.5 text-[11px] sm:text-sm font-medium rounded-full bg-white dark:bg-[#1a1a1a] shadow-[0_2px_8px_rgba(0,0,0,0.04)] border-none text-gray-700 dark:text-gray-200 focus:outline-none focus:ring-2 focus:ring-[#2b6de3]/30 cursor-pointer transition-all shrink-0"
        >
          <option value="month">Mes</option>
          <option value="agenda">Agenda</option>
        </select>

      </div>
    </header>
  );
};
