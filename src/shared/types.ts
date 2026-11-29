export type VideoStatus = "processing" | "completed" | "failed";

export interface VideoData {
  id: string;
  url: string;
  title: string;
  summary: string;
  screenshotUrl: string;
  videoUrl?: string | null;
  status: VideoStatus;
  createdAt: string;
  updatedAt: string;
  prompt?: string | null;
  error?: string | null;
  veoOperationId?: string | null;
  parentId?: string | null;
  version?: number;
}

export interface VideoCounts {
  total: number;
  completed: number;
  processing: number;
  failed: number;
  remixes: number;
}

export interface VideosListResponse {
  videos: VideoData[];
  total: number;
  counts: VideoCounts;
}

export interface VideoDetailResponse {
  video: VideoData;
  versions: VideoData[];
}

export interface GenerateVideoRequest {
  url: string;
  prompt?: string;
}

export interface GenerateVideoResponse {
  id: string;
  status: VideoStatus;
  message: string;
}

export interface CronRun {
  id: string;
  jobType: string;
  status: string;
  processedCount: number;
  skippedCount: number;
  errorCount: number;
  details: string | null;
  startedAt: string;
  finishedAt: string | null;
}
