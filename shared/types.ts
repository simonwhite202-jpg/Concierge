// Shapes shared by the API and the web client.

export type Mood = 'everything' | 'food' | 'outdoors' | 'stories';
export type Transport = 'car' | 'on_foot';
export type Pace = 'easy' | 'full_day';

export interface Branding {
  monogram?: string;
  wordmark?: string;
  welcome?: string;
  tagline?: string;
  primary?: string; // burgundy by default
  accent?: string; // mustard by default
  heroPhoto?: string;
  idlePhotos?: string[];
}

export type StarterAction = 'ideas_wet' | 'ideas_today' | 'ideas_food';

export interface PropertySettings {
  idleSeconds?: number;
  starterPrompts?: { label: string; question: string; action?: StarterAction }[];
  claimHint?: string;
}

export interface Contacts {
  urgentText?: string; // e.g. "Call Simon on 07…"
  phone?: string;
  emergency?: string; // e.g. "For fire, medical or police emergencies dial 999."
}

export interface GuestProperty {
  id: string;
  name: string;
  area: string;
  timezone: string;
  branding: Branding;
  settings: PropertySettings;
  contacts: Contacts;
}

export interface GuideEntryPublic {
  id: string;
  title: string;
  body: string;
  sourceLabel: string;
  updatedAt: string;
}

export interface AnswerSource {
  id: string;
  label: string;
}

export type AnswerKind = 'answered' | 'partial' | 'clarify' | 'unknown';

export interface Answer {
  kind: AnswerKind;
  text: string;
  steps: string[];
  sources: AnswerSource[];
  offerHost: boolean;
  urgent: boolean;
  clarifyingQuestion?: string;
  mode: 'model' | 'demo' | 'offline';
}

export const NO_ANSWER = "I haven't got a confirmed answer for that yet. Would you like me to ask your host?";

export interface HostThreadItem {
  id: string;
  question: string;
  status: 'pending' | 'answered' | 'closed';
  createdAt: string;
  replies: { id: string; body: string; createdAt: string }[];
}

export interface DayPart {
  label: 'Morning' | 'Midday' | 'Afternoon' | 'Evening';
  wet: boolean;
  condition: string;
  tempC: number | null;
}

export interface Weather {
  status: 'ok' | 'unavailable' | 'demo';
  wet: boolean | null;
  summary: string;
  condition?: string; // short, for headers: "Light rain"
  headline?: string; // e.g. "Rain clearing by 11am"
  parts?: DayPart[];
  tempMaxC?: number;
  precipitationChance?: number;
  fetchedAt: string;
  source: string;
}

export interface Idea {
  id: string;
  title: string;
  place: string;
  description: string;
  photoUrl: string | null;
  moods: Mood[];
  pace: Pace[];
  weather: 'any' | 'dry' | 'sheltered';
  transport: Transport[];
  accessNote: string;
  directionsUrl: string | null;
  officialUrl: string | null;
  isDemo: boolean;
  saved?: boolean;
}

export interface RankedIdea extends Idea {
  why: string;
}

export interface IdeasResponse {
  weather: Weather;
  ideas: RankedIdea[];
  emptyMessage?: string;
}
