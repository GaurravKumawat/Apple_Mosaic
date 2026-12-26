export interface AccountLike {
  name?: string;
  email: string;
}

export function accountDisplayName(user: AccountLike | null | undefined): string {
  if (!user) return '';
  const name = (user.name || '').trim();
  if (name) return name;
  return (user.email.split('@')[0] || 'Listener').replace(/[._-]+/g, ' ');
}

export function accountInitial(user: AccountLike | null | undefined): string {
  const label = accountDisplayName(user).trim();
  return (label[0] || 'U').toUpperCase();
}
