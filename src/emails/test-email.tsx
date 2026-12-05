import {
  Body,
  Container,
  Head,
  Heading,
  Html,
  Preview,
  Text,
} from "@react-email/components";

type TestEmailProps = {
  orgName: string;
};

export function TestEmail({ orgName = "EdgeProjects Demo" }: TestEmailProps) {
  return (
    <Html>
      <Head />
      <Preview>EdgeProjects email settings test</Preview>
      <Body style={{ fontFamily: "Georgia, serif", background: "#f7f4ef" }}>
        <Container style={{ padding: "32px", maxWidth: "520px" }}>
          <Heading style={{ color: "#1a3a2a" }}>EdgeProjects</Heading>
          <Text>
            This is a test email from <strong>{orgName}</strong>. Your email
            provider is configured correctly.
          </Text>
        </Container>
      </Body>
    </Html>
  );
}

export default TestEmail;
