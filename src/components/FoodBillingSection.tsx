import { useEffect, useState } from "react";
import { Box, Button, Chip, Dialog, DialogActions, DialogContent, DialogTitle, Paper, Stack, TextField, Typography } from "@mui/material";
import { MetricCard } from "./MetricCard";
import {
  loadMenuItems,
  addMenuItem,
  updateMenuItemPrice,
  deleteMenuItem,
  loadRecentOrders,
  createOrder,
  deleteOrder,
  type MenuItem,
  type OrderLineItem,
  type FoodOrder,
} from "../lib/foodBilling";

// "While billing I need a new dashboard for food billing... I should have
// an admin menu where I can add the items and their prices and while
// billing I should be able to select those things and get the billing
// done... I should be able to edit the price [per sale] — a Maggi can be
// ₹50 normally but sold for ₹30 as a discount" per Shreyas. Bolted onto
// BookingsPage.tsx as its own section (his choice, not a separate page).
// Three parts: menu management (admin CRUD on name/default price), an
// order builder (click items into a cart, quantity steppers, per-line
// price override — the actual charged price, independent of the menu's
// default), and recent order history.

function isToday(iso: string): boolean {
  const d = new Date(iso);
  const now = new Date();
  return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth() && d.getDate() === now.getDate();
}

export function FoodBillingSection() {
  const [menuItems, setMenuItems] = useState<MenuItem[] | null | "loading">("loading");
  const [recentOrders, setRecentOrders] = useState<FoodOrder[]>([]);
  const [cart, setCart] = useState<OrderLineItem[]>([]);
  const [newItemName, setNewItemName] = useState("");
  const [newItemPrice, setNewItemPrice] = useState("");
  const [editingMenuId, setEditingMenuId] = useState<number | null>(null);
  const [editingPrice, setEditingPrice] = useState("");
  const [deleteConfirmOrder, setDeleteConfirmOrder] = useState<FoodOrder | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  async function refreshMenu() {
    const items = await loadMenuItems();
    setMenuItems(items);
  }

  async function refreshOrders() {
    const orders = await loadRecentOrders();
    if (orders) setRecentOrders(orders);
  }

  useEffect(() => {
    void refreshMenu();
    void refreshOrders();
  }, []);

  async function handleAddMenuItem() {
    const price = Number(newItemPrice);
    if (!newItemName.trim() || !(price > 0)) {
      setStatus("Enter a name and a price greater than 0.");
      return;
    }
    setBusy(true);
    const created = await addMenuItem(newItemName, price);
    setBusy(false);
    if (created) {
      setNewItemName("");
      setNewItemPrice("");
      setStatus(null);
      void refreshMenu();
    } else {
      setStatus("Couldn't add that item — try again.");
    }
  }

  async function handleSaveMenuPrice(id: number) {
    const price = Number(editingPrice);
    if (!(price > 0)) {
      setStatus("Enter a price greater than 0.");
      return;
    }
    setBusy(true);
    const ok = await updateMenuItemPrice(id, price);
    setBusy(false);
    setEditingMenuId(null);
    if (ok) void refreshMenu();
    else setStatus("Couldn't update that price — try again.");
  }

  async function handleDeleteMenuItem(id: number) {
    setBusy(true);
    const ok = await deleteMenuItem(id);
    setBusy(false);
    if (ok) void refreshMenu();
    else setStatus("Couldn't delete that item — try again.");
  }

  function addToCart(item: MenuItem) {
    setCart((prev) => {
      const existing = prev.find((l) => l.name === item.name && l.unitPrice === item.price);
      if (existing) {
        return prev.map((l) => (l === existing ? { ...l, quantity: l.quantity + 1 } : l));
      }
      return [...prev, { name: item.name, unitPrice: item.price, quantity: 1 }];
    });
  }

  function updateCartLine(index: number, patch: Partial<OrderLineItem>) {
    setCart((prev) => prev.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  }

  function removeCartLine(index: number) {
    setCart((prev) => prev.filter((_, i) => i !== index));
  }

  const cartTotal = cart.reduce((sum, l) => sum + l.unitPrice * l.quantity, 0);

  async function handleCompleteOrder() {
    if (cart.length === 0) return;
    setBusy(true);
    const created = await createOrder(cart);
    setBusy(false);
    if (created) {
      setCart([]);
      setStatus(null);
      void refreshOrders();
    } else {
      setStatus("Couldn't save that order — try again.");
    }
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

  const todayOrders = recentOrders.filter((o) => isToday(o.createdAt));
  const todayRevenue = todayOrders.reduce((sum, o) => sum + o.total, 0);

  if (menuItems === null) {
    return (
      <Box>
        <Typography variant="h6" sx={{ fontWeight: 800, mb: 1.5 }}>
          Food &amp; Café Billing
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
        Food &amp; Café Billing
      </Typography>

      <Box sx={{ display: "grid", gridTemplateColumns: { xs: "1fr 1fr", sm: "repeat(2, 1fr)" }, gap: 2, mb: 2.5 }}>
        <MetricCard label="Today's orders" value={String(todayOrders.length)} />
        <MetricCard label="Today's food revenue" value={`₹${todayRevenue}`} accent="#39FF88" />
      </Box>

      {/* Menu management */}
      <Paper elevation={0} sx={{ p: { xs: 2, md: 2.5 }, borderRadius: 4, mb: 2.5 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 1.5 }}>
          Menu
        </Typography>

        <Stack direction="row" spacing={1} sx={{ mb: 2 }}>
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
            placeholder="Price"
            value={newItemPrice}
            onChange={(e) => setNewItemPrice(e.target.value)}
            sx={{ width: 110 }}
          />
          <Button variant="outlined" onClick={handleAddMenuItem} disabled={busy}>
            Add
          </Button>
        </Stack>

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
                      value={editingPrice}
                      onChange={(e) => setEditingPrice(e.target.value)}
                      sx={{ width: 90 }}
                    />
                    <Button size="small" onClick={() => handleSaveMenuPrice(item.id)} disabled={busy} sx={{ minWidth: 0 }}>
                      Save
                    </Button>
                  </>
                ) : (
                  <>
                    <Typography variant="body2" sx={{ fontWeight: 700 }}>
                      ₹{item.price}
                    </Typography>
                    <Button
                      size="small"
                      onClick={() => {
                        setEditingMenuId(item.id);
                        setEditingPrice(String(item.price));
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
      </Paper>

      {/* Order builder */}
      {Array.isArray(menuItems) && menuItems.length > 0 && (
        <Paper elevation={0} sx={{ p: { xs: 2, md: 2.5 }, borderRadius: 4, mb: 2.5 }}>
          <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 1.5 }}>
            New Order
          </Typography>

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

              <Stack direction="row" sx={{ justifyContent: "space-between", alignItems: "center", pt: 1, borderTop: "1px solid rgba(255,255,255,0.1)" }}>
                <Typography sx={{ fontWeight: 800 }}>Total: ₹{cartTotal}</Typography>
                <Button variant="contained" sx={{ color: "#04140a" }} onClick={handleCompleteOrder} disabled={busy}>
                  Complete Order
                </Button>
              </Stack>
            </Stack>
          )}
        </Paper>
      )}

      {status && (
        <Typography variant="body2" sx={{ color: "text.secondary", mb: 2 }}>
          {status}
        </Typography>
      )}

      {/* Recent orders */}
      <Paper elevation={0} sx={{ p: { xs: 2, md: 2.5 }, borderRadius: 4 }}>
        <Typography variant="subtitle1" sx={{ fontWeight: 800, mb: 1.5 }}>
          Recent Orders
        </Typography>
        {recentOrders.length === 0 ? (
          <Typography variant="body2" sx={{ color: "text.secondary" }}>
            No orders yet.
          </Typography>
        ) : (
          <Stack spacing={1}>
            {recentOrders.map((order) => (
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
                    </Typography>
                    <Typography variant="caption" sx={{ color: "text.secondary" }}>
                      {new Date(order.createdAt).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" })}
                    </Typography>
                  </Box>
                  <Typography variant="body2" sx={{ fontWeight: 700, flexShrink: 0 }}>
                    ₹{order.total}
                  </Typography>
                </Stack>
              </Paper>
            ))}
          </Stack>
        )}
      </Paper>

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
