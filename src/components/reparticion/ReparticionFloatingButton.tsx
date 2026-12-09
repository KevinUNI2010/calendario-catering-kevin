import React from 'react';
import { useNavigate } from 'react-router-dom';
import { Users } from 'lucide-react';

interface ReparticionFloatingButtonProps {
  isHidden?: boolean;
}

/**
 * Botón flotante exclusivo para administradores que navega a /reparticion,
 * ubicado directamente encima del botón flotante de Kevin AI.
 */
export const ReparticionFloatingButton: React.FC<ReparticionFloatingButtonProps> = ({
  isHidden = false,
}) => {
  const navigate = useNavigate();

  if (isHidden) return null;

  return (
    <div className="fixed bottom-[86px] right-5 sm:bottom-[98px] sm:right-6 z-40 select-none print:hidden">
      <button
        type="button"
        onClick={() => navigate('/reparticion')}
        aria-label="Abrir repartición de cocineros y mozos"
        className="group relative flex items-center gap-2.5 px-4 py-2.5 sm:px-5 sm:py-3 rounded-full bg-gradient-to-r from-orange-500 via-orange-600 to-amber-500 text-white font-medium shadow-xl hover:shadow-orange-500/30 hover:scale-105 active:scale-95 transition-all duration-200 border border-white/20 cursor-pointer"
      >
        <div className="absolute -inset-0.5 rounded-full bg-gradient-to-r from-orange-400 to-amber-400 opacity-0 group-hover:opacity-40 blur transition duration-300" />

        <div className="relative flex items-center justify-center">
          <div className="w-8 h-8 rounded-full bg-white/20 backdrop-blur-xs flex items-center justify-center text-white">
            <Users className="w-4 h-4 text-white group-hover:scale-110 transition-transform duration-300" />
          </div>
        </div>

        {/* Etiqueta desktop */}
        <div className="text-left hidden sm:block">
          <div className="flex items-center gap-1.5">
            <span className="text-sm font-bold tracking-tight text-white leading-none">
              Repartición
            </span>
            <span className="px-1.5 py-0.5 rounded text-[9px] font-extrabold bg-white/25 text-orange-50 tracking-wider">
              PERSONAL
            </span>
          </div>
          <p className="text-[10px] text-orange-50/90 font-normal leading-tight mt-0.5">
            Cocineros y mozos
          </p>
        </div>

        {/* Etiqueta compacta móvil */}
        <div className="block sm:hidden text-xs font-bold">
          Repartición
        </div>
      </button>
    </div>
  );
};
