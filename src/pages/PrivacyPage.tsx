import { Box, Container, Paper, Stack, Typography } from "@mui/material";

// Public, no PageHeader — exists specifically to satisfy Meta's "Privacy
// Policy URL" requirement for publishing the WhatsApp Business app (see
// Publish tab in developers.facebook.com, "Connect with customers through
// WhatsApp" use case). Content is genuine, not a placeholder: it describes
// exactly what this app's QR/wallet flow actually collects and why.
export function PrivacyPage() {
  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default", py: { xs: 4, md: 6 } }}>
      <Container maxWidth="sm">
        <Paper elevation={0} sx={{ p: { xs: 3, md: 4 }, borderRadius: 4 }}>
          <Stack spacing={2.5}>
            <Typography variant="h5" sx={{ fontWeight: 800 }}>
              Privacy Policy
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Gorilla 8 (RR Nagar, Bengaluru) — last updated December 2026.
            </Typography>

            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              What we collect
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              When you scan a banner QR code or visit our site, we log the scan (timestamp, coarse city/region
              from your network, device type) — no exact location, no GPS. If you choose to claim a welcome
              credit, we additionally store your phone number and the credit balance tied to it.
            </Typography>

            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              How we use it
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Your phone number is used solely to send you a WhatsApp message containing your personal wallet
              link, and to look you up at the counter when you redeem credit. We do not sell, share, or use your
              number for anything beyond this. Scan analytics help us understand which banners are working — no
              individual is identified from that data.
            </Typography>

            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              WhatsApp messaging
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Messages are sent via Meta's WhatsApp Business Platform from our registered business number. You
              can stop receiving messages from us at any time by blocking the number on WhatsApp.
            </Typography>

            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              Data retention
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              We keep wallet and scan records only as long as needed to run the loyalty/credit program. If you'd
              like your data removed, contact us directly via WhatsApp or in person.
            </Typography>

            <Typography variant="subtitle1" sx={{ fontWeight: 700 }}>
              Contact
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Questions about this policy or your data: message us on WhatsApp at +91 82969 62200.
            </Typography>
          </Stack>
        </Paper>
      </Container>
    </Box>
  );
}
