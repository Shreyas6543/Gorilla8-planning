import { useEffect, useState } from "react";
import { Box, Button, Chip, Paper, Stack, TextField, ToggleButton, ToggleButtonGroup, Typography } from "@mui/material";
import { loadMenuItems, createOrder, type MenuItem, type OrderLineItem } from "../lib/foodBilling";
import { loadRecentSessions, RESOURCES, type Session } from "../lib/sessions";

// For a <input type="datetime-local"> value — local time, minute precision.
function toDatetimeLocal(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

// How many of the most-recent bookings to show by default in the "Link to
// a booking" picker — Shreyas rarely tags food to an older booking ("I
// dont use the older bookings all the time it is very rare case
// scenerio"), so showing all 50 candidates unconditionally was just
// clutter. "Show more" or typing a search reveals the rest.
const RECENT_SESSION_LIMIT = 8;

function sessionLabel(s: Session): string {
  const resource = RESOURCES.find((r) => r.id === s.resourceId);
  const status = s.endedAt == null ? "running" : s.paidAt ? "paid" : "paused";
  const when = new Date(s.startedAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  return `${resource?.label ?? s.resourceId} · ${when} (${status})`;
}

// The live order-builder, kept on BookingsPage.tsx for use while actually
// billing a customer. Menu management (add/edit/delete items) and order
// HISTORY (per-day totals) moved to their own page — FoodBillingPage.tsx
// at /food-billing — per Shreyas: "can we have this menu and adding item
// in a separate page... and then with the billing we would need these
// things to show up" (the menu items still need to appear here to build
// an order from, just not managed here).
//
// An order can either stand alone (with its own date/time, in case it's
// being logged after the fact) or get tagged to a current booking — "I
// need a way to link it with the order which is already created." The
// link is a reference tag only, per Shreyas's own call: the food order
// still gets paid for on its own either way, this doesn't merge it into
// the session's bill.
export function FoodBillingSection() {
  const [menuItems, setMenuItems] = useState<MenuItem[] | null | "loading">("loading");
  const [cart, setCart] = useState<OrderLineItem[]>([]);
  const [linkMode, setLinkMode] = useState<"standalone" | "linked">("standalone");
  const [candidateSessions, setCandidateSessions] = useState<Session[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [sessionSearch, setSessionSearch] = useState("");
  // Pre-filled with now rather than left blank — "when I am not attaching
  // it to the booking I need to have pre-filled time details there with
  // Date.now()" per Shreyas. Still editable, for logging a sale after the
  // fact; re-stamped whenever standalone mode is (re)selected so it never
  // shows a stale time from whenever the page was loaded.
  const [orderDate, setOrderDate] = useState(() => toDatetimeLocal(new Date()));
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    loadMenuItems().then(setMenuItems);
    // Recent sessions, not just active/pending — a booking the admin
    // wants to tag food to might already be fully paid (e.g. "yesterday's
    // booking"), which wouldn't show up in an active/pending-only list.
    loadRecentSessions(50).then((recent) => {
      if (recent) setCandidateSessions(recent);
    });
  }, []);

  function addToCart(item: MenuItem) {
    setCart((prev) => {
      const existing = prev.find((l) => l.name === item.name && l.unitPrice === item.price);
      if (existing) {
        return prev.map((l) => (l === existing ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [...prev, { name: item.name, unitPrice: item.price, unitBuyPrice: item.buyPrice, quantity: 1 }];
    });
  }

  function updateCartLine(index: number, patch: Partial<OrderLineItem>) {
    setCart((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }

  function removeCartLine(index: number) {
    setCart((prev) => prev.filter((_, i) => i !== index));
  }

  const cartTotal = cart.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);

  // candidateSessions is already most-recent-first (loadRecentSessions
  // orders by started_at desc). A search narrows across the FULL list, not
  // just the visible slice — otherwise typing to find an older booking
  // wouldn't find it. With no search, show just the recent slice unless
  // "Show more" was tapped.
  const searchedSessions = sessionSearch.trim()
    ? candidateSessions.filter((s) => sessionLabel(s).toLowerCase().includes(sessionSearch.trim().toLowerCase()))
    : candidateSessions;
  const visibleSessions = sessionSearch.trim() || showAllSessions ? searchedSessions : searchedSessions.slice(0, RECENT_SESSION_LIMIT);
  const hiddenSessionCount = searchedSessions.length - visibleSessions.length;

  async function handleCompleteOrder() {
    if (cart.length === 0) return;
    setBusy(true);
    // Linked orders inherit the booking's own date ("the food menu linked
    // to the items should be billed for the date of that booking", not
    // today's date) — standalone orders use whatever's typed, or now().
    const linkedSession = linkMode === "linked" ? candidateSessions.find((s) => s.id === selectedSessionId) : undefined;
    const occurredAt = linkedSession
      ? linkedSession.startedAt
      : linkMode === "standalone" && orderDate
        ? new Date(orderDate).toISOString()
        : undefined;
    const created = await createOrder(cart, {
      linkedSessionId: linkMode === "linked" ? selectedSessionId : null,
      occurredAt,
    });
    setBusy(false);
    if (created) {
      setCart([]);
      setLinkMode("standalone");
      setSelectedSessionId(null);
      setOrderDate(toDatetimeLocal(new Date()));
      setStatus("Order saved.");
    } else {
      setStatus("Couldn't save that order — try again.");
    }
  }

  if (menuItems === null) {
    return (
      <Box>
        <Typography variant="h6" sx={{ fontWeight: 800, mb: 1.5 }}>
          Food Order
        </Typography>
        <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4, border: "1px solid rgba(255,107,107,0.3)" }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 1, color: "#FF6B6B" }}>
            menu_items / food_orders tables not found
          </Typography>
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Run the <code>menu_items</code> and <code>food_orders</code> blocks at the bottom of{" "}
            <code>supabase_new_tables.sql</code> in the Supabase SQL editor, then reload this page.
          </Typography>
        </Paper>
      </Box>
    );
  }

  return (
    <Box>
      <Typography variant="h6" sx={{ fontWeight: 800, mb: 1.5 }}>
        Food Order
      </Typography>

      <Paper elevation={0} sx={{ p: { xs: 2, md: 2.5 }, borderRadius: 4 }}>
        {menuItems === "loading" ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            Loading menu…
          </Typography>
        ) : menuItems.length === 0 ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            No menu items yet — add some on the Food Billing page.
          </Typography>
        ) : (
          <>
            <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1, mb: 2 }}>
              {menuItems.map((item) => (
                <Chip
                  key={item.id}
                  label={`${item.name} · ₹${item.price}`}
                  clickable
                  onClick={() => addToCart(item)}
                  sx={{ bgcolor: "rgba(57,255,136,0.08)", border: "1px solid rgba(57,255,136,0.25)" }}
                />
              ))}
            </Stack>

            {cart.length === 0 ? (
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                Tap items above to add them to the order.
              </Typography>
            ) : (
              <Stack spacing={1.5}>
                {cart.map((line, i) => (
                  <Stack key={i} direction="row" spacing={1} sx={{ alignItems: "center" }}>
                    <Typography variant="body2" sx={{ flex: 1, fontWeight: 600 }}>
                      {line.name}
                    </Typography>
                    <Button size="small" onClick={() => updateCartLine(i, { quantity: Math.max(1, line.quantity - 1) })} sx={{ minWidth: 0 }}>
                      −
                    </Button>
                    <Typography variant="body2" sx={{ minWidth: 20, textAlign: "center" }}>
                      {line.quantity}
                    </Typography>
                    <Button size="small" onClick={() => updateCartLine(i, { quantity: line.quantity + 1 })} sx={{ minWidth: 0 }}>
                      +
                    </Button>
                    {/* Per-sale price override — e.g. Maggi normally ₹50, sold
                        for ₹30 as a discount, without changing the menu's
                        default price for next time. */}
                    <TextField
                      size="small"
                      type="number"
                      label="Price"
                      value={line.unitPrice}
                      onChange={(e) => updateCartLine(i, { unitPrice: Number(e.target.value) || 0 })}
                      sx={{ width: 90 }}
                    />
                    <Typography variant="body2" sx={{ fontWeight: 700, minWidth: 60, textAlign: "right" }}>
                      ₹{line.unitPrice * line.quantity}
                    </Typography>
                    <Button size="small" onClick={() => removeCartLine(i)} sx={{ color: "#FF6B6B", minWidth: 0 }}>
                      ✕
                    </Button>
                  </Stack>
                ))}

                <Box sx={{ pt: 1, borderTop: "1px solid rgba(255,255,255,0.1)" }}>
                  <Typography variant="caption" sx={{ color: "text.secondary", mb: 0.75, display: "block" }}>
                    This order:
                  </Typography>
                  <ToggleButtonGroup
                    exclusive
                    size="small"
                    value={linkMode}
                    onChange={(_, v) => {
                      if (!v) return;
                      // Re-stamp on every switch back to standalone so the
                      // prefilled time is "now", not whenever the page loaded.
                      if (v === "standalone") setOrderDate(toDatetimeLocal(new Date()));
                      setLinkMode(v);
                    }}
                    sx={{
                      mb: 1,
                      "& .MuiToggleButton-root": { textTransform: "none", fontWeight: 600 },
                      "& .Mui-selected": { color: "#04140a !important", bgcolor: "#39FF88 !important" },
                    }}
                  >
                    <ToggleButton value="standalone">Standalone</ToggleButton>
                    <ToggleButton value="linked">Link to a booking</ToggleButton>
                  </ToggleButtonGroup>

                  {linkMode === "linked" ? (
                    candidateSessions.length === 0 ? (
                      <Typography variant="body2" sx={{ color: "text.secondary", mb: 1 }}>
                        No recent bookings to link to yet.
                      </Typography>
                    ) : (
                      <>
                        {candidateSessions.length > RECENT_SESSION_LIMIT && (
                          <TextField
                            size="small"
                            placeholder="Search older bookings…"
                            value={sessionSearch}
                            onChange={(e) => setSessionSearch(e.target.value)}
                            sx={{ mb: 1, width: "100%", maxWidth: 260 }}
                          />
                        )}
                        {visibleSessions.length === 0 ? (
                          <Typography variant="body2" sx={{ color: "text.secondary", mb: 1 }}>
                            No bookings match that search.
                          </Typography>
                        ) : (
                          <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap", rowGap: 1, mb: 1 }}>
                            {visibleSessions.map((s) => (
                              <Chip
                                key={s.id}
                                label={sessionLabel(s)}
                                clickable
                                size="small"
                                variant={selectedSessionId === s.id ? "filled" : "outlined"}
                                color={selectedSessionId === s.id ? "primary" : "default"}
                                sx={selectedSessionId === s.id ? { color: "#04140a" } : undefined}
                                onClick={() => setSelectedSessionId(selectedSessionId === s.id ? null : s.id)}
                              />
                            ))}
                          </Stack>
                        )}
                        {!sessionSearch.trim() && hiddenSessionCount > 0 && (
                          <Button size="small" onClick={() => setShowAllSessions(true)} sx={{ mb: 1, textTransform: "none" }}>
                            Show {hiddenSessionCount} more…
                          </Button>
                        )}
                        {!sessionSearch.trim() && showAllSessions && candidateSessions.length > RECENT_SESSION_LIMIT && (
                          <Button size="small" onClick={() => setShowAllSessions(false)} sx={{ mb: 1, ml: 1, textTransform: "none" }}>
                            Show fewer
                          </Button>
                        )}
                      </>
                    )
                  ) : (
                    <TextField
                      type="datetime-local"
                      size="small"
                      label="Order date/time"
                      value={orderDate}
                      onChange={(e) => setOrderDate(e.target.value)}
                      slotProps={{ inputLabel: { shrink: true } }}
                      sx={{ mb: 1 }}
                    />
                  )}
                </Box>

                <Stack
                  direction="row"
                  sx={{ justifyContent: "space-between", alignItems: "center", pt: 1, borderTop: "1px solid rgba(255,255,255,0.1)" }}
                >
                  <Typography sx={{ fontWeight: 800 }}>Total: ₹{cartTotal}</Typography>
                  <Button variant="contained" sx={{ color: "#04140a" }} onClick={handleCompleteOrder} disabled={busy}>
                    Complete Order
                  </Button>
                </Stack>
              </Stack>
            )}
          </>
        )}

        {status && (
          <Typography variant="body2" sx={{ color: "text.secondary", mt: 1.5 }}>
            {status}
          </Typography>
        )}
      </Paper>
    </Box>
  );
}
