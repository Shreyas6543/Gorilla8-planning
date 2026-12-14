import { supabase, isSupabaseConfigured } from "./supabaseClient";

// Backs the "Food & Café Billing" section on BookingsPage.tsx — a small
// POS for Maggi, burgers, mocktails etc. sold at the counter. Two tables:
// `menu_items` (admin-managed name + default price) and `food_orders`
// (one row per completed order, `items` a jsonb snapshot of what was
// actually charged — NOT a join against menu_items, so a later price
// change or menu deletion never rewrites a past order's recorded total).

export interface MenuItem {
  id: number;
  name: string;
  price: number;
  createdAt: string;
}

function toMenuItem(r: Record<string, unknown>): MenuItem {
  return {
    id: Number(r.id),
    name: typeof r.name === "string" ? r.name : "",
    price: Number(r.price) || 0,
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

export async function addMenuItem(name: string, price: number): Promise<MenuItem | null> {
  if (!isSupabaseConfigured || !supabase) return null;
  if (!name.trim() || !(price > 0)) return null;
  try {
    const { data, error } = await supabase.from("menu_items").insert({ name: name.trim(), price }).select("*").single();
    if (error || !data) return null;
    return toMenuItem(data);
  } catch {
    return null;
  }
}

// Changes the DEFAULT price going forward — does not touch any past order,
// since those store their own price snapshot. The per-sale override at
// checkout (e.g. a discount) is separate — see OrderLineItem below.
export async function updateMenuItemPrice(id: number, price: number): Promise<boolean> {
  if (!isSupabaseConfigured || !supabase || !(price > 0)) return false;
  try {
    const { error } = await supabase.from("menu_items").update({ price }).eq("id", id);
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
  quantity: number;
}

export interface FoodOrder {
  id: number;
  items: OrderLineItem[];
  total: number;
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
        quantity: Number(it.quantity) || 0,
      })),
    total: Number(r.total) || 0,
    createdAt: typeof r.created_at === "string" ? r.created_at : new Date(0).toISOString(),
  };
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

export async function createOrder(items: OrderLineItem[]): Promise<FoodOrder | null> {
  if (!isSupabaseConfigured || !supabase || items.length === 0) return null;
  const total = items.reduce((sum, it) => sum + it.unitPrice * it.quantity, 0);
  try {
    const { data, error } = await supabase.from("food_orders").insert({ items, total }).select("*").single();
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
