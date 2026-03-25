import { Hono } from 'hono';
import { Env } from '../types';
import * as db from '../db/queries';

const todos = new Hono<{ Bindings: Env }>();

// Add a new todo to a meeting
todos.post('/', async (c) => {
  const body = await c.req.json<{
    meeting_id: number;
    description: string;
    assignee?: string;
    deadline?: string;
  }>();

  if (!body.meeting_id || !body.description) {
    return c.json({ error: 'meeting_id and description are required' }, 400);
  }

  const id = await db.createTodo(c.env.DB, {
    meeting_id: body.meeting_id,
    description: body.description,
    assignee: body.assignee || null,
    deadline: body.deadline || null,
  });

  return c.json({ id });
});

// Update a todo
todos.put('/:id', async (c) => {
  const id = parseInt(c.req.param('id'));
  const body = await c.req.json();

  await db.updateTodo(c.env.DB, id, {
    description: body.description,
    assignee: body.assignee,
    deadline: body.deadline,
    is_done: body.is_done,
    remind_on: body.remind_on,
  });

  return c.json({ ok: true });
});

// Delete a todo
todos.delete('/:id', async (c) => {
  const id = parseInt(c.req.param('id'));
  await db.deleteTodo(c.env.DB, id);
  return c.json({ ok: true });
});

export { todos };
