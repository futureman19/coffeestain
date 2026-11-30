// Project catalog + project pages — client for /api/apps, /api/propose, /api/tickets.
export type Stage = 'building' | 'unlocked' | 'proposed' | 'shipped';

export interface Counts {
  open: number;
  claimed: number;
  submitted: number;
  merged: number;
  rejected: number;
  contributors: number;
  planned: number;
  shipped: number;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  status: string;
  stage: Stage;
  votes: number;
  threshold: number;
  eligible: boolean;
  link: string;
  created_at: string;
  counts: Counts;
  pitch?: string;
  proposed_by?: string | null;
}

export type TicketStatus = 'open' | 'claimed' | 'submitted' | 'merged' | 'rejected';
export interface Ticket {
  id: string;
  slot_path: string;
  spec_md: string;
  status: TicketStatus;
  created_at: string;
}

export interface LogEntry {
  stain_id: string;
  handle: string;
  avatar_seed: string | null;
  slot_path: string;
  source: 'console' | 'runner' | 'agent' | null;
  epoch: number | null;
  commit_hash: string | null;
  anchor_txid: string | null;
  created_at: string;
}

export interface ProjectDetail {
  threshold: number;
  app: Project;
  tickets: Ticket[];
  log: LogEntry[];
  my_vote: boolean | null;
}

export class ApiError extends Error {
  status: number;
  code?: string;
  field?: string;
  constructor(message: string, status: number, code?: string, field?: string) {
    super(message);
    this.status = status;
    this.code = code;
    this.field = field;
  }
}

export async function getJSON<T>(url: string, init?: RequestInit): Promise<T> {
  const r = await fetch(url, init);
  const d = (await r.json().catch(() => ({}))) as Record<string, unknown>;
  if (!r.ok) throw new ApiError(String(d.error || `HTTP ${r.status}`), r.status, d.code as string | undefined, d.field as string | undefined);
  return d as T;
}

export const fetchProjects = () => getJSON<{ threshold: number; apps: Project[] }>('/api/apps');
export const fetchProject = (name: string, token?: string | null) =>
  getJSON<ProjectDetail>(`/api/apps/${encodeURIComponent(name)}`, token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);

export const STAGE_LABEL: Record<Stage, string> = {
  building: 'Building now',
  unlocked: 'Unlocked · open for tokens',
  proposed: 'Collecting votes',
  shipped: 'Launched',
};

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Progress bar semantics per stage: votes toward the threshold, or components shipped. */
export function progressOf(p: Project): { done: number; total: number; pct: number; label: string; kind: 'votes' | 'build' } {
  if (p.stage === 'proposed') {
    return { done: Math.min(p.votes, p.threshold), total: p.threshold, pct: (Math.min(p.votes, p.threshold) / p.threshold) * 100, label: `${plural(p.votes, 'vote')} of ${p.threshold} to unlock`, kind: 'votes' };
  }
  if (p.stage === 'unlocked') {
    return { done: p.threshold, total: p.threshold, pct: 100, label: `Unlocked with ${plural(p.votes, 'vote')} · ${plural(p.counts.open, 'component')} open for tokens`, kind: 'votes' };
  }
  const total = Math.max(p.counts.planned, p.counts.shipped, 1);
  const label =
    p.stage === 'shipped'
      ? `Launched · ${plural(p.counts.shipped, 'component')} · anchored on BSV`
      : `${plural(p.counts.shipped, 'component')} of ${plural(total, 'component')} shipped`;
  return { done: p.counts.shipped, total, pct: (p.counts.shipped / total) * 100, label, kind: 'build' };
}

export function fmtDate(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Paragraphs from plain text: blank lines split paragraphs, single newlines become line breaks. */
export function paragraphs(text: string): string[][] {
  return String(text ?? '')
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => p.split('\n'));
}

export const REPO = 'https://github.com/futureman19/coffeestain';
