import { Env } from '../types';
import { archiveDoneTodos } from '../db/queries';

export async function runCronJob(env: Env): Promise<void> {
  // Archive completed todos at end of day
  await archiveDoneTodos(env.DB);
}
