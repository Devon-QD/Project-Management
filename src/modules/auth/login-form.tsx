import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = { error?: string; nextPath?: string };

export function LoginForm({ error, nextPath }: Props) {
  return (
    <form className="space-y-4" method="post" action="/api/auth/login">
      {nextPath && nextPath !== "/" ? (
        <input type="hidden" name="next" value={nextPath} />
      ) : null}
      <div className="space-y-1.5">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          name="email"
          type="email"
          autoComplete="username"
          required
          placeholder="you@company.tt"
          className="rounded-none"
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="password">Password</Label>
        <Input
          id="password"
          name="password"
          type="password"
          autoComplete="current-password"
          required
          className="rounded-none"
        />
      </div>
      <label className="flex items-center gap-2 text-sm text-muted-foreground">
        <input type="checkbox" name="remember" className="size-4 rounded-none border" />
        Remember this device for 30 days
      </label>
      {error ? (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      ) : null}
      <Button type="submit" className="w-full" size="lg">
        Sign in
      </Button>
    </form>
  );
}
