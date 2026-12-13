import type { MediaInfo } from './lib/probe';
import type { FileOverrides } from './lib/settings';

export type FileStatus = 'reading' | 'invalid' | 'ready' | 'waiting' | 'working' | 'done' | 'failed' | 'cancelled';

export interface FileResult {
  blob: Blob;
  name: string;
  url: string;
  seconds: number;
  notes: string[];
}

export interface FileItem {
  id: string;
  file: File;
  status: FileStatus;
  info?: MediaInfo;
  error?: string;
  overrides: FileOverrides;
  progress: number;
  stage?: string;
  result?: FileResult;
  /** URL para escuchar el original. */
  srcUrl: string;
  expanded: boolean;
}

/** Lo que se espera de cada archivo con los ajustes actuales (para la lista). */
export interface RowView {
  summary: string;
  estimate: number | null;
  notes: string[];
  warnings: string[];
}
