import { Button, Input, Logo } from '@lumio/ui';
import { useState, type FormEvent } from 'react';
import { webLogin } from './web-host';

/** Page de connexion de l'interface web (mot de passe défini sur le serveur par `lumio-core web-password`). */
export function LoginPage({ onLoggedIn }: { onLoggedIn: () => void }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!password || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await webLogin(password);
      if (r.ok) onLoggedIn();
      else setError(r.error);
    } catch {
      setError('Le serveur est injoignable.');
    } finally {
      setBusy(false);
      setPassword('');
    }
  };

  return (
    <main className="flex h-full min-h-dvh items-center justify-center bg-bg p-4 text-fg">
      <form
        onSubmit={(e) => void submit(e)}
        className="flex w-full max-w-80 flex-col gap-4 rounded-2xl border border-line bg-panel p-6"
        aria-label="Connexion"
      >
        <Logo size={28} />
        <label className="flex flex-col gap-1.5 text-sm text-fg-2">
          Mot de passe
          <Input
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            data-testid="web-password"
          />
        </label>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
        <Button type="submit" disabled={busy || !password} data-testid="web-login">
          {busy ? 'Connexion…' : 'Se connecter'}
        </Button>
      </form>
    </main>
  );
}
