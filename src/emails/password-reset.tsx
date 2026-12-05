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
};

export function PasswordResetEmail({
  name = "User",
  resetUrl = "https://pm-tu.local/reset",
}: PasswordResetEmailProps) {
  return (
    <Html>
      <Head />
      <Preview>Reset your EdgeProjects password</Preview>
      <Body style={{ fontFamily: "Georgia, serif", background: "#f7f4ef" }}>
        <Container style={{ padding: "32px", maxWidth: "520px" }}>
          <Heading style={{ color: "#1a3a2a" }}>EdgeProjects</Heading>
          <Text>Hi {name},</Text>
          <Text>We received a request to reset your password.</Text>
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
            This link expires in 1 hour. If you did not request a reset, ignore
            this email.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

export default PasswordResetEmail;
