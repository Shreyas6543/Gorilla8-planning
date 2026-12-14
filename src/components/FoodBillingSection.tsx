import { useEffect, useState } from "react";
import { Box, Button, Chip, Paper, Stack, TextField, Typography } from "@mui/material";
import { loadMenuItems, createOrder, type MenuItem, type OrderLineItem } from "../lib/foodBilling";

// The live order-builder, kept on BookingsPage.tsx for use while actually
// billing a customer. Menu management (add/edit/delete items) and order
// HISTORY (per-day totals) moved to their own page — FoodBillingPage.tsx
// at /food-billing — per Shreyas: "can we have this menu and adding item
// in a separate page... and then with the billing we would need these
// things to show up" (the menu items still need to appear here to build
// an order from, just not managed here).
export function FoodBillingSection() {
  const [menuItems, setMenuItems] = useState<MenuItem[] | null | "loading">("loading");
  const [cart, setCart] = useState<OrderLineItem[]>([]);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    loadMenuItems().then(setMenuItems);
  }, []);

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
