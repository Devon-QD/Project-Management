type Provider = { id: string; label: string };

/** Four coloured squares: the Microsoft mark is plain shapes, drawn here. */
function MicrosoftMark() {
  return (
    <svg viewBox="0 0 21 21" width="18" height="18" aria-hidden>
      <rect x="1" y="1" width="9" height="9" fill="#f25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
      <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  );
}

/**
 * "Sign in with Microsoft / Google" above the password form (1.43). Plain
 * links: the start route redirects to the provider.
 */
export function SsoButtons({ providers, nextPath }: { providers: Provider[]; nextPath?: string }) {
  if (!providers.length) return null;
  const query = nextPath && nextPath !== "/" ? `?next=${encodeURIComponent(nextPath)}` : "";
  return (
    <div className="pm-auth-sso" data-testid="sso-buttons">
      {providers.map((p) => (
        <a
          key={p.id}
          className="pm-auth-sso-button"
          href={`/api/auth/oidc/${p.id}/start${query}`}
          data-testid={`sso-${p.id}`}
        >
          {p.id === "microsoft" ? <MicrosoftMark /> : null}
          Sign in with {p.label}
        </a>
      ))}
      <p className="pm-auth-divider">or with your password</p>
    </div>
  );
}
