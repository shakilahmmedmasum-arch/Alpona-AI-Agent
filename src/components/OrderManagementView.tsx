import { useEffect, useState, type FormEvent } from 'react';
import { Plus, Search, Eye, X, History, Pencil, Trash2, AlertTriangle } from 'lucide-react';
import type { Order, OrderStatus, Product } from '../../shared/types';
import { apiFetch, formatBDT } from '../lib/api';
import {
  formatDateTimeLocale,
  getOrderStatusLabel,
  getPlatformLabel,
  useI18n,
} from '../lib/i18n';
import { syncWorkspaceSnapshotFromServer } from '../lib/localBackup';

const STATUS_LIST: OrderStatus[] = [
  'New',
  'Pending Confirmation',
  'Confirmed',
  'Processing',
  'Shipped',
  'Delivered',
  'Cancelled',
];

export function OrderManagementView() {
  const { lang, t } = useI18n();
  const [orders, setOrders] = useState<Order[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'ALL' | OrderStatus>('ALL');
  const [search, setSearch] = useState('');
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [statusNote, setStatusNote] = useState('');
  const [updatingStatus, setUpdatingStatus] = useState(false);

  const [createOpen, setCreateOpen] = useState(false);
  const [manualForm, setManualForm] = useState({
    customerName: '',
    customerPhone: '',
    customerAddress: '',
    deliveryZone: 'outside_dhaka' as 'dhaka' | 'outside_dhaka',
    productId: '',
    quantity: 6,
  });

  const [editingOrder, setEditingOrder] = useState<Order | null>(null);
  const [editForm, setEditForm] = useState({
    customerName: '',
    customerPhone: '',
    customerAddress: '',
    deliveryZone: 'outside_dhaka' as 'dhaka' | 'outside_dhaka',
    deliveryCharge: 0,
    status: 'Confirmed' as OrderStatus,
    productId: '',
    quantity: 1,
    unitPrice: 0,
    designsText: '',
    note: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);

  const [deleteTarget, setDeleteTarget] = useState<Order | null>(null);
  const [deletingOrder, setDeletingOrder] = useState(false);

  const [error, setError] = useState('');

  async function loadOrders() {
    setLoading(true);
    try {
      const [ordRes, prodRes] = await Promise.all([
        apiFetch<{ orders: Order[] }>('/api/orders'),
        apiFetch<{ products: Product[] }>('/api/products'),
      ]);
      setOrders(ordRes.orders);
      setProducts(prodRes.products);
      if (prodRes.products[0] && !manualForm.productId) {
        setManualForm((prev) => ({
          ...prev,
          productId: prodRes.products[0].id,
          quantity: prodRes.products[0].minOrderQty,
        }));
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('অর্ডার তালিকা লোড করা যায়নি।', 'Failed to load orders.')
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadOrders();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleStatusUpdate(orderId: string, newStatus: OrderStatus) {
    setUpdatingStatus(true);
    setError('');
    try {
      const res = await apiFetch<{ order: Order }>(`/api/orders/${orderId}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: newStatus, note: statusNote }),
      });
      setOrders((prev) => prev.map((o) => (o.id === orderId ? res.order : o)));
      setSelectedOrder(res.order);
      setStatusNote('');
      syncWorkspaceSnapshotFromServer();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('স্ট্যাটাস আপডেট করা যায়নি।', 'Failed to update status.')
      );
    } finally {
      setUpdatingStatus(false);
    }
  }

  async function handleCreateManualOrder(e: FormEvent) {
    e.preventDefault();
    setError('');
    try {
      const res = await apiFetch<{ order: Order }>('/api/orders', {
        method: 'POST',
        body: JSON.stringify(manualForm),
      });
      setOrders((prev) => [res.order, ...prev]);
      setCreateOpen(false);
      syncWorkspaceSnapshotFromServer();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('অর্ডার তৈরি করা যায়নি।', 'Failed to create order.')
      );
    }
  }

  function openEditModal(ord: Order) {
    const firstItem = ord.items[0];
    setError('');
    setEditingOrder(ord);
    setEditForm({
      customerName: ord.customerName,
      customerPhone: ord.customerPhone,
      customerAddress: ord.customerAddress,
      deliveryZone: ord.deliveryZone,
      deliveryCharge: ord.deliveryCharge,
      status: ord.status,
      productId: firstItem?.productId || products[0]?.id || '',
      quantity: firstItem?.quantity || ord.totalQuantity || 1,
      unitPrice: firstItem?.unitPrice || 0,
      designsText: (firstItem?.selectedDesignLabels || []).join(', '),
      note: '',
    });
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingOrder) return;
    setSavingEdit(true);
    setError('');
    try {
      const designLabels = editForm.designsText
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);

      const firstItem = editingOrder.items[0];
      const remainingItems = editingOrder.items.slice(1).map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        selectedDesignLabels: item.selectedDesignLabels,
        selectedDesignIds: item.selectedDesignIds,
      }));

      const updatedItems = [
        {
          productId: editForm.productId,
          quantity: Math.max(1, Number(editForm.quantity) || 1),
          unitPrice: Math.max(0, Number(editForm.unitPrice) || 0),
          selectedDesignLabels: designLabels,
          selectedDesignIds:
            firstItem && firstItem.productId === editForm.productId
              ? firstItem.selectedDesignIds
              : [],
        },
        ...remainingItems,
      ];

      const res = await apiFetch<{ order: Order }>(`/api/orders/${editingOrder.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          customerName: editForm.customerName,
          customerPhone: editForm.customerPhone,
          customerAddress: editForm.customerAddress,
          deliveryZone: editForm.deliveryZone,
          deliveryCharge: Math.max(0, Number(editForm.deliveryCharge) || 0),
          status: editForm.status,
          note: editForm.note,
          items: updatedItems,
        }),
      });

      setOrders((prev) => prev.map((o) => (o.id === editingOrder.id ? res.order : o)));
      if (selectedOrder?.id === editingOrder.id) {
        setSelectedOrder(res.order);
      }
      setEditingOrder(null);
      await loadOrders();
      syncWorkspaceSnapshotFromServer();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('অর্ডার আপডেট করা যায়নি।', 'Failed to update order.')
      );
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleConfirmDelete() {
    if (!deleteTarget) return;
    setDeletingOrder(true);
    setError('');
    try {
      await apiFetch<{ ok: boolean }>(`/api/orders/${deleteTarget.id}`, {
        method: 'DELETE',
      });
      setOrders((prev) => prev.filter((o) => o.id !== deleteTarget.id));
      if (selectedOrder?.id === deleteTarget.id) {
        setSelectedOrder(null);
      }
      setDeleteTarget(null);
      await loadOrders();
      syncWorkspaceSnapshotFromServer();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('অর্ডার মুছে ফেলা যায়নি।', 'Failed to delete order.')
      );
    } finally {
      setDeletingOrder(false);
    }
  }

  const filteredOrders = orders.filter((o) => {
    if (statusFilter !== 'ALL' && o.status !== statusFilter) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      o.orderNumber.toLowerCase().includes(q) ||
      o.customerName.toLowerCase().includes(q) ||
      o.customerPhone.toLowerCase().includes(q) ||
      o.items.some((i) => i.productName.toLowerCase().includes(q))
    );
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight">
            {t('অর্ডার ম্যানেজমেন্ট', 'Order Management')}
          </h2>
          <p className="text-sm text-emerald-200/70 mt-0.5">
            {t(
              'এআই এবং ম্যানুয়াল পাইকারি অর্ডার ট্র্যাকিং, ডেলিভারি চার্জ ও অডিট লগ',
              'AI and manual wholesale order tracking, delivery charges, and audit logs'
            )}
          </p>
        </div>
        <button
          onClick={() => setCreateOpen(true)}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03120c] font-semibold text-sm cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>{t('নতুন অর্ডার লিখুন', 'Create Order')}</span>
        </button>
      </div>

      {/* Filters */}
      <div className="glass-panel rounded-2xl p-4 space-y-3">
        <div className="relative max-w-md">
          <Search className="w-4 h-4 text-emerald-400/70 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t(
              'অর্ডার আইডি, ক্রেতার নাম, ফোন বা পণ্য খুঁজুন...',
              'Search order ID, buyer name, phone, or product...'
            )}
            className="w-full glass-input rounded-xl pl-10 pr-4 py-2 text-sm"
          />
        </div>

        <div className="flex flex-wrap gap-1.5">
          <button
            onClick={() => setStatusFilter('ALL')}
            className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
              statusFilter === 'ALL'
                ? 'bg-emerald-500 text-[#03120c]'
                : 'glass-surface text-emerald-200/80 hover:text-white'
            }`}
          >
            {t('সব', 'All')} ({orders.length})
          </button>
          {STATUS_LIST.map((st) => {
            const count = orders.filter((o) => o.status === st).length;
            return (
              <button
                key={st}
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                  statusFilter === st
                    ? 'bg-emerald-500 text-[#03120c]'
                    : 'glass-surface text-emerald-200/80 hover:text-white'
                }`}
              >
                {getOrderStatusLabel(st, lang)} ({count})
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {/* Orders Table */}
      <div className="glass-panel rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-8 text-center text-sm text-emerald-200/70">
            {t('লোড হচ্ছে...', 'Loading...')}
          </div>
        ) : filteredOrders.length === 0 ? (
          <div className="p-12 text-center text-sm text-emerald-200/65">
            {t('কোনো অর্ডার পাওয়া যায়নি।', 'No orders found.')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-emerald-400/15 text-xs text-emerald-300/75 bg-[#04120d]/50">
                  <th className="py-3.5 px-4 font-medium">{t('অর্ডার আইডি', 'Order ID')}</th>
                  <th className="py-3.5 px-4 font-medium">
                    {t('ক্রেতা ও ফোন', 'Customer & Phone')}
                  </th>
                  <th className="py-3.5 px-4 font-medium">
                    {t('পণ্য ও ডিজাইন', 'Product & Designs')}
                  </th>
                  <th className="py-3.5 px-4 font-medium text-right">
                    {t('পরিমাণ', 'Quantity')}
                  </th>
                  <th className="py-3.5 px-4 font-medium text-right">
                    {t('মোট বিল', 'Total Bill')}
                  </th>
                  <th className="py-3.5 px-4 font-medium">{t('প্ল্যাটফর্ম', 'Platform')}</th>
                  <th className="py-3.5 px-4 font-medium">{t('অবস্থা', 'Status')}</th>
                  <th className="py-3.5 px-4 font-medium text-right">
                    {t('অ্যাকশন', 'Actions')}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-emerald-400/10 text-sm">
                {filteredOrders.map((ord) => (
                  <tr key={ord.id} className="hover:bg-emerald-400/5 transition-colors">
                    <td className="py-3.5 px-4 font-mono-num text-xs text-emerald-200 whitespace-nowrap">
                      <div>{ord.orderNumber}</div>
                      <div className="text-[11px] text-emerald-300/60 mt-0.5">
                        {formatDateTimeLocale(ord.createdAt, lang)}
                      </div>
                    </td>
                    <td className="py-3.5 px-4">
                      <div className="font-medium text-white">{ord.customerName}</div>
                      <div className="text-xs font-mono-num text-emerald-300/70">
                        {ord.customerPhone}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 max-w-[250px]">
                      {ord.items.map((item, idx) => (
                        <div key={idx} className="text-xs">
                          <div className="text-emerald-50 font-medium truncate">
                            {item.productName}
                          </div>
                          <div className="text-emerald-300/65 truncate">
                            {t('ডিজাইন', 'Designs')}:{' '}
                            {item.selectedDesignLabels.join(', ') || t('স্ট্যান্ডার্ড', 'Standard')}
                          </div>
                        </div>
                      ))}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num text-emerald-100 whitespace-nowrap">
                      {ord.totalQuantity} {t('পিস', 'pcs')}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono-num whitespace-nowrap">
                      <div className="text-amber-300 font-semibold">{formatBDT(ord.totalAmount)}</div>
                      <div className="text-[11px] text-emerald-300/60">
                        {t('ডেলিভারি', 'Delivery')} {formatBDT(ord.deliveryCharge)}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-xs text-emerald-200/80 whitespace-nowrap">
                      {getPlatformLabel(ord.sourcePlatform, lang)}
                    </td>
                    <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                      <span
                        className={
                          ord.status === 'Confirmed' || ord.status === 'Delivered'
                            ? 'text-emerald-300 font-semibold'
                            : ord.status === 'Cancelled'
                              ? 'text-rose-300 font-semibold'
                              : 'text-amber-300 font-semibold'
                        }
                      >
                        {getOrderStatusLabel(ord.status, lang)}
                      </span>
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center justify-end gap-1.5">
                        <button
                          onClick={() => setSelectedOrder(ord)}
                          title={t('বিস্তারিত দেখুন', 'View Details')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg glass-surface hover:border-emerald-400/40 text-xs text-emerald-100 cursor-pointer"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>{t('দেখুন', 'View')}</span>
                        </button>
                        <button
                          onClick={() => openEditModal(ord)}
                          title={t('অর্ডার এডিট করুন', 'Edit Order')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg glass-surface hover:border-amber-400/45 text-xs text-amber-200 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>{t('এডিট', 'Edit')}</span>
                        </button>
                        <button
                          onClick={() => setDeleteTarget(ord)}
                          title={t('অর্ডার মুছুন', 'Delete Order')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-rose-500/10 border border-rose-500/25 hover:bg-rose-500/20 text-xs text-rose-200 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>{t('মুছুন', 'Delete')}</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Order Detail & Audit Log Modal */}
      {selectedOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-2xl max-h-[90vh] overflow-y-auto glass-panel rounded-2xl p-6 space-y-5">
            <div className="flex items-center justify-between pb-3 border-b border-emerald-400/15">
              <div>
                <h3 className="text-lg font-bold text-white font-mono-num">
                  {t('অর্ডার', 'Order')} #{selectedOrder.orderNumber}
                </h3>
                <p className="text-xs text-emerald-300/70 mt-0.5">
                  {t('উৎস', 'Source')}: {getPlatformLabel(selectedOrder.sourcePlatform, lang)} ·{' '}
                  {t('তৈরি', 'Created')}: {formatDateTimeLocale(selectedOrder.createdAt, lang)}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => openEditModal(selectedOrder)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg glass-surface hover:border-amber-400/45 text-xs text-amber-200 cursor-pointer"
                >
                  <Pencil className="w-3.5 h-3.5" />
                  <span>{t('এডিট', 'Edit')}</span>
                </button>
                <button
                  onClick={() => setDeleteTarget(selectedOrder)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/15 border border-rose-500/30 hover:bg-rose-500/25 text-xs text-rose-200 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>{t('মুছুন', 'Delete')}</span>
                </button>
                <button
                  onClick={() => setSelectedOrder(null)}
                  className="p-2 rounded-lg text-emerald-200 hover:bg-emerald-400/10 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
              <div className="glass-surface rounded-xl p-3.5 space-y-1">
                <div className="text-xs text-emerald-300/65">
                  {t('ক্রেতার তথ্য', 'Customer Information')}
                </div>
                <div className="font-semibold text-white">{selectedOrder.customerName}</div>
                <div className="font-mono-num text-emerald-200 text-xs">
                  {selectedOrder.customerPhone}
                </div>
                <div className="text-xs text-emerald-100/80">{selectedOrder.customerAddress}</div>
              </div>
              <div className="glass-surface rounded-xl p-3.5 space-y-1">
                <div className="text-xs text-emerald-300/65">
                  {t('বিলের হিসাব', 'Billing Summary')}
                </div>
                <div className="flex justify-between text-xs text-emerald-100">
                  <span>
                    {t('সাবটোটাল', 'Subtotal')} ({selectedOrder.totalQuantity} {t('পিস', 'pcs')})
                  </span>
                  <span className="font-mono-num">{formatBDT(selectedOrder.subtotal)}</span>
                </div>
                <div className="flex justify-between text-xs text-emerald-100">
                  <span>{t('ডেলিভারি চার্জ', 'Delivery Charge')}</span>
                  <span className="font-mono-num">{formatBDT(selectedOrder.deliveryCharge)}</span>
                </div>
                <div className="flex justify-between text-sm font-bold text-amber-300 pt-1 border-t border-emerald-400/15">
                  <span>{t('সর্বমোট', 'Grand Total')}</span>
                  <span className="font-mono-num">{formatBDT(selectedOrder.totalAmount)}</span>
                </div>
              </div>
            </div>

            <div className="glass-surface rounded-xl p-4 space-y-2">
              <div className="text-xs text-emerald-300/70 font-medium">
                {t('অর্ডারকৃত পণ্য ও ডিজাইন', 'Ordered Products & Designs')}
              </div>
              {selectedOrder.items.map((item, idx) => (
                <div key={idx} className="text-sm flex justify-between gap-4">
                  <div>
                    <div className="text-white font-medium">{item.productName}</div>
                    <div className="text-xs text-emerald-300/75">
                      {t('নির্বাচিত ডিজাইন', 'Selected Designs')}:{' '}
                      {item.selectedDesignLabels.join(', ') || '—'}
                    </div>
                  </div>
                  <div className="text-right font-mono-num shrink-0">
                    <div>
                      {item.quantity} × {formatBDT(item.unitPrice)}
                    </div>
                    <div className="text-emerald-300 font-semibold">{formatBDT(item.subtotal)}</div>
                  </div>
                </div>
              ))}
            </div>

            {/* Update Status */}
            <div className="glass-surface rounded-xl p-4 space-y-3">
              <div className="text-xs font-semibold text-white">
                {t('অবস্থা পরিবর্তন করুন', 'Update Order Status')}
              </div>
              <input
                type="text"
                value={statusNote}
                onChange={(e) => setStatusNote(e.target.value)}
                placeholder={t(
                  'ঐচ্ছিক নোট (যেমন: সুন্দরবন কুরিয়ার বুকিং নং)...',
                  'Optional note (e.g. courier tracking number)...'
                )}
                className="w-full glass-input rounded-lg px-3 py-2 text-xs"
              />
              <div className="flex flex-wrap gap-2">
                {STATUS_LIST.map((st) => (
                  <button
                    key={st}
                    disabled={updatingStatus || selectedOrder.status === st}
                    onClick={() => handleStatusUpdate(selectedOrder.id, st)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer disabled:opacity-40 ${
                      selectedOrder.status === st
                        ? 'bg-emerald-500 text-[#03120c]'
                        : 'glass-panel hover:border-emerald-400/40 text-emerald-100'
                    }`}
                  >
                    {getOrderStatusLabel(st, lang)}
                  </button>
                ))}
              </div>
            </div>

            {/* Audit Logs */}
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-200">
                <History className="w-4 h-4" />
                <span>{t('অর্ডার অডিট লগ', 'Order Audit Log')}</span>
              </div>
              <div className="space-y-2 max-h-44 overflow-y-auto">
                {selectedOrder.auditLogs.map((log) => (
                  <div
                    key={log.id}
                    className="glass-surface rounded-lg p-2.5 text-xs flex justify-between gap-3"
                  >
                    <div>
                      <span className="text-white font-medium">{log.action}</span>
                      {log.newStatus && (
                        <span className="text-emerald-300 ml-1.5">
                          ({getOrderStatusLabel(log.newStatus, lang)})
                        </span>
                      )}
                      {log.note && <div className="text-emerald-200/70 mt-0.5">{log.note}</div>}
                    </div>
                    <div className="text-right text-[11px] text-emerald-300/60 shrink-0 font-mono-num">
                      <div>{log.actor}</div>
                      <div>{formatDateTimeLocale(log.timestamp, lang)}</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Manual Order Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-lg glass-panel rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-emerald-400/15">
              <h3 className="text-base font-bold text-white">
                {t('ম্যানুয়াল পাইকারি অর্ডার', 'Manual Wholesale Order')}
              </h3>
              <button
                onClick={() => setCreateOpen(false)}
                className="p-1.5 rounded-lg text-emerald-200 hover:bg-emerald-400/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateManualOrder} className="space-y-3.5">
              <div>
                <label className="block text-xs text-emerald-200 mb-1">
                  {t('ক্রেতার নাম *', 'Customer Name *')}
                </label>
                <input
                  type="text"
                  required
                  value={manualForm.customerName}
                  onChange={(e) => setManualForm({ ...manualForm, customerName: e.target.value })}
                  className="w-full glass-input rounded-xl px-3.5 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs text-emerald-200 mb-1">
                  {t('ফোন নম্বর *', 'Phone Number *')}
                </label>
                <input
                  type="text"
                  required
                  value={manualForm.customerPhone}
                  onChange={(e) => setManualForm({ ...manualForm, customerPhone: e.target.value })}
                  className="w-full glass-input rounded-xl px-3.5 py-2 text-sm font-mono-num"
                />
              </div>
              <div>
                <label className="block text-xs text-emerald-200 mb-1">
                  {t('ডেলিভারি ঠিকানা *', 'Delivery Address *')}
                </label>
                <input
                  type="text"
                  required
                  value={manualForm.customerAddress}
                  onChange={(e) =>
                    setManualForm({ ...manualForm, customerAddress: e.target.value })
                  }
                  className="w-full glass-input rounded-xl px-3.5 py-2 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-emerald-200 mb-1">
                    {t('পণ্য *', 'Product *')}
                  </label>
                  <select
                    value={manualForm.productId}
                    onChange={(e) => setManualForm({ ...manualForm, productId: e.target.value })}
                    className="w-full glass-input rounded-xl px-3 py-2 text-sm"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id} className="bg-[#05100c]">
                        {p.name} (৳{p.wholesalePrice})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-emerald-200 mb-1">
                    {t('পরিমাণ (পিস) *', 'Quantity (pcs) *')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={manualForm.quantity}
                    onChange={(e) =>
                      setManualForm({ ...manualForm, quantity: Number(e.target.value) })
                    }
                    className="w-full glass-input rounded-xl px-3.5 py-2 text-sm font-mono-num"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-emerald-200 mb-1">
                  {t('ডেলিভারি এলাকা', 'Delivery Zone')}
                </label>
                <select
                  value={manualForm.deliveryZone}
                  onChange={(e) =>
                    setManualForm({
                      ...manualForm,
                      deliveryZone: e.target.value as 'dhaka' | 'outside_dhaka',
                    })
                  }
                  className="w-full glass-input rounded-xl px-3 py-2 text-sm"
                >
                  <option value="dhaka" className="bg-[#05100c]">
                    {t('ঢাকার ভেতরে', 'Inside Dhaka')}
                  </option>
                  <option value="outside_dhaka" className="bg-[#05100c]">
                    {t('ঢাকার বাইরে', 'Outside Dhaka')}
                  </option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 rounded-xl glass-surface text-xs text-emerald-100 cursor-pointer"
                >
                  {t('বাতিল', 'Cancel')}
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 rounded-xl bg-emerald-500 text-[#03120c] font-semibold text-xs cursor-pointer"
                >
                  {t('অর্ডার তৈরি করুন', 'Create Order')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Order Modal */}
      {editingOrder && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-xl max-h-[90vh] overflow-y-auto glass-panel rounded-2xl p-6 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-emerald-400/15">
              <div>
                <h3 className="text-base font-bold text-white font-mono-num">
                  {t('অর্ডার এডিট করুন', 'Edit Order')} #{editingOrder.orderNumber}
                </h3>
                <p className="text-xs text-emerald-300/70 mt-0.5">
                  {t(
                    'ক্রেতার তথ্য, পণ্য, পরিমাণ, ডেলিভারি চার্জ ও স্ট্যাটাস পরিবর্তন করুন',
                    'Update customer info, product, quantity, delivery charge, and status'
                  )}
                </p>
              </div>
              <button
                onClick={() => setEditingOrder(null)}
                className="p-1.5 rounded-lg text-emerald-200 hover:bg-emerald-400/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs text-emerald-200 mb-1">
                    {t('ক্রেতার নাম *', 'Customer Name *')}
                  </label>
                  <input
                    type="text"
                    required
                    value={editForm.customerName}
                    onChange={(e) => setEditForm({ ...editForm, customerName: e.target.value })}
                    className="w-full glass-input rounded-xl px-3.5 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-emerald-200 mb-1">
                    {t('ফোন নম্বর *', 'Phone Number *')}
                  </label>
                  <input
                    type="text"
                    required
                    value={editForm.customerPhone}
                    onChange={(e) => setEditForm({ ...editForm, customerPhone: e.target.value })}
                    className="w-full glass-input rounded-xl px-3.5 py-2 text-sm font-mono-num"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-emerald-200 mb-1">
                  {t('ডেলিভারি ঠিকানা *', 'Delivery Address *')}
                </label>
                <input
                  type="text"
                  required
                  value={editForm.customerAddress}
                  onChange={(e) => setEditForm({ ...editForm, customerAddress: e.target.value })}
                  className="w-full glass-input rounded-xl px-3.5 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="sm:col-span-1">
                  <label className="block text-xs text-emerald-200 mb-1">
                    {t('পণ্য *', 'Product *')}
                  </label>
                  <select
                    value={editForm.productId}
                    onChange={(e) => {
                      const nextProd = products.find((p) => p.id === e.target.value);
                      setEditForm({
                        ...editForm,
                        productId: e.target.value,
                        unitPrice: nextProd ? nextProd.wholesalePrice : editForm.unitPrice,
                      });
                    }}
                    className="w-full glass-input rounded-xl px-3 py-2 text-sm"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id} className="bg-[#05100c]">
                        {p.name} (৳{p.wholesalePrice})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-emerald-200 mb-1">
                    {t('পরিমাণ (পিস) *', 'Quantity (pcs) *')}
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={editForm.quantity}
                    onChange={(e) => setEditForm({ ...editForm, quantity: Number(e.target.value) })}
                    className="w-full glass-input rounded-xl px-3.5 py-2 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs text-emerald-200 mb-1">
                    {t('পিস মূল্য (৳)', 'Unit Price (৳)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editForm.unitPrice}
                    onChange={(e) => setEditForm({ ...editForm, unitPrice: Number(e.target.value) })}
                    className="w-full glass-input rounded-xl px-3.5 py-2 text-sm font-mono-num"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs text-emerald-200 mb-1">
                  {t('নির্বাচিত ডিজাইন (কমা দিয়ে আলাদা)', 'Selected Designs (comma separated)')}
                </label>
                <input
                  type="text"
                  value={editForm.designsText}
                  onChange={(e) => setEditForm({ ...editForm, designsText: e.target.value })}
                  placeholder={t('যেমন: D-1 (সবুজ), D-4 (লাল)', 'e.g. D-1 (Green), D-4 (Red)')}
                  className="w-full glass-input rounded-xl px-3.5 py-2 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs text-emerald-200 mb-1">
                    {t('ডেলিভারি এলাকা', 'Delivery Zone')}
                  </label>
                  <select
                    value={editForm.deliveryZone}
                    onChange={(e) =>
                      setEditForm({
                        ...editForm,
                        deliveryZone: e.target.value as 'dhaka' | 'outside_dhaka',
                      })
                    }
                    className="w-full glass-input rounded-xl px-3 py-2 text-sm"
                  >
                    <option value="dhaka" className="bg-[#05100c]">
                      {t('ঢাকার ভেতরে', 'Inside Dhaka')}
                    </option>
                    <option value="outside_dhaka" className="bg-[#05100c]">
                      {t('ঢাকার বাইরে', 'Outside Dhaka')}
                    </option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-emerald-200 mb-1">
                    {t('ডেলিভারি চার্জ (৳)', 'Delivery Charge (৳)')}
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={editForm.deliveryCharge}
                    onChange={(e) =>
                      setEditForm({ ...editForm, deliveryCharge: Number(e.target.value) })
                    }
                    className="w-full glass-input rounded-xl px-3.5 py-2 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs text-emerald-200 mb-1">
                    {t('অর্ডার স্ট্যাটাস', 'Order Status')}
                  </label>
                  <select
                    value={editForm.status}
                    onChange={(e) =>
                      setEditForm({ ...editForm, status: e.target.value as OrderStatus })
                    }
                    className="w-full glass-input rounded-xl px-3 py-2 text-sm"
                  >
                    {STATUS_LIST.map((st) => (
                      <option key={st} value={st} className="bg-[#05100c]">
                        {getOrderStatusLabel(st, lang)}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs text-emerald-200 mb-1">
                  {t('সংশোধন নোট (ঐচ্ছিক)', 'Edit Note (Optional)')}
                </label>
                <input
                  type="text"
                  value={editForm.note}
                  onChange={(e) => setEditForm({ ...editForm, note: e.target.value })}
                  placeholder={t(
                    'যেমন: ক্রেতার অনুরোধে পরিমাণ পরিবর্তন করা হয়েছে',
                    'e.g. Updated quantity per customer request'
                  )}
                  className="w-full glass-input rounded-xl px-3.5 py-2 text-sm"
                />
              </div>

              {/* Live Calculated Preview */}
              <div className="glass-surface rounded-xl p-3 flex items-center justify-between text-xs">
                <span className="text-emerald-200/80">
                  {t('আপডেটকৃত সর্বমোট বিল', 'Updated Grand Total')}
                </span>
                <span className="text-base font-bold text-amber-300 font-mono-num">
                  {formatBDT(
                    Math.max(1, Number(editForm.quantity) || 1) *
                      Math.max(0, Number(editForm.unitPrice) || 0) +
                      Math.max(0, Number(editForm.deliveryCharge) || 0) +
                      editingOrder.items.slice(1).reduce((sum, i) => sum + i.subtotal, 0)
                  )}
                </span>
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditingOrder(null)}
                  className="px-4 py-2 rounded-xl glass-surface text-xs text-emerald-100 cursor-pointer"
                >
                  {t('বাতিল', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03120c] font-semibold text-xs cursor-pointer disabled:opacity-50"
                >
                  {savingEdit
                    ? t('সেভ হচ্ছে...', 'Saving...')
                    : t('পরিবর্তন সেভ করুন', 'Save Changes')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-md glass-panel rounded-2xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">
                  {t('অর্ডারটি মুছে ফেলবেন?', 'Delete this order?')}
                </h3>
                <p className="text-xs text-emerald-200/75 mt-1 leading-relaxed">
                  {t(
                    `অর্ডার #${deleteTarget.orderNumber} (${deleteTarget.customerName}) স্থায়ীভাবে মুছে যাবে। অর্ডারটি বাতিল অবস্থায় না থাকলে পণ্যের স্টক স্বয়ংক্রিয়ভাবে ফেরত যোগ হবে।`,
                    `Order #${deleteTarget.orderNumber} (${deleteTarget.customerName}) will be permanently deleted. If it was not cancelled, product stock will be automatically restored.`
                  )}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deletingOrder}
                className="px-4 py-2 rounded-xl glass-surface text-xs text-emerald-100 cursor-pointer"
              >
                {t('বাতিল', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deletingOrder}
                className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-semibold text-xs cursor-pointer disabled:opacity-50"
              >
                {deletingOrder
                  ? t('মুছে ফেলা হচ্ছে...', 'Deleting...')
                  : t('নিশ্চিতভাবে মুছুন', 'Confirm Delete')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
