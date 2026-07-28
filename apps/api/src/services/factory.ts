/**
 * Service factory. Always returns a Supabase-backed TaskService in production.
 * Tests can inject a custom service via `setTaskServiceForTests`.
 */

import type { TaskService } from '@ai-task-os/shared';
import { adminClient } from '../supabase';
import { SupabaseTaskService } from './supabase-task-service';

let testService: TaskService | null = null;

export function getTaskService(): TaskService {
  if (testService) return testService;
  return new SupabaseTaskService(adminClient);
}

/** Test-only: inject a mock service (e.g. InMemoryTaskService). */
export function setTaskServiceForTests(service: TaskService | null): void {
  testService = service;
}
