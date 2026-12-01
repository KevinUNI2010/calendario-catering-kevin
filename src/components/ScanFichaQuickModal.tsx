import React, { useRef, useState } from 'react';
import { Camera, Upload, Sparkles, X } from 'lucide-react';
import { ImageCropperModal } from './ImageCropperModal';
import { useEscapeKey } from '../hooks/useEscapeKey';

interface ScanFichaQuickModalProps {
  isOpen: boolean;
  onClose: () => void;
  onPhotoReady: (croppedBase64: string) => void;
}

/**
 * Selector rápido de cámara / galería + recorte antes de abrir EventModal prellenado con IA.
 */
export const ScanFichaQuickModal: React.FC<ScanFichaQuickModalProps> = ({
  isOpen,
  onClose,
  onPhotoReady,
}) => {
  useEscapeKey(onClose, isOpen);

  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [rawImage, setRawImage] = useState<string>('');
  const [cropperOpen, setCropperOpen] = useState(false);

  if (!isOpen && !cropperOpen) return null;

  const handleFilePicked = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') {
          setRawImage(reader.result);
          setCropperOpen(true);
        }
      };
      reader.readAsDataURL(file);
    }
    e.target.value = '';
  };

  return (
    <>
      {isOpen && !cropperOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in duration-150"
          onClick={onClose}
        >
          <div
            className="w-full max-w-md bg-white dark:bg-gray-900 rounded-3xl shadow-2xl border border-gray-200 dark:border-gray-800 p-6 space-y-5"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-600 to-indigo-600 text-white flex items-center justify-center shadow-md shrink-0">
                  <Sparkles className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-gray-900 dark:text-white">
                    Escanear Ficha con IA
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    Toma foto de 1 ficha rellenada con lapicero; la IA leerá los datos y adjuntará la foto como evidencia.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-full text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-800 transition cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <input
              ref={cameraRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="hidden"
              onChange={handleFilePicked}
            />
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={handleFilePicked}
            />

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => cameraRef.current?.click()}
                className="flex flex-col items-center justify-center gap-2 p-4 rounded-2xl border-2 border-dashed border-blue-300 dark:border-blue-700/60 bg-blue-50/70 dark:bg-blue-950/30 hover:bg-blue-100/70 dark:hover:bg-blue-900/40 text-blue-700 dark:text-blue-300 transition cursor-pointer group"
              >
                <div className="w-11 h-11 rounded-full bg-blue-600 text-white flex items-center justify-center shadow-sm group-hover:scale-105 transition-transform">
                  <Camera className="w-5 h-5" />
                </div>
                <span className="text-sm font-bold">Tomar Foto</span>
                <span className="text-[11px] text-blue-600/80 dark:text-blue-400/80 text-center">
                  Cámara trasera
                </span>
              </button>

              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="flex flex-col items-center justify-center gap-2 p-4 rounded-2xl border-2 border-dashed border-gray-300 dark:border-gray-700 bg-gray-50/70 dark:bg-gray-800/40 hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-700 dark:text-gray-200 transition cursor-pointer group"
              >
                <div className="w-11 h-11 rounded-full bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 flex items-center justify-center group-hover:scale-105 transition-transform">
                  <Upload className="w-5 h-5" />
                </div>
                <span className="text-sm font-bold">Subir Imagen</span>
                <span className="text-[11px] text-gray-500 dark:text-gray-400 text-center">
                  Galería o PC
                </span>
              </button>
            </div>

            <p className="text-[11px] text-center text-gray-500 dark:text-gray-400">
              Si fotografiaste la hoja completa de 6 fichas, en el siguiente paso podrás recortar exactamente la que quieres registrar.
            </p>
          </div>
        </div>
      )}

      <ImageCropperModal
        isOpen={cropperOpen}
        imageSrc={rawImage}
        onConfirm={(croppedBase64) => {
          setCropperOpen(false);
          setRawImage('');
          onPhotoReady(croppedBase64);
        }}
        onClose={() => {
          setCropperOpen(false);
          setRawImage('');
        }}
      />
    </>
  );
};
