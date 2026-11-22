// Local-first store: an in-memory cache (so views read synchronously) backed by
// IndexedDB (lib/db.js). On first run it seeds sample data and persists it; afterwards it
// hydrates from IndexedDB. Writes update the cache + persist. Phase 3 also enqueues to the
// sync outbox.
import * as db from './db.js';
import * as secure from './secure.js';
import { fyOf } from './format.js';

const state = { settings: null, clients: [], items: [], invoices: [], connected: false, onboarded: false };

// Write hooks — the outbox subscribes to learn which repo file changed.
const writeHooks = new Set();
export function onWrite(fn) { writeHooks.add(fn); }
function notifyWrite(path) { writeHooks.forEach((fn) => fn(path)); }
export function invFile(inv) { return 'invoices/' + fyOf(inv.date, state.settings?.invoicing?.fyStartMonth || 4).label + '.json'; }

// ---------- seed (first run only) ----------
function seed() {
  const settings = {
    business: { name: 'Bansari Tech', gstin: '24AABCB1234Z1Z5', address: '402, Silver Business Point, Surat, Gujarat 395006', email: 'hello@bansaritech.in', phone: '+91 98250 00000' },
    invoicing: { taxLabel: 'GST', taxMode: 'invoice', defaultTax: { type: 'pct', value: 18 }, defaultDiscount: { type: 'amount', value: 0 }, defaultCurrency: 'INR', numberFormat: 'INV-{YYYY}-{###}', paymentTerms: 'net15', fyStartMonth: 4 },
    branding: { appIcon: { type: 'preset', preset: 'rupee' } }
  };
  const clients = [
    { id: 'cl_ns', name: 'Northstar Supplies', gstin: '24AAB…1Z5', email: 'accounts@northstar.in', phone: '+91 98250 11223', terms: 'net15', preferredCurrency: 'INR' },
    { id: 'cl_ac', name: 'Acme Traders', gstin: '24AAC…9Z2', terms: 'net15', preferredCurrency: 'INR' },
    { id: 'cl_mf', name: 'Meridian Foods', gstin: '27AAD…4Z8', terms: 'net30', preferredCurrency: 'INR' },
    { id: 'cl_bs', name: 'Bluebird Studio', terms: 'net15', preferredCurrency: 'INR' },
    { id: 'cl_st', name: 'Sunrise Textiles', terms: 'net15', preferredCurrency: 'INR' },
    { id: 'cl_ph', name: 'Patel Hardware', terms: 'net15', preferredCurrency: 'INR' }
  ];
  const items = [
    { id: 'it_co', name: 'Consulting', type: 'service', rate: 2500 },
    { id: 'it_dw', name: 'Design work', type: 'service', rate: 1800 },
    { id: 'it_wm', name: 'Website maintenance', type: 'service', rate: 12000 },
    { id: 'it_ho', name: 'Hosting (annual)', type: 'product', rate: 6000 },
    { id: 'it_ld', name: 'Logo design', type: 'service', rate: 15000 }
  ];
  const invoices = [
    inv('INV-2026-042', 'cl_ac', 'Acme Traders', '2026-09-02', 88500, [{ id: 'p1', amount: 44250, date: '2026-09-02', method: 'upi' }]),
    inv('INV-2026-041', 'cl_ns', 'Northstar Supplies', '2026-08-31', 124000, []),
    inv('INV-2026-040', 'cl_bs', 'Bluebird Studio', '2026-08-29', 36900, [{ id: 'p2', amount: 36900, date: '2026-08-30', method: 'upi' }]),
    inv('INV-2026-039', 'cl_mf', 'Meridian Foods', '2026-08-27', 52300, [], 'draft'),
    inv('INV-2026-038', 'cl_st', 'Sunrise Textiles', '2026-08-24', 71600, [{ id: 'p3', amount: 71600, date: '2026-08-26', method: 'bank' }]),
    inv('INV-2026-037', 'cl_ph', 'Patel Hardware', '2026-08-21', 18900, [])
  ];
  return { settings, clients, items, invoices };
}
function inv(number, clientId, clientName, date, total, payments, status) {
  const due = new Date(date); due.setDate(due.getDate() + 15);
  return {
    number, clientId, client: { name: clientName }, currency: 'INR', date,
    dueDate: due.toISOString().slice(0, 10),
    lines: [{ name: 'Services', qty: 1, rate: total }],
    taxMode: 'invoice', tax: { type: 'pct', value: 0 }, discount: { type: 'amount', value: 0 },
    subtotal: total, taxAmount: 0, discountAmount: 0, total,
    payments: payments || [], status: status || 'final'
  };
}

// ---------- init / hydrate ----------
export async function init() {
  await db.open();
  const seeded = await db.getMeta('seeded');
  if (!seeded) {
    const s = seed();
    await db.put('settings', { key: 'app', data: s.settings });
    await db.bulkPut('clients', s.clients);
    await db.bulkPut('items', s.items);
    await db.bulkPut('invoices', s.invoices);
    await db.setMeta('seeded', true);
  }
  state.settings = (await db.get('settings', 'app'))?.data || seed().settings;
  state.clients = await db.getAll('clients');
  state.items = await db.getAll('items');
  state.invoices = await db.getAll('invoices');
  state.connected = await secure.hasConnection();
  // Onboarded once the user has either connected a repo or chosen device-only mode.
  // Existing connected installs are treated as already onboarded (migration).
  state.onboarded = (await db.getMeta('onboarded')) || state.connected;
}

export const connected = () => state.connected;
export const onboarded = () => state.onboarded;
// Mark onboarding complete without a cloud connection (device-only mode).
export async function completeOnboarding() {
  state.onboarded = true;
  await db.setMeta('onboarded', true);
  emit();
}
export async function connect({ repo, branch, token }) {
  await secure.saveConnection({ repo, branch, token });
  state.connected = true;
  state.onboarded = true;
  await db.setMeta('onboarded', true);
  emit();
}
// Drop the cloud connection but keep local data + onboarding (switch to device-only).
export async function disconnect() {
  await secure.clearConnection();
  state.connected = false;
  emit();
}
// Leave the app: clear connection and onboarding so the next load returns to welcome.
// Local data is retained (use resetApp to wipe it).
export async function signOut() {
  await secure.clearConnection();
  await db.setMeta('onboarded', false);
  state.connected = false;
  state.onboarded = false;
  emit();
}
// Clear transactional data (invoices, items, clients) but keep company/settings. Notifies
// sync so the emptied files are pushed to the repo.
export async function clearData() {
  const invFiles = [...new Set(state.invoices.map(invFile))];
  state.clients = []; state.items = []; state.invoices = [];
  await db.clear('clients'); await db.clear('items'); await db.clear('invoices');
  emit();
  notifyWrite('clients.json'); notifyWrite('items.json');
  invFiles.forEach(notifyWrite);
}

// Full reset — clear local data + connection so the next load re-seeds from scratch.
export async function resetApp() {
  await db.wipe();
  await secure.wipe();
  state.settings = null; state.clients = []; state.items = []; state.invoices = []; state.connected = false; state.onboarded = false;
}

// ---------- pub/sub ----------
const subs = new Set();
export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
function emit() { subs.forEach((fn) => fn(state)); }

// ---------- reads (synchronous, from cache) ----------
export function get() { return state; }
export const settings = () => state.settings;
export const clients = () => state.clients;
export const items = () => state.items;
export const invoices = () => state.invoices;
export const clientById = (id) => state.clients.find((c) => c.id === id);
export const invoiceByNumber = (no) => state.invoices.find((i) => i.number === no);

// ---------- writes (cache + persist; Phase 3 also enqueues to outbox) ----------
function replace(list, key, val) { const i = list.findIndex((x) => x[key] === val[key]); i >= 0 ? list[i] = val : list.push(val); }

export function upsertClient(c) { replace(state.clients, 'id', c); emit(); db.put('clients', c); notifyWrite('clients.json'); }
export function upsertItem(it) { replace(state.items, 'id', it); emit(); db.put('items', it); notifyWrite('items.json'); }
export function upsertInvoice(v) { replace(state.invoices, 'number', v); emit(); db.put('invoices', v); notifyWrite(invFile(v)); }
export function saveSettings(s) { state.settings = s; emit(); db.put('settings', { key: 'app', data: s }); notifyWrite('settings.json'); }
export function removeInvoice(no) { const v = invoiceByNumber(no); state.invoices = state.invoices.filter((i) => i.number !== no); emit(); db.del('invoices', no); if (v) notifyWrite(invFile(v)); }
export function removeItem(id) { state.items = state.items.filter((x) => x.id !== id); emit(); db.del('items', id); notifyWrite('items.json'); }
export function removeClient(id) { state.clients = state.clients.filter((x) => x.id !== id); emit(); db.del('clients', id); notifyWrite('clients.json'); }

// Apply data pulled from the repo (no outbox notification).
export async function applyRemote({ settings, clients, items, invoices }) {
  if (settings) { state.settings = settings; await db.put('settings', { key: 'app', data: settings }); }
  if (clients) { state.clients = clients; await db.clear('clients'); await db.bulkPut('clients', clients); }
  if (items) { state.items = items; await db.clear('items'); await db.bulkPut('items', items); }
  if (invoices) { state.invoices = invoices; await db.clear('invoices'); await db.bulkPut('invoices', invoices); }
  emit();
}
