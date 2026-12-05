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

type PasswordResetEmailProps = {
  name: string;
  resetUrl: string;
  expiresInHours?: number;
};

export function PasswordResetEmail({
  name = "User",
  resetUrl = "https://pm-tu.local/reset",
  expiresInHours = 72,
}: PasswordResetEmailProps) {
  return (
    <Html>
      <Head />
      <Preview>Reset your EdgeProjects password</Preview>
      <Body style={{ fontFamily: "Georgia, serif", background: "#f7f4ef" }}>
        <Container style={{ padding: "32px", maxWidth: "520px" }}>
          <Heading style={{ color: "#1a3a2a" }}>EdgeProjects</Heading>
          <Text>Hi {name},</Text>
          <Text>
            Your administrator sent you a link to choose a new password.
          </Text>
          <Button
            href={resetUrl}
            style={{
              background: "#1a3a2a",
              color: "#fff",
              padding: "12px 20px",
              borderRadius: "6px",
            }}
          >
            Reset password
          </Button>
          <Text style={{ color: "#666", fontSize: "12px", marginTop: "24px" }}>
            This link works once and expires in {expiresInHours} hours. If you
            did not ask for this, tell your administrator.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

export default PasswordResetEmail;
