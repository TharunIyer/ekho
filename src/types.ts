export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  PASSWORD_HASH: string;
  JWT_SECRET: string;
  ANTHROPIC_API_KEY: string;
}

export interface MeetingRow {
  id: number;
  title: string;
  meeting_date: string;
  meeting_time: string | null;
  attendees: string | null;
  summary: string | null;
  context: string | null;
  key_points: string | null;
  decisions: string | null;
  risks: string | null;
  open_questions: string | null;
  raw_transcript: string | null;
  tags: string | null;
  template: string | null;
  share_token: string | null;
  share_expires: string | null;
  status: string | null;
  pinned: number;
  created_at: string;
  updated_at: string;
}

export interface TodoRow {
  id: number;
  meeting_id: number;
  description: string;
  assignee: string | null;
  deadline: string | null;
  priority: string | null;
  is_done: number;
  reminder_sent: number;
  remind_on: string | null;
  archived: number;
  created_at: string;
  updated_at: string;
}

export interface ProcessedMeeting {
  title: string;
  template: string;
  tags: string[];
  attendees: string[];
  summary: string;
  context: string;
  key_points: string[];
  decisions: { decision: string; details: string }[];
  risks: { risk: string; mitigation: string }[];
  open_questions: string[];
  todos: {
    description: string;
    assignee: string | null;
    priority: string;
    deadline: string | null;
  }[];
}
