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
}) {
  const html = await render(InviteEmail(props));
  return { html, subject: `You're invited to ${props.orgName}` };
}

export async function renderPasswordResetEmail(props: {
  name: string;
  resetUrl: string;
}) {
  const html = await render(PasswordResetEmail(props));
  return { html, subject: "Reset your EdgeProjects password" };
}

export async function renderTestEmail(props: { orgName: string }) {
  const html = await render(TestEmail(props));
  return { html, subject: "EdgeProjects test email" };
}
