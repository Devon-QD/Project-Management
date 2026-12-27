"use client";

import { useState, useTransition } from "react";

import { Button } from "@/components/ui/button";
import {
  CardFooter,
  densePadClass,
  floatSurfaceClass,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";
import type { EmailMessage, EmailSettings } from "@/lib/email/types";
import {
  saveEmailSettingsAction,
  sendTestEmailAction,
  type EmailSecretStatus,
} from "@/modules/email/actions";
import { StatusChip } from "@/components/status-chip";

type Props = {
  initial: EmailSettings;
  initialSecrets: EmailSecretStatus;
  initialMessages: EmailMessage[];
};

const SECRET_LABEL: Record<EmailSecretStatus["smtp_password"], string> = {
  stored: "stored encrypted",
  env: "from server environment",
  unreadable: "stored but unreadable — re-enter",
  none: "not set",
};

function SecretState({
  source,
}: {
  source: EmailSecretStatus["smtp_password"];
}) {
  const tone =
    source === "stored" || source === "env"
      ? "text-emerald-700 dark:text-emerald-400"
      : source === "unreadable"
        ? "text-destructive"
        : "text-muted-foreground";
  return (
    <span className={`text-xs font-normal ${tone}`}>
      ({SECRET_LABEL[source]})
    </span>
  );
}

export function EmailSettingsForm({
  initial,
  initialSecrets,
  initialMessages,
}: Props) {
  const [settings, setSettings] = useState(initial);
  const [secrets, setSecrets] = useState(initialSecrets);
  const [formKey, setFormKey] = useState(0);
  const [messages, setMessages] = useState(initialMessages);
  const [testTo, setTestTo] = useState(initial.from_email);
  const [status, setStatus] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function onSave(formData: FormData) {
    start(async () => {
      const res = await saveEmailSettingsAction(formData);
      if (res.ok) {
        setSettings(res.settings);
        setSecrets(res.secrets);
        setFormKey((k) => k + 1);
        setStatus("Settings saved.");
      } else {
        setStatus(res.error);
      }
    });
  }

  function onTest() {
    start(async () => {
      const res = await sendTestEmailAction(testTo);
      if (res.ok && res.message) {
        setMessages((m) => [res.message!, ...m]);
        setStatus(
          `Test email ${res.message.status} via ${res.message.provider}.`
        );
      } else {
        setStatus(`Test failed: ${res.error ?? "unknown"}`);
      }
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-10">
      <form
        key={formKey}
        action={onSave}
        className={cn(floatSurfaceClass, densePadClass, "flex flex-col")}
      >
        <div className="flex flex-col gap-4">
          <div className="grid gap-2">
            <Label htmlFor="provider">Provider</Label>
            <select
              id="provider"
              name="provider"
              defaultValue={settings.provider}
              className="border-input bg-background h-9 rounded-md border px-3 text-sm"
            >
              <option value="stub">Stub (local / no SMTP)</option>
              <option value="smtp">SMTP</option>
              <option value="resend">Resend</option>
            </select>
          </div>
          <div className="grid gap-2 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="from_name">From name</Label>
              <Input
                id="from_name"
                name="from_name"
                defaultValue={settings.from_name}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="from_email">From email</Label>
              <Input
                id="from_email"
                name="from_email"
                type="email"
                defaultValue={settings.from_email}
              />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="reply_to">Reply-to</Label>
            <Input
              id="reply_to"
              name="reply_to"
              defaultValue={settings.reply_to ?? ""}
            />
          </div>
          <fieldset className="grid gap-3 rounded-lg border p-4">
            <legend className="px-1 text-sm font-medium">SMTP</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="smtp_host">Host</Label>
                <Input
                  id="smtp_host"
                  name="smtp_host"
                  defaultValue={settings.smtp_host ?? ""}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="smtp_port">Port</Label>
                <Input
                  id="smtp_port"
                  name="smtp_port"
                  type="number"
                  defaultValue={settings.smtp_port}
                />
              </div>
            </div>
            <div className="grid gap-2 sm:grid-cols-2">
              <div className="grid gap-2">
                <Label htmlFor="smtp_username">Username</Label>
                <Input
                  id="smtp_username"
                  name="smtp_username"
                  defaultValue={settings.smtp_username ?? ""}
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="smtp_password">
                  Password <SecretState source={secrets.smtp_password} />
                </Label>
                <Input
                  id="smtp_password"
                  name="smtp_password"
                  type="password"
                  placeholder="Replace only"
                  autoComplete="new-password"
                />
                {secrets.smtp_password === "stored" ||
                secrets.smtp_password === "unreadable" ? (
                  <label className="text-muted-foreground flex items-center gap-2 text-xs">
                    <input type="checkbox" name="clear_smtp_password" />
                    Remove stored password
                  </label>
                ) : null}
              </div>
            </div>
          </fieldset>
          <div className="grid gap-2">
            <Label htmlFor="resend_api_key">
              Resend API key <SecretState source={secrets.resend_api_key} />
            </Label>
            <Input
              id="resend_api_key"
              name="resend_api_key"
              type="password"
              placeholder="Replace only"
              autoComplete="new-password"
            />
            {secrets.resend_api_key === "stored" ||
            secrets.resend_api_key === "unreadable" ? (
              <label className="text-muted-foreground flex items-center gap-2 text-xs">
                <input type="checkbox" name="clear_resend_api_key" />
                Remove stored API key
              </label>
            ) : null}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              name="enabled"
              defaultChecked={settings.enabled}
            />
            Enabled
          </label>
        </div>
        <CardFooter>
          <Button type="submit" disabled={pending}>
            Save settings
          </Button>
        </CardFooter>
      </form>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Send test email</h2>
        <div className="flex flex-wrap gap-2">
          <Input
            value={testTo}
            onChange={(e) => setTestTo(e.target.value)}
            type="email"
            className="max-w-xs"
          />
          <Button
            type="button"
            variant="outline"
            disabled={pending}
            onClick={onTest}
          >
            Send test email
          </Button>
        </div>
        {status ? (
          <p className="text-muted-foreground text-sm">{status}</p>
        ) : null}
      </section>

      <section className="flex flex-col gap-3">
        <h2 className="text-lg font-semibold">Delivery log</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="border-b">
                <th className="py-2 pr-3">To</th>
                <th className="py-2 pr-3">Subject</th>
                <th className="py-2 pr-3">Status</th>
                <th className="py-2 pr-3">Provider</th>
              </tr>
            </thead>
            <tbody>
              {messages.length === 0 ? (
                <tr>
                  <td colSpan={4} className="text-muted-foreground py-4">
                    No messages yet.
                  </td>
                </tr>
              ) : (
                messages.map((m) => (
                  <tr key={m.id} className="border-b">
                    <td className="py-2 pr-3">{m.to_email}</td>
                    <td className="py-2 pr-3">{m.subject}</td>
                    <td className="py-2 pr-3"><StatusChip status={m.status} /></td>
                    <td className="py-2 pr-3">{m.provider ?? "—"}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
