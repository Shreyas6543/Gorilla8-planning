import { useEffect, useState } from "react";
import {
  Box,
  Button,
  Chip,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  MenuItem,
  Paper,
  Select,
  Stack,
  TextField,
  ToggleButton,
  ToggleButtonGroup,
  Typography,
} from "@mui/material";
import { BarChart } from "@mui/x-charts/BarChart";
import { PageHeader } from "../components/PageHeader";
import { MetricCard } from "../components/MetricCard";
import { useAdmin } from "../state/adminAuth";
import { getWalletByPhone, redeemCredit, normalizePhone, type Wallet } from "../lib/qrFunnel";
import { bucketValues, rangeBounds, type ChartRange } from "../lib/qrScans";
import {
  RESOURCES,
  loadActiveSessions,
  loadRecentSessions,
  startSession,
  endSession,
  computeSessionCost,
  type Resource,
  type Session,
} from "../lib/sessions";

// Simplified down from the original 8-chip row (6h/24h/1d/2d/3d/7d/14d/30d)
// after Shreyas found it hard to parse — "visualization wise it's okay but
// understanding wise it's very tough." Three named, unambiguous options
// plus Custom, rather than abbreviations that need mental math.
const HISTORY_PRESETS: { label: string; range: ChartRange }[] = [
  { label: "Today", range: { kind: "days", days: 1 } },
  { label: "Last 7 Days", range: { kind: "days", days: 7 } },
  { label: "Last 30 Days", range: { kind: "days", days: 30 } },
];

// Makes the exact period a range covers visible on screen — e.g. "11 Dec
// 2026" for Today, "5 Dec – 11 Dec 2026" for Last 7 Days — so the numbers
// below never require the viewer to mentally reconstruct the window.
function formatPeriodLabel(range: ChartRange): string {
  const { from, to } = rangeBounds(range);
  const fmt = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  return from.toDateString() === to.toDateString() ? fmt(from) : `${fmt(from)} – ${fmt(to)}`;
}

// The "gateway" page Shreyas asked for: pool tables and PS5 stations as
// selectable resources, start a session (PS5 asks player count first,
// since that changes the rate), watch it run live, end it whenever and get
// an exact to-the-minute bill with Happy Hour already factored in. Checkout
// has one discount today — "Redeem Wallet Balance" — deliberately built as
// a list (DISCOUNT_TYPES below) rather than a single hardcoded option,
// since Shreyas expects "more and more things like this" over time.
// Admin-only, same reasoning as WalletAdminPage.tsx: this ends in a real
// money write (redeemCredit) and a session record, not just viewing.

const DISCOUNT_TYPES = [
  { id: "none", label: "No discount" },
  { id: "wallet", label: "Redeem Wallet Balance" },
  // Future discount types (e.g. a flat promo code, a staff comp) add a row
  // here and a branch in the dialog below.
] as const;
type DiscountTypeId = (typeof DISCOUNT_TYPES)[number]["id"];

function formatElapsed(startedAt: string, now: Date): string {
  const ms = Math.max(0, now.getTime() - new Date(startedAt).getTime());
  const totalMinutes = Math.floor(ms / 60000);
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  if (h === 0) return `${m}m`;
  return `${h}h ${m}m`;
}

function resourceLabel(resourceId: string): string {
  return RESOURCES.find((r) => r.id === resourceId)?.label ?? resourceId;
}

function maskPhone(phone: string): string {
  if (phone.length < 4) return phone;
  return `••••••${phone.slice(-4)}`;
}

// Splits one combined discount across several sessions' subtotals,
// proportional to each session's share of the combined bill — so when a
// customer moves from PS5 to pool mid-visit and checks out both together,
// each session's own `amount`/`discount_amount` record still adds up
// correctly instead of dumping the whole discount on just one of them.
// Rounding remainder goes to the last entry so the total matches exactly.
function allocateDiscount(subtotals: number[], totalDiscount: number): number[] {
  if (totalDiscount <= 0 || subtotals.length === 0) return subtotals.map(() => 0);
  const total = subtotals.reduce((a, b) => a + b, 0);
  if (total <= 0) return subtotals.map(() => 0);
  const allocated = subtotals.map((s) => Math.round((s / total) * totalDiscount));
  const diff = totalDiscount - allocated.reduce((a, b) => a + b, 0);
  allocated[allocated.length - 1] += diff;
  return allocated;
}

// For a <input type="datetime-local"> value — local time, no timezone
// suffix, minute precision (YYYY-MM-DDTHH:mm).
function toDatetimeLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function BookingsPage() {
  const { isAdmin } = useAdmin();
  const [sessionsByResource, setSessionsByResource] = useState<Record<string, Session>>({});
  const [now, setNow] = useState(new Date());
  const [startDialog, setStartDialog] = useState<Resource | null>(null);
  const [startPlayers, setStartPlayers] = useState(1);
  const [startAt, setStartAt] = useState("");
  // An array, not a single session — "combine with other active sessions"
  // (e.g. someone moves from PS5 to pool mid-visit) adds more entries here,
  // all billed and redeemed against together as one checkout.
  const [endDialog, setEndDialog] = useState<{ resource: Resource; session: Session }[] | null>(null);
  const [endAt, setEndAt] = useState("");
  const [discountType, setDiscountType] = useState<DiscountTypeId>("none");
  const [phone, setPhone] = useState("");
  const [wallet, setWallet] = useState<Wallet | null | "not_found">(null);
  const [redeemAmount, setRedeemAmount] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [pageError, setPageError] = useState<string | null>(null);
  const [recentSessions, setRecentSessions] = useState<Session[]>([]);

  // Derived from endAt (editable, defaults to now) rather than a value
  // frozen when the dialog opened — editing the end time recomputes the
  // bill live, same idea as the start-time field.
  const endedAtIso = endAt ? new Date(endAt).toISOString() : new Date().toISOString();
  const endSubtotals = (endDialog ?? []).map((e) => computeSessionCost(e.resource.type, e.session.players, e.session.startedAt, endedAtIso));
  const combinedSubtotal = endSubtotals.reduce((a, b) => a + b, 0);
  // Other currently-occupied resources, not yet part of this checkout —
  // offered as "also checkout" options inside the dialog.
  const otherActiveEntries = endDialog
    ? Object.entries(sessionsByResource)
        .filter(([resourceId]) => !endDialog.some((e) => e.resource.id === resourceId))
        .map(([, session]) => ({ resource: RESOURCES.find((r) => r.id === session.resourceId)!, session }))
        .filter((e) => e.resource)
    : [];

  async function refresh() {
    const active = await loadActiveSessions();
    if (!active) {
      setPageError("Couldn't load sessions — the `sessions` table may not be set up in Supabase yet (see CLAUDE.md).");
      return;
    }
    setPageError(null);
    const map: Record<string, Session> = {};
    for (const s of active) map[s.resourceId] = s;
    setSessionsByResource(map);
  }

  async function refreshHistory() {
    const recent = await loadRecentSessions();
    if (recent) setRecentSessions(recent);
  }

  useEffect(() => {
    void refresh();
    void refreshHistory();
    const pollId = setInterval(() => void refresh(), 10000);
    const historyPollId = setInterval(() => void refreshHistory(), 30000);
    const tickId = setInterval(() => setNow(new Date()), 1000);
    return () => {
      clearInterval(pollId);
      clearInterval(historyPollId);
      clearInterval(tickId);
    };
  }, []);

  function handleResourceClick(resource: Resource) {
    const active = sessionsByResource[resource.id];
    if (active) {
      setEndDialog([{ resource, session: active }]);
      setEndAt(toDatetimeLocal(new Date()));
      setDiscountType("none");
      setPhone("");
      setWallet(null);
      setRedeemAmount("");
      setStatus(null);
      return;
    }
    setStartPlayers(1);
    setStartAt(toDatetimeLocal(new Date()));
    setStartDialog(resource);
  }

  function handleAddToCheckout(entry: { resource: Resource; session: Session }) {
    setEndDialog((prev) => (prev ? [...prev, entry] : [entry]));
  }

  function handleRemoveFromCheckout(resourceId: string) {
    setEndDialog((prev) => {
      if (!prev || prev.length <= 1) return prev; // always keep at least one
      return prev.filter((e) => e.resource.id !== resourceId);
    });
  }

  async function handleStart(resource: Resource, players: number | null) {
    setBusy(true);
    // startAt is a local datetime-local string (no timezone) — new Date()
    // parses that as local time, same as the input itself displays.
    const startedAtIso = startAt ? new Date(startAt).toISOString() : undefined;
    const created = await startSession(resource.id, resource.type, players, startedAtIso);
    setBusy(false);
    setStartDialog(null);
    if (created) {
      setSessionsByResource((prev) => ({ ...prev, [resource.id]: created }));
      setPageError(null);
    } else {
      setPageError("Couldn't start the session — the `sessions` table may not be set up in Supabase yet (see CLAUDE.md).");
    }
  }

  async function handleWalletLookup() {
    setBusy(true);
    const found = await getWalletByPhone(phone);
    setWallet(found ?? "not_found");
    if (found) {
      const cap = Math.min(found.creditBalance, combinedSubtotal);
      setRedeemAmount(String(cap));
    }
    setBusy(false);
  }

  async function handleConfirmEnd() {
    if (!endDialog || endDialog.length === 0) return;
    setStatus(null);

    let discountAmount = 0;
    let discountReason: string | null = null;
    let redeemedPhone: string | null = null;

    if (discountType === "wallet") {
      const amt = Number(redeemAmount);
      if (!wallet || wallet === "not_found") {
        setStatus("Look up a wallet by phone first.");
        return;
      }
      if (!(amt > 0)) {
        setStatus("Enter a redeem amount greater than 0.");
        return;
      }
      if (amt > combinedSubtotal) {
        setStatus("Discount can't be more than the bill.");
        return;
      }
      setBusy(true);
      const label = endDialog.map((e) => e.resource.label).join(" + ");
      const result = await redeemCredit(wallet.phone, amt, `Session discount — ${label}`);
      if (!result.ok) {
        setBusy(false);
        setStatus(
          result.reason === "insufficient"
            ? "That's more than their remaining balance."
            : "Couldn't redeem from the wallet — try again.",
        );
        return;
      }
      discountAmount = amt;
      discountReason = "Wallet redemption";
      redeemedPhone = normalizePhone(wallet.phone);
    }

    setBusy(true);
    const discountShares = allocateDiscount(endSubtotals, discountAmount);
    const results = await Promise.all(
      endDialog.map((e, i) =>
        endSession({
          sessionId: e.session.id,
          subtotal: endSubtotals[i],
          discountAmount: discountShares[i],
          discountReason,
          phone: redeemedPhone,
          endedAt: endedAtIso,
        }),
      ),
    );
    setBusy(false);

    const failedCount = results.filter((ok) => !ok).length;
    if (failedCount > 0) {
      setStatus(
        discountAmount > 0
          ? `Discount applied, but ${failedCount} of ${results.length} session(s) failed to close — try again (don't redeem twice).`
          : `${failedCount} of ${results.length} session(s) failed to close — try again.`,
      );
      // Only drop the ones that actually closed — leave failed ones in the
      // active list so they're still reachable to retry.
      setSessionsByResource((prev) => {
        const next = { ...prev };
        endDialog.forEach((e, i) => {
          if (results[i]) delete next[e.resource.id];
        });
        return next;
      });
      void refreshHistory();
      return;
    }

    setSessionsByResource((prev) => {
      const next = { ...prev };
      endDialog.forEach((e) => delete next[e.resource.id]);
      return next;
    });
    setEndDialog(null);
    void refreshHistory();
  }

  if (!isAdmin) {
    return (
      <Box sx={{ minHeight: "100vh", bgcolor: "background.default", pb: 8 }}>
        <Container maxWidth="md" sx={{ pt: { xs: 4, md: 6 } }}>
          <PageHeader subtitle="Start and end pool table / PS5 sessions, with Happy Hour billing and wallet redemption at checkout." />
          <Paper elevation={0} sx={{ p: 3, borderRadius: 4 }}>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Managing bookings requires admin mode (tap the logo 5 times, or unlock at /team) — this ends in a real
              money write, same as Wallet Admin.
            </Typography>
          </Paper>
        </Container>
      </Box>
    );
  }

  const poolResources = RESOURCES.filter((r) => r.type === "pool");
  const ps5Resources = RESOURCES.filter((r) => r.type === "ps5");

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default", pb: 8 }}>
      <Container maxWidth="md" sx={{ pt: { xs: 4, md: 6 } }}>
        <PageHeader subtitle="Start and end pool table / PS5 sessions, with Happy Hour billing and wallet redemption at checkout." />

        {pageError && (
          <Paper elevation={0} sx={{ p: 2, borderRadius: 3, mb: 3, border: "1px solid rgba(255,107,107,0.3)" }}>
            <Typography variant="body2" sx={{ color: "#FF6B6B" }}>
              {pageError}
            </Typography>
          </Paper>
        )}

        <Stack spacing={4}>
          <ResourceGroup
            title="Pool Tables"
            resources={poolResources}
            sessionsByResource={sessionsByResource}
            now={now}
            onClick={handleResourceClick}
          />
          <ResourceGroup
            title="PS5 Stations"
            resources={ps5Resources}
            sessionsByResource={sessionsByResource}
            now={now}
            onClick={handleResourceClick}
          />

          <BookingHistory sessions={recentSessions} />
        </Stack>
      </Container>

      {/* Start session — PS5 asks player count too; both ask a start time
          (defaults to now, editable for a session that actually started
          earlier and nobody hit "Start" yet). */}
      <Dialog open={Boolean(startDialog)} onClose={() => setStartDialog(null)} fullWidth maxWidth="xs">
        <DialogTitle>Start {startDialog?.label}</DialogTitle>
        <DialogContent>
          <Stack spacing={2.5}>
            {startDialog?.type === "ps5" && (
              <Box>
                <Typography variant="body2" sx={{ color: "text.secondary", mb: 1 }}>
                  How many players?
                </Typography>
                <Stack direction="row" spacing={1}>
                  {[1, 2, 3, 4].map((n) => (
                    <Chip
                      key={n}
                      label={n}
                      clickable
                      onClick={() => setStartPlayers(n)}
                      color={startPlayers === n ? "primary" : "default"}
                      sx={startPlayers === n ? { color: "#04140a" } : undefined}
                    />
                  ))}
                </Stack>
              </Box>
            )}
            <TextField
              type="datetime-local"
              size="small"
              label="Start time"
              value={startAt}
              onChange={(e) => setStartAt(e.target.value)}
              slotProps={{ inputLabel: { shrink: true } }}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setStartDialog(null)}>Cancel</Button>
          <Button
            variant="contained"
            disabled={busy}
            sx={{ color: "#04140a" }}
            onClick={() => startDialog && handleStart(startDialog, startDialog.type === "ps5" ? startPlayers : null)}
          >
            Start Session
          </Button>
        </DialogActions>
      </Dialog>

      {/* End session / checkout — can combine several active sessions into
          one bill + one redemption, e.g. someone moves from PS5 to pool
          mid-visit instead of being forced through two separate checkouts. */}
      <Dialog open={Boolean(endDialog)} onClose={() => setEndDialog(null)} fullWidth maxWidth="xs">
        <DialogTitle>{endDialog ? `Checkout: ${endDialog.map((e) => e.resource.label).join(" + ")}` : ""}</DialogTitle>
        <DialogContent>
          {endDialog && (
            <Stack spacing={2}>
              <TextField
                type="datetime-local"
                size="small"
                label="End time"
                value={endAt}
                onChange={(e) => setEndAt(e.target.value)}
                slotProps={{ inputLabel: { shrink: true } }}
              />

              <Stack spacing={1}>
                {endDialog.map((e, i) => (
                  <Stack key={e.resource.id} direction="row" sx={{ justifyContent: "space-between", alignItems: "center" }}>
                    <Box>
                      <Typography variant="body2" sx={{ fontWeight: 700 }}>
                        {e.resource.label}
                        {e.session.players ? ` · ${e.session.players}p` : ""}
                      </Typography>
                      <Typography variant="caption" sx={{ color: "text.secondary" }}>
                        {formatElapsed(e.session.startedAt, new Date(endedAtIso))} · ₹{endSubtotals[i]}
                      </Typography>
                    </Box>
                    {endDialog.length > 1 && (
                      <Button size="small" onClick={() => handleRemoveFromCheckout(e.resource.id)} sx={{ color: "text.secondary", minWidth: 0 }}>
                        Remove
                      </Button>
                    )}
                  </Stack>
                ))}
              </Stack>

              {otherActiveEntries.length > 0 && (
                <Box>
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    Also checkout together:
                  </Typography>
                  <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1, mt: 0.5 }}>
                    {otherActiveEntries.map((e) => (
                      <Chip
                        key={e.resource.id}
                        label={e.resource.label}
                        clickable
                        size="small"
                        variant="outlined"
                        onClick={() => handleAddToCheckout(e)}
                      />
                    ))}
                  </Stack>
                </Box>
              )}

              <Box>
                <Typography variant="body2" sx={{ color: "text.secondary" }}>
                  Total
                </Typography>
                <Typography variant="h5" sx={{ fontWeight: 800, mt: 0.5 }}>
                  ₹{combinedSubtotal}
                </Typography>
              </Box>

              <Select size="small" value={discountType} onChange={(e) => setDiscountType(e.target.value as DiscountTypeId)}>
                {DISCOUNT_TYPES.map((d) => (
                  <MenuItem key={d.id} value={d.id}>
                    {d.label}
                  </MenuItem>
                ))}
              </Select>

              {discountType === "wallet" && (
                <Stack spacing={1.5}>
                  <Stack direction="row" spacing={1}>
                    <TextField
                      fullWidth
                      size="small"
                      type="tel"
                      placeholder="10-digit mobile number"
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                    />
                    <Button variant="outlined" onClick={handleWalletLookup} disabled={busy}>
                      Look up
                    </Button>
                  </Stack>

                  {wallet === "not_found" && (
                    <Typography variant="body2" sx={{ color: "#FF6B6B" }}>
                      No wallet found for that number.
                    </Typography>
                  )}

                  {wallet && wallet !== "not_found" && (
                    <>
                      <Typography variant="body2" sx={{ color: "text.secondary" }}>
                        Balance: ₹{wallet.creditBalance}
                      </Typography>
                      <TextField
                        size="small"
                        type="number"
                        label="Redeem amount"
                        value={redeemAmount}
                        onChange={(e) => setRedeemAmount(e.target.value)}
                      />
                    </>
                  )}
                </Stack>
              )}

              {status && (
                <Typography variant="body2" sx={{ color: "text.secondary" }}>
                  {status}
                </Typography>
              )}
            </Stack>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setEndDialog(null)}>Cancel</Button>
          <Button variant="contained" disabled={busy} sx={{ color: "#04140a" }} onClick={handleConfirmEnd}>
            Confirm & End
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

function ResourceGroup({
  title,
  resources,
  sessionsByResource,
  now,
  onClick,
}: {
  title: string;
  resources: Resource[];
  sessionsByResource: Record<string, Session>;
  now: Date;
  onClick: (resource: Resource) => void;
}) {
  return (
    <Box>
      <Typography variant="h6" sx={{ fontWeight: 800, mb: 1.5 }}>
        {title}
      </Typography>
      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "1fr 1fr 1fr 1fr" }, gap: 1.5 }}>
        {resources.map((resource) => {
          const active = sessionsByResource[resource.id];
          return (
            <Paper
              key={resource.id}
              elevation={0}
              onClick={() => onClick(resource)}
              sx={{
                p: 2,
                borderRadius: 3,
                cursor: "pointer",
                border: active ? "1px solid rgba(57,255,136,0.5)" : "1px solid rgba(255,255,255,0.08)",
                bgcolor: active ? "rgba(57,255,136,0.08)" : "background.paper",
              }}
            >
              <Typography variant="subtitle2" sx={{ fontWeight: 700 }}>
                {resource.label}
              </Typography>
              {active ? (
                <>
                  <Chip label="In session" size="small" color="primary" sx={{ mt: 1, mb: 1, color: "#04140a", fontWeight: 700 }} />
                  <Typography variant="body2" sx={{ color: "text.secondary" }}>
                    {formatElapsed(active.startedAt, now)}
                    {active.players ? ` · ${active.players}p` : ""}
                  </Typography>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    ₹{computeSessionCost(resource.type, active.players, active.startedAt, now.toISOString())}
                  </Typography>
                </>
              ) : (
                <Typography variant="body2" sx={{ color: "text.secondary", mt: 1 }}>
                  Free — tap to start
                </Typography>
              )}
            </Paper>
          );
        })}
      </Box>
    </Box>
  );
}

// "where can I see the booking history from the admin side" — completed
// sessions (`endedAt` set), newest first, plus a few today-scoped totals.
// Active sessions aren't in this list — they're the resource grid above.
function BookingHistory({ sessions }: { sessions: Session[] }) {
  const [range, setRange] = useState<ChartRange>({ kind: "days", days: 1 });
  const [customMode, setCustomMode] = useState(false);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");

  const completed = sessions.filter((s) => s.endedAt);
  const { from, to } = rangeBounds(range);
  const inRange = completed.filter((s) => {
    const d = new Date(s.startedAt);
    return d >= from && d <= to;
  });
  const rangeRevenue = inRange.reduce((sum, s) => sum + (s.amount ?? 0), 0);
  const rangeDiscounts = inRange.reduce((sum, s) => sum + s.discountAmount, 0);

  const revenueChartData = bucketValues(
    inRange.map((s) => ({ timestamp: s.startedAt, value: s.amount ?? 0 })),
    range,
  );

  const selectedPresetLabel = !customMode ? HISTORY_PRESETS.find((p) => JSON.stringify(p.range) === JSON.stringify(range))?.label : undefined;

  return (
    <Box>
      <Typography variant="h6" sx={{ fontWeight: 800, mb: 1.5 }}>
        Booking History
      </Typography>

      <ToggleButtonGroup
        exclusive
        size="small"
        value={customMode ? "custom" : selectedPresetLabel}
        onChange={(_, value) => {
          if (!value) return;
          if (value === "custom") {
            setCustomMode(true);
            return;
          }
          const preset = HISTORY_PRESETS.find((p) => p.label === value);
          if (preset) {
            setCustomMode(false);
            setRange(preset.range);
          }
        }}
        sx={{
          mb: 1.5,
          flexWrap: "wrap",
          "& .MuiToggleButton-root": { textTransform: "none", fontWeight: 600 },
          "& .Mui-selected": { color: "#04140a !important", bgcolor: "#39FF88 !important" },
        }}
      >
        {HISTORY_PRESETS.map((p) => (
          <ToggleButton key={p.label} value={p.label}>
            {p.label}
          </ToggleButton>
        ))}
        <ToggleButton value="custom">Custom</ToggleButton>
      </ToggleButtonGroup>

      {customMode && (
        <Stack direction="row" spacing={1.5} sx={{ mb: 1.5 }}>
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

      <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
        Showing: <strong style={{ color: "#F2C744" }}>{formatPeriodLabel(range)}</strong>
      </Typography>

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(3, 1fr)" }, gap: 2, mb: 2.5 }}>
        <MetricCard label="Sessions" value={String(inRange.length)} />
        <MetricCard label="Revenue" value={`₹${rangeRevenue}`} accent="#39FF88" size="lg" />
        <MetricCard label="Discounts given" value={`₹${rangeDiscounts}`} accent="#F2C744" />
      </Box>

      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
        Revenue by {range.kind === "hours" ? "hour" : "day"}
      </Typography>
      <Box sx={{ width: "100%", height: 220, mb: 2.5 }}>
        <BarChart
          height={220}
          series={[{ data: revenueChartData.map((d) => d.count), label: "Revenue (₹)", color: "#39FF88" }]}
          xAxis={[{ data: revenueChartData.map((d) => d.label), scaleType: "band" }]}
          grid={{ horizontal: true }}
          sx={{
            "& .MuiChartsAxis-tickLabel": { fill: "#9AA4B2" },
            "& .MuiChartsAxis-label": { fill: "#9AA4B2" },
            "& .MuiChartsAxis-line, & .MuiChartsAxis-tick": { stroke: "rgba(255,255,255,0.15)" },
          }}
        />
      </Box>

      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
        Sessions in this period
      </Typography>
      {inRange.length === 0 ? (
        <Typography variant="body2" sx={{ color: "text.secondary" }}>
          No completed sessions in this range.
        </Typography>
      ) : (
        <Stack spacing={1}>
          {inRange.map((s) => (
            <Paper key={s.id} elevation={0} sx={{ p: 1.5, borderRadius: 2.5 }}>
              <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "flex-start", gap: 2 }}>
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    {resourceLabel(s.resourceId)}
                    {s.players ? ` · ${s.players}p` : ""}
                  </Typography>
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    {new Date(s.startedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                    {" · "}
                    {s.endedAt ? formatElapsed(s.startedAt, new Date(s.endedAt)) : ""}
                    {s.phone ? ` · ${maskPhone(s.phone)}` : ""}
                  </Typography>
                </Box>
                <Box sx={{ textAlign: "right", flexShrink: 0 }}>
                  <Typography variant="body2" sx={{ fontWeight: 700 }}>
                    ₹{s.amount ?? 0}
                  </Typography>
                  {s.discountAmount > 0 && (
                    <Typography variant="caption" sx={{ color: "#F2C744" }}>
                      -₹{s.discountAmount} {s.discountReason}
                    </Typography>
                  )}
                </Box>
              </Stack>
            </Paper>
          ))}
        </Stack>
      )}
    </Box>
  );
}
