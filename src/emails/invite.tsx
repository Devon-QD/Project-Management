import {
  Body,
  Button,
  Container,
  Head,
  Heading,
  Html,
  Preview,
  Text,
} from "@react-email/components";

type InviteEmailProps = {
  inviteeName: string;
  inviterName: string;
  orgName: string;
  inviteUrl: string;
  roleName: string;
  /** One-time link lifetime; omitted for a plain sign-in invite. */
  expiresInHours?: number;
};

export function InviteEmail({
  inviteeName = "Colleague",
  inviterName = "Admin",
  orgName = "EdgeProjects Demo",
  inviteUrl = "https://pm-tu.local/invite",
  roleName = "Project Manager",
  expiresInHours,
}: InviteEmailProps) {
  return (
    <Html>
      <Head />
      <Preview>You are invited to {orgName}</Preview>
      <Body style={{ fontFamily: "Georgia, serif", background: "#f7f4ef" }}>
        <Container style={{ padding: "32px", maxWidth: "520px" }}>
          <Heading style={{ color: "#1a3a2a" }}>EdgeProjects</Heading>
          <Text>Hi {inviteeName},</Text>
          <Text>
            {inviterName} invited you to <strong>{orgName}</strong> as{" "}
            <strong>{roleName}</strong>.
          </Text>
          <Button
            href={inviteUrl}
            style={{
              background: "#1a3a2a",
              color: "#fff",
              padding: "12px 20px",
              borderRadius: "6px",
            }}
          >
            {expiresInHours ? "Choose your password" : "Sign in"}
          </Button>
          <Text style={{ color: "#666", fontSize: "12px", marginTop: "24px" }}>
            {expiresInHours
              ? `This link works once and expires in ${expiresInHours} hours. `
              : ""}
            If you did not expect this, ignore this email.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

export default InviteEmail;
