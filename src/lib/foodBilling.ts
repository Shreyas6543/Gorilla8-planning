import { supabase, isSupabaseConfigured } from "./supabaseClient";

// Backs the food/café billing feature — a small POS for Maggi, burgers,
// mocktails, and resold retail items (Red Bull, chips, bottled water) sold
// at the counter. Two tables: `menu_items` (admin-managed name + default
// sell price, optional buy price for resold items) and `food_orders` (one
// row per completed order, `items` a jsonb snapshot of what was actually
// charged/cost — NOT a join against menu_items, so a later price change
// or menu deletion never rewrites a past order's recorded total/margin).

export interface MenuItem {
  id: number;
  name: string;
  price: number; // sell price
  buyPrice: number | null; // cost, only set for resold/retail items — null for cooked items like Maggi where cost isn't tracked
  createdAt: string;
}

function toMenuItem(r: Record<string, unknown>): MenuItem {
  return {
    id: Number(r.id),
    name: typeof r.name === "string" ? r.name : "",
    price: Number(r.price) || 0,
    buyPrice: r.buy_price == null ? null : Number(r.buy_price),
    createdAt: typeof r.created_at === "string" ? r.created_at : new Date(0).toISOString(),
  };
}

export async function loadMenuItems(): Promise<MenuItem[] | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase.from("menu_items").select("*").order("name", { ascending: true });
    if (error) return null;
    return (data ?? []).map(toMenuItem);
  } catch {
    return null;
  }
}

export async function addMenuItem(name: string, price: number, buyPrice: number | null = null): Promise<MenuItem | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  if (!name.trim() || !(price > 0)) return null;
  try {
    const { data, error } = await supabase
      .from("menu_items")
      .insert({ name: name.trim(), price, buy_price: buyPrice })
      .select("*")
      .single();
    if (error || !data) return null;
    return toMenuItem(data);
  } catch {
    return null;
  }
}

// Changes the DEFAULTS going forward — does not touch any past order,
// since those store their own price/cost snapshot. The per-sale price
// override at checkout (e.g. a discount) is separate — see
// OrderLineItem below.
export async function updateMenuItem(id: number, patch: { price?: number; buyPrice?: number | null }): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  if (patch.price !== undefined && !(patch.price > 0)) return false;
  try {
    const update: Record<string, unknown> = {};
    if (patch.price !== undefined) update.price = patch.price;
    if (patch.buyPrice !== undefined) update.buy_price = patch.buyPrice;
    const { error } = await supabase.from("menu_items").update(update).eq("id", id);
    return !error;
  } catch {
    return false;
  }
}

export async function deleteMenuItem(id: number): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  try {
    const { error } = await supabase.from("menu_items").delete().eq("id", id);
    return !error;
  } catch {
    return false;
  }
}

export interface OrderLineItem {
  name: string;
  unitPrice: number; // the ACTUAL price charged this sale, may differ from the menu's current default
  unitBuyPrice: number | null; // cost in effect at sale time, snapshotted the same way as unitPrice
  quantity: number;
}

export interface FoodOrder {
  id: number;
  items: OrderLineItem[];
  total: number;
  // Reference tag only — "just a reference... the food order still pays
  // on its own either way" per Shreyas. Doesn't join payment/redemption
  // with the session in any way, purely for lookup/reporting.
  linkedSessionId: number | null;
  createdAt: string;
}

function toFoodOrder(r: Record<string, unknown>): FoodOrder {
  const rawItems = Array.isArray(r.items) ? r.items : [];
  return {
    id: Number(r.id),
    items: rawItems
      .filter((it): it is Record<string, unknown> => !!it && typeof it === "object")
      .map((it) => ({
        name: typeof it.name === "string" ? it.name : "",
        unitPrice: Number(it.unitPrice) || 0,
        unitBuyPrice: it.unitBuyPrice == null ? null : Number(it.unitBuyPrice),
        quantity: Number(it.quantity) || 0,
      })),
    total: Number(r.total) || 0,
    linkedSessionId: r.linked_session_id == null ? null : Number(r.linked_session_id),
    createdAt: typeof r.created_at === "string" ? r.created_at : new Date(0).toISOString(),
  };
}

// Total cost of an order's items (0 for any line with no buy price) —
// "inside the revenue it has to show me the buying price and selling
// price properly" per Shreyas.
export function orderCost(order: FoodOrder): number {
  return order.items.reduce((sum, it) => sum + (it.unitBuyPrice ?? 0) * it.quantity, 0);
}

// Net profit — items with no tracked buy price count as 100% margin.
export function orderProfit(order: FoodOrder): number {
  return order.total - orderCost(order);
}

export async function loadRecentOrders(limit = 50): Promise<FoodOrder[] | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase.from("food_orders").select("*").order("created_at", { ascending: false }).limit(limit);
    if (error) return null;
    return (data ?? []).map(toFoodOrder);
  } catch {
    return null;
  }
}

// Queried directly by date bounds, NOT a flat "most recent N" filtered
// client-side afterward — same bug as sessions' loadRecentSessions(): past
// the row limit, a longer range (e.g. "Last 30 Days") would silently drop
// older orders from the revenue/profit totals. Used by Order History's
// chart/metric cards; loadRecentOrders() above stays for lookups that
// genuinely only want "a handful of the latest," not range-correctness.
export async function loadOrdersBetween(from: Date, to: Date): Promise<FoodOrder[] | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  try {
    const { data, error } = await supabase
      .from("food_orders")
      .select("*")
      .gte("created_at", from.toISOString())
      .lte("created_at", to.toISOString())
      .order("created_at", { ascending: false });
    if (error) return null;
    return (data ?? []).map(toFoodOrder);
  } catch {
    return null;
  }
}

export interface CreateOrderOptions {
  linkedSessionId?: number | null;
  // Backdates a STANDALONE order — "if I don't want to link it... I want
  // an option to select the date for it" per Shreyas. Omit to use now().
  occurredAt?: string;
}

export async function createOrder(items: OrderLineItem[], options: CreateOrderOptions = {}): Promise<FoodOrder | null> {
  if (!isSupabaseConfigured || !supabase || items.length === 0) return null;
  const total = items.reduce((sum, it) => sum + it.unitPrice * it.quantity, 0);
  try {
    const { data, error } = await supabase
      .from("food_orders")
      .insert({
        items,
        total,
        linked_session_id: options.linkedSessionId ?? null,
        ...(options.occurredAt ? { created_at: options.occurredAt } : {}),
      })
      .select("*")
      .single();
    if (error || !data) return null;
    return toFoodOrder(data);
  } catch {
    return null;
  }
}

export async function deleteOrder(id: number): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase) return false;
  try {
    const { error } = await supabase.from("food_orders").delete().eq("id", id);
    return !error;
  } catch {
    return false;
  }
}
