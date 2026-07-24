import { AnimatePresence, motion } from 'framer-motion';
import {
  Ban,
  Banknote,
  Boxes,
  CheckCircle2,
  CreditCard,
  Minus,
  Package,
  PackagePlus,
  Pencil,
  Plus,
  Printer,
  ReceiptText,
  Search,
  ShoppingCart,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  EV_SESSION_ENDED,
  EV_SESSION_STARTED,
  EV_STOCK_LOW,
  type ActiveSessionInfo,
  type ComputerDTO,
  type MemberDTO,
  type OrderDTO,
  type OrderStatus,
  type PaymentMethod,
  type ProductDTO,
} from '@pancafe/shared';
import { api } from '../api/client';
import { onSocket } from '../api/socket';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  EmptyState,
  Field,
  Input,
  Modal,
  PageHeader,
  Select,
  SkeletonRows,
  Spinner,
  Table,
  Td,
  Th,
  cn,
} from '../components/ui';
import { fmtMoney, fmtTime } from '../lib/format';
import { useAuth } from '../store/auth';
import { toast } from '../store/toasts';

/* ---------- helpers ---------- */

function errMsg(e: unknown): string | undefined {
  return e instanceof Error ? e.message : undefined;
}

/** Major-unit string ("250.00") -> minor units, or null when invalid. */
function parseMajor(v: string): number | null {
  if (!v.trim()) return null;
  const n = parseFloat(v);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 100);
}

function parseIntStrict(v: string): number | null {
  if (!v.trim()) return null;
  const n = Number(v);
  return Number.isInteger(n) ? n : null;
}

interface CartLine {
  productId: string;
  name: string;
  unitPrice: number;
  qty: number;
}

type CheckoutTab = 'PAY' | 'SESSION';
type StockFormType = 'PURCHASE' | 'ADJUST' | 'WASTE';

const ORDER_STATUS_META: Record<OrderStatus, { label: string; tone: 'good' | 'info' | 'critical' }> = {
  PAID: { label: 'Paid', tone: 'good' },
  ON_SESSION: { label: 'On session', tone: 'info' },
  CANCELLED: { label: 'Cancelled', tone: 'critical' },
};

const PAY_METHODS: { value: PaymentMethod; label: string; icon: typeof Banknote }[] = [
  { value: 'CASH', label: 'Cash', icon: Banknote },
  { value: 'CARD', label: 'Card', icon: CreditCard },
  { value: 'MEMBER_BALANCE', label: 'Member', icon: Wallet },
];

const EMPTY_PRODUCT_FORM = {
  name: '',
  sku: '',
  category: '',
  purchasePrice: '',
  salePrice: '',
  stockQty: '',
  lowStockThreshold: '',
};

const EMPTY_STOCK_FORM = { type: 'PURCHASE' as StockFormType, qty: '', unitCost: '', note: '' };

function StockBadge({ product }: { product: ProductDTO }) {
  if (product.stockQty <= 0) return <Badge tone="critical">Out</Badge>;
  if (product.stockQty <= product.lowStockThreshold)
    return <Badge tone="critical">{product.stockQty} left</Badge>;
  return <Badge tone="neutral">{product.stockQty}</Badge>;
}

/* ---------- page ---------- */

export default function Pos() {
  const isAdmin = useAuth((s) => s.staff?.role === 'ADMIN');

  /* ---------- data ---------- */
  const [products, setProducts] = useState<ProductDTO[] | null>(null);
  const [productsLoading, setProductsLoading] = useState(true);
  const productsSeq = useRef(0);

  const [orders, setOrders] = useState<OrderDTO[] | null>(null);
  const [ordersLoading, setOrdersLoading] = useState(true);
  const ordersSeq = useRef(0);

  const [sessions, setSessions] = useState<ActiveSessionInfo[]>([]);
  const sessionsSeq = useRef(0);

  const [computers, setComputers] = useState<ComputerDTO[]>([]);

  /* ---------- cart / checkout ---------- */
  const [cart, setCart] = useState<CartLine[]>([]);
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);
  const [checkoutTab, setCheckoutTab] = useState<CheckoutTab>('PAY');
  const [payMethod, setPayMethod] = useState<PaymentMethod>('CASH');
  const [selectedSessionId, setSelectedSessionId] = useState('');

  /* ---------- member search (member-balance payments) ---------- */
  const [memberQuery, setMemberQuery] = useState('');
  const [memberResults, setMemberResults] = useState<MemberDTO[]>([]);
  const [memberSearching, setMemberSearching] = useState(false);
  const [selectedMember, setSelectedMember] = useState<MemberDTO | null>(null);
  const memberSeq = useRef(0);

  /* ---------- print job form ---------- */
  const [printPages, setPrintPages] = useState('');
  const [printAmount, setPrintAmount] = useState('');
  const [printMethod, setPrintMethod] = useState<'CASH' | 'CARD'>('CASH');
  const [printComputerId, setPrintComputerId] = useState('');
  const [printNote, setPrintNote] = useState('');

  /* ---------- admin product management ---------- */
  const [manageOpen, setManageOpen] = useState(false);
  const [productModal, setProductModal] = useState<
    { mode: 'create' } | { mode: 'edit'; product: ProductDTO } | null
  >(null);
  const [productForm, setProductForm] = useState(EMPTY_PRODUCT_FORM);
  const [stockTarget, setStockTarget] = useState<ProductDTO | null>(null);
  const [stockForm, setStockForm] = useState(EMPTY_STOCK_FORM);
  const [deactivateTarget, setDeactivateTarget] = useState<ProductDTO | null>(null);
  const [cancelTarget, setCancelTarget] = useState<OrderDTO | null>(null);

  const [busy, setBusy] = useState<string | null>(null);

  /* ---------- loaders ---------- */

  const loadProducts = useCallback(async (silent = false) => {
    const seq = ++productsSeq.current;
    if (!silent) setProductsLoading(true);
    try {
      const rows = await api.get<ProductDTO[]>('/products');
      if (productsSeq.current === seq) setProducts(rows);
    } catch (e) {
      if (productsSeq.current === seq) toast('error', 'Failed to load products', errMsg(e));
    } finally {
      if (productsSeq.current === seq && !silent) setProductsLoading(false);
    }
  }, []);

  const loadOrders = useCallback(async (silent = false) => {
    const seq = ++ordersSeq.current;
    if (!silent) setOrdersLoading(true);
    try {
      const res = await api.get<{ rows: OrderDTO[]; total: number }>('/orders?take=15');
      if (ordersSeq.current === seq) setOrders(res.rows);
    } catch (e) {
      if (ordersSeq.current === seq) toast('error', 'Failed to load orders', errMsg(e));
    } finally {
      if (ordersSeq.current === seq && !silent) setOrdersLoading(false);
    }
  }, []);

  const loadSessions = useCallback(async () => {
    const seq = ++sessionsSeq.current;
    try {
      const rows = await api.get<ActiveSessionInfo[]>('/sessions/active');
      if (sessionsSeq.current === seq) setSessions(rows);
    } catch (e) {
      if (sessionsSeq.current === seq) toast('error', 'Failed to load active sessions', errMsg(e));
    }
  }, []);

  const loadComputers = useCallback(async () => {
    try {
      const rows = await api.get<ComputerDTO[]>('/computers');
      setComputers(rows.filter((c) => c.active));
    } catch (e) {
      toast('error', 'Failed to load computers', errMsg(e));
    }
  }, []);

  useEffect(() => {
    void loadProducts();
    void loadOrders();
    void loadSessions();
    void loadComputers();
  }, [loadProducts, loadOrders, loadSessions, loadComputers]);

  useEffect(() => {
    const offStock = onSocket(EV_STOCK_LOW, () => void loadProducts(true));
    const offStarted = onSocket(EV_SESSION_STARTED, () => void loadSessions());
    const offEnded = onSocket(EV_SESSION_ENDED, () => void loadSessions());
    return () => {
      offStock();
      offStarted();
      offEnded();
    };
  }, [loadProducts, loadSessions]);

  /* ---------- derived ---------- */

  const activeProducts = useMemo(() => (products ?? []).filter((p) => p.active), [products]);

  const categories = useMemo(
    () => Array.from(new Set(activeProducts.map((p) => p.category))).sort((a, b) => a.localeCompare(b)),
    [activeProducts]
  );

  useEffect(() => {
    if (categoryFilter && !categories.includes(categoryFilter)) setCategoryFilter(null);
  }, [categories, categoryFilter]);

  const visibleGroups = useMemo(() => {
    const cats = categoryFilter ? [categoryFilter] : categories;
    return cats
      .map((c) => ({ category: c, items: activeProducts.filter((p) => p.category === c) }))
      .filter((g) => g.items.length > 0);
  }, [categoryFilter, categories, activeProducts]);

  const cartTotal = useMemo(() => cart.reduce((s, l) => s + l.qty * l.unitPrice, 0), [cart]);
  const cartCount = useMemo(() => cart.reduce((s, l) => s + l.qty, 0), [cart]);

  const stockFor = useCallback(
    (productId: string) => products?.find((p) => p.id === productId)?.stockQty ?? Infinity,
    [products]
  );

  const insufficientBalance =
    payMethod === 'MEMBER_BALANCE' && selectedMember !== null && selectedMember.balance < cartTotal;

  /* ---------- member search ---------- */

  const searchMembers = useCallback(async (q: string) => {
    const seq = ++memberSeq.current;
    setMemberSearching(true);
    try {
      const rows = await api.get<MemberDTO[]>(`/members?q=${encodeURIComponent(q)}`);
      if (memberSeq.current === seq) setMemberResults(rows.filter((m) => m.active).slice(0, 8));
    } catch (e) {
      if (memberSeq.current === seq) toast('error', 'Member search failed', errMsg(e));
    } finally {
      if (memberSeq.current === seq) setMemberSearching(false);
    }
  }, []);

  useEffect(() => {
    if (checkoutTab !== 'PAY' || payMethod !== 'MEMBER_BALANCE' || selectedMember) return;
    const q = memberQuery.trim();
    if (!q) {
      setMemberResults([]);
      return;
    }
    const t = window.setTimeout(() => void searchMembers(q), 300);
    return () => window.clearTimeout(t);
  }, [memberQuery, checkoutTab, payMethod, selectedMember, searchMembers]);

  /* ---------- cart ops ---------- */

  const addToCart = (p: ProductDTO) => {
    if (p.stockQty <= 0) return;
    setCart((prev) => {
      const line = prev.find((l) => l.productId === p.id);
      if (line) {
        if (line.qty >= p.stockQty) return prev;
        return prev.map((l) => (l.productId === p.id ? { ...l, qty: l.qty + 1 } : l));
      }
      return [...prev, { productId: p.id, name: p.name, unitPrice: p.salePrice, qty: 1 }];
    });
  };

  const changeQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev.map((l) => {
        if (l.productId !== productId) return l;
        const qty = Math.min(Math.max(1, l.qty + delta), stockFor(productId));
        return { ...l, qty };
      })
    );
  };

  const removeLine = (productId: string) =>
    setCart((prev) => prev.filter((l) => l.productId !== productId));

  /* ---------- checkout ---------- */

  const doCheckout = async () => {
    if (cart.length === 0) return;
    const items = cart.map((l) => ({ productId: l.productId, qty: l.qty }));
    setBusy('checkout');
    try {
      if (checkoutTab === 'PAY') {
        if (payMethod === 'MEMBER_BALANCE' && !selectedMember) {
          toast('error', 'Select a member to charge their balance');
          return;
        }
        const body: {
          items: { productId: string; qty: number }[];
          method: PaymentMethod;
          memberId?: string;
        } = { items, method: payMethod };
        if (payMethod === 'MEMBER_BALANCE' && selectedMember) body.memberId = selectedMember.id;
        const order = await api.post<OrderDTO>('/orders', body);
        toast(
          'success',
          'Order paid',
          `${fmtMoney(order.total)} · ${PAY_METHODS.find((m) => m.value === payMethod)?.label ?? payMethod}`
        );
      } else {
        if (!selectedSessionId) {
          toast('error', 'Select an active session');
          return;
        }
        const session = sessions.find((s) => s.id === selectedSessionId);
        const order = await api.post<OrderDTO>('/orders', {
          items,
          sessionId: selectedSessionId,
          onSession: true,
        });
        toast(
          'success',
          'Added to session',
          `${fmtMoney(order.total)} · ${session ? `${session.computerName} — ${session.memberName ?? 'Guest'}` : ''}`
        );
      }
      setCart([]);
      setSelectedMember(null);
      setMemberQuery('');
      await Promise.all([loadProducts(true), loadOrders(true)]);
    } catch (e) {
      toast('error', 'Checkout failed', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const checkoutBlocked =
    cart.length === 0 ||
    (checkoutTab === 'PAY' && payMethod === 'MEMBER_BALANCE' && (!selectedMember || insufficientBalance)) ||
    (checkoutTab === 'SESSION' && !selectedSessionId);

  /* ---------- print job ---------- */

  const doPrintJob = async () => {
    const pages = parseIntStrict(printPages);
    const amount = parseMajor(printAmount);
    if (pages === null || pages <= 0) {
      toast('error', 'Enter a valid page count');
      return;
    }
    if (amount === null || amount <= 0) {
      toast('error', 'Enter a valid amount');
      return;
    }
    setBusy('print');
    try {
      await api.post('/print-jobs', {
        pages,
        amount,
        method: printMethod,
        ...(printComputerId ? { computerId: printComputerId } : {}),
        ...(printNote.trim() ? { note: printNote.trim() } : {}),
      });
      toast('success', 'Print job logged', `${pages} page${pages === 1 ? '' : 's'} · ${fmtMoney(amount)}`);
      setPrintPages('');
      setPrintAmount('');
      setPrintNote('');
      setPrintComputerId('');
    } catch (e) {
      toast('error', 'Failed to log print job', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  /* ---------- orders ---------- */

  const doCancelOrder = async () => {
    if (!cancelTarget) return;
    setBusy('cancel-order');
    try {
      await api.post(`/orders/${cancelTarget.id}/cancel`);
      toast('success', 'Order cancelled', `#${cancelTarget.id.slice(0, 8)} · ${fmtMoney(cancelTarget.total)}`);
      setCancelTarget(null);
      await Promise.all([loadOrders(true), loadProducts(true)]);
    } catch (e) {
      toast('error', 'Failed to cancel order', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  /* ---------- admin: product management ---------- */

  const openCreateProduct = () => {
    setProductForm(EMPTY_PRODUCT_FORM);
    setProductModal({ mode: 'create' });
  };

  const openEditProduct = (p: ProductDTO) => {
    setProductForm({
      name: p.name,
      sku: p.sku ?? '',
      category: p.category,
      purchasePrice: (p.purchasePrice / 100).toFixed(2),
      salePrice: (p.salePrice / 100).toFixed(2),
      stockQty: String(p.stockQty),
      lowStockThreshold: String(p.lowStockThreshold),
    });
    setProductModal({ mode: 'edit', product: p });
  };

  const doSaveProduct = async () => {
    if (!productModal) return;
    const name = productForm.name.trim();
    const category = productForm.category.trim();
    const sku = productForm.sku.trim();
    const purchasePrice = parseMajor(productForm.purchasePrice);
    const salePrice = parseMajor(productForm.salePrice);
    const lowStockThreshold = parseIntStrict(productForm.lowStockThreshold);
    if (!name) return toast('error', 'Product name is required');
    if (!category) return toast('error', 'Category is required');
    if (purchasePrice === null || purchasePrice < 0) return toast('error', 'Enter a valid purchase price');
    if (salePrice === null || salePrice < 0) return toast('error', 'Enter a valid sale price');
    if (lowStockThreshold === null || lowStockThreshold < 0)
      return toast('error', 'Enter a valid low-stock threshold');

    setBusy('save-product');
    try {
      if (productModal.mode === 'create') {
        const stockQty = parseIntStrict(productForm.stockQty);
        if (stockQty === null || stockQty < 0) {
          toast('error', 'Enter a valid opening stock quantity');
          return;
        }
        await api.post('/products', {
          name,
          category,
          purchasePrice,
          salePrice,
          stockQty,
          lowStockThreshold,
          ...(sku ? { sku } : {}),
        });
        toast('success', 'Product created', name);
      } else {
        await api.patch(`/products/${productModal.product.id}`, {
          name,
          category,
          purchasePrice,
          salePrice,
          lowStockThreshold,
          sku: sku || null,
        });
        toast('success', 'Product updated', name);
      }
      setProductModal(null);
      await loadProducts(true);
    } catch (e) {
      toast('error', 'Failed to save product', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const doDeactivateProduct = async () => {
    if (!deactivateTarget) return;
    setBusy('deactivate');
    try {
      await api.patch(`/products/${deactivateTarget.id}`, { active: false });
      toast('success', 'Product deactivated', deactivateTarget.name);
      setDeactivateTarget(null);
      await loadProducts(true);
    } catch (e) {
      toast('error', 'Failed to deactivate product', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const doActivateProduct = async (p: ProductDTO) => {
    setBusy(`activate-${p.id}`);
    try {
      await api.patch(`/products/${p.id}`, { active: true });
      toast('success', 'Product activated', p.name);
      await loadProducts(true);
    } catch (e) {
      toast('error', 'Failed to activate product', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  const openStockModal = (p: ProductDTO) => {
    setStockForm(EMPTY_STOCK_FORM);
    setStockTarget(p);
  };

  const doStockMove = async () => {
    if (!stockTarget) return;
    const qty = parseIntStrict(stockForm.qty);
    if (qty === null || (stockForm.type === 'ADJUST' ? qty === 0 : qty <= 0)) {
      toast(
        'error',
        stockForm.type === 'ADJUST' ? 'Enter a non-zero signed quantity' : 'Enter a positive quantity'
      );
      return;
    }
    let unitCost: number | undefined;
    if (stockForm.type === 'PURCHASE' && stockForm.unitCost.trim()) {
      const parsed = parseMajor(stockForm.unitCost);
      if (parsed === null || parsed < 0) {
        toast('error', 'Enter a valid unit cost');
        return;
      }
      unitCost = parsed;
    }
    setBusy('stock');
    try {
      await api.post(`/products/${stockTarget.id}/stock`, {
        type: stockForm.type,
        qty,
        ...(unitCost !== undefined ? { unitCost } : {}),
        ...(stockForm.note.trim() ? { note: stockForm.note.trim() } : {}),
      });
      toast('success', 'Stock updated', `${stockTarget.name} · ${stockForm.type} ${qty > 0 ? '+' : ''}${qty}`);
      setStockTarget(null);
      await loadProducts(true);
    } catch (e) {
      toast('error', 'Stock movement failed', errMsg(e));
    } finally {
      setBusy(null);
    }
  };

  /* ---------- render ---------- */

  return (
    <>
      <PageHeader
        title="Point of Sale"
        sub="Snacks, drinks and print jobs — charge instantly or add to a running session"
        actions={
          isAdmin ? (
            <Button
              variant={manageOpen ? 'primary' : 'outline'}
              icon={Package}
              onClick={() => setManageOpen((o) => !o)}
            >
              Manage products
            </Button>
          ) : undefined
        }
      />

      <div className="grid items-start gap-6 lg:grid-cols-12">
        {/* ---------- LEFT: product grid ---------- */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, ease: 'easeOut' }}
          className="lg:col-span-7"
        >
          <Card>
            <CardHeader title="Products" sub="Tap a product to add it to the cart" />
            {productsLoading ? (
              <SkeletonRows rows={6} />
            ) : activeProducts.length === 0 ? (
              <EmptyState
                icon={Package}
                title="No products for sale"
                sub={
                  isAdmin
                    ? 'Create products in the management section to start selling.'
                    : 'Ask an admin to add products to the catalogue.'
                }
              />
            ) : (
              <div className="p-4 pt-1">
                {/* category chips */}
                <div className="mb-4 flex flex-wrap gap-1.5">
                  {[null, ...categories].map((c) => (
                    <button
                      key={c ?? '__all'}
                      onClick={() => setCategoryFilter(c)}
                      className={cn(
                        'rounded-full border px-3 py-1 text-xs font-medium transition-colors',
                        categoryFilter === c
                          ? 'border-accent/40 bg-accent/15 text-accent'
                          : 'border-line text-muted hover:border-accent/30 hover:text-ink'
                      )}
                    >
                      {c ?? 'All'}
                    </button>
                  ))}
                </div>

                <div key={categoryFilter ?? '__all'} className="space-y-5">
                  {visibleGroups.map((group) => (
                    <div key={group.category}>
                      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
                        {group.category}
                      </p>
                      <div className="grid grid-cols-2 gap-2.5 xl:grid-cols-3">
                        {group.items.map((p, i) => (
                          <motion.button
                            key={p.id}
                            initial={{ opacity: 0, y: 6 }}
                            animate={{ opacity: 1, y: 0 }}
                            transition={{ duration: 0.2, delay: i * 0.03, ease: 'easeOut' }}
                            disabled={p.stockQty <= 0}
                            onClick={() => addToCart(p)}
                            className={cn(
                              'flex flex-col items-start gap-1.5 rounded-2xl border border-line bg-card-2/60 p-3 text-left transition-all',
                              p.stockQty <= 0
                                ? 'opacity-40'
                                : 'hover:border-accent/40 hover:shadow-glow active:scale-[0.98]'
                            )}
                          >
                            <div className="flex w-full items-start justify-between gap-2">
                              <span className="min-w-0 truncate text-sm font-medium text-ink">{p.name}</span>
                              <StockBadge product={p} />
                            </div>
                            <span className="text-sm font-semibold tabular-nums text-accent">
                              {fmtMoney(p.salePrice)}
                            </span>
                          </motion.button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </Card>
        </motion.div>

        {/* ---------- RIGHT: cart + print job ---------- */}
        <motion.div
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.25, delay: 0.05, ease: 'easeOut' }}
          className="space-y-6 lg:col-span-5"
        >
          <Card glow>
            <CardHeader
              title="Cart"
              sub={cartCount === 0 ? 'Empty' : `${cartCount} item${cartCount === 1 ? '' : 's'}`}
              action={
                cart.length > 0 ? (
                  <Button size="sm" variant="ghost" icon={Trash2} onClick={() => setCart([])}>
                    Clear
                  </Button>
                ) : undefined
              }
            />
            {cart.length === 0 ? (
              <EmptyState icon={ShoppingCart} title="Cart is empty" sub="Add products from the grid to get started." />
            ) : (
              <div className="space-y-4 p-4 pt-1">
                <div className="space-y-1.5">
                  <AnimatePresence initial={false}>
                    {cart.map((l) => (
                      <motion.div
                        key={l.productId}
                        layout
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0, transition: { duration: 0.18 } }}
                        exit={{ opacity: 0, x: -12, transition: { duration: 0.12 } }}
                        className="flex items-center gap-2.5 rounded-xl border border-line/60 bg-card-2/50 px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-ink">{l.name}</p>
                          <p className="text-[11px] tabular-nums text-muted">{fmtMoney(l.unitPrice)} each</p>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            title="Decrease"
                            onClick={() => changeQty(l.productId, -1)}
                            disabled={l.qty <= 1}
                            className="rounded-lg border border-line p-1 text-ink-2 transition-colors hover:border-accent/40 hover:text-ink disabled:pointer-events-none disabled:opacity-40"
                          >
                            <Minus size={12} />
                          </button>
                          <span className="w-7 text-center text-sm font-semibold tabular-nums text-ink">
                            {l.qty}
                          </span>
                          <button
                            title="Increase"
                            onClick={() => changeQty(l.productId, 1)}
                            disabled={l.qty >= stockFor(l.productId)}
                            className="rounded-lg border border-line p-1 text-ink-2 transition-colors hover:border-accent/40 hover:text-ink disabled:pointer-events-none disabled:opacity-40"
                          >
                            <Plus size={12} />
                          </button>
                        </div>
                        <span className="w-20 text-right text-sm font-semibold tabular-nums text-ink">
                          {fmtMoney(l.qty * l.unitPrice)}
                        </span>
                        <button
                          title="Remove"
                          onClick={() => removeLine(l.productId)}
                          className="rounded-lg p-1 text-muted transition-colors hover:bg-critical/15 hover:text-[#ff8f8f]"
                        >
                          <Trash2 size={13} />
                        </button>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>

                <div className="flex items-center justify-between border-t border-line pt-3">
                  <span className="text-xs font-medium uppercase tracking-wider text-muted">Total</span>
                  <span className="text-xl font-bold tabular-nums text-ink">{fmtMoney(cartTotal)}</span>
                </div>

                {/* checkout target */}
                <div className="grid grid-cols-2 gap-1 rounded-xl border border-line bg-card-2 p-1">
                  {(
                    [
                      { value: 'PAY', label: 'Pay now' },
                      { value: 'SESSION', label: 'Add to session' },
                    ] as { value: CheckoutTab; label: string }[]
                  ).map((t) => (
                    <button
                      key={t.value}
                      onClick={() => setCheckoutTab(t.value)}
                      className={cn(
                        'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors',
                        checkoutTab === t.value ? 'bg-accent/15 text-accent' : 'text-muted hover:text-ink'
                      )}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>

                {checkoutTab === 'PAY' ? (
                  <div className="space-y-3">
                    <div className="grid grid-cols-3 gap-1.5">
                      {PAY_METHODS.map((m) => (
                        <button
                          key={m.value}
                          onClick={() => setPayMethod(m.value)}
                          className={cn(
                            'flex items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-medium transition-colors',
                            payMethod === m.value
                              ? 'border-accent/40 bg-accent/15 text-accent'
                              : 'border-line text-muted hover:border-accent/30 hover:text-ink'
                          )}
                        >
                          <m.icon size={13} />
                          {m.label}
                        </button>
                      ))}
                    </div>

                    {payMethod === 'MEMBER_BALANCE' &&
                      (selectedMember ? (
                        <div
                          className={cn(
                            'flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5',
                            insufficientBalance ? 'border-critical/40 bg-critical/10' : 'border-line bg-card-2/50'
                          )}
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium text-ink">
                              {selectedMember.fullName}{' '}
                              <span className="font-mono text-xs text-accent">{selectedMember.code}</span>
                            </p>
                            <p
                              className={cn(
                                'text-xs tabular-nums',
                                insufficientBalance ? 'text-[#ff8f8f]' : 'text-muted'
                              )}
                            >
                              Balance {fmtMoney(selectedMember.balance)}
                              {insufficientBalance && ' — insufficient for this order'}
                            </p>
                          </div>
                          <button
                            title="Clear member"
                            onClick={() => {
                              setSelectedMember(null);
                              setMemberQuery('');
                            }}
                            className="rounded-lg p-1 text-muted transition-colors hover:bg-card-2 hover:text-ink"
                          >
                            <X size={14} />
                          </button>
                        </div>
                      ) : (
                        <div className="space-y-1.5">
                          <div className="relative">
                            <Search
                              size={14}
                              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted"
                            />
                            <Input
                              className="pl-8"
                              placeholder="Search member by code, name or phone…"
                              value={memberQuery}
                              onChange={(e) => setMemberQuery(e.target.value)}
                            />
                            {memberSearching && (
                              <Spinner className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2" />
                            )}
                          </div>
                          <AnimatePresence initial={false}>
                            {memberResults.map((m, i) => (
                              <motion.button
                                key={m.id}
                                initial={{ opacity: 0, y: 4 }}
                                animate={{ opacity: 1, y: 0, transition: { duration: 0.15, delay: i * 0.03 } }}
                                exit={{ opacity: 0, transition: { duration: 0.1 } }}
                                onClick={() => setSelectedMember(m)}
                                className="flex w-full items-center justify-between gap-2 rounded-xl border border-line/60 bg-card-2/50 px-3 py-2 text-left transition-colors hover:border-accent/40"
                              >
                                <span className="min-w-0 truncate text-sm text-ink">
                                  {m.fullName} <span className="font-mono text-xs text-accent">{m.code}</span>
                                </span>
                                <span className="text-xs font-semibold tabular-nums text-[#4ade80]">
                                  {fmtMoney(m.balance)}
                                </span>
                              </motion.button>
                            ))}
                          </AnimatePresence>
                          {memberQuery.trim() && !memberSearching && memberResults.length === 0 && (
                            <p className="px-1 text-xs text-muted">No matching active members.</p>
                          )}
                        </div>
                      ))}
                  </div>
                ) : (
                  <div>
                    {sessions.length === 0 ? (
                      <p className="rounded-xl border border-line bg-card-2/50 px-3 py-2.5 text-xs text-muted">
                        No active sessions right now.
                      </p>
                    ) : (
                      <Field label="Active session">
                        <Select
                          value={selectedSessionId}
                          onChange={(e) => setSelectedSessionId(e.target.value)}
                        >
                          <option value="">Select a session…</option>
                          {sessions.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.computerName} — {s.memberName ?? 'Guest'}
                            </option>
                          ))}
                        </Select>
                      </Field>
                    )}
                  </div>
                )}

                <Button
                  className="w-full"
                  icon={ShoppingCart}
                  loading={busy === 'checkout'}
                  disabled={checkoutBlocked}
                  onClick={() => void doCheckout()}
                >
                  {checkoutTab === 'PAY' ? `Charge ${fmtMoney(cartTotal)}` : `Add ${fmtMoney(cartTotal)} to session`}
                </Button>
              </div>
            )}
          </Card>

          {/* print job */}
          <Card>
            <CardHeader title="Log print job" sub="Record printing charges" />
            <div className="space-y-3 p-4 pt-1">
              <div className="grid grid-cols-2 gap-3">
                <Field label="Pages">
                  <Input
                    type="number"
                    min={1}
                    step={1}
                    placeholder="10"
                    value={printPages}
                    onChange={(e) => setPrintPages(e.target.value)}
                  />
                </Field>
                <Field label="Amount">
                  <Input
                    type="number"
                    min={0.01}
                    step={0.01}
                    placeholder="50.00"
                    value={printAmount}
                    onChange={(e) => setPrintAmount(e.target.value)}
                  />
                </Field>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Method">
                  <Select
                    value={printMethod}
                    onChange={(e) => setPrintMethod(e.target.value as 'CASH' | 'CARD')}
                  >
                    <option value="CASH">Cash</option>
                    <option value="CARD">Card</option>
                  </Select>
                </Field>
                <Field label="Computer (optional)">
                  <Select value={printComputerId} onChange={(e) => setPrintComputerId(e.target.value)}>
                    <option value="">—</option>
                    {computers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              <Field label="Note (optional)">
                <Input
                  placeholder="e.g. colour A4"
                  value={printNote}
                  onChange={(e) => setPrintNote(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && void doPrintJob()}
                />
              </Field>
              <Button
                className="w-full"
                variant="outline"
                icon={Printer}
                loading={busy === 'print'}
                onClick={() => void doPrintJob()}
              >
                Log print job
              </Button>
            </div>
          </Card>
        </motion.div>
      </div>

      {/* ---------- BOTTOM: recent orders ---------- */}
      <motion.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.25, delay: 0.1, ease: 'easeOut' }}
        className="mt-6"
      >
        <Card>
          <CardHeader title="Recent orders" sub="Latest 15 counter and session orders" />
          {ordersLoading ? (
            <SkeletonRows rows={5} />
          ) : !orders || orders.length === 0 ? (
            <EmptyState
              icon={ReceiptText}
              title="No orders yet"
              sub="Completed orders will show up here as soon as you sell something."
            />
          ) : (
            <div className="p-4 pt-1">
              <Table>
                <thead>
                  <tr>
                    <Th>Order</Th>
                    <Th>Items</Th>
                    <Th>Total</Th>
                    <Th>Status</Th>
                    <Th>Time</Th>
                    {isAdmin && <Th className="text-right">Actions</Th>}
                  </tr>
                </thead>
                <tbody>
                  <AnimatePresence initial={false}>
                    {orders.map((o, i) => (
                      <motion.tr
                        key={o.id}
                        initial={{ opacity: 0, y: 4 }}
                        animate={{ opacity: 1, y: 0, transition: { duration: 0.2, delay: i * 0.03 } }}
                        exit={{ opacity: 0, transition: { duration: 0.12 } }}
                      >
                        <Td className="font-mono text-xs text-accent">#{o.id.slice(0, 8)}</Td>
                        <Td className="max-w-[360px]">
                          <span className="block truncate">
                            {o.items.map((it) => `${it.qty}× ${it.productName}`).join(', ')}
                          </span>
                        </Td>
                        <Td className="font-semibold tabular-nums text-ink">{fmtMoney(o.total)}</Td>
                        <Td>
                          <Badge tone={ORDER_STATUS_META[o.status].tone}>
                            {ORDER_STATUS_META[o.status].label}
                          </Badge>
                        </Td>
                        <Td className="tabular-nums">{fmtTime(o.createdAt)}</Td>
                        {isAdmin && (
                          <Td className="text-right">
                            {o.status !== 'CANCELLED' && (
                              <Button
                                size="sm"
                                variant="ghost"
                                icon={Ban}
                                className="text-[#ff8f8f]"
                                onClick={() => setCancelTarget(o)}
                              >
                                Cancel
                              </Button>
                            )}
                          </Td>
                        )}
                      </motion.tr>
                    ))}
                  </AnimatePresence>
                </tbody>
              </Table>
            </div>
          )}
        </Card>
      </motion.div>

      {/* ---------- ADMIN: product management ---------- */}
      {isAdmin && (
        <AnimatePresence initial={false}>
          {manageOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.25, ease: 'easeOut' }}
              className="mt-6 overflow-hidden"
            >
              <Card>
                <CardHeader
                  title="Product management"
                  sub="Catalogue, pricing and stock movements"
                  action={
                    <Button size="sm" icon={PackagePlus} onClick={openCreateProduct}>
                      New product
                    </Button>
                  }
                />
                {productsLoading ? (
                  <SkeletonRows rows={5} />
                ) : !products || products.length === 0 ? (
                  <EmptyState
                    icon={Package}
                    title="No products yet"
                    sub="Create the first product to start selling at the counter."
                    action={
                      <Button size="sm" icon={PackagePlus} onClick={openCreateProduct}>
                        New product
                      </Button>
                    }
                  />
                ) : (
                  <div className="p-4 pt-1">
                    <Table>
                      <thead>
                        <tr>
                          <Th>Name</Th>
                          <Th>SKU</Th>
                          <Th>Category</Th>
                          <Th>Purchase</Th>
                          <Th>Sale</Th>
                          <Th>Stock</Th>
                          <Th>Status</Th>
                          <Th className="text-right">Actions</Th>
                        </tr>
                      </thead>
                      <tbody>
                        <AnimatePresence initial={false}>
                          {products.map((p, i) => (
                            <motion.tr
                              key={p.id}
                              initial={{ opacity: 0, y: 4 }}
                              animate={{ opacity: 1, y: 0, transition: { duration: 0.2, delay: i * 0.03 } }}
                              exit={{ opacity: 0, transition: { duration: 0.12 } }}
                              className={cn(!p.active && 'opacity-60')}
                            >
                              <Td className="font-medium text-ink">{p.name}</Td>
                              <Td className="font-mono text-xs">
                                {p.sku ?? <span className="text-muted">—</span>}
                              </Td>
                              <Td>{p.category}</Td>
                              <Td className="tabular-nums">{fmtMoney(p.purchasePrice)}</Td>
                              <Td className="tabular-nums">{fmtMoney(p.salePrice)}</Td>
                              <Td>
                                <span className="inline-flex items-center gap-1.5">
                                  <StockBadge product={p} />
                                  <span className="text-[11px] text-muted">min {p.lowStockThreshold}</span>
                                </span>
                              </Td>
                              <Td>
                                <Badge tone={p.active ? 'good' : 'neutral'}>
                                  {p.active ? 'Active' : 'Inactive'}
                                </Badge>
                              </Td>
                              <Td className="text-right">
                                <div className="flex justify-end gap-1">
                                  <Button size="sm" variant="ghost" icon={Boxes} onClick={() => openStockModal(p)}>
                                    Stock
                                  </Button>
                                  <Button size="sm" variant="ghost" icon={Pencil} onClick={() => openEditProduct(p)}>
                                    Edit
                                  </Button>
                                  {p.active ? (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      icon={Ban}
                                      className="text-[#ff8f8f]"
                                      onClick={() => setDeactivateTarget(p)}
                                    >
                                      Deactivate
                                    </Button>
                                  ) : (
                                    <Button
                                      size="sm"
                                      variant="ghost"
                                      icon={CheckCircle2}
                                      loading={busy === `activate-${p.id}`}
                                      onClick={() => void doActivateProduct(p)}
                                    >
                                      Activate
                                    </Button>
                                  )}
                                </div>
                              </Td>
                            </motion.tr>
                          ))}
                        </AnimatePresence>
                      </tbody>
                    </Table>
                  </div>
                )}
              </Card>
            </motion.div>
          )}
        </AnimatePresence>
      )}

      {/* ---------- product create / edit modal ---------- */}
      <Modal
        open={productModal !== null}
        onClose={() => setProductModal(null)}
        title={
          productModal?.mode === 'edit' ? `Edit — ${productModal.product.name}` : 'New product'
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setProductModal(null)}>
              Cancel
            </Button>
            <Button
              icon={productModal?.mode === 'edit' ? Pencil : PackagePlus}
              loading={busy === 'save-product'}
              onClick={() => void doSaveProduct()}
            >
              {productModal?.mode === 'edit' ? 'Save changes' : 'Create product'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="Name *">
            <Input
              autoFocus
              value={productForm.name}
              onChange={(e) => setProductForm((f) => ({ ...f, name: e.target.value }))}
            />
          </Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="SKU">
              <Input
                placeholder="optional"
                value={productForm.sku}
                onChange={(e) => setProductForm((f) => ({ ...f, sku: e.target.value }))}
              />
            </Field>
            <Field label="Category *">
              <Input
                placeholder="e.g. Drinks"
                value={productForm.category}
                onChange={(e) => setProductForm((f) => ({ ...f, category: e.target.value }))}
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Purchase price *">
              <Input
                type="number"
                min={0}
                step={0.01}
                placeholder="40.00"
                value={productForm.purchasePrice}
                onChange={(e) => setProductForm((f) => ({ ...f, purchasePrice: e.target.value }))}
              />
            </Field>
            <Field label="Sale price *">
              <Input
                type="number"
                min={0}
                step={0.01}
                placeholder="60.00"
                value={productForm.salePrice}
                onChange={(e) => setProductForm((f) => ({ ...f, salePrice: e.target.value }))}
              />
            </Field>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {productModal?.mode === 'create' && (
              <Field label="Opening stock *">
                <Input
                  type="number"
                  min={0}
                  step={1}
                  placeholder="0"
                  value={productForm.stockQty}
                  onChange={(e) => setProductForm((f) => ({ ...f, stockQty: e.target.value }))}
                />
              </Field>
            )}
            <Field label="Low-stock threshold *">
              <Input
                type="number"
                min={0}
                step={1}
                placeholder="5"
                value={productForm.lowStockThreshold}
                onChange={(e) => setProductForm((f) => ({ ...f, lowStockThreshold: e.target.value }))}
              />
            </Field>
          </div>
          {productModal?.mode === 'edit' && (
            <p className="text-xs text-muted">
              Stock on hand ({productModal.product.stockQty}) is changed via stock movements, not here.
            </p>
          )}
        </div>
      </Modal>

      {/* ---------- stock movement modal ---------- */}
      <Modal
        open={stockTarget !== null}
        onClose={() => setStockTarget(null)}
        title={stockTarget ? `Stock movement — ${stockTarget.name}` : 'Stock movement'}
        footer={
          <>
            <Button variant="ghost" onClick={() => setStockTarget(null)}>
              Cancel
            </Button>
            <Button icon={Boxes} loading={busy === 'stock'} onClick={() => void doStockMove()}>
              Apply movement
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {stockTarget && (
            <p className="text-xs text-muted">
              Current stock: <span className="font-semibold text-ink">{stockTarget.stockQty}</span> · low-stock
              threshold {stockTarget.lowStockThreshold}
            </p>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Field label="Type">
              <Select
                value={stockForm.type}
                onChange={(e) => setStockForm((f) => ({ ...f, type: e.target.value as StockFormType }))}
              >
                <option value="PURCHASE">Purchase</option>
                <option value="ADJUST">Adjust</option>
                <option value="WASTE">Waste</option>
              </Select>
            </Field>
            <Field label={stockForm.type === 'ADJUST' ? 'Quantity (+/-)' : 'Quantity'}>
              <Input
                type="number"
                step={1}
                placeholder={stockForm.type === 'ADJUST' ? '-2' : '10'}
                value={stockForm.qty}
                onChange={(e) => setStockForm((f) => ({ ...f, qty: e.target.value }))}
                autoFocus
              />
            </Field>
          </div>
          {stockForm.type === 'PURCHASE' && (
            <Field label="Unit cost (optional)">
              <Input
                type="number"
                min={0}
                step={0.01}
                placeholder="40.00"
                value={stockForm.unitCost}
                onChange={(e) => setStockForm((f) => ({ ...f, unitCost: e.target.value }))}
              />
            </Field>
          )}
          <Field label="Note (optional)">
            <Input
              placeholder="Reason / supplier"
              value={stockForm.note}
              onChange={(e) => setStockForm((f) => ({ ...f, note: e.target.value }))}
              onKeyDown={(e) => e.key === 'Enter' && void doStockMove()}
            />
          </Field>
        </div>
      </Modal>

      {/* ---------- deactivate product confirm ---------- */}
      <Modal
        open={deactivateTarget !== null}
        onClose={() => setDeactivateTarget(null)}
        title="Deactivate product"
        footer={
          <>
            <Button variant="ghost" onClick={() => setDeactivateTarget(null)}>
              Keep it
            </Button>
            <Button
              variant="danger"
              icon={Ban}
              loading={busy === 'deactivate'}
              onClick={() => void doDeactivateProduct()}
            >
              Deactivate
            </Button>
          </>
        }
      >
        <p className="text-sm text-ink-2">
          Remove <span className="font-semibold text-ink">{deactivateTarget?.name}</span> from the sales grid?
          Its history is kept and it can be reactivated at any time.
        </p>
      </Modal>

      {/* ---------- cancel order confirm ---------- */}
      <Modal
        open={cancelTarget !== null}
        onClose={() => setCancelTarget(null)}
        title="Cancel order"
        footer={
          <>
            <Button variant="ghost" onClick={() => setCancelTarget(null)}>
              Keep order
            </Button>
            <Button
              variant="danger"
              icon={Ban}
              loading={busy === 'cancel-order'}
              onClick={() => void doCancelOrder()}
            >
              Cancel order
            </Button>
          </>
        }
      >
        {cancelTarget && (
          <div className="space-y-2">
            <p className="text-sm text-ink-2">
              Cancel order <span className="font-mono text-accent">#{cancelTarget.id.slice(0, 8)}</span> for{' '}
              <span className="font-semibold text-ink">{fmtMoney(cancelTarget.total)}</span>? Stock will be
              returned to the shelf.
            </p>
            <p className="text-xs text-muted">
              {cancelTarget.items.map((it) => `${it.qty}× ${it.productName}`).join(', ')}
            </p>
          </div>
        )}
      </Modal>
    </>
  );
}
