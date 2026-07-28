/**
 * Tusk agent-run edge function — thin streaming proxy.
 *
 * Receives a POST with { conversationId, message } and a valid JWT.
 * Verifies the JWT, then forwards the body + auth headers to the Python
 * agent service (AGENT_SERVICE_URL/agent/run) and pipes the SSE byte
 * stream straight back to the client, unbuffered.
 *
 * Env vars (auto-available): SUPABASE_URL, SUPABASE_ANON_KEY,
 *   AGENT_SERVICE_URL
 */

import { createClient } from '@supabase/supabase-js';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL')!;
const SUPABASE_ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY')!;
const AGENT_SERVICE_URL = Deno.env.get('AGENT_SERVICE_URL')!;

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

Deno.serve(async (req: Request) => {
  // Handle CORS preflight.
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  if (req.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'Method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    });
  }

  // Extract JWT from Authorization header.
  const authHeader = req.headers.get('Authorization') ?? '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
  if (!token) {
    return new Response(JSON.stringify({ error: 'Missing Authorization header' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    });
  }

  // Verify the JWT and get the user ID.
  const authClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: authError } = await authClient.auth.getUser(token);
  if (authError || !userData.user) {
    return new Response(JSON.stringify({ error: 'Invalid or expired token' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json', ...corsHeaders },
    });
  }

  // Forward the request body to the Python agent service.
  const body = await req.text();
  const upstream = await fetch(`${AGENT_SERVICE_URL}/agent/run`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-tusk-user-id': userData.user.id,
      'x-tusk-jwt': token,
      'Accept': 'text/event-stream',
    },
    body,
  });

  // Pipe the upstream SSE stream straight back, unbuffered.
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
      ...corsHeaders,
    },
  });
});
