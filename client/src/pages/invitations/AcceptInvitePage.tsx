import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, Loader2, LogIn, UserPlus } from 'lucide-react';
import { BrandMark } from '../../components/ui/BrandMark';
import { Button } from '../../components/ui/Button';
import { Badge, Card } from '../../components/ui/Primitives';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../context/ToastContext';
import { ApiError } from '../../services/api';
import { invitationApi } from '../../services/endpoints';
import type { InvitationPreview } from '../../types';

export function AcceptInvitePage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') ?? '';
  const { user, refreshSession, logout } = useAuth();
  const { success } = useToast();
  const navigate = useNavigate();

  const [preview, setPreview] = useState<InvitationPreview | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);

  useEffect(() => {
    if (!token) {
      setError('This invitation link is missing a token.');
      setIsLoading(false);
      return;
    }

    let active = true;
    invitationApi
      .preview(token)
      .then((res) => {
        if (active) setPreview(res.data.invitation);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiError ? err.message : 'Unable to load invitation.');
        }
      })
      .finally(() => {
        if (active) setIsLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const returnTo = `/invitations/accept?token=${encodeURIComponent(token)}`;
  const emailMatches =
    user && preview ? user.email.toLowerCase() === preview.email.toLowerCase() : false;

  async function handleAccept() {
    setAccepting(true);
    setError(null);
    try {
      const res = await invitationApi.accept(token);
      await refreshSession();
      success('Welcome to the team', `You joined ${res.data.workspaceName} as ${res.data.role}.`);
      navigate('/app', { replace: true });
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to accept invitation.');
    } finally {
      setAccepting(false);
    }
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-slate-50 px-4 py-12">
      <div className="w-full max-w-md">
        <div className="mb-7 flex justify-center">
          <Link to="/" className="inline-flex items-center gap-2.5">
            <BrandMark />
            <span className="text-lg font-semibold tracking-tight text-slate-900">SyncZone</span>
          </Link>
        </div>

        <Card className="p-7 text-center">
          {isLoading ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-slate-600">
              <Loader2 className="h-4 w-4 animate-spin text-blue-600" />
              Checking invitation...
            </div>
          ) : error && !preview ? (
            <div className="space-y-4">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-rose-50 text-rose-600">
                <AlertCircle className="h-5 w-5" />
              </div>
              <h1 className="text-lg font-semibold text-slate-900">Invitation unavailable</h1>
              <p className="text-sm text-slate-600">{error}</p>
              <Link to="/" className="block pt-2">
                <Button variant="outline" fullWidth>
                  Return home
                </Button>
              </Link>
            </div>
          ) : preview && preview.status !== 'PENDING' ? (
            <div className="space-y-4">
              <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                {preview.status === 'ACCEPTED' ? (
                  <CheckCircle2 className="h-5 w-5 text-emerald-600" />
                ) : (
                  <AlertCircle className="h-5 w-5 text-rose-600" />
                )}
              </div>
              <h1 className="text-lg font-semibold text-slate-900">
                Invitation {preview.status.toLowerCase()}
              </h1>
              <p className="text-sm text-slate-600">
                {preview.status === 'ACCEPTED'
                  ? `This invitation to ${preview.workspaceName} has already been used.`
                  : preview.status === 'REVOKED'
                    ? `This invitation to ${preview.workspaceName} was revoked by a workspace admin.`
                    : `This invitation to ${preview.workspaceName} has expired. Ask an admin to send a new one.`}
              </p>
              <Link to={user ? '/app' : '/login'} className="block pt-2">
                <Button variant="outline" fullWidth>
                  {user ? 'Go to workspace' : 'Sign in'}
                </Button>
              </Link>
            </div>
          ) : preview ? (
            <div className="space-y-5">
              <div>
                <Badge variant="blue">{preview.role} invitation</Badge>
                <h1 className="mt-3 text-xl font-bold text-slate-900">
                  Join {preview.workspaceName}
                </h1>
                <p className="mt-1.5 text-sm text-slate-600">
                  <strong>{preview.inviterName}</strong> invited{' '}
                  <strong>{preview.email}</strong> to collaborate on SyncZone.
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  Expires {new Date(preview.expiresAt).toLocaleDateString()} · Single-use link
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-left text-xs font-medium text-rose-700"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              {!user ? (
                <div className="space-y-2.5">
                  <Link
                    to={`/login?returnTo=${encodeURIComponent(returnTo)}`}
                    className="block"
                  >
                    <Button fullWidth leftIcon={<LogIn className="h-4 w-4" />}>
                      Sign in to accept
                    </Button>
                  </Link>
                  <Link
                    to={`/register?returnTo=${encodeURIComponent(returnTo)}&email=${encodeURIComponent(preview.email)}`}
                    className="block"
                  >
                    <Button variant="outline" fullWidth leftIcon={<UserPlus className="h-4 w-4" />}>
                      Create account with {preview.email}
                    </Button>
                  </Link>
                </div>
              ) : emailMatches ? (
                <Button fullWidth isLoading={accepting} onClick={handleAccept}>
                  Accept invitation
                </Button>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-left text-xs text-amber-800">
                    You are currently signed in as <strong>{user.email}</strong>. To accept this
                    invitation, sign out and sign in as <strong>{preview.email}</strong>.
                  </div>
                  <Button
                    variant="outline"
                    fullWidth
                    onClick={async () => {
                      await logout();
                      navigate(`/login?returnTo=${encodeURIComponent(returnTo)}`, {
                        replace: true,
                      });
                    }}
                  >
                    Switch account
                  </Button>
                </div>
              )}
            </div>
          ) : null}
        </Card>
      </div>
    </div>
  );
}
