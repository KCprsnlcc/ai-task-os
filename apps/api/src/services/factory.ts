/**
 * Service factory. Returns a Supabase-backed TaskService when configured, or an
 * in-memory one (per-user partitioned) in mock mode. In mock mode the same
 * InMemoryTaskService instance is reused across requests so data persists for
 * the dev session.
 */

import type { TaskService } from '@ai-task-os/shared';
import { InMemoryTaskService } from '@ai-task-os/shared/testing';
import { adminClient } from '../supabase';
import { env } from '../env';
import { SupabaseTaskService } from './supabase-task-service';

let mockService: InMemoryTaskService | null = null;

export function getTaskService(): TaskService {
  if (env.mockMode || !adminClient) {
    mockService ??= new InMemoryTaskService();
    return mockService;
  }
  return new SupabaseTaskService(adminClient);
}
