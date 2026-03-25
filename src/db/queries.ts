import { MeetingRow, TodoRow } from '../types';

export async function listMeetings(db: D1Database): Promise<MeetingRow[]> {
  const result = await db
    .prepare('SELECT id, title, meeting_date, meeting_time, attendees, tags, template, status, pinned, created_at FROM meetings ORDER BY pinned DESC, meeting_date DESC, created_at DESC')
    .all<MeetingRow>();
  return result.results;
}

export async function getMeeting(db: D1Database, id: number): Promise<MeetingRow | null> {
  return db.prepare('SELECT * FROM meetings WHERE id = ?').bind(id).first<MeetingRow>();
}

export async function getMeetingByShareToken(db: D1Database, token: string): Promise<MeetingRow | null> {
  return db.prepare("SELECT * FROM meetings WHERE share_token = ? AND share_expires > datetime('now')").bind(token).first<MeetingRow>();
}

export async function getDashboardStats(db: D1Database, today: string, tomorrow: string): Promise<{ open_todos: number; due_soon: number; meetings_this_week: number }> {
  const openResult = await db.prepare('SELECT COUNT(*) as cnt FROM todos WHERE is_done = 0').first<{ cnt: number }>();
  const dueResult = await db.prepare('SELECT COUNT(*) as cnt FROM todos WHERE is_done = 0 AND deadline IS NOT NULL AND deadline <= ?').bind(tomorrow).first<{ cnt: number }>();
  const weekAgo = new Date(new Date(today + 'T00:00:00Z').getTime() - 7 * 86400000).toISOString().split('T')[0];
  const weekResult = await db.prepare('SELECT COUNT(*) as cnt FROM meetings WHERE meeting_date >= ?').bind(weekAgo).first<{ cnt: number }>();
  return {
    open_todos: openResult?.cnt || 0,
    due_soon: dueResult?.cnt || 0,
    meetings_this_week: weekResult?.cnt || 0,
  };
}

// Create a pending meeting (for background processing)
export async function createPendingMeeting(
  db: D1Database,
  data: { meeting_date: string; raw_transcript: string; tags: string; template: string }
): Promise<number> {
  const result = await db
    .prepare("INSERT INTO meetings (title, meeting_date, raw_transcript, tags, template, status) VALUES ('Processing...', ?, ?, ?, ?, 'processing')")
    .bind(data.meeting_date, data.raw_transcript, data.tags, data.template)
    .run();
  return result.meta.last_row_id as number;
}

// Finalize a processed meeting
export async function finalizeMeeting(
  db: D1Database,
  id: number,
  data: {
    title: string;
    attendees: string;
    summary: string;
    context: string;
    key_points: string;
    decisions: string;
    risks: string;
    open_questions: string;
    mind_map?: string;
  }
): Promise<void> {
  await db.prepare(
    "UPDATE meetings SET title = ?, attendees = ?, summary = ?, context = ?, key_points = ?, decisions = ?, risks = ?, open_questions = ?, mind_map = ?, status = 'ready', updated_at = datetime('now') WHERE id = ?"
  ).bind(
    data.title, data.attendees, data.summary, data.context,
    data.key_points, data.decisions, data.risks, data.open_questions,
    data.mind_map || null, id
  ).run();
}

export async function failMeeting(db: D1Database, id: number, error: string): Promise<void> {
  await db.prepare("UPDATE meetings SET title = ?, status = 'failed', updated_at = datetime('now') WHERE id = ?")
    .bind(`Failed: ${error.slice(0, 100)}`, id).run();
}

export async function updateMeeting(
  db: D1Database,
  id: number,
  data: {
    title?: string;
    attendees?: string;
    summary?: string;
    context?: string;
    key_points?: string;
    decisions?: string;
    risks?: string;
    open_questions?: string;
    tags?: string;
    share_token?: string | null;
    share_expires?: string | null;
  }
): Promise<void> {
  const fields: string[] = [];
  const values: unknown[] = [];

  if (data.title !== undefined) { fields.push('title = ?'); values.push(data.title); }
  if (data.attendees !== undefined) { fields.push('attendees = ?'); values.push(data.attendees); }
  if (data.summary !== undefined) { fields.push('summary = ?'); values.push(data.summary); }
  if (data.context !== undefined) { fields.push('context = ?'); values.push(data.context); }
  if (data.key_points !== undefined) { fields.push('key_points = ?'); values.push(data.key_points); }
  if (data.decisions !== undefined) { fields.push('decisions = ?'); values.push(data.decisions); }
  if (data.risks !== undefined) { fields.push('risks = ?'); values.push(data.risks); }
  if (data.open_questions !== undefined) { fields.push('open_questions = ?'); values.push(data.open_questions); }
  if (data.tags !== undefined) { fields.push('tags = ?'); values.push(data.tags); }
  if (data.share_token !== undefined) { fields.push('share_token = ?'); values.push(data.share_token); }
  if (data.share_expires !== undefined) { fields.push('share_expires = ?'); values.push(data.share_expires); }

  if (fields.length === 0) return;
  fields.push("updated_at = datetime('now')");
  values.push(id);

  await db.prepare(`UPDATE meetings SET ${fields.join(', ')} WHERE id = ?`).bind(...values).run();
}

export async function deleteMeeting(db: D1Database, id: number): Promise<void> {
  await db.prepare('DELETE FROM todos WHERE meeting_id = ?').bind(id).run();
  await db.prepare('DELETE FROM meetings WHERE id = ?').bind(id).run();
}

export async function getTodos(db: D1Database, meetingId: number): Promise<TodoRow[]> {
  const result = await db
    .prepare('SELECT * FROM todos WHERE meeting_id = ? AND archived = 0 ORDER BY is_done ASC, id ASC')
    .bind(meetingId)
    .all<TodoRow>();
  return result.results;
}

export async function getArchivedTodos(db: D1Database, meetingId: number): Promise<TodoRow[]> {
  const result = await db
    .prepare('SELECT * FROM todos WHERE meeting_id = ? AND archived = 1 ORDER BY updated_at DESC')
    .bind(meetingId)
    .all<TodoRow>();
  return result.results;
}

export async function createTodo(
  db: D1Database,
  data: { meeting_id: number; description: string; assignee: string | null; deadline: string | null; priority?: string }
): Promise<number> {
  const result = await db
    .prepare('INSERT INTO todos (meeting_id, description, assignee, deadline, priority) VALUES (?, ?, ?, ?, ?)')
    .bind(data.meeting_id, data.description, data.assignee, data.deadline, data.priority || 'medium')
    .run();
  return result.meta.last_row_id as number;
}

export async function updateTodo(
  db: D1Database,
  id: number,
  data: { description?: string; assignee?: string | null; deadline?: string | null; priority?: string; is_done?: number; remind_on?: string | null }
): Promise<void> {
  const fields: string[] = [];
  const values: unknown[] = [];

  if (data.description !== undefined) { fields.push('description = ?'); values.push(data.description); }
  if (data.assignee !== undefined) { fields.push('assignee = ?'); values.push(data.assignee); }
  if (data.deadline !== undefined) { fields.push('deadline = ?'); values.push(data.deadline); }
  if (data.priority !== undefined) { fields.push('priority = ?'); values.push(data.priority); }
  if (data.is_done !== undefined) { fields.push('is_done = ?'); values.push(data.is_done); }
  if (data.remind_on !== undefined) { fields.push('remind_on = ?'); values.push(data.remind_on); }

  if (fields.length === 0) return;
  fields.push("updated_at = datetime('now')");
  values.push(id);

  await db.prepare(`UPDATE todos SET ${fields.join(', ')} WHERE id = ?`).bind(...values).run();
}

export async function deleteTodo(db: D1Database, id: number): Promise<void> {
  await db.prepare('DELETE FROM todos WHERE id = ?').bind(id).run();
}

export async function getAllOpenTodos(db: D1Database): Promise<(TodoRow & { meeting_title: string; meeting_id: number })[]> {
  const result = await db.prepare(
    `SELECT t.*, m.title as meeting_title FROM todos t
     JOIN meetings m ON t.meeting_id = m.id
     WHERE t.is_done = 0 AND t.archived = 0 ORDER BY t.deadline ASC NULLS LAST, t.priority DESC`
  ).all<TodoRow & { meeting_title: string; meeting_id: number }>();
  return result.results;
}

export async function getDueSoonTodos(db: D1Database, tomorrow: string): Promise<(TodoRow & { meeting_title: string; meeting_id: number })[]> {
  const result = await db.prepare(
    `SELECT t.*, m.title as meeting_title FROM todos t
     JOIN meetings m ON t.meeting_id = m.id
     WHERE t.is_done = 0 AND t.archived = 0 AND t.deadline IS NOT NULL AND t.deadline <= ?
     ORDER BY t.deadline ASC`
  ).bind(tomorrow).all<TodoRow & { meeting_title: string; meeting_id: number }>();
  return result.results;
}

export async function getCompletedTodos(db: D1Database): Promise<(TodoRow & { meeting_title: string; meeting_id: number })[]> {
  // Show ALL done todos — both archived and recently completed
  const result = await db.prepare(
    `SELECT t.*, m.title as meeting_title FROM todos t
     JOIN meetings m ON t.meeting_id = m.id
     WHERE t.is_done = 1
     ORDER BY t.updated_at DESC`
  ).all<TodoRow & { meeting_title: string; meeting_id: number }>();
  return result.results;
}

export async function archiveDoneTodos(db: D1Database): Promise<number> {
  const result = await db.prepare(
    "UPDATE todos SET archived = 1, updated_at = datetime('now') WHERE is_done = 1 AND archived = 0"
  ).run();
  return result.meta.changes || 0;
}

export async function getTodayReminders(db: D1Database, today: string): Promise<(TodoRow & { meeting_title: string; meeting_id: number })[]> {
  const result = await db.prepare(
    `SELECT t.*, m.title as meeting_title FROM todos t
     JOIN meetings m ON t.meeting_id = m.id
     WHERE t.is_done = 0 AND t.archived = 0
     AND t.remind_on IS NOT NULL AND t.remind_on = ?
     ORDER BY t.deadline ASC`
  ).bind(today).all<TodoRow & { meeting_title: string; meeting_id: number }>();
  return result.results;
}

