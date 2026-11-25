const presence = new Map<
  string,
  { user_id: string; user_name: string; entity_id: string; last_seen: number }
>();

export function touchPresence(input: {
  project_id: string;
  user_id: string;
  user_name: string;
  entity_id: string;
}) {
  const key = `${input.project_id}:${input.user_id}:${input.entity_id}`;
  presence.set(key, {
    user_id: input.user_id,
    user_name: input.user_name,
    entity_id: input.entity_id,
    last_seen: Date.now(),
  });
}

export function listPresence(projectId: string, entityId?: string) {
  const cutoff = Date.now() - 60_000;
  const rows = [...presence.values()].filter((p) => p.last_seen >= cutoff);
  // Filter by project via key scan
  return [...presence.entries()]
    .filter(([k, v]) => k.startsWith(`${projectId}:`) && v.last_seen >= cutoff)
    .filter(([, v]) => (entityId ? v.entity_id === entityId : true))
    .map(([, v]) => v);
}
