/**
 * Multi-tab-aware in-memory presence store scoped strictly per workspace.
 *
 * Deployment note:
 * This implementation targets a single-instance backend deployment.
 * Multi-instance horizontal scaling will require a shared adapter/store such as
 * Redis (`@socket.io/redis-adapter` + Redis presence sets).
 */

const workspacePresence = new Map<string, Map<string, Set<string>>>();
const socketWorkspaces = new Map<string, Set<string>>();

export interface PresenceChangeResult {
  becameOnline?: boolean;
  becameOffline?: boolean;
  onlineUserIds: string[];
}

export function getOnlineUserIds(workspaceId: string): string[] {
  const users = workspacePresence.get(workspaceId);
  if (!users) return [];
  return Array.from(users.keys());
}

export function addPresence(
  workspaceId: string,
  userId: string,
  socketId: string
): PresenceChangeResult {
  let users = workspacePresence.get(workspaceId);
  if (!users) {
    users = new Map<string, Set<string>>();
    workspacePresence.set(workspaceId, users);
  }

  let sockets = users.get(userId);
  const becameOnline = !sockets || sockets.size === 0;
  if (!sockets) {
    sockets = new Set<string>();
    users.set(userId, sockets);
  }
  sockets.add(socketId);

  let wsSet = socketWorkspaces.get(socketId);
  if (!wsSet) {
    wsSet = new Set<string>();
    socketWorkspaces.set(socketId, wsSet);
  }
  wsSet.add(workspaceId);

  return {
    becameOnline,
    onlineUserIds: Array.from(users.keys()),
  };
}

export function removePresence(
  workspaceId: string,
  userId: string,
  socketId: string
): PresenceChangeResult {
  const wsSet = socketWorkspaces.get(socketId);
  if (wsSet) {
    wsSet.delete(workspaceId);
    if (wsSet.size === 0) {
      socketWorkspaces.delete(socketId);
    }
  }

  const users = workspacePresence.get(workspaceId);
  if (!users) {
    return { becameOffline: false, onlineUserIds: [] };
  }

  const sockets = users.get(userId);
  if (!sockets) {
    return { becameOffline: false, onlineUserIds: Array.from(users.keys()) };
  }

  sockets.delete(socketId);
  let becameOffline = false;
  if (sockets.size === 0) {
    users.delete(userId);
    becameOffline = true;
  }

  if (users.size === 0) {
    workspacePresence.delete(workspaceId);
  }

  return {
    becameOffline,
    onlineUserIds: users.size > 0 ? Array.from(users.keys()) : [],
  };
}

export function removeSocketFromAllWorkspaces(
  userId: string,
  socketId: string
): Array<{ workspaceId: string; becameOffline: boolean; onlineUserIds: string[] }> {
  const wsSet = socketWorkspaces.get(socketId);
  if (!wsSet || wsSet.size === 0) {
    return [];
  }

  const results: Array<{ workspaceId: string; becameOffline: boolean; onlineUserIds: string[] }> =
    [];
  for (const workspaceId of Array.from(wsSet)) {
    const res = removePresence(workspaceId, userId, socketId);
    results.push({
      workspaceId,
      becameOffline: Boolean(res.becameOffline),
      onlineUserIds: res.onlineUserIds,
    });
  }
  return results;
}

export function clearAllPresence(): void {
  workspacePresence.clear();
  socketWorkspaces.clear();
}
