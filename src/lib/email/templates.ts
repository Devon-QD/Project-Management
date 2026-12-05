import { render } from "@react-email/render";

import { InviteEmail } from "@/emails/invite";
import { PasswordResetEmail } from "@/emails/password-reset";
import { TestEmail } from "@/emails/test-email";

export async function renderInviteEmail(props: {
  inviteeName: string;
  inviterName: string;
  orgName: string;
  inviteUrl: string;
  roleName: string;
  /** Set for a one-time link; omitted when the invite just points at /login. */
  expiresInHours?: number;
}) {
  const html = await render(InviteEmail(props));
  const lines = [
    `Hi ${props.inviteeName},`,
    "",
    `${props.inviterName} invited you to ${props.orgName} as ${props.roleName}.`,
    "",
    props.expiresInHours
      ? `Choose your password here (the link works once and expires in ${props.expiresInHours} hours):`
      : "Sign in here:",
    props.inviteUrl,
    "",
    "If you did not expect this, ignore this email.",
  ];
  return { html, text: lines.join("\n"), subject: `You're invited to ${props.orgName}` };
}

export async function renderPasswordResetEmail(props: {
  name: string;
  resetUrl: string;
  expiresInHours: number;
}) {
  const html = await render(PasswordResetEmail(props));
  const text = [
    `Hi ${props.name},`,
    "",
    "Your administrator sent you a link to choose a new EdgeProjects password.",
    `It works once and expires in ${props.expiresInHours} hours:`,
    props.resetUrl,
    "",
    "If you did not ask for this, tell your administrator.",
  ].join("\n");
  return { html, text, subject: "Reset your EdgeProjects password" };
}

export async function renderTestEmail(props: { orgName: string }) {
  const html = await render(TestEmail(props));
  return { html, subject: "EdgeProjects test email" };
}
