import { HardHat } from "lucide-react";

import { APP_VERSION } from "@/lib/constants";

import "./auth-card.css";

type Props = {
  brandName: string;
  subtitle: string;
  children: React.ReactNode;
};

export function AuthCard({ brandName, subtitle, children }: Props) {
  return (
    <main className="pm-auth-page dark">
      <div className="pm-auth-card" data-testid="login-card">
        <span
          className="pm-auth-version"
          data-testid="login-version"
          title={`v${APP_VERSION}`}
        >
          v{APP_VERSION}
        </span>
        <div className="mb-6 flex items-center gap-3 pr-10">
          <div className="pm-auth-logo">
            <HardHat className="size-6" aria-hidden />
          </div>
          <div>
            <p
              className="font-heading text-2xl font-bold tracking-tight text-foreground"
              data-testid="login-brand"
            >
              {brandName}
            </p>
            <p className="text-sm text-muted-foreground">{subtitle}</p>
          </div>
        </div>
        {children}
      </div>
    </main>
  );
}
