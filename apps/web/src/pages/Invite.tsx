import { useParams, useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { useMe } from '../lib/hooks';
import { useT } from '../lib/i18n';
import { AuthCard } from './Login';
import { ErrorText } from '../components/ui';
import { Logo } from '../components/Icon';

export function InvitePage() {
  const t = useT();
  const { token = '' } = useParams();
  const me = useMe();
  const nav = useNavigate();
  const qc = useQueryClient();
  const info = useQuery({ queryKey: ['invite', token], queryFn: () => api.invite(token), retry: false });
  const accept = useMutation({
    mutationFn: () => api.acceptInvite(token),
    onSuccess: (lib) => { void qc.invalidateQueries({ queryKey: ['libraries'] }); nav(`/library/${lib.id}`); },
  });
  if (info.isLoading || me.isLoading) return null;
  if (info.error) return <div style={{ padding: 32 }}><ErrorText error={info.error} /></div>;
  const title = t('invite.title', { library: info.data!.libraryName, role: t(`role.${info.data!.role}`) });
  if (!me.data) return <AuthCard invite={token} inviteTitle={title} />;
  return (
    <div style={{ minHeight: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <div className="card stack" style={{ width: 'min(420px, 100%)' }}>
        <Logo size={40} />
        <h1 style={{ fontSize: 22 }}>{title}</h1>
        <p className="muted small" style={{ margin: 0 }}>{t('invite.privacy')}</p>
        <ErrorText error={accept.error} />
        <button className="btn primary" onClick={() => accept.mutate()} disabled={accept.isPending}>{t('invite.join')}</button>
      </div>
    </div>
  );
}
