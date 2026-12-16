import { useEffect, useState } from "react";
import {
  Box,
  Button,
  Container,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Paper,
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
import { bucketValues, rangeBounds, type ChartRange } from "../lib/qrScans";
import {
  loadMenuItems,
  addMenuItem,
  updateMenuItem,
  deleteMenuItem,
  loadOrdersBetween,
  deleteOrder,
  orderCost,
  orderProfit,
  type MenuItem,
  type FoodOrder,
} from "../lib/foodBilling";

// Menu management + order history — split out from BookingsPage.tsx's
// "Food Order" section per Shreyas: "can we have this menu and adding
// item in a separate page... the food billing also I need it in a
// separate page to see what all orders had happened and then like per
// day order kind of a thing." The live order-builder itself stays on
// /bookings (FoodBillingSection.tsx) for use while actually billing —
// this page is for setup (the menu) and looking back (order history).

const HISTORY_PRESETS: { label: string; range: ChartRange }[] = [
  { label: "Today", range: { kind: "days", days: 1 } },
  { label: "Last 7 Days", range: { kind: "days", days: 7 } },
  { label: "Last 30 Days", range: { kind: "days", days: 30 } },
];

function formatPeriodLabel(range: ChartRange): string {
  const { from, to } = rangeBounds(range);
  const fmt = (d: Date) => d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  return from.toDateString() === to.toDateString() ? fmt(from) : `${fmt(from)} – ${fmt(to)}`;
}

export function FoodBillingPage() {
  const { isAdmin } = useAdmin();
  const [menuItems, setMenuItems] = useState<MenuItem[] | null | "loading">("loading");
  const [orders, setOrders] = useState<FoodOrder[] | null>(null);
  const [newItemName, setNewItemName] = useState("");
  const [newItemPrice, setNewItemPrice] = useState("");
  const [newItemBuyPrice, setNewItemBuyPrice] = useState("");
  const [editingMenuId, setEditingMenuId] = useState<number | null>(null);
  const [editingPrice, setEditingPrice] = useState("");
  const [editingBuyPrice, setEditingBuyPrice] = useState("");
  const [deleteConfirmOrder, setDeleteConfirmOrder] = useState<FoodOrder | null>(null);
  const [range, setRange] = useState<ChartRange>({ kind: "days", days: 7 });
  const [customMode, setCustomMode] = useState(false);
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  async function refreshMenu() {
    setMenuItems(await loadMenuItems());
  }

  // Queried directly by the active range's date bounds — same fix as
  // BookingHistory's loadSessionsBetween(): a flat loadRecentOrders() plus
  // client-side date filtering silently drops older orders from the
  // revenue/profit totals once the table grows past that fetch's row cap.
  // Re-fetches whenever the range selection changes, not once on mount.
  async function refreshOrders() {
    const { from, to } = rangeBounds(range);
    const data = await loadOrdersBetween(from, to);
    if (data) setOrders(data);
  }

  useEffect(() => {
    void refreshMenu();
  }, []);

  useEffect(() => {
    void refreshOrders();
    const pollId = setInterval(() => void refreshOrders(), 20000);
    return () => clearInterval(pollId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [JSON.stringify(range)]);

  async function handleAddMenuItem() {
    const price = Number(newItemPrice);
    const buyPrice = newItemBuyPrice ? Number(newItemBuyPrice) : null;
    if (!newItemName.trim() || !(price > 0)) {
      setStatus("Enter a name and a price greater than 0.");
      return;
    }
    setBusy(true);
    const created = await addMenuItem(newItemName, price, buyPrice);
    setBusy(false);
    if (created) {
      setNewItemName("");
      setNewItemPrice("");
      setNewItemBuyPrice("");
      setStatus(null);
      void refreshMenu();
    } else {
      setStatus("Couldn't add that item — try again.");
    }
  }

  async function handleSaveMenuPrice(id: number) {
    const price = Number(editingPrice);
    const buyPrice = editingBuyPrice ? Number(editingBuyPrice) : null;
    if (!(price > 0)) {
      setStatus("Enter a price greater than 0.");
      return;
    }
    setBusy(true);
    const ok = await updateMenuItem(id, { price, buyPrice });
    setBusy(false);
    setEditingMenuId(null);
    if (ok) void refreshMenu();
    else setStatus("Couldn't update that item — try again.");
  }

  async function handleDeleteMenuItem(id: number) {
    setBusy(true);
    const ok = await deleteMenuItem(id);
    setBusy(false);
    if (ok) void refreshMenu();
    else setStatus("Couldn't delete that item — try again.");
  }

  async function handleDeleteOrder() {
    if (!deleteConfirmOrder) return;
    setBusy(true);
    const ok = await deleteOrder(deleteConfirmOrder.id);
    setBusy(false);
    setDeleteConfirmOrder(null);
    if (ok) void refreshOrders();
    else setStatus("Couldn't delete that order — try again.");
  }

  if (!isAdmin) {
    return (
      <Box sx={{ minHeight: "100vh", bgcolor: "background.default", pb: 8 }}>
        <Container maxWidth="md" sx={{ pt: { xs: 4, md: 6 } }}>
          <PageHeader subtitle="Manage the food/café menu and see order history." />
          <Paper elevation={0} sx={{ p: 3, borderRadius: 4 }}>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Managing the menu requires admin mode (tap the logo 5 times, or unlock at /team) — this ends in real
              menu/order writes, same as Bookings.
            </Typography>
          </Paper>
        </Container>
      </Box>
    );
  }

  if (menuItems === null || orders === null) {
    return (
      <Box sx={{ minHeight: "100vh", bgcolor: "background.default", pb: 8 }}>
        <Container maxWidth="md" sx={{ pt: { xs: 4, md: 6 } }}>
          <PageHeader subtitle="Manage the food/café menu and see order history." />
          <Paper elevation={0} sx={{ p: { xs: 2, md: 3 }, borderRadius: 4, border: "1px solid rgba(255,107,107,0.3)" }}>
            <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 1, color: "#FF6B6B" }}>
              menu_items / food_orders tables not found
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Run the <code>menu_items</code> and <code>food_orders</code> blocks at the bottom of{" "}
              <code>supabase_new_tables.sql</code> in the Supabase SQL editor, then reload this page.
            </Typography>
          </Paper>
        </Container>
      </Box>
    );
  }

  // orders is already fetched scoped to `range` via loadOrdersBetween above.
  const inRange = orders;
  const rangeRevenue = inRange.reduce((sum, o) => sum + o.total, 0);
  const rangeCost = inRange.reduce((sum, o) => sum + orderCost(o), 0);
  const rangeProfit = inRange.reduce((sum, o) => sum + orderProfit(o), 0);
  const revenueChartData = bucketValues(
    inRange.map((o) => ({ timestamp: o.createdAt, value: o.total })),
    range,
  );
  const netProfitChartData = bucketValues(
    inRange.map((o) => ({ timestamp: o.createdAt, value: orderProfit(o) })),
    range,
  );
  const selectedPresetLabel = !customMode ? HISTORY_PRESETS.find((p) => JSON.stringify(p.range) === JSON.stringify(range))?.label : undefined;

  return (
    <Box sx={{ minHeight: "100vh", bgcolor: "background.default", pb: 8 }}>
      <Container maxWidth="md" sx={{ pt: { xs: 4, md: 6 } }}>
        <PageHeader subtitle="Manage the food/café menu and see order history." />

        <Stack spacing={4}>
          {/* Menu management */}
          <Box>
            <Typography variant="h6" sx={{ fontWeight: 800, mb: 1.5 }}>
              Menu
            </Typography>
            <Paper elevation={0} sx={{ p: { xs: 2, md: 2.5 }, borderRadius: 4 }}>
              <Stack direction="row" spacing={1} sx={{ mb: 1 }}>
                <TextField
                  size="small"
                  placeholder="Item name (e.g. Maggi)"
                  value={newItemName}
                  onChange={(e) => setNewItemName(e.target.value)}
                  sx={{ flex: 1 }}
                />
                <TextField
                  size="small"
                  type="number"
                  placeholder="Sell price"
                  value={newItemPrice}
                  onChange={(e) => setNewItemPrice(e.target.value)}
                  sx={{ width: 110 }}
                />
                <TextField
                  size="small"
                  type="number"
                  placeholder="Buy price (optional)"
                  value={newItemBuyPrice}
                  onChange={(e) => setNewItemBuyPrice(e.target.value)}
                  sx={{ width: 150 }}
                />
                <Button variant="outlined" onClick={handleAddMenuItem} disabled={busy}>
                  Add
                </Button>
              </Stack>
              <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mb: 2 }}>
                Buy price is for resold retail items (Red Bull, chips, bottled water) — leave blank for cooked items
                like Maggi where cost isn't tracked.
              </Typography>

              {menuItems === "loading" ? (
                <Typography variant="body2" sx={{ color: "text.secondary" }}>
                  Loading menu…
                </Typography>
              ) : menuItems.length === 0 ? (
                <Typography variant="body2" sx={{ color: "text.secondary" }}>
                  No menu items yet — add one above.
                </Typography>
              ) : (
                <Stack spacing={1}>
                  {menuItems.map((item) => (
                    <Stack
                      key={item.id}
                      direction="row"
                      spacing={1.5}
                      sx={{ alignItems: "center", p: 1, borderRadius: 2, bgcolor: "rgba(255,255,255,0.03)" }}
                    >
                      <Typography variant="body2" sx={{ fontWeight: 600, flex: 1 }}>
                        {item.name}
                      </Typography>
                      {editingMenuId === item.id ? (
                        <>
                          <TextField
                            size="small"
                            type="number"
                            label="Sell"
                            value={editingPrice}
                            onChange={(e) => setEditingPrice(e.target.value)}
                            sx={{ width: 85 }}
                          />
                          <TextField
                            size="small"
                            type="number"
                            label="Buy"
                            value={editingBuyPrice}
                            onChange={(e) => setEditingBuyPrice(e.target.value)}
                            sx={{ width: 85 }}
                          />
                          <Button size="small" onClick={() => handleSaveMenuPrice(item.id)} disabled={busy} sx={{ minWidth: 0 }}>
                            Save
                          </Button>
                        </>
                      ) : (
                        <>
                          <Typography variant="body2" sx={{ fontWeight: 700 }}>
                            ₹{item.price}
                            {item.buyPrice != null && (
                              <Typography component="span" variant="caption" sx={{ color: "text.secondary", ml: 0.75 }}>
                                (cost ₹{item.buyPrice})
                              </Typography>
                            )}
                          </Typography>
                          <Button
                            size="small"
                            onClick={() => {
                              setEditingMenuId(item.id);
                              setEditingPrice(String(item.price));
                              setEditingBuyPrice(item.buyPrice != null ? String(item.buyPrice) : "");
                            }}
                            sx={{ color: "#3DB2FF", minWidth: 0 }}
                          >
                            Edit
                          </Button>
                          <Button size="small" onClick={() => handleDeleteMenuItem(item.id)} sx={{ color: "#FF6B6B", minWidth: 0 }}>
                            Delete
                          </Button>
                        </>
                      )}
                    </Stack>
                  ))}
                </Stack>
              )}

              {status && (
                <Typography variant="body2" sx={{ color: "text.secondary", mt: 1.5 }}>
                  {status}
                </Typography>
              )}
            </Paper>
          </Box>

          {/* Order history */}
          <Box>
            <Typography variant="h6" sx={{ fontWeight: 800, mb: 1.5 }}>
              Order History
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

            <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(4, 1fr)" }, gap: 2, mb: 2.5 }}>
              <MetricCard label="Orders" value={String(inRange.length)} />
              <MetricCard label="Gross Profit" value={`₹${rangeRevenue}`} accent="#39FF88" sublabel="total sell price" />
              <MetricCard label="Cost (buy)" value={`₹${rangeCost}`} accent="#FF6B6B" sublabel="resold items only" />
              <MetricCard label="Net Profit" value={`₹${rangeProfit}`} accent="#F2C744" size="lg" sublabel="gross − cost" />
            </Box>

            <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
              Net Profit &amp; Gross Profit by {range.kind === "hours" ? "hour" : "day"}
            </Typography>
            <Box sx={{ width: "100%", height: 220, mb: 2.5 }}>
              <BarChart
                height={220}
                series={[
                  { data: netProfitChartData.map((d) => d.count), label: "Net Profit (₹)", color: "#F2C744" },
                  { data: revenueChartData.map((d) => d.count), label: "Gross Profit (₹)", color: "rgba(57,255,136,0.45)" },
                ]}
                xAxis={[{ data: revenueChartData.map((d) => d.label), scaleType: "band" }]}
                grid={{ horizontal: true }}
                sx={{
                  "& .MuiChartsAxis-tickLabel": { fill: "#9AA4B2" },
                  "& .MuiChartsAxis-label": { fill: "#9AA4B2" },
                  "& .MuiChartsLegend-series text": { fill: "#9AA4B2 !important" },
                  "& .MuiChartsAxis-line, & .MuiChartsAxis-tick": { stroke: "rgba(255,255,255,0.15)" },
                }}
              />
            </Box>

            <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1 }}>
              Orders in this period
            </Typography>
            {inRange.length === 0 ? (
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                No orders in this range.
              </Typography>
            ) : (
              <Stack spacing={1}>
                {inRange.map((order) => (
                  <Paper
                    key={order.id}
                    elevation={0}
                    onClick={() => setDeleteConfirmOrder(order)}
                    sx={{ p: 1.5, borderRadius: 2.5, cursor: "pointer", "&:hover": { bgcolor: "rgba(255,107,107,0.06)" } }}
                  >
                    <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "flex-start", gap: 2 }}>
                      <Box>
                        <Typography variant="body2" sx={{ fontWeight: 700 }}>
                          {order.items.map((it) => `${it.name} ×${it.quantity}`).join(", ")}
                          {order.linkedSessionId != null && (
                            <Typography component="span" variant="caption" sx={{ color: "#3DB2FF", ml: 0.75 }}>
                              🔗 linked to booking
                            </Typography>
                          )}
                        </Typography>
                        <Typography variant="caption" sx={{ color: "text.secondary" }}>
                          {new Date(order.createdAt).toLocaleString("en-IN", {
                            day: "numeric",
                            month: "short",
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                        </Typography>
                      </Box>
                      <Box sx={{ textAlign: "right", flexShrink: 0 }}>
                        <Typography variant="body2" sx={{ fontWeight: 700 }}>
                          ₹{order.total}
                        </Typography>
                        {orderCost(order) > 0 && (
                          <Typography variant="caption" sx={{ color: "text.secondary", display: "block" }}>
                            net ₹{orderProfit(order)}
                          </Typography>
                        )}
                      </Box>
                    </Stack>
                  </Paper>
                ))}
              </Stack>
            )}
          </Box>
        </Stack>
      </Container>

      <Dialog open={Boolean(deleteConfirmOrder)} onClose={() => setDeleteConfirmOrder(null)} fullWidth maxWidth="xs">
        <DialogTitle>Delete this order?</DialogTitle>
        <DialogContent>
          {deleteConfirmOrder && (
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              {deleteConfirmOrder.items.map((it) => `${it.name} ×${it.quantity}`).join(", ")} · ₹{deleteConfirmOrder.total}
              <br />
              <br />
              This permanently removes the order record.
            </Typography>
          )}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteConfirmOrder(null)}>Cancel</Button>
          <Button variant="contained" color="error" disabled={busy} onClick={handleDeleteOrder}>
            Delete permanently
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}
