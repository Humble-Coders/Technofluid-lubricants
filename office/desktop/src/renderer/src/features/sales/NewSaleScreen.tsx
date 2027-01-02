import clsx from "clsx";
import { Plus, Trash2, UserRound, Hash, FileInput } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { useNavigate, useSearchParams } from "react-router";
import {
  amountInWords,
  formatINR,
  formatRate,
  GST_STATES,
  indiaDate,
  packsAvailable,
  priceSale,
  rupeesToPaise,
  SALE_ERROR_TEXT,
  SALE_LINE_ERROR_TEXT,
  SALE_PAYMENT_ERROR_TEXT,
  saleError,
  salePaymentError,
  tierPrice,
  listPackPricePaise,
  toMilli,
  cleanDispatch,
  cleanShipTo,
  cleanWalkInBuyer,
  DISPATCH_ERROR_TEXT,
  dispatchError,
  WALK_IN_BUYER_ERROR_TEXT,
  WALK_IN_BUYER_NEEDED_FROM_PAISE,
  WALK_IN_ENTITY_ID,
  walkInBuyerError,
  type SaleLineInput,
  type SaleProduct,
} from "@technofluid/core";
import { Badge, Banner, Button, Checkbox, Field, IconButton, Input, MoneyInput, PageHeader, Section, Select, Spinner, tableClass, Workspace, WorkspacePanel } from "@/components/ui";
import { EntityForm } from "@/features/entities/EntityForm";
import { useEntities, useEntityBalances } from "@/hooks/useEntities";
import { useRegisters } from "@/hooks/useMoney";
import { useProducts } from "@/hooks/useProducts";
import { useServices } from "@/hooks/useServices";
import { serviceAsProduct } from "@/services/serviceService";
import { ServiceDialog } from "./ServicesScreen";
import { useDraft } from "@/lib/drafts";
import { useStaff } from "@/features/auth/session";
import { useCompany, useInvoiceSeries, useSkippedNumbers, useSale, useSalesPaid } from "@/hooks/useSales";
import { InvoiceNumberChoice, NO_CHOICE, OutsideBillPanel, readChoice, type NumberChoiceState } from "./InvoiceNumberChoice";
import { cancelAccess } from "@/lib/access";
import { useStockItems } from "@/hooks/useStock";
import type { EntityRow } from "@/services/entityService";
import type { Product } from "@/services/productService";
import { createSale, editSale, type SaleRow } from "@/services/saleService";
import { useOrder, useShipment } from "@/hooks/useOrders";
import { FromOrderBox } from "./FromOrderBox";
import { newRequestId } from "@/services/stockService";
import { ChargesEditor, chargesFromRows, rowsFromCharges, type ChargeRow } from "@/components/ChargesEditor";
import { SearchPicker } from "./SearchPicker";
import { MissingTaxDetails, hasFullHsn } from "./MissingTaxDetails";

/** manualPrice: a pack price (₹) typed for this sale ("Change prices on an invoice"); null = the price list's. */
type Line = { key: number; product: Product | null; packs: string; discount: string; manualPrice: string | null };
type Pay = { registerId: string; amount: string };

const toSaleProduct = (p: Product): SaleProduct => ({
  sku: p.sku,
  name: p.name,
  grade: p.grade,
  packLabel: p.packLabel,
  productKey: p.productKey,
  packQty: p.packQty,
  baseUnit: p.baseUnit,
  pricePer: p.pricePer,
  dealerPricePaise: p.dealerPricePaise,
  distributorPricePaise: p.distributorPricePaise,
  gstPct: p.gstPct,
  hsnCode: p.hsnCode,
  active: p.active,
  isService: p.isService === true,
});

/** "5" → 500, "2.5" → 250 basis points; NaN if not a percent with at most two decimals. */
function percentToBp(text: string): number {
  const t = text.trim();
  if (!t) return 0;
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(t)) return NaN;
  const [whole, frac = ""] = t.split(".");
  return Number(whole) * 100 + Number(frac.padEnd(2, "0"));
}

const STATES = Object.entries(GST_STATES).sort((a, b) => a[1].localeCompare(b[1]));

const EMPTY_LINE = { product: null, packs: "1", discount: "", manualPrice: null } as const;

const packsOf = (t: string) => (/^\d+$/.test(t.trim()) ? Number(t.trim()) : NaN);
const paiseOf = (t: string) => {
  if (!t.trim()) return 0;
  try {
    return rupeesToPaise(t);
  } catch {
    return NaN;
  }
};

const lineTh = "sticky top-0 z-10 h-10 border-b border-line bg-surface px-2 text-label font-medium whitespace-nowrap text-ink-muted first:pl-0 last:pr-0";
const lineTd = "border-b border-line-row px-2 py-1.5 align-top first:pl-0 last:pr-0 @max-xl:border-b-0 @max-xl:px-0 @max-xl:py-0";
// Below a 576px-wide lines area (the smallest window, next to the form panel) each line stacks:
// the picker on its own row, the figures under it with a small label each, so nothing scrolls sideways.
const stackTable = "@max-xl:block";
const stackHead = "@max-xl:hidden";
const stackBody = "@max-xl:block";
const stackRow = "@max-xl:grid @max-xl:items-start @max-xl:gap-x-2 @max-xl:gap-y-1.5 @max-xl:border-b @max-xl:border-line-row @max-xl:py-2";
const stackLabel = "mb-1 block text-caption text-ink-subtle @xl:hidden";

const WALK_IN_STAND_IN = (stateCode: string): EntityRow => ({
  id: WALK_IN_ENTITY_ID,
  name: "Walk-in / cash customer",
  kinds: ["customer"],
  phones: [],
  email: null,
  gstin: null,
  gstVerified: null,
  address: { line1: "", line2: "", city: "", district: "", pincode: "", stateCode },
  priceTier: "Dealer",
  creditLimitPaise: null,
  notes: null,
  distributorId: null,
  isWalkIn: true,
  isActive: true,
  opening: null,
  syncStatus: "SYNCED",
  hlSyncError: null,
  importNotes: [],
  createdAt: null,
});

/**
 * Bill a customer (Admin, Accounts). Everything shown here is a PREVIEW worked out with
 * the shared rules — the Cloud Function prices it again, numbers it and takes the stock
 * out. Problems are spelled out next to the Save button; stock, HSN and credit-limit
 * warnings never block.
 */
export function NewSaleScreen() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const { role, access } = useStaff();
  const isAdmin = role === "admin";
  const canNumber = access.rights.has("invoiceNumbers");
  const canPrice = access.rights.has("invoicePrices");
  const today = indiaDate();
  // Changing an invoice (22 Dec 2026): the form starts as the old invoice; saving cancels it
  // and a new invoice with the next number takes its place (with the stock and the money).
  const changeId = params.get("change");
  // Invoicing a website order's dispatch (29 Dec 2026): its products and packs, at the order's
  // prices, billed to the distributor's customer. The server checks all of it again.
  const fromOrderId = changeId ? null : params.get("order");
  const fromDispatchId = changeId ? null : params.get("dispatch");
  // A dispatch record (30 Dec 2026): one truck, maybe several orders of one distributor.
  const fromShipmentId = changeId ? null : params.get("shipment");
  const fromOrder = Boolean((fromOrderId && fromDispatchId) || fromShipmentId);
  const source = useOrder(fromOrderId && fromDispatchId && !fromShipmentId ? fromOrderId : null);
  const shipSource = useShipment(fromShipmentId);
  const srcOrder = fromOrderId && fromDispatchId && !fromShipmentId && source.status === "ready" ? source.data : null;
  const srcDispatch = srcOrder?.dispatches.find((d) => d.id === fromDispatchId) ?? null;
  const srcShip = fromShipmentId && shipSource.status === "ready" ? shipSource.data : null;
  /** What the invoice is made from: its distributor, its lines (each at its order's price), and the link. */
  const src = useMemo(() => {
    if (srcShip) {
      return {
        distributorId: srcShip.distributorId,
        distributorName: srcShip.distributorName,
        title: `Dispatch #${srcShip.no}`,
        orders: srcShip.orders.length,
        lines: srcShip.lines.map((l) => ({ sku: l.sku, packs: l.packs, price: { pricePer: l.pricePer, listPricePaise: l.listPricePaise, packPricePaise: l.packPricePaise } })),
        invoice: srcShip.invoice,
        note: `Dispatch #${srcShip.no}${srcShip.note ? `: ${srcShip.note}` : ""}`,
        link: { shipmentId: srcShip.id },
      };
    }
    if (srcOrder && srcDispatch) {
      return {
        distributorId: srcOrder.distributorId,
        distributorName: srcOrder.distributorName,
        title: `Order ${srcOrder.id.slice(0, 8)} · Dispatch ${srcDispatch.no}`,
        orders: 1,
        lines: srcDispatch.lines.map((l) => {
          const ol = srcOrder.lines.find((x) => x.sku === l.sku);
          return { sku: l.sku, packs: l.packs, price: ol ? { pricePer: ol.pricePer, listPricePaise: ol.listPricePaise, packPricePaise: ol.packPricePaise } : null };
        }),
        invoice: srcDispatch.invoice,
        note: `Order ${srcOrder.id.slice(0, 8)}, Dispatch ${srcDispatch.no}${srcDispatch.note ? `: ${srcDispatch.note}` : ""}`,
        link: { orderId: srcOrder.id, dispatchId: srcDispatch.id },
      };
    }
    return null;
  }, [srcShip, srcOrder, srcDispatch]);
  const srcLoading = fromShipmentId ? shipSource.status === "loading" : source.status === "loading";
  // A newer order dispatch is part of a dispatch record: invoice the whole record.
  useEffect(() => {
    if (srcDispatch?.shipmentNo) navigate(`/sales/new?shipment=${encodeURIComponent(srcDispatch.id)}`, { replace: true });
  }, [srcDispatch, navigate]);
  const original = useSale(changeId ?? undefined);
  const orig = changeId && original.status === "ready" ? original.data : null;
  const origList = useMemo(() => (orig ? [orig] : []), [orig]);
  const origPaid = useSalesPaid(origList).get(changeId ?? "");
  const company = useCompany();
  const seller = company.status === "ready" ? company.data : null;
  const entities = useEntities();
  const products = useProducts({ withPrices: true });
  const stock = useStockItems();
  const printNames = useMemo(
    () => new Map(stock.status === "ready" ? stock.data.filter((i) => i.kind === "product_pool" && i.productKey).map((i) => [i.productKey!, i.printName]) : []),
    [stock],
  );
  const registers = useRegisters();
  const balances = useEntityBalances(null);

  const customers = useMemo(() => {
    const list = entities.status === "ready" ? entities.data.filter((e) => e.isActive) : [];
    const withWalkIn = list.some((e) => e.id === WALK_IN_ENTITY_ID) ? list : [WALK_IN_STAND_IN(seller?.stateCode ?? "06"), ...list];
    // Customers first; anyone can be billed (kinds are labels only).
    return [...withWalkIn].sort((a, b) => Number(b.isWalkIn) - Number(a.isWalkIn) || Number(b.kinds.includes("customer")) - Number(a.kinds.includes("customer")) || a.name.localeCompare(b.name));
  }, [entities, seller?.stateCode]);
  // Services (3 Jan 2027) are listed with the products, marked as services.
  const services = useServices();
  const [addingService, setAddingService] = useState(false);
  const sellables = useMemo(() => [...(products.status === "ready" ? products.data : []), ...(services.status === "ready" ? services.data.map(serviceAsProduct) : [])], [products, services]);
  const productList = useMemo(() => sellables.filter((p) => p.active), [sellables]);
  const regs = useMemo(() => (registers.status === "ready" ? registers.data.filter((r) => r.isActive && !r.placeholder) : []), [registers]);

  const [customerId, setCustomerId] = useState<string | null>(params.get("customer"));
  const [adding, setAdding] = useState<{ name: string } | null>(null);
  const customer = customers.find((c) => c.id === customerId) ?? null;
  const [invoiceDate, setInvoiceDate] = useState(today);
  const [lines, setLines] = useState<Line[]>([{ key: 0, ...EMPTY_LINE }]);
  const [nextKey, setNextKey] = useState(1);
  // Charges before GST (freight, loading…), taxed at the goods' rate.
  const [chargeRows, setChargeRows] = useState<ChargeRow[]>(() => rowsFromCharges([]));
  const [pays, setPays] = useState<Pay[]>([]);
  const [note, setNote] = useState("");
  // Admin: choose this invoice's number (forward only; skipped numbers are logged).
  const [numberChoice, setNumberChoice] = useState<NumberChoiceState>(NO_CHOICE);
  // "Choose invoice numbers": record a bill already issued outside the app under its (skipped) number.
  const [outsideSeq, setOutsideSeq] = useState<number | null>(() => {
    const o = Number(new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("outside"));
    return Number.isInteger(o) && o > 0 ? o : null;
  });
  const [buyerName, setBuyerName] = useState("");
  const [buyerPhone, setBuyerPhone] = useState("");
  const [buyerAddress, setBuyerAddress] = useState("");
  const [transport, setTransport] = useState("");
  const [vehicleNo, setVehicleNo] = useState("");
  const [station, setStation] = useState("");
  const [ewayBillNo, setEwayBillNo] = useState("");
  const [shipElsewhere, setShipElsewhere] = useState(false);
  const [ship, setShip] = useState({ name: "", address: "", city: "", pincode: "", stateCode: "", gstin: "" });
  const [requestId, setRequestId] = useState(newRequestId);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [prefilled, setPrefilled] = useState(false);

  // Unsaved work is remembered when leaving the screen (3 Jan 2027).
  const draftKey = changeId ? `sale:change:${changeId}` : fromShipmentId ? `sale:shipment:${fromShipmentId}` : fromDispatchId ? `sale:dispatch:${fromDispatchId}` : "sale:new";
  const draft = useDraft(
    draftKey,
    {
      customerId, invoiceDate, chargeRows, pays, note, numberChoice, outsideSeq, buyerName, buyerPhone, buyerAddress,
      transport, vehicleNo, station, ewayBillNo, shipElsewhere, ship, reason,
      lines: lines.map((l) => ({ sku: l.product?.sku ?? null, packs: l.packs, discount: l.discount, manualPrice: l.manualPrice })),
    },
    {
      what: changeId ? "invoice change" : "invoice",
      screen: true,
      ready: products.status === "ready" && services.status !== "loading" && (!changeId && !fromOrder ? true : prefilled),
      restore: (d) => {
        const bySku = new Map(sellables.map((p) => [p.sku, p]));
        const ls = d.lines.map((l, i) => ({ key: i, product: l.sku ? (bySku.get(l.sku) ?? null) : null, packs: l.packs, discount: l.discount, manualPrice: l.manualPrice }));
        setLines(ls.length ? ls : [{ key: 0, ...EMPTY_LINE }]);
        setNextKey(ls.length + 1);
        setCustomerId(d.customerId);
        setInvoiceDate(d.invoiceDate);
        setChargeRows(d.chargeRows);
        setPays(d.pays);
        setNote(d.note);
        setNumberChoice(d.numberChoice);
        setOutsideSeq(d.outsideSeq);
        setBuyerName(d.buyerName);
        setBuyerPhone(d.buyerPhone);
        setBuyerAddress(d.buyerAddress);
        setTransport(d.transport);
        setVehicleNo(d.vehicleNo);
        setStation(d.station);
        setEwayBillNo(d.ewayBillNo);
        setShipElsewhere(d.shipElsewhere);
        setShip(d.ship);
        setReason(d.reason);
      },
    },
  );

  // From a dispatch: the distributor's customer and exactly the dispatch's packs (once).
  useEffect(() => {
    if (!src || prefilled || products.status !== "ready" || entities.status !== "ready") return;
    const bySku = new Map(sellables.map((p) => [p.sku, p]));
    const cust = entities.data.find((e) => e.isActive && e.distributorId === src.distributorId);
    if (cust) setCustomerId(cust.id);
    const ls = src.lines.map((l, i) => ({ key: i, product: bySku.get(l.sku) ?? null, packs: String(l.packs), discount: "", manualPrice: null }));
    setLines(ls.length ? ls : [{ key: 0, ...EMPTY_LINE }]);
    setNextKey(ls.length + 1);
    setNote(src.note.slice(0, 300));
    setPrefilled(true);
  }, [src, prefilled, products, sellables, entities]);

  // A product changed while billing (e.g. its HSN code filled in below): the lines show the latest.
  useEffect(() => {
    if (products.status !== "ready") return;
    const bySku = new Map(sellables.map((p) => [p.sku, p]));
    setLines((ls) => (ls.some((l) => l.product && bySku.get(l.product.sku) && bySku.get(l.product.sku) !== l.product) ? ls.map((l) => (l.product && bySku.get(l.product.sku) ? { ...l, product: bySku.get(l.product.sku)! } : l)) : ls));
  }, [products, sellables]);

  useEffect(() => {
    if (!orig || prefilled || products.status !== "ready" || services.status === "loading") return;
    const bySku = new Map(sellables.map((p) => [p.sku, p]));
    setCustomerId(orig.customer.entityId);
    setInvoiceDate(orig.invoiceDate);
    const ls = orig.lines.map((l, i) => ({
      key: i,
      product: bySku.get(l.sku) ?? null,
      packs: String(l.packs),
      discount: l.discountBp ? String(l.discountBp / 100) : "",
      manualPrice: l.manualPrice ? String(l.packPricePaise / 100) : null,
    }));
    setLines(ls.length ? ls : [{ key: 0, ...EMPTY_LINE }]);
    setNextKey(ls.length + 1);
    setChargeRows(rowsFromCharges(orig.charges));
    setNote(orig.note ?? "");
    setBuyerName(orig.customer.buyer?.name ?? "");
    setBuyerPhone(orig.customer.buyer?.phone ?? "");
    setBuyerAddress(orig.customer.buyer?.address ?? "");
    setTransport(orig.dispatch?.transport ?? "");
    setVehicleNo(orig.dispatch?.vehicleNo ?? "");
    setStation(orig.dispatch?.station ?? "");
    setEwayBillNo(orig.dispatch?.ewayBillNo ?? "");
    if (orig.shipTo) {
      setShipElsewhere(true);
      setShip({ name: orig.shipTo.name, address: orig.shipTo.address ?? "", city: orig.shipTo.city ?? "", pincode: orig.shipTo.pincode ?? "", stateCode: orig.shipTo.stateCode ?? "", gstin: orig.shipTo.gstin ?? "" });
    }
    setPrefilled(true);
  }, [orig, prefilled, products]);

  const tier = customer?.priceTier ?? null;
  const placeOfSupply = customer ? (customer.isWalkIn ? (seller?.stateCode ?? null) : customer.address.stateCode) : null;
  const filled = lines.filter((l) => l.product);
  const charged = chargesFromRows(chargeRows);
  const freightPaise = charged.totalPaise;
  const payments = pays.map((p) => ({ registerId: p.registerId, amountPaise: paiseOf(p.amount) }));
  const series = useInvoiceSeries(invoiceDate, seller?.invoicePrefix ?? null, seller?.invoiceFormat ?? null);
  const skippedNumbers = useSkippedNumbers(invoiceDate, canNumber && !changeId);
  const reuseContext = { unused: skippedNumbers.unused, today, invoiceDate };
  const chosen = readChoice(numberChoice, series, reuseContext);
  const toRecord = skippedNumbers.outside;
  const outsideNo = outsideSeq !== null && series ? series.numberOf(outsideSeq) : null;
  const nextInvoiceNo = outsideNo ?? chosen.no;
  // Another financial year = another series: start the choice again.
  const seriesFy = series?.fy ?? null;
  const [firstFy, setFirstFy] = useState<string | null>(null);
  useEffect(() => {
    if (!seriesFy) return;
    if (firstFy === null) return setFirstFy(seriesFy);
    if (firstFy !== seriesFy) {
      setNumberChoice(NO_CHOICE);
      setOutsideSeq(null);
      setFirstFy(seriesFy);
    }
  }, [seriesFy, firstFy]);
  const dispatch = cleanDispatch({ transport, vehicleNo, station, ewayBillNo });
  const shipTo = shipElsewhere && !customer?.isWalkIn ? cleanShipTo({ ...ship, stateCode: ship.stateCode || placeOfSupply || "" }) : null;
  const buyer = customer?.isWalkIn ? cleanWalkInBuyer({ name: buyerName, phone: buyerPhone, address: buyerAddress }) : null;

  /** One pack's price on the customer's price list (null = none). */
  const listPack = (p: Product) => (tier ? listPackPricePaise(toSaleProduct(p), tier) : null);
  /** The pack price typed for this line, or null when it's the price list's (or typing isn't allowed). */
  const typedPrice = (l: Line, fixedByOrder: boolean): number | null => {
    if (fixedByOrder || !l.product || (!canPrice && !l.product.isService) || l.manualPrice === null || !l.manualPrice.trim()) return null;
    const typed = paiseOf(l.manualPrice);
    return typed === listPack(l.product) ? null : typed;
  };
  /** The lines as the sale sends them; a typed price only where it differs from the price list. */
  const lineInputs = (): SaleLineInput[] =>
    filled.map((l, i) => {
      // From a dispatch: line by line, the price its order was placed at (the server sets the same itself).
      const orderPrice = fromOrder ? (src?.lines[i]?.price ?? null) : null;
      return {
        sku: l.product!.sku,
        packs: packsOf(l.packs),
        discountBp: percentToBp(l.discount),
        manualPackPricePaise: typedPrice(l, Boolean(orderPrice)),
        orderPrice,
      };
    });

  const priced = useMemo(() => {
    if (!tier || !placeOfSupply || !seller || !GST_STATES[placeOfSupply] || filled.length === 0 || !Number.isInteger(freightPaise) || freightPaise < 0) return null;
    const map: Record<string, SaleProduct> = {};
    // The invoice prints each product's print name (16 Dec 2026), kept on its stock pool.
    for (const l of filled) map[l.product!.sku] = { ...toSaleProduct(l.product!), printName: printNames.get(l.product!.productKey ?? "") ?? null };
    return priceSale({
      products: map,
      lines: lineInputs(),
      tier,
      sellerStateCode: seller.stateCode,
      placeOfSupplyStateCode: placeOfSupply,
      freightPaise,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- lineInputs reads only what is listed here.
  }, [filled, tier, placeOfSupply, seller, freightPaise, canPrice, printNames, src]);

  const lineError = (l: Line): string | null => {
    if (!l.product || !priced || priced.ok) return null;
    const i = filled.indexOf(l);
    const e = priced.errors.find((x) => x.line === i);
    if (e?.code === "NO_PRICE" && l.product.isService) return "Type a price for this service.";
    if (e?.code === "NO_PRICE") return canPrice ? "No price on this price list. Type a price for one pack (this sale only)." : "No price on this price list. Someone with Change prices on an invoice can set one for this sale.";
    return e ? SALE_LINE_ERROR_TEXT[e.code] : null;
  };
  const pricedLine = (l: Line) => (priced?.ok ? priced.lines[filled.indexOf(l)] : undefined);

  // Stock left per pool after this sale (warning only — stock may go below zero).
  const shortPools = useMemo(() => {
    const onHand = new Map((stock.status === "ready" ? stock.data : []).map((s) => [s.id, s.onHandMilli]));
    const need = new Map<string, number>();
    for (const l of filled) {
      const packs = packsOf(l.packs);
      if (!Number.isInteger(packs)) continue;
      if (l.product!.isService) continue;
      const id = `pool_${l.product!.productKey}`;
      need.set(id, (need.get(id) ?? 0) + packs * toMilli(l.product!.packQty));
    }
    const short = new Set<string>();
    for (const [id, qty] of need) if ((onHand.get(id) ?? 0) < qty) short.add(id);
    return { short, onHand };
  }, [filled, stock]);

  const changing = Boolean(changeId);
  const receivedOnOld = orig ? (origPaid?.paidPaise ?? orig.paidAtBillingPaise) : 0;
  const changeBlocked = changeId ? whyNotChangeable(original.status === "ready" ? original.data : null, original.status, access) : null;

  // Every product needs a 6/8-digit HSN code and its GST rate before the invoice is saved (22 Dec 2026).
  const missingTax = filled.map((l) => l.product!).filter((p) => !hasFullHsn(p));

  const problem = (() => {
    if (fromOrder) {
      if (!src) return srcLoading ? "Loading the dispatch…" : srcOrder && !srcDispatch ? "That dispatch isn't on the order." : "That dispatch doesn't exist, or you can't see website orders.";
      if (src.invoice) return `${src.title} already has invoice ${src.invoice.invoiceNo}.`;
      if (!prefilled) return "Loading the dispatch…";
      if (customer && customer.distributorId !== src.distributorId) return `Bill ${src.distributorName}'s customer: the dispatch is theirs.`;
    }
    if (changeBlocked) return changeBlocked;
    if (changing && !prefilled) return "Loading the invoice…";
    if (company.status === "ready" && !seller) return "The company details aren't set up yet. An Admin must fill them in under Settings.";
    if (!customer) return "Choose a customer.";
    if (charged.error) return `Charges: ${charged.error}`;
    if (outsideSeq === null && chosen.problem) return `Invoice number: ${chosen.problem}`;
    if (outsideSeq !== null && !toRecord.includes(outsideSeq)) return "Choose which outside bill this is (a number skipped as issued outside this app, not entered yet).";
    const head = saleError({ customerEntityId: customer.id, priceTier: tier, placeOfSupplyStateCode: placeOfSupply, invoiceDate, lineCount: filled.length, freightPaise, payments, note: note.trim() || null }, today);
    if (head) return SALE_ERROR_TEXT[head];
    if (lines.some((l) => !l.product && (l.packs !== "1" || l.discount))) return "A line has no product. Pick one or remove the line.";
    if (!priced) return "Working it out…";
    if (!priced.ok) {
      const e = priced.errors[0]!;
      return `Line ${lines.indexOf(filled[e.line]!) + 1}: ${lineError(filled[e.line]!) ?? SALE_LINE_ERROR_TEXT[e.code]}`;
    }
    if (pays.some((p) => !p.amount.trim())) return "Type the amount paid now, or remove that payment.";
    const who = walkInBuyerError(customer.isWalkIn, buyer, priced.totals.taxablePaise);
    if (who) return WALK_IN_BUYER_ERROR_TEXT[who];
    if (shipElsewhere && !customer.isWalkIn && !shipTo) return DISPATCH_ERROR_TEXT.SHIP_TO_NO_NAME;
    const dis = dispatchError(dispatch, shipTo, customer.isWalkIn);
    if (dis) return DISPATCH_ERROR_TEXT[dis];
    const carriedNow = changing && customer.id === orig?.customer.entityId ? Math.min(receivedOnOld, priced.totals.grandTotalPaise) : 0;
    const pay = salePaymentError(customer.id, priced.totals.grandTotalPaise, carriedNow ? [{ registerId: "moved", amountPaise: carriedNow }, ...payments] : payments);
    if (pay) return SALE_PAYMENT_ERROR_TEXT[pay];
    if (changing && !reason.trim()) return "Say why the invoice is being changed.";
    if (missingTax.length) return `Add the HSN code and GST rate for ${[...new Set(missingTax.map((p) => `${p.name} ${p.grade}`.trim()))].join(", ")} (under the lines).`;
    return null;
  })();

  const t = priced?.ok ? priced.totals : null;
  const balance = customer ? (balances.balances?.[customer.id]?.balancePaise ?? null) : null;
  const moved = changing && customer && orig && customer.id === orig.customer.entityId && t ? Math.min(receivedOnOld, t.grandTotalPaise) : 0;
  const paidNow = moved + payments.reduce((s, p) => s + (Number.isInteger(p.amountPaise) ? p.amountPaise : 0), 0);
  const changes = orig && prefilled ? changesFrom(orig, { customerName: customer?.name ?? "-", customerId: customer?.id ?? null, invoiceDate, lines: filled.map((l) => ({ sku: l.product!.sku, name: `${l.product!.name} ${l.product!.grade}`.trim(), packs: packsOf(l.packs), discountBp: percentToBp(l.discount), packPricePaise: pricedLine(l)?.packPricePaise ?? null })), freightPaise, note: note.trim() || null, totalPaise: t?.grandTotalPaise ?? null, buyerName: buyer?.name ?? null, dispatch, shipTo }) : [];
  const overLimit = customer?.creditLimitPaise != null && t && balance !== null && balance + t.grandTotalPaise - paidNow > customer.creditLimitPaise;

  const save = async () => {
    if (problem || !customer) return;
    setBusy(true);
    setError(null);
    try {
      const input = {
        customerEntityId: customer.id,
        invoiceDate,
        lines: lineInputs(),
        charges: charged.charges,
        freightPaise,
        ...(outsideSeq !== null
          ? { outsideSeq }
          : chosen.reuse && chosen.seq !== null
            ? { reuseSeq: chosen.seq, numberReason: numberChoice.reason.trim(), reuseConfirmed: numberChoice.confirmed }
            : chosen.seq !== null ? { invoiceSeq: chosen.seq, numberReason: numberChoice.reason.trim(), skipKind: numberChoice.kind } : {}),
        payments,
        note: note.trim() || null,
        walkInBuyer: buyer,
        dispatch,
        shipTo,
        ...(src ? { fromOrder: src.link } : {}),
      };
      const r = changing && orig ? await editSale(requestId, orig.id, reason.trim(), input) : await createSale(requestId, input);
      draft.clear();
      navigate(`/sales/${r.saleId}`, { state: { justCreated: r } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setRequestId(newRequestId());
      setBusy(false);
    }
  };

  const [showBreakdown, setShowBreakdown] = useState(false);
  /** Prices come from the customer's price list: point to the customer box. */
  const focusCustomer = () => {
    const el = document.getElementById("ns-customer");
    el?.scrollIntoView({ block: "center", behavior: "smooth" });
    el?.focus();
  };
  const loading = entities.status === "loading" || products.status === "loading" || company.status === "loading";

  return (
    <div ref={draft.ref} className="contents">
    <Workspace
      panel={
        <WorkspacePanel
          title="Invoice details"
          footer={
            <>
              {showBreakdown ? (
              <div className="space-y-1 text-label">
                <Row label="Value before discount" value={t ? formatINR(t.grossPaise) : "-"} />
                {t && t.discountPaise > 0 ? <Row label="Discount" value={`−${formatINR(t.discountPaise)}`} /> : null}
                {priced?.ok && priced.freight ? charged.charges.map((c, i) => <Row key={i} label={c.label} value={formatINR(c.amountPaise)} />) : null}
                <Row label="Taxable value" value={t ? formatINR(t.taxablePaise) : "-"} strong />
                {t && t.supplyType === "INTRA_STATE" ? (
                  <>
                    <Row label="CGST" value={formatINR(t.cgstPaise)} />
                    <Row label="SGST" value={formatINR(t.sgstPaise)} />
                  </>
                ) : t ? (
                  <Row label="IGST" value={formatINR(t.igstPaise)} />
                ) : null}
                {t && t.roundOffPaise !== 0 ? <Row label="Round off" value={`${t.roundOffPaise > 0 ? "+" : "−"}${formatINR(Math.abs(t.roundOffPaise))}`} /> : null}
              </div>
              ) : null}
              <div className={clsx(showBreakdown && "border-t border-line pt-3")}>
                <div className="flex items-baseline justify-between gap-3">
                  <span className="font-semibold text-ink">Invoice total</span>
                  <span className="num text-page font-semibold text-ink">{t ? formatINR(t.grandTotalPaise) : "-"}</span>
                </div>
                {t ? (
                  <p className="mt-0.5 flex items-center justify-between gap-2 text-caption text-ink-muted">
                    <span className="num">
                      Taxable {formatINR(t.taxablePaise)} + GST {formatINR(t.cgstPaise + t.sgstPaise + t.igstPaise)}
                    </span>
                    <button type="button" className="shrink-0 font-medium text-accent hover:underline" onClick={() => setShowBreakdown((x) => !x)}>
                      {showBreakdown ? "Hide details" : "Details"}
                    </button>
                  </p>
                ) : null}
              </div>
              {t && paidNow > 0 ? (
                <div className="space-y-1 text-label">
                  {moved > 0 ? <Row label={`Moved from ${orig?.invoiceNo}`} value={formatINR(moved)} /> : null}
                  <Row label="Paid now" value={formatINR(paidNow)} />
                  {paidNow < t.grandTotalPaise ? <Row label="Left on credit" value={formatINR(t.grandTotalPaise - paidNow)} /> : null}
                </div>
              ) : null}
              {error ? <Banner tone="danger">{error}</Banner> : null}
              {problem ? <p className="text-label text-ink-muted">{problem}</p> : null}
              <div className="flex items-center gap-2">
                <Button variant="ghost" onClick={() => (draft.clear(), navigate("/sales"))} disabled={busy}>
                  Cancel
                </Button>
                <Button variant="primary" className="flex-1" onClick={() => void save()} loading={busy} whyDisabled={problem}>
                  {busy ? "Saving…" : outsideNo ? `Save record of ${outsideNo}` : chosen.seq !== null && chosen.no ? `Save as ${chosen.no}` : changing ? "Save as new invoice" : "Save invoice"}
                </Button>
              </div>
            </>
          }
        >
          {changing && orig ? (
            <div className="space-y-3">
              <Banner tone="info" title={`Changing ${orig.invoiceNo}`}>
                Saving cancels {orig.invoiceNo} and makes a new invoice with the next number, with its stock and the money received.
              </Banner>
              <div>
                <p className="text-label font-medium text-ink">Changes</p>
                {changes.length ? (
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-label text-ink-muted">
                    {changes.map((c) => (
                      <li key={c}>{c}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-0.5 text-label text-ink-subtle">Nothing changed yet.</p>
                )}
              </div>
              <Field label="Why is it being changed?" htmlFor="ns-reason">
                <Input id="ns-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300} placeholder="e.g. Wrong quantity typed" />
              </Field>
              {receivedOnOld > 0 ? (
                <p className="text-caption text-ink-muted">
                  {customer && customer.id !== orig.customer.entityId
                    ? `${formatINR(receivedOnOld)} received on ${orig.invoiceNo} stays as ${orig.customer.name}'s credit (billed to someone else now).`
                    : t && receivedOnOld > t.grandTotalPaise
                      ? `${formatINR(receivedOnOld)} was received on ${orig.invoiceNo}: ${formatINR(t.grandTotalPaise)} moves to the new invoice, the rest ${customer?.isWalkIn ? "is given back to the buyer" : "stays as the customer's credit"}.`
                      : `${formatINR(receivedOnOld)} received on ${orig.invoiceNo} moves to the new invoice.`}
                </p>
              ) : null}
            </div>
          ) : null}
          <Field label="Customer" htmlFor="ns-customer">
            <div className="[&_[role=listbox]]:max-w-full">
              <SearchPicker
                id="ns-customer"
                items={customers}
                value={customer}
                onChange={(c) => setCustomerId(c?.id ?? null)}
                keyOf={(c) => c.id}
                labelOf={(c) => c.name}
                searchOf={(c) => `${c.name} ${c.gstin ?? ""} ${c.address.city} ${c.phones.join(" ")}`.toLowerCase()}
                meta={(c) => [c.address.city, c.priceTier ?? "no price list"].filter(Boolean).join(" · ")}
                placeholder="Type a name, GSTIN or city"
                autoFocus={!customerId}
                onCreate={(name) => setAdding({ name })}
                createLabel="Add customer"
              />
            </div>
          </Field>
          <div className="space-y-1 text-label">
            <p className="font-medium text-ink">Billed as</p>
            {customer ? (
              <>
                <p className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-ink">
                  {tier ? <span>{tier} price list</span> : <Badge tone="danger">No price list</Badge>}
                  <span className="text-ink-faint" aria-hidden>
                    ·
                  </span>
                  {placeOfSupply && GST_STATES[placeOfSupply] ? <span>{placeOfSupply === seller?.stateCode ? "CGST + SGST" : "IGST"}</span> : <Badge tone="danger">No state</Badge>}
                </p>
                <p className="text-ink-muted">
                  {placeOfSupply ? GST_STATES[placeOfSupply] ?? placeOfSupply : "-"}
                  {customer.gstin ? ` · ${customer.gstin}` : customer.isWalkIn ? "" : " · no GSTIN"}
                </p>
              </>
            ) : (
              <p className="text-ink-muted">Choose a customer</p>
            )}
          </div>
          {overLimit ? (
            <Banner tone="warning">
              This takes {customer!.name} over their credit limit of {formatINR(customer!.creditLimitPaise!)} (they owe {formatINR(balance!)} now).
            </Banner>
          ) : null}
          {customer?.isWalkIn ? (
            <div className="space-y-3">
              <div>
                <p className="text-label font-medium text-ink">Buyer on the invoice</p>
                <p className="mt-0.5 text-caption text-ink-subtle">
                  {t && t.taxablePaise >= WALK_IN_BUYER_NEEDED_FROM_PAISE
                    ? "Name and address needed for a bill of ₹50,000 or more (before GST)"
                    : "Optional; name and address needed from ₹50,000 (before GST)"}
                </p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Name" htmlFor="ns-buyer-name">
                  <Input id="ns-buyer-name" value={buyerName} onChange={(e) => setBuyerName(e.target.value)} maxLength={100} placeholder="e.g. Ravi Kumar" />
                </Field>
                <Field label="Phone" htmlFor="ns-buyer-phone">
                  <Input id="ns-buyer-phone" value={buyerPhone} onChange={(e) => setBuyerPhone(e.target.value)} maxLength={20} inputMode="tel" placeholder="Optional" />
                </Field>
              </div>
              <Field label="Address" htmlFor="ns-buyer-address">
                <Input id="ns-buyer-address" value={buyerAddress} onChange={(e) => setBuyerAddress(e.target.value)} maxLength={200} placeholder="Shop / street, city" />
              </Field>
            </div>
          ) : null}
          <Field label="Invoice date" htmlFor="ns-date">
            <Input id="ns-date" type="date" value={invoiceDate} max={today} onChange={(e) => e.target.value && setInvoiceDate(e.target.value)} />
            {invoiceDate.slice(0, 7) < today.slice(0, 7) ? (
              <p className="mt-1 text-caption text-warning">Earlier month. Make sure that month&apos;s GST return (GSTR-1) isn&apos;t filed yet.</p>
            ) : null}
          </Field>
          <ChargesEditor id="ns-charges" title="Charges before GST" help="GST added at the goods' rate" rows={chargeRows} onChange={setChargeRows} error={charged.error} />
          <Field label="Note on the invoice" htmlFor="ns-note">
            <Input id="ns-note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Optional, e.g. vehicle no., order ref." />
          </Field>
          <div className="space-y-2">
            <div>
              <p className="text-label font-medium text-ink">{changing ? "More paid now" : "Paid now"}</p>
              <p className="mt-0.5 text-caption text-ink-subtle">{customer?.isWalkIn ? "A walk-in pays the full amount" : "Leave empty if on credit"}</p>
            </div>
            {pays.map((p, i) => (
              <div key={i} className="space-y-1">
                <div className="flex items-center gap-2">
                  <Select value={p.registerId} onChange={(e) => setPays((ps) => ps.map((x, j) => (j === i ? { ...x, registerId: e.target.value } : x)))} aria-label={`Payment ${i + 1} into`} className="min-w-0 flex-1">
                    {regs.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.name}
                      </option>
                    ))}
                  </Select>
                  <MoneyInput value={p.amount} onChange={(e) => setPays((ps) => ps.map((x, j) => (j === i ? { ...x, amount: e.target.value } : x)))} placeholder="Amount" className="w-28 shrink-0" aria-label={`Payment ${i + 1} amount`} autoFocus={i === pays.length - 1 && p.amount === ""} />
                  <IconButton size="sm" label={`Remove payment ${i + 1}`} onClick={() => setPays((ps) => ps.filter((_, j) => j !== i))}>
                    <Trash2 />
                  </IconButton>
                </div>
                {t && pays.length === 1 ? (
                  <div className="flex justify-end">
                    <Button size="sm" variant="ghost" onClick={() => setPays((ps) => ps.map((x, j) => (j === i ? { ...x, amount: String(t.grandTotalPaise / 100) } : x)))}>
                      Full amount
                    </Button>
                  </div>
                ) : null}
              </div>
            ))}
            {pays.length < 2 && regs.length > 0 ? (
              <Button size="sm" icon={<Plus />} onClick={() => setPays((ps) => [...ps, { registerId: regs.find((r) => !ps.some((x) => x.registerId === r.id))?.id ?? regs[0]!.id, amount: "" }])}>
                {pays.length === 0 ? "Add payment received now" : "Split: add a second payment"}
              </Button>
            ) : null}
          </div>
        </WorkspacePanel>
      }
    >
      <div className="@container px-8 pt-6 pb-10">
        {draft.notice}
        <PageHeader
          back={{ to: "/sales", label: "Sales" }}
          title={changing ? `Change ${orig?.invoiceNo ?? "invoice"}` : src ? `Invoice for ${src.title}` : "New sale"}
          badge={loading ? <Spinner /> : null}
          subtitle={
            nextInvoiceNo ? (
              <span title={outsideNo ? "The number of the bill issued outside the app that you're entering." : chosen.seq !== null ? "The number you chose. If it gets used before you save, saving is refused and nothing is lost." : "The number is given when the invoice is saved. If someone else saves one first, this one takes the next number."}>
                {changing ? "New invoice no." : "Invoice no."} <span className="num font-medium text-ink">{nextInvoiceNo}</span> {outsideNo ? "(bill issued outside the app)" : chosen.reuse && chosen.seq !== null ? "(a skipped number, used after all)" : chosen.seq !== null ? (chosen.problem ? "(chosen by you, finish below)" : "(chosen by you)") : "(given on save)"}
              </span>
            ) : undefined
          }
        />
        {outsideSeq === null ? <InvoiceNumberChoice series={series} value={numberChoice} onChange={setNumberChoice} reuse={reuseContext} /> : null}
        {canNumber && series && !numberChoice.open && outsideSeq === null ? (
          <div className="mt-2 flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" icon={<Hash />} onClick={() => setNumberChoice({ ...NO_CHOICE, open: true })}>
              Change number
            </Button>
            {toRecord.length ? (
              <Button size="sm" variant="secondary" icon={<FileInput />} onClick={() => setOutsideSeq(toRecord[0]!)}>
                Enter an old bill
              </Button>
            ) : null}
          </div>
        ) : null}
        {outsideSeq !== null && series ? <OutsideBillPanel series={series} seq={outsideSeq} options={toRecord} onChange={setOutsideSeq} /> : null}

        {src ? (
          <Banner tone="info" className="mt-3" title={`${src.title} · ${src.distributorName}${src.orders > 1 ? ` · ${src.orders} orders` : ""}`}>
            Products and packs come from the dispatch. Prices are the ones each order was placed at. The stock already left at dispatch.
          </Banner>
        ) : null}
        {src && prefilled && entities.status === "ready" && !entities.data.some((e) => e.isActive && e.distributorId === src.distributorId) ? (
          <Banner tone="warning" className="mt-3" title={`${src.distributorName} isn't a customer in accounts yet`}>
            Make them one first: Customers & suppliers → ⋯ → Import website distributors. Then come back to this dispatch.
          </Banner>
        ) : null}

        {!fromOrder && !changeId && customer?.distributorId && (isAdmin || access.rights.has("ordersChange")) ? (
          <FromOrderBox key={customer.distributorId} distributorId={customer.distributorId} distributorName={customer.name} />
        ) : null}

        {!customer ? (
          <button
            type="button"
            onClick={focusCustomer}
            className="mt-2 mb-1 inline-flex items-center gap-2 rounded-control border border-accent-100 bg-accent-50 px-3 py-1.5 text-label font-medium text-accent hover:border-accent"
          >
            <UserRound className="size-4" aria-hidden />
            Choose the customer first to see prices
          </button>
        ) : null}

        <table className={clsx(tableClass.table, stackTable)}>
          <thead className={stackHead}>
            <tr>
              <th scope="col" className={clsx(lineTh, "text-left")}>
                Product
              </th>
              <th scope="col" className={clsx(lineTh, "w-18 text-left")}>
                Packs
              </th>
              <th scope="col" className={clsx(lineTh, "w-30 text-right")}>
                Price / pack
              </th>
              <th scope="col" className={clsx(lineTh, "w-18 text-left")}>
                Disc. %
              </th>
              <th scope="col" className={clsx(lineTh, "hidden w-28 text-right @4xl:table-cell")}>
                Taxable
              </th>
              <th scope="col" className={clsx(lineTh, "hidden w-14 text-right @4xl:table-cell")}>
                GST
              </th>
              <th scope="col" className={clsx(lineTh, "w-28 text-right")}>
                Amount
              </th>
              <th scope="col" className={clsx(lineTh, "w-9")} />
            </tr>
          </thead>
          <tbody className={stackBody}>
            {lines.map((l, idx) => {
              const pl = pricedLine(l);
              const err = lineError(l);
              const pool = l.product && !l.product.isService ? `pool_${l.product.productKey}` : null;
              const packQtyMilli = l.product ? toMilli(l.product.packQty) : 0;
              const left = pool && packQtyMilli > 0 ? packsAvailable(Math.max(shortPools.onHand.get(pool) ?? 0, 0), packQtyMilli) : null;
              const listPaise = l.product ? listPack(l.product) : null;
              const priceTyped = l.manualPrice !== null && (listPaise === null || paiseOf(l.manualPrice) !== listPaise);
              return (
                <tr key={l.key} className={clsx(stackRow, "@max-xl:grid-cols-[4.5rem_minmax(0,1fr)_4.5rem_minmax(0,1fr)_2rem]")}>
                  <td className={clsx(lineTd, "@max-xl:col-span-full @max-xl:[&_[role=listbox]]:max-w-full")}>
                    {fromOrder ? (
                      <p className="flex h-8 items-center font-medium text-ink">{l.product ? `${[l.product.name, l.product.grade].filter(Boolean).join(" ")} · ${l.product.packLabel}` : "Product not found"}</p>
                    ) : (
                    <SearchPicker
                      items={productList}
                      value={l.product}
                      onChange={(p) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, product: p, manualPrice: null } : x)))}
                      keyOf={(p) => p.sku}
                      labelOf={(p) => (p.isService ? `${p.name} · service` : `${[p.name, p.grade].filter(Boolean).join(" ")} · ${p.packLabel}`)}
                      searchOf={(p) => `${p.name} ${p.grade} ${p.packLabel} ${p.sku}`.toLowerCase()}
                      meta={(p) => {
                        const price = tier ? tierPrice(toSaleProduct(p), tier) : null;
                        if (p.isService) return price === null ? "service · price on invoice" : `service · ${formatINR(price)} / ${p.packLabel.toLowerCase()}`;
                        return price === null ? "no price" : `${formatINR(price)} ${p.pricePer ?? ""}`;
                      }}
                      related={(p, cur) => !cur.isService && !p.isService && p.productKey === cur.productKey}
                      relatedLabel={(cur) => `Pack sizes of ${[cur.name, cur.grade].filter(Boolean).join(" ")}`}
                      placeholder={`Line ${idx + 1}: type a product`}
                      autoFocus={idx > 0 && !l.product}
                    />
                    )}
                    <div className="mt-1 flex flex-wrap items-center gap-1.5 text-caption empty:hidden">
                      {pl ? <span className="num text-ink-subtle">GST {formatRate(pl.gstRateBp)}</span> : null}
                      {l.product?.isService ? <Badge>Service · SAC {l.product.hsnCode} · per {l.product.packLabel.toLowerCase()}</Badge> : null}
                      {l.product && !l.product.hsnCode ? <Badge tone="warning">No HSN</Badge> : null}
                      {pool && shortPools.short.has(pool) ? (
                        <Badge tone="warning" title="You can still save; stock goes below zero.">
                          Only {left} in stock
                        </Badge>
                      ) : null}
                      {err ? <span className="text-danger">{err}</span> : null}
                    </div>
                  </td>
                  <td className={lineTd}>
                    <span className={stackLabel} aria-hidden>
                      Packs
                    </span>
                    <Input value={l.packs} onChange={(e) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, packs: e.target.value } : x)))} inputMode="numeric" className="num" aria-label={`Line ${idx + 1} packs`} disabled={fromOrder} />
                  </td>
                  <td className={clsx(lineTd, "num text-right leading-8")}>
                    <span className={stackLabel} aria-hidden>
                      Price / pack
                    </span>
                    {(canPrice || l.product?.isService) && l.product && tier && !fromOrder ? (
                      <>
                        <MoneyInput
                          value={l.manualPrice ?? (listPaise !== null ? (listPaise / 100).toFixed(2) : "")}
                          onChange={(e) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, manualPrice: e.target.value } : x)))}
                          onBlur={() => setLines((ls) => ls.map((x) => (x.key === l.key && x.manualPrice !== null && !x.manualPrice.trim() ? { ...x, manualPrice: null } : x)))}
                          placeholder="per pack"
                          className="num"
                          aria-label={`Line ${idx + 1} price for one pack`}
                        />
                        {priceTyped && listPaise !== null ? (
                          <button
                            type="button"
                            className="mt-1 block w-full text-right text-caption text-ink-subtle hover:text-accent hover:underline"
                            title="Use the price list's price again"
                            onClick={() => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, manualPrice: null } : x)))}
                          >
                            List {formatINR(listPaise)} · reset
                          </button>
                        ) : listPaise === null ? (
                          <span className="mt-1 block text-caption text-ink-subtle">this sale only</span>
                        ) : null}
                      </>
                    ) : pl ? (
                      formatINR(pl.packPricePaise)
                    ) : l.product && !customer ? (
                      <button type="button" onClick={focusCustomer} className="text-label font-medium text-accent hover:underline">
                        Choose customer
                      </button>
                    ) : (
                      "-"
                    )}
                  </td>
                  <td className={lineTd}>
                    <span className={stackLabel} aria-hidden>
                      Disc. %
                    </span>
                    <Input value={l.discount} onChange={(e) => setLines((ls) => ls.map((x) => (x.key === l.key ? { ...x, discount: e.target.value } : x)))} inputMode="decimal" placeholder="0" className="num" aria-label={`Line ${idx + 1} discount percent`} />
                  </td>
                  <td className={clsx(lineTd, "num hidden text-right leading-8 @4xl:table-cell")}>{pl ? formatINR(pl.taxablePaise) : "-"}</td>
                  <td className={clsx(lineTd, "num hidden text-right leading-8 text-ink-muted @4xl:table-cell")}>{pl ? formatRate(pl.gstRateBp) : ""}</td>
                  <td className={clsx(lineTd, "num text-right leading-8 font-medium")}>
                    <span className={stackLabel} aria-hidden>
                      Amount
                    </span>
                    {pl ? formatINR(pl.totalPaise) : "-"}
                  </td>
                  <td className={lineTd}>
                    <span className={clsx(stackLabel, "invisible")} aria-hidden>
                      &nbsp;
                    </span>
                    {lines.length > 1 && !fromOrder ? (
                      <div className="flex h-8 items-center justify-end">
                        <IconButton size="sm" label={`Remove line ${idx + 1}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}>
                          <Trash2 />
                        </IconButton>
                      </div>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className={clsx("mt-3", fromOrder && "hidden")}>
          <Button
            size="sm"
            icon={<Plus />}
            onClick={() => {
              setLines((ls) => [...ls, { key: nextKey, ...EMPTY_LINE }]);
              setNextKey((k) => k + 1);
            }}
          >
            Add line
          </Button>
          <Button size="sm" variant="ghost" icon={<Plus />} className="ml-2" onClick={() => setAddingService(true)}>
            New service
          </Button>
        </div>
        {addingService ? (
          <ServiceDialog
            service={null}
            onClose={() => setAddingService(false)}
            onSaved={(id, sv) => {
              const product = serviceAsProduct({ id, ...sv, active: true });
              // Fills an empty line if there is one, else adds a line.
              setLines((ls) => {
                const empty = ls.find((x) => !x.product);
                return empty ? ls.map((x) => (x.key === empty.key ? { ...x, product, manualPrice: null } : x)) : [...ls, { key: nextKey, ...EMPTY_LINE, product }];
              });
              setNextKey((k) => k + 1);
            }}
          />
        ) : null}

        <MissingTaxDetails missing={missingTax} allProducts={products.status === "ready" ? products.data : []} canChangeProducts={access.rights.has("products")} />

        <Section title="Dispatch" description="Printed on the invoice; all optional">
          <div className="grid grid-cols-2 gap-4 @xl:grid-cols-4">
            <Field label="Transport" htmlFor="ns-transport">
              <Input id="ns-transport" value={transport} onChange={(e) => setTransport(e.target.value)} maxLength={60} placeholder="e.g. Sample Cargo" />
            </Field>
            <Field label="Vehicle no." htmlFor="ns-vehicle">
              <Input id="ns-vehicle" value={vehicleNo} onChange={(e) => setVehicleNo(e.target.value.toUpperCase())} maxLength={15} placeholder="HR99X0001" />
            </Field>
            <Field label="Station" htmlFor="ns-station">
              <Input id="ns-station" value={station} onChange={(e) => setStation(e.target.value)} maxLength={40} placeholder="e.g. Jagadhri" />
            </Field>
            <Field label="E-way bill no." htmlFor="ns-eway">
              <Input id="ns-eway" value={ewayBillNo} onChange={(e) => setEwayBillNo(e.target.value)} inputMode="numeric" maxLength={20} placeholder="12 or 14 digits" className="num" />
            </Field>
          </div>
          <div className="mt-4">
            {customer?.isWalkIn ? (
              <p className="text-label text-ink-muted">A walk-in sale can't be shipped to another address. Bill it to a saved customer to ship elsewhere.</p>
            ) : (
              <Checkbox
                checked={shipElsewhere}
                onChange={(e) => setShipElsewhere(e.target.checked)}
                label={
                  <span>
                    Ship to a different address <span className="text-ink-muted">(GST still follows the billed-to customer's state)</span>
                  </span>
                }
              />
            )}
          </div>
          {shipElsewhere && !customer?.isWalkIn ? (
            <div className="mt-4 grid grid-cols-2 gap-4 @xl:grid-cols-3">
              <Field label="Ship to (name)" htmlFor="ns-ship-name">
                <Input id="ns-ship-name" value={ship.name} onChange={(e) => setShip((x) => ({ ...x, name: e.target.value }))} maxLength={120} />
              </Field>
              <Field label="Address" htmlFor="ns-ship-address">
                <Input id="ns-ship-address" value={ship.address} onChange={(e) => setShip((x) => ({ ...x, address: e.target.value }))} maxLength={200} placeholder="Shop / street" />
              </Field>
              <Field label="City" htmlFor="ns-ship-city">
                <Input id="ns-ship-city" value={ship.city} onChange={(e) => setShip((x) => ({ ...x, city: e.target.value }))} maxLength={60} />
              </Field>
              <Field label="State" htmlFor="ns-ship-state">
                <Select id="ns-ship-state" value={ship.stateCode || placeOfSupply || ""} onChange={(e) => setShip((x) => ({ ...x, stateCode: e.target.value }))}>
                  <option value="">Choose…</option>
                  {STATES.map(([c, l]) => (
                    <option key={c} value={c}>
                      {l} ({c})
                    </option>
                  ))}
                </Select>
              </Field>
              <Field label="PIN code" htmlFor="ns-ship-pin">
                <Input id="ns-ship-pin" value={ship.pincode} onChange={(e) => setShip((x) => ({ ...x, pincode: e.target.value }))} inputMode="numeric" maxLength={6} />
              </Field>
              <Field label="GSTIN" optional htmlFor="ns-ship-gstin">
                <Input id="ns-ship-gstin" value={ship.gstin} onChange={(e) => setShip((x) => ({ ...x, gstin: e.target.value.toUpperCase() }))} maxLength={15} className="font-mono" />
              </Field>
            </div>
          ) : null}
        </Section>
      </div>
    </Workspace>
    {adding ? (
      <EntityForm
        entity={null}
        all={entities.status === "ready" ? entities.data : []}
        defaults={{ name: adding.name, kinds: ["customer"] }}
        onClose={(id) => {
          setAdding(null);
          if (id) setCustomerId(id);
        }}
      />
    ) : null}
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <span className={clsx(strong ? "font-medium text-ink" : "text-ink-muted")}>{label}</span>
      <span className={clsx("num text-ink", strong && "font-medium")}>{value}</span>
    </div>
  );
}

/** Why this invoice can't be changed by this person now (null = it can). */
function whyNotChangeable(s: SaleRow | null, loadStatus: string, access: Parameters<typeof cancelAccess>[0]): string | null {
  if (loadStatus === "loading") return null;
  if (!s) return "That invoice doesn't exist.";
  if (s.cancel?.replacedBy) return `${s.invoiceNo} was already changed. Change ${s.cancel.replacedBy.invoiceNo} instead.`;
  if (s.status === "CANCELLED") return `${s.invoiceNo} is cancelled.`;
  if (s.syncStatus !== "SYNCED") return `${s.invoiceNo} isn't in the books yet. Wait a moment, then try again.`;
  const a = cancelAccess(access, "sale", s.createdAt);
  if (!a.show) return "You can't change invoices.";
  return a.allowed ? null : (a.hint ?? "Only an Admin can change it now.").replace("cancel", "change");
}

type ChangedSale = {
  customerName: string;
  customerId: string | null;
  invoiceDate: string;
  lines: { sku: string; name: string; packs: number; discountBp: number; packPricePaise: number | null }[];
  freightPaise: number;
  note: string | null;
  totalPaise: number | null;
  buyerName: string | null;
  dispatch: ReturnType<typeof cleanDispatch>;
  shipTo: ReturnType<typeof cleanShipTo>;
};

/** What differs from the old invoice, in words, for the "Changes" list. */
function changesFrom(o: SaleRow, n: ChangedSale): string[] {
  const out: string[] = [];
  if (n.customerId !== o.customer.entityId) out.push(`Customer: ${o.customer.name} → ${n.customerName}`);
  if (n.invoiceDate !== o.invoiceDate) out.push(`Date: ${o.invoiceDate} → ${n.invoiceDate}`);
  const was = new Map<string, { packs: number; discountBp: number; name: string; packPricePaise: number | null }>();
  for (const l of o.lines) {
    const p = was.get(l.sku);
    was.set(l.sku, { packs: (p?.packs ?? 0) + l.packs, discountBp: l.discountBp, name: l.productName, packPricePaise: l.packPricePaise });
  }
  const now = new Map<string, { packs: number; discountBp: number; name: string; packPricePaise: number | null }>();
  for (const l of n.lines) {
    const p = now.get(l.sku);
    now.set(l.sku, { packs: (p?.packs ?? 0) + (Number.isInteger(l.packs) ? l.packs : 0), discountBp: l.discountBp, name: l.name, packPricePaise: l.packPricePaise });
  }
  for (const [sku, w] of was) {
    const x = now.get(sku);
    if (!x) out.push(`Removed: ${w.name} (${sku})`);
    else {
      if (x.packs !== w.packs) out.push(`${w.name}: ${w.packs} → ${x.packs} packs`);
      if (x.discountBp !== w.discountBp) out.push(`${w.name}: discount ${w.discountBp / 100}% → ${x.discountBp / 100}%`);
      if (x.packPricePaise !== null && w.packPricePaise !== null && x.packPricePaise !== w.packPricePaise) out.push(`${w.name}: price ${formatINR(w.packPricePaise)} → ${formatINR(x.packPricePaise)} a pack`);
    }
  }
  for (const [sku, x] of now) if (!was.has(sku)) out.push(`Added: ${x.name} (${sku}), ${x.packs} pack${x.packs === 1 ? "" : "s"}`);
  if (n.freightPaise !== (o.freight?.taxablePaise ?? 0)) out.push(`Charges: ${formatINR(o.freight?.taxablePaise ?? 0)} → ${formatINR(n.freightPaise)}`);
  if ((n.note ?? "") !== (o.note ?? "")) out.push("Note changed");
  if ((n.buyerName ?? "") !== (o.customer.buyer?.name ?? "")) out.push("Buyer details changed");
  if (JSON.stringify(n.dispatch ?? null) !== JSON.stringify(o.dispatch ?? null) && (n.dispatch || o.dispatch)) out.push("Dispatch details changed");
  if (JSON.stringify(n.shipTo ?? null) !== JSON.stringify(o.shipTo ?? null)) out.push("Ship-to address changed");
  if (n.totalPaise !== null && n.totalPaise !== o.totals.grandTotalPaise) out.push(`Total: ${formatINR(o.totals.grandTotalPaise)} → ${formatINR(n.totalPaise)}`);
  return out;
}
