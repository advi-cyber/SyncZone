import { useEffect, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { AlertCircle, Trash2 } from 'lucide-react';
import { Button } from '../../components/ui/Button';
import { Input, Textarea } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { Avatar, Badge, Card } from '../../components/ui/Primitives';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/api';
import { authApi, workspaceApi } from '../../services/endpoints';

export function SettingsPage() {
  const { user, activeWorkspace, setUser, refreshSession } = useAuth();
  const { success, error: showError } = useToast();
  const navigate = useNavigate();

  // Profile form
  const [name, setName] = useState(user?.name ?? '');
  const [jobTitle, setJobTitle] = useState(user?.jobTitle ?? '');
  const [profileSaving, setProfileSaving] = useState(false);

  // Password form
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSaving, setPwdSaving] = useState(false);

  // Workspace settings form
  const [wsName, setWsName] = useState(activeWorkspace?.name ?? '');
  const [wsDescription, setWsDescription] = useState(activeWorkspace?.description ?? '');
  const [wsTimezone, setWsTimezone] = useState(activeWorkspace?.timezone ?? 'UTC');
  const [wsSaving, setWsSaving] = useState(false);

  // Delete account modal
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deletePassword, setDeletePassword] = useState('');
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    setName(user?.name ?? '');
    setJobTitle(user?.jobTitle ?? '');
  }, [user]);

  useEffect(() => {
    setWsName(activeWorkspace?.name ?? '');
    setWsDescription(activeWorkspace?.description ?? '');
    setWsTimezone(activeWorkspace?.timezone ?? 'UTC');
  }, [activeWorkspace]);

  const canEditWorkspace = activeWorkspace?.role === 'OWNER' || activeWorkspace?.role === 'ADMIN';

  async function handleSaveProfile(event: FormEvent) {
    event.preventDefault();
    setProfileSaving(true);
    try {
      const res = await authApi.updateProfile({
        name: name.trim(),
        jobTitle: jobTitle.trim(),
      });
      setUser(res.data.user);
      success('Profile saved', 'Your account details have been updated.');
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Could not update profile.');
    } finally {
      setProfileSaving(false);
    }
  }

  async function handleChangePassword(event: FormEvent) {
    event.preventDefault();
    setPwdError(null);
    if (newPassword !== confirmNewPassword) {
      setPwdError('New passwords do not match.');
      return;
    }
    setPwdSaving(true);
    try {
      await authApi.changePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmNewPassword('');
      success('Password updated', 'Other active sessions have been signed out.');
    } catch (err) {
      setPwdError(err instanceof ApiError ? err.message : 'Unable to change password.');
    } finally {
      setPwdSaving(false);
    }
  }

  async function handleSaveWorkspace(event: FormEvent) {
    event.preventDefault();
    if (!activeWorkspace) return;
    setWsSaving(true);
    try {
      await workspaceApi.update(activeWorkspace.id, {
        name: wsName.trim(),
        description: wsDescription.trim(),
        timezone: wsTimezone.trim() || 'UTC',
      });
      await refreshSession();
      success('Workspace updated', 'Workspace settings have been saved.');
    } catch (err) {
      showError(err instanceof ApiError ? err.message : 'Could not update workspace.');
    } finally {
      setWsSaving(false);
    }
  }

  async function handleDeleteAccount(event: FormEvent) {
    event.preventDefault();
    setDeleteError(null);
    setDeleting(true);
    try {
      await authApi.deleteAccount({ password: deletePassword });
      setUser(null);
      setDeleteOpen(false);
      navigate('/', { replace: true });
      success('Account deleted', 'Your account and solo workspaces have been removed.');
    } catch (err) {
      setDeleteError(err instanceof ApiError ? err.message : 'Unable to delete account.');
    } finally {
      setDeleting(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">Account & Settings</h1>
        <p className="mt-1 text-sm text-slate-500">
          Manage your profile, password, active workspace, and account security.
        </p>
      </div>

      {/* Profile Settings */}
      <Card>
        <div className="flex items-center gap-4 border-b border-slate-100 pb-5">
          <Avatar name={user?.name ?? 'User'} color={user?.avatarColor} size="lg" />
          <div>
            <h2 className="text-base font-semibold text-slate-900">Profile</h2>
            <p className="text-xs text-slate-500">{user?.email}</p>
          </div>
        </div>
        <form onSubmit={handleSaveProfile} className="mt-5 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              name="name"
              label="Full name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <Input
              name="jobTitle"
              label="Role / job title"
              placeholder="e.g., Frontend Engineer"
              value={jobTitle}
              onChange={(e) => setJobTitle(e.target.value)}
            />
          </div>
          <div className="flex justify-end">
            <Button type="submit" isLoading={profileSaving}>
              Save profile
            </Button>
          </div>
        </form>
      </Card>

      {/* Workspace Settings */}
      {activeWorkspace && (
        <Card>
          <div className="flex items-center justify-between border-b border-slate-100 pb-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">Workspace settings</h2>
              <p className="text-xs text-slate-500">
                Active workspace slug: <code>{activeWorkspace.slug}</code>
              </p>
            </div>
            <Badge variant="neutral">{activeWorkspace.role}</Badge>
          </div>
          <form onSubmit={handleSaveWorkspace} className="mt-5 space-y-4">
            <Input
              name="wsName"
              label="Workspace name"
              required
              disabled={!canEditWorkspace}
              value={wsName}
              onChange={(e) => setWsName(e.target.value)}
            />
            <Textarea
              name="wsDescription"
              label="Description"
              disabled={!canEditWorkspace}
              value={wsDescription}
              onChange={(e) => setWsDescription(e.target.value)}
            />
            <div>
              <label
                htmlFor="ws-timezone"
                className="mb-1.5 block text-xs font-medium text-slate-700"
              >
                Workspace timezone (IANA)
              </label>
              <input
                id="ws-timezone"
                name="wsTimezone"
                list="common-iana-timezones"
                disabled={!canEditWorkspace}
                value={wsTimezone}
                onChange={(e) => setWsTimezone(e.target.value)}
                placeholder="e.g., UTC, Asia/Kolkata, America/New_York"
                className="h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 disabled:bg-slate-50 disabled:text-slate-500"
              />
              <datalist id="common-iana-timezones">
                <option value="UTC" />
                <option value="Asia/Kolkata" />
                <option value="Asia/Singapore" />
                <option value="Asia/Tokyo" />
                <option value="Europe/London" />
                <option value="Europe/Berlin" />
                <option value="America/New_York" />
                <option value="America/Chicago" />
                <option value="America/Denver" />
                <option value="America/Los_Angeles" />
                <option value="Australia/Sydney" />
              </datalist>
              <p className="mt-1 text-[11px] text-slate-500">
                Determines the daily calendar date for async standups. Existing submissions keep
                their original timezone snapshot.
              </p>
            </div>
            {canEditWorkspace ? (
              <div className="flex justify-end">
                <Button type="submit" isLoading={wsSaving}>
                  Save workspace
                </Button>
              </div>
            ) : (
              <p className="text-xs text-slate-500">
                Only workspace Owners and Admins can update workspace settings.
              </p>
            )}
          </form>
        </Card>
      )}

      {/* Password Change */}
      <Card>
        <div className="border-b border-slate-100 pb-4">
          <h2 className="text-base font-semibold text-slate-900">Password & security</h2>
          <p className="text-xs text-slate-500">
            Changing your password automatically signs out other active sessions.
          </p>
        </div>
        <form onSubmit={handleChangePassword} className="mt-5 space-y-4">
          {pwdError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{pwdError}</span>
            </div>
          )}
          <Input
            name="currentPassword"
            type="password"
            label="Current password"
            autoComplete="current-password"
            required
            value={currentPassword}
            onChange={(e) => setCurrentPassword(e.target.value)}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <Input
              name="newPassword"
              type="password"
              label="New password"
              autoComplete="new-password"
              required
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
            <Input
              name="confirmNewPassword"
              type="password"
              label="Confirm new password"
              autoComplete="new-password"
              required
              value={confirmNewPassword}
              onChange={(e) => setConfirmNewPassword(e.target.value)}
            />
          </div>
          <div className="flex justify-end">
            <Button type="submit" isLoading={pwdSaving}>
              Update password
            </Button>
          </div>
        </form>
      </Card>

      {/* Danger Zone: Account Deletion */}
      <Card className="border-rose-200">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-rose-700">Delete account</h2>
            <p className="mt-1 text-xs text-slate-600">
              Permanently deletes your SyncZone account and any workspaces where you are the only
              member. Workspaces with other members must have ownership transferred first.
            </p>
          </div>
          <Button
            variant="danger"
            size="sm"
            leftIcon={<Trash2 className="h-4 w-4" />}
            onClick={() => {
              setDeletePassword('');
              setDeleteError(null);
              setDeleteOpen(true);
            }}
          >
            Delete account
          </Button>
        </div>
      </Card>

      <Modal
        isOpen={deleteOpen}
        onClose={() => setDeleteOpen(false)}
        title="Confirm account deletion"
        description="This action cannot be undone. Enter your password to permanently delete your account."
        maxWidthClass="max-w-md"
      >
        <form onSubmit={handleDeleteAccount} className="space-y-4">
          {deleteError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{deleteError}</span>
            </div>
          )}
          <Input
            name="deletePassword"
            type="password"
            label="Current password"
            required
            value={deletePassword}
            onChange={(e) => setDeletePassword(e.target.value)}
          />
          <div className="flex justify-end gap-2.5">
            <Button type="button" variant="outline" onClick={() => setDeleteOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="danger" isLoading={deleting}>
              Permanently delete
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
