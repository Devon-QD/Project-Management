import { EdgeLogo } from "@/components/brand/edge-logo";
import {
  APP_NAME,
  APP_TAGLINE,
  APP_VERSION,
  COMPANY_NAME,
  COMPANY_URL,
  COPYRIGHT_YEAR,
} from "@/lib/constants";

import "./auth-card.css";

type Props = {
  brandName: string;
  /** Shown under the name (e.g. on the two-factor step). Omit on sign-in. */
  subtitle?: string;
  children: React.ReactNode;
};

/** EdgeProjects sign-in card: white, centred logo + name, product footer. */
export function AuthCard({ brandName, subtitle, children }: Props) {
  return (
    <main className="pm-auth-page">
      <div className="pm-auth-card" data-testid="login-card">
        <div className="pm-auth-brand">
          <EdgeLogo className="pm-auth-mark" />
          <p className="pm-auth-name" data-testid="login-brand">
            {brandName}
          </p>
        </div>
        {brandName !== APP_NAME ? (
          <p className="pm-auth-sub">
            {APP_NAME} · {APP_TAGLINE}
          </p>
        ) : null}
        {subtitle ? <p className="pm-auth-sub">{subtitle}</p> : null}
        <div className="pm-auth-body">{children}</div>
        <footer className="pm-auth-footer" data-testid="login-footer">
          <a href={COMPANY_URL} target="_blank" rel="noopener noreferrer">
            A product of {COMPANY_NAME}
          </a>
          <span>
            {APP_NAME}{" "}
            <span data-testid="login-version">v{APP_VERSION}</span> · © {COPYRIGHT_YEAR}
          </span>
        </footer>
      </div>
    </main>
  );
}
