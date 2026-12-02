import { useState } from 'react';
import type { ChangeEvent, FormEvent } from 'react';
import { AlertTriangle, Camera, MapPin, X } from 'lucide-react';
import type { GpsCoordinates, OccurrenceType, Trip, TripStepKey } from '../types.ts';

interface DriverOccurrenceModalProps {
  open: boolean;
  trip: Trip | null;
  currentStep?: TripStepKey;
  gps: GpsCoordinates | null;
  onClose: () => void;
  onSubmit: (payload: {
    tripId: string;
    type: OccurrenceType;
    description: string;
    photoDataUrl?: string;
    gps?: GpsCoordinates | null;
    stepAtOccurrence?: TripStepKey;
  }) => Promise<void>;
}

const DRIVER_OCCURRENCE_OPTIONS: Array<{ value: OccurrenceType; label: string }> = [
  { value: 'ATRASO', label: 'Atraso' },
  { value: 'FILA_FABRICA', label: 'Fila na fábrica' },
  { value: 'PROBLEMA_MECANICO', label: 'Problema mecânico' },
  { value: 'PROBLEMA_CARREGAMENTO', label: 'Problema de carregamento' },
  { value: 'PROBLEMA_ESTRADA', label: 'Problema na estrada' },
  { value: 'ACIDENTE', label: 'Acidente' },
  { value: 'OUTROS', label: 'Outros' },
];

async function compressImageToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        const maxDim = 900;
        let width = img.width;
        let height = img.height;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Falha ao processar imagem.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', 0.72));
      };
      img.onerror = () => reject(new Error('Arquivo de imagem inválido.'));
      img.src = String(reader.result);
    };
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem.'));
    reader.readAsDataURL(file);
  });
}

export function DriverOccurrenceModal({
  open,
  trip,
  currentStep,
  gps,
  onClose,
  onSubmit,
}: DriverOccurrenceModalProps) {
  const [type, setType] = useState<OccurrenceType>('ATRASO');
  const [description, setDescription] = useState('');
  const [photoDataUrl, setPhotoDataUrl] = useState<string | undefined>(undefined);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open || !trip) return null;

  async function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) {
      setPhotoDataUrl(undefined);
      return;
    }
    try {
      const compressed = await compressImageToDataUrl(file);
      setPhotoDataUrl(compressed);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao anexar foto.');
    }
  }

  async function handleFormSubmit(e: FormEvent) {
    e.preventDefault();
    if (!trip) return;
    if (!description.trim()) {
      setError('Descreva o ocorrido para enviar à central.');
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSubmit({
        tripId: trip.id,
        type,
        description: description.trim(),
        photoDataUrl,
        gps,
        stepAtOccurrence: currentStep,
      });
      setDescription('');
      setPhotoDataUrl(undefined);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Erro ao registrar ocorrência.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#020612]/80 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="driver-occ-title"
    >
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl surface-card shadow-2xl overflow-hidden border border-amber-400/30">
        <div className="flex items-center justify-between px-5 py-4 border-b border-blue-500/20 bg-gradient-to-r from-[#1A140B] via-[#271C0B] to-[#0B1736]">
          <div className="flex items-center gap-2.5">
            <AlertTriangle className="h-5 w-5 text-amber-300 shrink-0" />
            <div>
              <h3 id="driver-occ-title" className="text-base font-bold text-white">
                Registrar Ocorrência
              </h3>
              <p className="text-[11px] text-amber-200/80 font-mono">
                Viagem #{trip.tripNumber} · {trip.factoryName}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar ocorrência"
            className="p-2 rounded-xl text-slate-300 hover:text-white hover:bg-white/10 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleFormSubmit} className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {error && (
            <div role="alert" className="rounded-xl bg-rose-500/15 border border-rose-400/35 p-3 text-xs text-rose-200">
              {error}
            </div>
          )}

          <div>
            <label htmlFor="drv-occ-type" className="block text-xs font-semibold text-slate-200 mb-1.5">
              Tipo de Ocorrência *
            </label>
            <select
              id="drv-occ-type"
              value={type}
              onChange={(e) => setType(e.target.value as OccurrenceType)}
              className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3.5 py-3 text-sm text-slate-100 focus:border-amber-400 focus:outline-none"
            >
              {DRIVER_OCCURRENCE_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value} className="bg-[#08132B]">
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="drv-occ-desc" className="block text-xs font-semibold text-slate-200 mb-1.5">
              Descrição do Ocorrido *
            </label>
            <textarea
              id="drv-occ-desc"
              required
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Descreva o que aconteceu (ex.: fila longa na portaria, pneu furado, chuva forte)..."
              className="w-full rounded-xl bg-[#060E23] border border-blue-500/25 px-3.5 py-3 text-sm text-slate-100 placeholder-slate-500 focus:border-amber-400 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="drv-occ-photo"
              className="flex items-center justify-center gap-2 w-full rounded-xl border border-dashed border-blue-400/40 bg-[#060E23] px-4 py-3 text-xs font-semibold text-cyan-200 hover:border-cyan-400 cursor-pointer"
            >
              <Camera className="h-4 w-4 text-cyan-300" />
              {photoDataUrl ? 'Trocar foto anexada' : 'Anexar foto (opcional)'}
            </label>
            <input
              id="drv-occ-photo"
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileChange}
              className="sr-only"
            />
            {photoDataUrl && (
              <div className="mt-2 relative inline-block">
                <img
                  src={photoDataUrl}
                  alt="Prévia da ocorrência"
                  className="h-24 rounded-lg border border-blue-500/30 object-cover"
                />
                <button
                  type="button"
                  onClick={() => setPhotoDataUrl(undefined)}
                  className="absolute -top-2 -right-2 h-6 w-6 rounded-full bg-rose-600 text-white flex items-center justify-center text-xs cursor-pointer"
                  aria-label="Remover foto"
                >
                  ×
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center justify-between text-[11px] text-slate-400 bg-[#060E23] rounded-xl px-3 py-2 border border-blue-500/15">
            <span>Horário automático do servidor ao enviar</span>
            <span className="inline-flex items-center gap-1 text-cyan-300 font-mono">
              <MapPin className="h-3 w-3" />
              {gps ? `${gps.lat.toFixed(4)}, ${gps.lng.toFixed(4)}` : 'GPS opcional'}
            </span>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="py-3.5 rounded-xl bg-slate-800/90 border border-slate-700 text-sm font-semibold text-slate-200 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="py-3.5 rounded-xl bg-gradient-to-r from-amber-600 to-amber-500 hover:from-amber-500 hover:to-amber-400 text-sm font-bold text-slate-950 shadow-lg cursor-pointer disabled:opacity-60"
            >
              {saving ? 'Enviando...' : 'Enviar Ocorrência'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
