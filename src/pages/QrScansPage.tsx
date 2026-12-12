import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import {
  Box,
  Chip,
  Container,
  MenuItem,
  Paper,
  Select,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import { BarChart } from "@mui/x-charts/BarChart";
import { PageHeader } from "../components/PageHeader";
import { MetricCard } from "../components/MetricCard";
import { useAdmin } from "../state/adminAuth";
import { loadQrScans, countsByBanner, deviceLabel, locationLabel, bucketTimestamps, type QrScan, type ChartRange } from "../lib/qrScans";
import {
  loadQrActions,
  loadLeads,
  loadRedeemedPhones,
  loadRedemptions,
  loadWelcomeCreditAmounts,
  type QrAction,
  type Lead,
  type Redemption,
} from "../lib/qrFunnel";

// The two banners currently live — add to this list as new banners go up.
// Must match the slugs printed on each banner's actual QR code (encoded as
// <QR_BASE_URL>/api/qr/<id>, see api/qr/[banner].ts), and these are just
// display labels — the ids themselves live wherever the QR codes were made.
// Expanded 2026-12-03 from the original 2 ("shop"/"others", kept below for
// any historical rows already logged under them) to 8 real categories —
// "website" has no physical QR at all (it's the fallback tag for a direct/
// organic visit with no ?banner= param, see both repos' qrFunnel.ts), the
// other 7 are printed banners at the shop and nearby colleges/landmarks.
const KNOWN_BANNERS: { id: string; label: string }[] = [
  { id: "website", label: "Website (Direct)" },
  { id: "in-shop", label: "In-Shop (Loyal Customers)" },
  { id: "near-shop", label: "Near Shop" },
  { id: "pes", label: "PES Nearby" },
  { id: "gat", label: "GAT Nearby" },
  { id: "global-village", label: "Global Village" },
  { id: "rnsit", label: "RNSIT" },
  { id: "jss", label: "JSS" },
  { id: "shop", label: "Shop (legacy)" },
  { id: "others", label: "Others (legacy)" },
];

// Production domain — the only place these redirect links actually work,
// since api/qr/[banner].ts is a Vercel serverless function (no equivalent
// running in local `npm run dev`).
const QR_BASE_URL = "https://gorilla8-planning.vercel.app";

// Quick presets for the chart's range picker — "I want to do it in a way
// like dynamically where I can select the range for the x-axis... 24
// hours, 6 hours, 1 day, 2 day, 3 day" per Shreyas, plus a couple of longer
// day-count presets (7/14/30) since a 1-3 day daily-bucketed chart alone is
// only 1-3 bars. A "Custom" option below these two date inputs for an
// arbitrary from/to range.
const RANGE_PRESETS: { label: string; range: ChartRange }[] = [
  { label: "6h", range: { kind: "hours", hours: 6 } },
  { label: "24h", range: { kind: "hours", hours: 24 } },
  { label: "1d", range: { kind: "days", days: 1 } },
  { label: "2d", range: { kind: "days", days: 2 } },
  { label: "3d", range: { kind: "days", days: 3 } },
  { label: "7d", range: { kind: "days", days: 7 } },
  { label: "14d", range: { kind: "days", days: 14 } },
  { label: "30d", range: { kind: "days", days: 30 } },
];

export function QrScansPage() {
  const { isAdmin } = useAdmin();
  const [scans, setScans] = useState<QrScan[] | null | "loading">("loading");
  const [actions, setActions] = useState<QrAction[] | null | "loading">("loading");
  const [leads, setLeads] = useState<Lead[] | null | "loading">("loading");
  const [redeemedPhones, setRedeemedPhones] = useState<Set<string> | null>(null);
  const [redemptions, setRedemptions] = useState<Redemption[] | null>(null);
  const [welcomeAmounts, setWelcomeAmounts] = useState<Record<string, number> | null>(null);
  const [offerFilter, setOfferFilter] = useState<number | "all">("all");
  const [range, setRange] = useState<ChartRange>({ kind: "days", days: 14 });
  const [customMode, setCustomMode] = useState(false);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");

  useEffect(() => {
    loadQrScans().then(setScans);
    loadQrActions().then(setActions);
    loadLeads().then(setLeads);
    loadRedeemedPhones().then(setRedeemedPhones);
    loadRedemptions().then(setRedemptions);
    loadWelcomeCreditAmounts().then(setWelcomeAmounts);
  }, []);

  if (scans === "loading") {
    return (
      <PageShell>
        <Typography sx={{ color: "text.secondary" }}>Loading scans…</Typography>
      </PageShell>
    );
  }

  if (scans === null) {
    return (
      <PageShell>
        <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4, border: "1px solid rgba(255,107,107,0.3)" }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 1, color: "#FF6B6B" }}>
            qr_scans table not found
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Run the <code>qr_scans</code> block at the bottom of <code>supabase_new_tables.sql</code> in the
            Supabase SQL editor (same place you've run the others), then reload this page.
          </Typography>
        </Paper>
      </PageShell>
    );
  }

  const banners = countsByBanner(scans);
  // How many of each banner's scans actually turned into a wallet claim —
  // leads.bannerId is set from the ?banner= param at claim time, so this
  // is a real per-banner conversion rate, not just a raw scan count.
  const claimsByBanner = new Map<string, number>();
  const redeemedByBanner = new Map<string, number>();
  if (Array.isArray(leads)) {
    for (const lead of leads) {
      const key = lead.bannerId ?? "website";
      claimsByBanner.set(key, (claimsByBanner.get(key) ?? 0) + 1);
      if (redeemedPhones?.has(lead.phone)) {
        redeemedByBanner.set(key, (redeemedByBanner.get(key) ?? 0) + 1);
      }
    }
  }
  const knownIds = new Set(KNOWN_BANNERS.map((b) => b.id));
  const extraBanners = banners.filter((b) => !knownIds.has(b.bannerId));
  const todayKey = new Date().toISOString().slice(0, 10);
  const todayCount = scans.filter((s) => s.scannedAt.slice(0, 10) === todayKey).length;

  // Offer tiers — "the users who already claimed ₹100 can't claim ₹50...
  // for the admin side I want to see these in a different section" — the
  // original claimed amount per phone (not leads.creditBalance, which
  // moves with redemptions) tells ₹100-era claims apart from ₹50-era ones.
  // The dropdown's options are just whatever distinct amounts actually show
  // up in the data, so a future ₹150 offer appears on its own with no code
  // change here.
  const offerTiers = welcomeAmounts ? [...new Set(Object.values(welcomeAmounts))].sort((a, b) => b - a) : [];
  function tierOf(phone: string): number | null {
    return welcomeAmounts?.[phone] ?? null;
  }
  const filteredLeads = Array.isArray(leads) ? (offerFilter === "all" ? leads : leads.filter((l) => tierOf(l.phone) === offerFilter)) : leads;
  const filteredRedemptions = redemptions
    ? offerFilter === "all"
      ? redemptions
      : redemptions.filter((r) => tierOf(r.phone) === offerFilter)
    : redemptions;

  // Claims and redemptions lead this chart — scans are real signal but
  // claims/redemptions are the actual business outcome, per Shreyas: "my
  // main data is with the claims... redeemed data is the much important
  // part." All three bucket identically (same bucketTimestamps call) so
  // they line up on one x-axis.
  const claimsChartData = bucketTimestamps(Array.isArray(filteredLeads) ? filteredLeads.map((l) => l.createdAt) : [], range);
  const redemptionsChartData = bucketTimestamps(filteredRedemptions ? filteredRedemptions.map((r) => r.createdAt) : [], range);
  const scansChartData = bucketTimestamps(scans.map((s) => s.scannedAt), range);
  const recentScans = scans.slice(0, 25);
  const recentRedemptions = filteredRedemptions ? filteredRedemptions.slice(0, 25) : [];
  const directionsClicks = Array.isArray(actions) ? actions.filter((a) => a.action === "directions").length : 0;
  const leadCount = Array.isArray(filteredLeads) ? filteredLeads.length : 0;
  const outstandingCredit = Array.isArray(filteredLeads) ? filteredLeads.reduce((sum, l) => sum + l.creditBalance, 0) : 0;
  const redeemedCount =
    Array.isArray(filteredLeads) && redeemedPhones ? filteredLeads.filter((l) => redeemedPhones.has(l.phone)).length : 0;
  const funnelTablesMissing = actions === null || leads === null;

  return (
    <PageShell>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(6, 1fr)" }, gap: 2 }}>
        <MetricCard label="Scans" value={String(scans.length)} accent="#39FF88" />
        <MetricCard label="Directions clicks" value={String(directionsClicks)} accent="#3DB2FF" />
        <MetricCard label="Wallets claimed" value={String(leadCount)} accent="#F2C744" />
        <MetricCard label="Redeemed" value={String(redeemedCount)} sublabel="at least once" accent="#3DB2FF" />
        <MetricCard label="Credit outstanding" value={`₹${outstandingCredit}`} sublabel="unredeemed" accent="#F2C744" />
        <MetricCard label="Today" value={String(todayCount)} />
      </Box>

      {funnelTablesMissing && (
        <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4, border: "1px solid rgba(255,107,107,0.3)" }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 1, color: "#FF6B6B" }}>
            qr_actions / leads tables not found
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Run the <code>qr_actions</code> and <code>leads</code> blocks in <code>supabase_new_tables.sql</code>{" "}
            (added alongside the coming-soon landing page) — "Directions clicks" and "Leads captured" above will
            read 0 until then, even once people start using the landing page.
          </Typography>
        </Paper>
      )}

      <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4 }}>
        <Typography variant="h6" sx={{ fontWeight: 800, mb: 0.5 }}>
          Banner QR links
        </Typography>
        <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
          Generate a QR code for each link below (any free QR generator) and print it on that banner. Scanning it
          logs the visit here, then redirects to the rewards landing page (Get Directions / Claim ₹50 credit) — no
          app, no permission prompt, no added step for the person scanning.
        </Typography>
        <Stack spacing={1.5}>
          {KNOWN_BANNERS.map((b) => {
            const count = banners.find((c) => c.bannerId === b.id)?.count ?? 0;
            const claims = claimsByBanner.get(b.id) ?? 0;
            const redeemed = redeemedByBanner.get(b.id) ?? 0;
            const conversionPct = count > 0 ? Math.round((claims / count) * 100) : null;
            return (
              <Stack
                key={b.id}
                direction={{ xs: "column", sm: "row" }}
                spacing={1}
                sx={{
                  justifyContent: "space-between",
                  alignItems: { sm: "center" },
                  p: 1.5,
                  borderRadius: 2,
                  bgcolor: "rgba(255,255,255,0.03)",
                }}
              >
                <Box>
                  <Typography sx={{ fontWeight: 700 }}>{b.label}</Typography>
                  <Typography
                    component="code"
                    sx={{ fontSize: "0.8rem", color: "#3DB2FF", wordBreak: "break-all" }}
                  >
                    {QR_BASE_URL}/api/qr/{b.id}
                  </Typography>
                </Box>
                <Box sx={{ textAlign: { sm: "right" } }}>
                  <Typography sx={{ fontWeight: 800, color: "#39FF88" }}>{count} scans</Typography>
                  <Typography variant="body2" sx={{ color: "#F2C744" }}>
                    {claims} claimed{conversionPct !== null ? ` (${conversionPct}%)` : ""}
                  </Typography>
                  <Typography variant="body2" sx={{ color: "#3DB2FF" }}>
                    {redeemed} redeemed
                  </Typography>
                </Box>
              </Stack>
            );
          })}
        </Stack>
      </Paper>

      <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4 }}>
        <Typography variant="h6" sx={{ fontWeight: 800, mb: 1.5 }}>
          Claims &amp; redemptions over time
        </Typography>
        <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1, mb: 2 }}>
          {RANGE_PRESETS.map((p) => (
            <Chip
              key={p.label}
              label={p.label}
              clickable
              size="small"
              onClick={() => {
                setCustomMode(false);
                setRange(p.range);
              }}
              color={!customMode && JSON.stringify(range) === JSON.stringify(p.range) ? "primary" : "default"}
              sx={!customMode && JSON.stringify(range) === JSON.stringify(p.range) ? { color: "#04140a", fontWeight: 700 } : undefined}
            />
          ))}
          <Chip
            label="Custom range"
            clickable
            size="small"
            onClick={() => setCustomMode(true)}
            color={customMode ? "primary" : "default"}
            sx={customMode ? { color: "#04140a", fontWeight: 700 } : undefined}
          />
        </Stack>

        {customMode && (
          <Stack direction="row" spacing={1.5} sx={{ mb: 2 }}>
            <TextField
              type="date"
              size="small"
              label="From"
              value={customFrom}
              onChange={(e) => {
                setCustomFrom(e.target.value);
                if (e.target.value && customTo) setRange({ kind: "custom", from: e.target.value, to: customTo });
              }}
              slotProps={{ inputLabel: { shrink: true } }}
            />
            <TextField
              type="date"
              size="small"
              label="To"
              value={customTo}
              onChange={(e) => {
                setCustomTo(e.target.value);
                if (customFrom && e.target.value) setRange({ kind: "custom", from: customFrom, to: e.target.value });
              }}
              slotProps={{ inputLabel: { shrink: true } }}
            />
          </Stack>
        )}

        <Box sx={{ width: "100%", height: 300 }}>
          <BarChart
            height={300}
            series={[
              { data: claimsChartData.map((d) => d.count), label: "Claims", color: "#F2C744" },
              { data: redemptionsChartData.map((d) => d.count), label: "Redeemed", color: "#3DB2FF" },
              { data: scansChartData.map((d) => d.count), label: "Scans", color: "rgba(57,255,136,0.45)" },
            ]}
            xAxis={[{ data: claimsChartData.map((d) => d.label), scaleType: "band" }]}
            grid={{ horizontal: true }}
            sx={{
              "& .MuiChartsAxis-tickLabel": { fill: "#9AA4B2" },
              "& .MuiChartsAxis-label": { fill: "#9AA4B2" },
              "& .MuiChartsAxis-line, & .MuiChartsAxis-tick": { stroke: "rgba(255,255,255,0.15)" },
              "& .MuiChartsLegend-series text": { fill: "#9AA4B2 !important" },
            }}
          />
        </Box>
      </Paper>

      {offerTiers.length > 1 && (
        <Stack direction="row" spacing={1.5} sx={{ alignItems: "center" }}>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Offer:
          </Typography>
          <Select
            size="small"
            value={offerFilter}
            onChange={(e) => setOfferFilter(e.target.value === "all" ? "all" : Number(e.target.value))}
            sx={{ minWidth: 160 }}
          >
            <MenuItem value="all">All offers</MenuItem>
            {offerTiers.map((tier) => (
              <MenuItem key={tier} value={tier}>
                ₹{tier} offer
              </MenuItem>
            ))}
          </Select>
        </Stack>
      )}

      <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4, border: "1px solid rgba(242,199,68,0.25)" }}>
        <Typography variant="h6" sx={{ fontWeight: 800, mb: 1.5 }}>
          Recent claims ({leadCount})
        </Typography>
        {!isAdmin ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Phone numbers are only shown in admin mode (tap the logo 5 times) — these counts are visible to
            everyone, the actual contact list isn't. To redeem or add credit, use the Wallet Admin page.
          </Typography>
        ) : !Array.isArray(filteredLeads) || filteredLeads.length === 0 ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {offerFilter === "all" ? "No one has claimed a welcome credit yet." : "No claims for this offer."}
          </Typography>
        ) : (
          <Box sx={{ overflowX: "auto" }}>
            <Table
              size="small"
              sx={{ borderCollapse: "separate", borderSpacing: "0 6px", "& .MuiTableCell-root": { border: "none", py: 1 } }}
            >
              <TableHead>
                <TableRow>
                  {["When", "Phone", "Banner", "Balance"].map((h) => (
                    <TableCell
                      key={h}
                      sx={{ color: "text.secondary", fontWeight: 700, fontSize: "0.72rem", letterSpacing: "0.04em", textTransform: "uppercase" }}
                    >
                      {h}
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {filteredLeads.slice(0, 25).map((lead) => (
                  <TableRow
                    key={lead.id}
                    sx={{
                      bgcolor: "rgba(242,199,68,0.06)",
                      "& td:first-of-type": { borderTopLeftRadius: 8, borderBottomLeftRadius: 8 },
                      "& td:last-of-type": { borderTopRightRadius: 8, borderBottomRightRadius: 8 },
                    }}
                  >
                    <TableCell sx={{ color: "text.secondary", fontSize: "0.85rem", whiteSpace: "nowrap" }}>
                      {new Date(lead.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                    </TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>{lead.phone}</TableCell>
                    <TableCell>
                      <Chip
                        label={KNOWN_BANNERS.find((b) => b.id === lead.bannerId)?.label ?? lead.bannerId ?? "—"}
                        size="small"
                        sx={{ bgcolor: "rgba(242,199,68,0.12)", color: "#F2C744", fontWeight: 600, height: 22 }}
                      />
                    </TableCell>
                    <TableCell sx={{ fontWeight: 700 }}>₹{lead.creditBalance}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </Paper>

      <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4, border: "1px solid rgba(61,178,255,0.25)" }}>
        <Typography variant="h6" sx={{ fontWeight: 800, mb: 1.5 }}>
          Recent redemptions ({redeemedCount})
        </Typography>
        {!isAdmin ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Phone numbers are only shown in admin mode (tap the logo 5 times).
          </Typography>
        ) : !filteredRedemptions || filteredRedemptions.length === 0 ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            {offerFilter === "all" ? "No redemptions yet." : "No redemptions for this offer."}
          </Typography>
        ) : (
          <Box sx={{ overflowX: "auto" }}>
            <Table
              size="small"
              sx={{ borderCollapse: "separate", borderSpacing: "0 6px", "& .MuiTableCell-root": { border: "none", py: 1 } }}
            >
              <TableHead>
                <TableRow>
                  {["When", "Phone", "Amount", "Reason"].map((h) => (
                    <TableCell
                      key={h}
                      sx={{ color: "text.secondary", fontWeight: 700, fontSize: "0.72rem", letterSpacing: "0.04em", textTransform: "uppercase" }}
                    >
                      {h}
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {recentRedemptions.map((r, i) => (
                  <TableRow
                    key={i}
                    sx={{
                      bgcolor: "rgba(61,178,255,0.06)",
                      "& td:first-of-type": { borderTopLeftRadius: 8, borderBottomLeftRadius: 8 },
                      "& td:last-of-type": { borderTopRightRadius: 8, borderBottomRightRadius: 8 },
                    }}
                  >
                    <TableCell sx={{ color: "text.secondary", fontSize: "0.85rem", whiteSpace: "nowrap" }}>
                      {new Date(r.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                    </TableCell>
                    <TableCell sx={{ fontWeight: 600 }}>{r.phone}</TableCell>
                    <TableCell sx={{ fontWeight: 700, color: "#3DB2FF" }}>₹{r.amount}</TableCell>
                    <TableCell sx={{ color: "text.secondary" }}>{r.reason}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </Paper>

      <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 700, mb: 1.5, color: "text.secondary" }}>
          Recent scans
        </Typography>
        {recentScans.length === 0 ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            No scans logged yet.
          </Typography>
        ) : (
          <Box sx={{ overflowX: "auto" }}>
            <Table
              size="small"
              sx={{
                borderCollapse: "separate",
                borderSpacing: "0 6px",
                "& .MuiTableCell-root": { border: "none", py: 1 },
              }}
            >
              <TableHead>
                <TableRow>
                  {["When", "Banner", "Location", "Device"].map((h) => (
                    <TableCell
                      key={h}
                      sx={{ color: "text.secondary", fontWeight: 700, fontSize: "0.7rem", letterSpacing: "0.04em", textTransform: "uppercase" }}
                    >
                      {h}
                    </TableCell>
                  ))}
                </TableRow>
              </TableHead>
              <TableBody>
                {recentScans.map((s) => (
                  <TableRow
                    key={s.id}
                    sx={{
                      bgcolor: "rgba(255,255,255,0.02)",
                      "& td:first-of-type": { borderTopLeftRadius: 8, borderBottomLeftRadius: 8 },
                      "& td:last-of-type": { borderTopRightRadius: 8, borderBottomRightRadius: 8 },
                    }}
                  >
                    <TableCell sx={{ color: "text.secondary", fontSize: "0.82rem", whiteSpace: "nowrap" }}>
                      {new Date(s.scannedAt).toLocaleString("en-IN", {
                        day: "numeric",
                        month: "short",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </TableCell>
                    <TableCell>
                      <Chip
                        label={KNOWN_BANNERS.find((b) => b.id === s.bannerId)?.label ?? s.bannerId}
                        size="small"
                        variant="outlined"
                        sx={{ borderColor: "rgba(255,255,255,0.15)", color: "text.secondary", height: 20, fontSize: "0.72rem" }}
                      />
                    </TableCell>
                    <TableCell sx={{ color: "text.secondary", fontSize: "0.82rem" }}>{locationLabel(s)}</TableCell>
                    <TableCell>
                      <Chip
                        label={deviceLabel(s.userAgent)}
                        size="small"
                        variant="outlined"
                        sx={{ borderColor: "rgba(255,255,255,0.15)", color: "text.secondary", height: 20, fontSize: "0.72rem" }}
                      />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Box>
        )}
      </Paper>

      {extraBanners.length > 0 && (
        <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4 }}>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Scans also came in for banner id(s) not in the known list above: {extraBanners.map((b) => b.bannerId).join(", ")}.
            Add them to <code>KNOWN_BANNERS</code> in QrScansPage.tsx to label them properly.
          </Typography>
        </Paper>
      )}
    </PageShell>
  );
}

function PageShell({ children }: { children: ReactNode }) {
  return (
    <Box
      sx={{
        minHeight: "100vh",
        bgcolor: "background.default",
        backgroundImage:
          "radial-gradient(circle at 15% 0%, rgba(57,255,136,0.07), transparent 45%), radial-gradient(circle at 85% 10%, rgba(61,178,255,0.07), transparent 45%)",
        pb: 8,
      }}
    >
      <Container maxWidth="md" sx={{ pt: { xs: 4, md: 6 } }}>
        <PageHeader subtitle="Who's scanning the banner QR codes — which banner, when, roughly where from, and what device." />
        <Stack spacing={3}>{children}</Stack>
      </Container>
    </Box>
  );
}
