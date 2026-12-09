export type EventColor = {
  id: string;
  name: string;
  bg: string;
  text: string;
  border: string;
  dot: string;
};

export const GOOGLE_CALENDAR_COLORS: EventColor[] = [
  { id: 'peacock', name: 'Azul Pavo (Turnos)', bg: '#039be5', text: '#ffffff', border: '#0288d1', dot: '#039be5' },
  { id: 'flamingo', name: 'Flamenco (Urgente)', bg: '#e67c73', text: '#ffffff', border: '#d9534f', dot: '#e67c73' },
  { id: 'grape', name: 'Uva (Especial)', bg: '#8e24aa', text: '#ffffff', border: '#7b1fa2', dot: '#8e24aa' },
  { id: 'sage', name: 'Salvia (Mantenimiento)', bg: '#33b679', text: '#ffffff', border: '#2e7d32', dot: '#33b679' },
  { id: 'banana', name: 'Plátano (Capacitación)', bg: '#f6bf26', text: '#1f2937', border: '#f59e0b', dot: '#f6bf26' },
  { id: 'tangerine', name: 'Mandarina (Inspección)', bg: '#f4511e', text: '#ffffff', border: '#d84315', dot: '#f4511e' },
  { id: 'blueberry', name: 'Arándano (Operaciones)', bg: '#3f51b5', text: '#ffffff', border: '#303f9f', dot: '#3f51b5' },
  { id: 'basil', name: 'Albahaca (Apertura)', bg: '#0b8043', text: '#ffffff', border: '#0a6b38', dot: '#0b8043' },
  { id: 'graphite', name: 'Grafito (Cierre)', bg: '#616161', text: '#ffffff', border: '#424242', dot: '#616161' },
  { id: 'amethyst', name: 'Amatista (Inventario)', bg: '#7986cb', text: '#ffffff', border: '#5c6bc0', dot: '#7986cb' },
];

export interface Local {
  id: string;
  name: string;
  colorId: string;
}

export interface Attendee {
  email: string;
  name?: string;
  role: 'admin' | 'editor' | 'viewer';
  status: 'accepted' | 'tentative' | 'declined';
}

export interface DishSelection {
  proteina: string;
  ensalada: string;
  salsa: string;
  guarnicion: string;
  carbohidrato: string;
  servilleta: string;
  servilletas?: string[]; // Soporta selección de hasta 2 servilletas (ej: ["Lila|#803c64", "Rojo|#e53e3e"])
  cantidadPlatos: number; // Conteo efectivo / activo
  platosContratadosFormula?: string; // ej: "23x8" o "150"
  platosContratados?: number; // Total calculado de la fórmula (ej: 184)
  platosConfirmadosFormula?: string; // ej: "24x8" o "198"
  platosConfirmados?: number; // Numérico: ajuste del día para cocina (ej: 198)
  platosServidosFormula?: string; // ej: "25x8" o "230"
  platosServidos?: number; // Numérico: conteo final servido en sala (ej: 230)
  evidencePhoto?: string | null; // Data URL o link a la foto del cuaderno recortada
  isTimePending?: boolean; // Hora por confirmar
  isDatePending?: boolean; // Fecha por confirmar / tentativa
}

export interface ReminderConfig {
  id: string;
  type: 'email' | 'notification';
  minutesBefore: number;
  sent?: boolean;
}

export type EventStatus = 'confirmed' | 'postponed' | 'cancelled' | 'pending' | 'in_progress';

export interface CalendarEvent {
  id: string;
  title: string;
  description: string;
  startDate: string; // ISO format or YYYY-MM-DDTHH:mm
  endDate: string;
  allDay: boolean;
  colorId: string;
  localId: string;
  localName: string;
  status: EventStatus;
  attendees: Attendee[];
  reminders: ReminderConfig[];
  createdBy: string;
  updatedAt: string;
  notes?: string;
  dish?: DishSelection;
  evidencePhoto?: string | null; // Foto de cuaderno recortada asociada al evento
  hasEvidencePhoto?: boolean; // Indicador ligero de disponibilidad de foto de evidencia
  isTimePending?: boolean; // Hora por confirmar
  isDatePending?: boolean; // Fecha por confirmar / tentativa
}

export interface EmailLog {
  id: string;
  eventId: string;
  eventTitle: string;
  recipient: string;
  subject: string;
  body: string;
  sentAt: string;
  status: 'sent' | 'pending' | 'failed';
  triggerType: 'automatic' | 'manual';
}

export type ViewMode = 'month' | 'week' | 'day' | 'agenda';

export interface SyncMessage {
  type: 'event:create' | 'event:update' | 'event:delete' | 'sync:full' | 'user:joined' | 'user:left' | 'email:sent';
  payload: any;
  senderId: string;
  timestamp: number;
}

export interface ConnectedUser {
  id: string;
  name: string;
  email: string;
  color: string;
  lastActive: number;
}

export type UserRole = 'admin' | 'dueño' | 'cocinero' | 'mozo' | 'viewer';

export interface UserSession {
  id?: string;
  role: UserRole;
  allowedLocales?: string[];
  name?: string;
  lastActive?: number;
  sessionToken?: string;
}

export interface MenuOptions {
  proteinas: string[];
  ensaladas: string[];
  salsas: string[];
  guarniciones: string[];
  carbohidratos: string[];
  servilletas: string[];
}

export interface RagChartItem {
  label: string;
  value: number;
  secondaryLabel?: string;
  color?: string;
}

export interface RagChartData {
  type: 'bar';
  title: string;
  subtitle?: string;
  unit?: string;
  data: RagChartItem[];
}

export interface RagEventCardItem {
  id?: string;
  title: string;
  localName: string;
  timeString: string;
  dateString?: string;
  proteina?: string;
  salsa?: string;
  carbohidrato?: string;
  guarnicion?: string;
  ensalada?: string;
  servilletas?: string[];
  platosContratados?: number | string;
  platosConfirmados?: number | string;
  platosServidos?: number | string;
  notes?: string;
}

export interface RagCardsContainer {
  dateTitle: string;
  subtitle?: string;
  cards: RagEventCardItem[];
}

export interface RagMessage {
  id: string;
  sender: 'user' | 'assistant';
  text: string;
  chart?: RagChartData;
  cards?: RagCardsContainer;
  audioUrl?: string;
  imageUrl?: string;
  timestamp: string;
}

export interface LoginAuditLog {
  id: string;
  client_id?: string | null;
  client_name: string;
  role: string;
  method: 'pin' | 'google';
  status: 'success' | 'failed';
  failure_reason?: string | null;
  device?: string | null;
  user_agent?: string | null;
  ip_address?: string | null;
  created_at: string;
}

export type StaffRole = 'cocinero' | 'mozo';

export interface StaffMember {
  id: string;
  name: string;
  role: StaffRole;
  phone?: string;
  photoUrl?: string;
  notes?: string;
  isActive: boolean;
  extraData?: Record<string, string>;
  createdAt?: string;
  updatedAt?: string;
}

export interface StaffAssignment {
  id?: string;
  workDate: string; // YYYY-MM-DD
  staffId: string;
  localId: string;
  assignedRole: StaffRole;
  x: number;
  y: number;
  notes?: string;
  updatedAt?: string;
}
