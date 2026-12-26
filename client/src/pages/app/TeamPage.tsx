import { useCallback, useEffect, useState, type FormEvent } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  MailPlus,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Input, Select } from '../../components/ui/Input';
import { ConfirmDialog, Modal } from '../../components/ui/Modal';
import { Avatar, Badge, Card, EmptyState, Skeleton } from '../../components/ui/Primitives';
import { useAuth } from '../../context/AuthContext';
import { useSocket } from '../../context/SocketContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/api';
import { workspaceApi } from '../../services/endpoints';
import type {
  InvitationRole,
  InvitationStatus,
  WorkspaceInvitation,
  WorkspaceMember,
  WorkspaceRole,
} from '../../types';

const roleBadgeVariant: Record<WorkspaceRole, 'slate' | 'blue' | 'neutral'> = {
  OWNER: 'slate',
  ADMIN: 'blue',
  MEMBER: 'neutral',
};

const inviteStatusVariant: Record<InvitationStatus, 'amber' | 'emerald' | 'rose' | 'neutral'> = {
  PENDING: 'amber',
  ACCEPTED: 'emerald',
  REVOKED: 'rose',
  EXPIRED: 'neutral',
};

export function TeamPage() {
  const { user, activeWorkspace, refreshSession } = useAuth();
  const { onlineUserIds } = useSocket();
  const { success, error: showError } = useToast();
  const onlineSet = new Set(onlineUserIds);

  const [members, setMembers] = useState<WorkspaceMember[]>([]);
  const [invitations, setInvitations] = useState<WorkspaceInvitation[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Invite modal
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<InvitationRole>('MEMBER');
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviting, setInviting] = useState(false);
  const [lastDevLink, setLastDevLink] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  // Remove member confirm dialog
  const [memberToRemove, setMemberToRemove] = useState<WorkspaceMember | null>(null);
  const [removing, setRemoving] = useState(false);

  // Revoke invitation confirm dialog
  const [inviteToRevoke, setInviteToRevoke] = useState<WorkspaceInvitation | null>(null);
  const [revoking, setRevoking] = useState(false);

  const workspaceId = activeWorkspace?.id;
  const isOwner = activeWorkspace?.role === 'OWNER';
  const canManageTeam = isOwner || activeWorkspace?.role === 'ADMIN';

  const loadData = useCallback(async () => {
    if (!workspaceId) return;
    setIsLoading(true);
    setLoadError(null);
    try {
      const membersRes = await workspaceApi.listMembers(workspaceId);
      setMembers(membersRes.data.members);
      if (canManageTeam) {
        const invRes = await workspaceApi.listInvitations(workspaceId);
        setInvitations(invRes.data.invitations);
      } else {
        setInvitations([]);
      }
    } catch (err) {
      setLoadError(err instanceof ApiError ? err.message : 'Unable to load team members.');
    } finally {
      setIsLoading(false);
    }
  }, [workspaceId, canManageTeam]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const activePendingCount = invitations.filter((inv) => inv.status === 'PENDING').length;
  const maxMembers = activeWorkspace?.limits.maxMembersPerWorkspace ?? 5;
  const usedSlots = members.length + activePendingCount;

  async function handleInviteSubmit(event: FormEvent) {
    event.preventDefault();
    if (!activeWorkspace) return;
    setInviteError(null);
    setLastDevLink(null);
    setCopiedLink(false);
    setInviting(true);
    try {
      const res = await workspaceApi.createInvitation(activeWorkspace.id, {
        email: inviteEmail.trim(),
        role: isOwner ? inviteRole : 'MEMBER',
      });
      setInvitations((prev) => [res.data.invitation, ...prev]);
      setInviteEmail('');
      setInviteRole('MEMBER');
      if (res.data.devInviteUrl) {
        setLastDevLink(res.data.devInviteUrl);
        success('Invitation created', 'Development invite link is ready to copy below.');
      } else {
        setInviteOpen(false);
        success('Invitation created', `Invitation recorded for ${res.data.invitation.email}.`);
      }
    } catch (err) {
      setInviteError(err instanceof ApiError ? err.message : 'Unable to create invitation.');
    } finally {
      setInviting(false);
    }
  }

  async function handleCopyDevLink() {
    if (!lastDevLink) return;
    try {
      await navigator.clipboard.writeText(lastDevLink);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      showError('Copy failed', 'Please copy the link manually.');
    }
  }

  async function handleRoleChange(member: WorkspaceMember, newRole: InvitationRole) {
    if (!activeWorkspace || member.role === newRole) return;
    try {
      const res = await workspaceApi.updateMemberRole(activeWorkspace.id, member.id, newRole);
      setMembers((prev) => prev.map((m) => (m.id === member.id ? res.data.member : m)));
      success('Role updated', `${member.name} is now ${newRole}.`);
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Could not update role.');
    }
  }

  async function handleRemoveMember() {
    if (!activeWorkspace || !memberToRemove) return;
    setRemoving(true);
    try {
      await workspaceApi.removeMember(activeWorkspace.id, memberToRemove.id);
      setMembers((prev) => prev.filter((m) => m.id !== memberToRemove.id));
      await refreshSession();
      success('Member removed', `${memberToRemove.name} was removed from this workspace.`);
      setMemberToRemove(null);
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Could not remove member.');
    } finally {
      setRemoving(false);
    }
  }

  async function handleRevokeInvite() {
    if (!activeWorkspace || !inviteToRevoke) return;
    setRevoking(true);
    try {
      await workspaceApi.revokeInvitation(activeWorkspace.id, inviteToRevoke.id);
      setInvitations((prev) =>
        prev.map((inv) =>
          inv.id === inviteToRevoke.id
            ? { ...inv, status: 'REVOKED', revokedAt: new Date().toISOString() }
            : inv
        )
      );
      success('Invitation revoked', `The invitation for ${inviteToRevoke.email} is no longer valid.`);
      setInviteToRevoke(null);
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Could not revoke invitation.');
    } finally {
      setRevoking(false);
    }
  }

  function canRemoveMember(member: WorkspaceMember): boolean {
    if (member.role === 'OWNER') return false;
    if (member.userId === user?.id) return false;
    if (isOwner) return true;
    return activeWorkspace?.role === 'ADMIN' && member.role === 'MEMBER';
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">Team Members</h1>
          <p className="mt-1 text-sm text-slate-500">
            Manage roles, invitations, and access for{' '}
            <strong className="text-slate-700">{activeWorkspace?.name}</strong>.
          </p>
        </div>

        {canManageTeam && (
          <Button
            size="sm"
            leftIcon={<UserPlus className="h-4 w-4" />}
            onClick={() => {
              setInviteError(null);
              setLastDevLink(null);
              setCopiedLink(false);
              setInviteOpen(true);
            }}
          >
            Invite member
          </Button>
        )}
      </div>

      {/* Quota Bar */}
      <Card className="p-5">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-2.5">
            <Users className="h-4 w-4 text-blue-600" />
            <span className="text-sm font-semibold text-slate-900">Seat usage</span>
            <Badge variant="blue">{activeWorkspace?.plan ?? 'FREE'} plan</Badge>
          </div>
          <span className="text-xs font-medium text-slate-600">
            {members.length} active
            {canManageTeam && activePendingCount > 0 ? ` + ${activePendingCount} pending` : ''} of{' '}
            {maxMembers} seats
          </span>
        </div>
        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-100">
          <div
            className={`h-2 rounded-full transition-all ${
              usedSlots >= maxMembers ? 'bg-amber-500' : 'bg-blue-600'
            }`}
            style={{ width: `${Math.min(100, (usedSlots / Math.max(1, maxMembers)) * 100)}%` }}
          />
        </div>
      </Card>

      {loadError && (
        <div
          role="alert"
          className="flex items-center gap-2.5 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700"
        >
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Members Table */}
      <Card padded={false} className="overflow-hidden">
        <div className="border-b border-slate-200/80 px-6 py-4">
          <h2 className="text-sm font-semibold text-slate-900">
            Members ({members.length})
          </h2>
        </div>

        {isLoading ? (
          <div className="space-y-3 p-6">
            {[1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 w-full" />
            ))}
          </div>
        ) : members.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Users className="h-5 w-5" />}
              title="No members yet"
              description="Invite teammates to collaborate on projects and tasks."
            />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-6 py-3">Member</th>
                  <th className="px-6 py-3">Role</th>
                  <th className="px-6 py-3">Joined</th>
                  {canManageTeam && <th className="px-6 py-3 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {members.map((member) => {
                  const isOnline = onlineSet.has(member.userId);
                  return (
                  <tr key={member.id} className="hover:bg-slate-50/60">
                    <td className="px-6 py-3.5">
                      <div className="flex items-center gap-3">
                        <div className="relative shrink-0">
                          <Avatar name={member.name} color={member.avatarColor} size="sm" />
                          <span
                            aria-label={isOnline ? `${member.name} is online` : `${member.name} is offline`}
                            title={isOnline ? 'Online' : 'Offline'}
                            className={`absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full ring-2 ring-white ${
                              isOnline ? 'bg-emerald-500' : 'bg-slate-300'
                            }`}
                          />
                        </div>
                        <div className="min-w-0">
                          <p className="truncate font-medium text-slate-900">
                            {member.name}
                            {member.userId === user?.id && (
                              <span className="ml-1.5 text-xs font-normal text-slate-400">
                                (you)
                              </span>
                            )}
                          </p>
                          <p className="truncate text-xs text-slate-500">
                            {member.email}
                            {member.jobTitle ? ` · ${member.jobTitle}` : ''}
                            <span
                              className={`ml-1.5 font-medium ${
                                isOnline ? 'text-emerald-600' : 'text-slate-400'
                              }`}
                            >
                              · {isOnline ? 'Online' : 'Offline'}
                            </span>
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="px-6 py-3.5">
                      {isOwner && member.role !== 'OWNER' ? (
                        <select
                          aria-label={`Role for ${member.name}`}
                          value={member.role}
                          onChange={(e) =>
                            handleRoleChange(member, e.target.value as InvitationRole)
                          }
                          className="h-8 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20"
                        >
                          <option value="ADMIN">ADMIN</option>
                          <option value="MEMBER">MEMBER</option>
                        </select>
                      ) : (
                        <Badge variant={roleBadgeVariant[member.role]}>{member.role}</Badge>
                      )}
                    </td>
                    <td className="px-6 py-3.5 text-xs text-slate-500">
                      {new Date(member.joinedAt).toLocaleDateString()}
                    </td>
                    {canManageTeam && (
                      <td className="px-6 py-3.5 text-right">
                        {canRemoveMember(member) ? (
                          <button
                            type="button"
                            onClick={() => setMemberToRemove(member)}
                            aria-label={`Remove ${member.name}`}
                            className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-600 transition-colors hover:bg-rose-50"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                            Remove
                          </button>
                        ) : (
                          <span className="text-xs text-slate-300">—</span>
                        )}
                      </td>
                    )}
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Invitations List (OWNER & ADMIN only) */}
      {canManageTeam && (
        <Card padded={false} className="overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-200/80 px-6 py-4">
            <h2 className="text-sm font-semibold text-slate-900">
              Invitations ({invitations.length})
            </h2>
            <span className="text-xs text-slate-500">Links expire after 7 days · Single-use</span>
          </div>

          {invitations.length === 0 ? (
            <div className="p-6 text-center text-sm text-slate-500">
              No invitations sent yet. Use <strong>Invite member</strong> above to generate a
              secure workspace invite link.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-b border-slate-100 bg-slate-50/70 text-xs font-semibold uppercase tracking-wide text-slate-500">
                  <tr>
                    <th className="px-6 py-3">Email</th>
                    <th className="px-6 py-3">Role</th>
                    <th className="px-6 py-3">Status</th>
                    <th className="px-6 py-3">Expires</th>
                    <th className="px-6 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {invitations.map((inv) => {
                    const canRevoke =
                      inv.status === 'PENDING' && (isOwner || inv.role === 'MEMBER');
                    return (
                      <tr key={inv.id} className="hover:bg-slate-50/60">
                        <td className="px-6 py-3">
                          <p className="font-medium text-slate-900">{inv.email}</p>
                          <p className="text-xs text-slate-500">Invited by {inv.invitedByName}</p>
                        </td>
                        <td className="px-6 py-3">
                          <Badge variant={roleBadgeVariant[inv.role]}>{inv.role}</Badge>
                        </td>
                        <td className="px-6 py-3">
                          <Badge variant={inviteStatusVariant[inv.status]}>{inv.status}</Badge>
                        </td>
                        <td className="px-6 py-3 text-xs text-slate-500">
                          {new Date(inv.expiresAt).toLocaleDateString()}
                        </td>
                        <td className="px-6 py-3 text-right">
                          {canRevoke ? (
                            <button
                              type="button"
                              onClick={() => setInviteToRevoke(inv)}
                              className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-100 hover:text-rose-600"
                            >
                              <XCircle className="h-3.5 w-3.5" />
                              Revoke
                            </button>
                          ) : (
                            <span className="text-xs text-slate-300">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {/* Invite Member Modal */}
      <Modal
        isOpen={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Invite a team member"
        description="Creates a single-use, 7-day invitation link tied to the recipient's email address."
      >
        <form onSubmit={handleInviteSubmit} className="space-y-4">
          {inviteError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{inviteError}</span>
            </div>
          )}

          <Input
            name="inviteEmail"
            type="email"
            label="Teammate's email"
            placeholder="teammate@company.com"
            required
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
          />

          <Select
            name="inviteRole"
            label="Role"
            value={isOwner ? inviteRole : 'MEMBER'}
            disabled={!isOwner}
            onChange={(e) => setInviteRole(e.target.value as InvitationRole)}
            hint={
              isOwner
                ? 'Admins can manage projects and invite Members. Members work on assigned projects and tasks.'
                : 'Admins can invite Members. Only the workspace Owner can invite Admins.'
            }
          >
            <option value="MEMBER">MEMBER</option>
            {isOwner && <option value="ADMIN">ADMIN</option>}
          </Select>

          {lastDevLink && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3.5 text-xs text-amber-900">
              <p className="font-semibold">DEV MODE — No real email was sent</p>
              <p className="mt-1 text-amber-800">
                Share this single-use invitation link with the invited email address to test
                acceptance locally:
              </p>
              <div className="mt-2 flex items-center gap-2">
                <input
                  readOnly
                  value={lastDevLink}
                  aria-label="Development invitation link"
                  className="h-8 flex-1 rounded-md border border-amber-300 bg-white px-2 text-[11px] text-slate-700"
                />
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleCopyDevLink}
                  leftIcon={copiedLink ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                >
                  {copiedLink ? 'Copied' : 'Copy'}
                </Button>
              </div>
            </div>
          )}

          <div className="flex justify-end gap-2.5 pt-2">
            <Button type="button" variant="outline" onClick={() => setInviteOpen(false)}>
              Close
            </Button>
            <Button
              type="submit"
              isLoading={inviting}
              leftIcon={<MailPlus className="h-4 w-4" />}
            >
              Send invitation
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        isOpen={Boolean(memberToRemove)}
        onClose={() => setMemberToRemove(null)}
        onConfirm={handleRemoveMember}
        isLoading={removing}
        title="Remove team member?"
        description={`Remove ${memberToRemove?.name ?? 'this member'} from ${activeWorkspace?.name ?? 'this workspace'}? Their assigned tasks will become unassigned and they will lose access immediately.`}
        confirmLabel="Remove member"
      />

      <ConfirmDialog
        isOpen={Boolean(inviteToRevoke)}
        onClose={() => setInviteToRevoke(null)}
        onConfirm={handleRevokeInvite}
        isLoading={revoking}
        title="Revoke invitation?"
        description={`Revoke the pending invitation for ${inviteToRevoke?.email ?? ''}? The link will stop working immediately.`}
        confirmLabel="Revoke invitation"
      />
    </div>
  );
}
