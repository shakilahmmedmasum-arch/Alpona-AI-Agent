import { useEffect, useState } from 'react';
import {
  MessageSquareMore,
  ShoppingCart,
  Coins,
  Bot,
  BarChart3,
  Sparkles,
  Star,
  ArrowRight,
  Image as ImageIcon,
  MessageSquare,
  RefreshCw,
} from 'lucide-react';
import type { DashboardAnalytics, OrderStatus } from '../../shared/types';
import { apiFetch, formatBDT } from '../lib/api';
import { formatDateTimeLocale, useI18n } from '../lib/i18n';
import { ProductImage } from './ProductImage';

export type DateRangeKey = '7d' | '30d' | '90d' | '1y';

interface DashboardViewProps {
  dateRange: DateRangeKey;
  onDateRangeChange: (range: DateRangeKey) => void;
  onNavigate: (tab: string) => void;
  onSyncHeaderMeta?: (meta: {
    unreadCount: number;
    pendingOrders: number;
    recentAlerts: { id: string; text: string; tab: string }[];
  }) => void;
}

function SparklineWave({ color, id }: { color: 'mint' | 'gold'; id: string }) {
  const stroke = color === 'gold' ? '#F5C451' : '#34F5A4';
  return (
    <svg viewBox="0 0 120 42" className="w-24 h-10 shrink-0 overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={`spark_${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor={stroke} stopOpacity="0.45" />
          <stop offset="100%" stopColor={stroke} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path
        d="M2 36 C 18 35, 22 25, 36 27 C 48 29, 55 18, 68 22 C 80 26, 92 8, 104 12 C 110 14, 115 22, 118 20 L 118 42 L 2 42 Z"
        fill={`url(#spark_${id})`}
      />
      <path
        d="M2 36 C 18 35, 22 25, 36 27 C 48 29, 55 18, 68 22 C 80 26, 92 8, 104 12 C 110 14, 115 22, 118 20"
        fill="none"
        stroke={stroke}
        strokeWidth="2.2"
        strokeLinecap="round"
        style={{ filter: `drop-shadow(0 0 6px ${stroke})` }}
      />
    </svg>
  );
}

function getStatusBadgeClass(status: OrderStatus): string {
  switch (status) {
    case 'Confirmed':
      return 'bg-emerald-500/80 text-white border border-emerald-300/40';
    case 'Delivered':
      return 'bg-[#2ee59d]/25 text-[#34f5a4] border border-[#34f5a4]/40';
    case 'Processing':
      return 'bg-amber-600/80 text-amber-50 border border-amber-400/40';
    case 'Pending Confirmation':
    case 'New':
      return 'bg-sky-500/75 text-white border border-sky-300/40';
    case 'Shipped':
      return 'bg-violet-500/75 text-white border border-violet-300/40';
    case 'Cancelled':
      return 'bg-rose-500/70 text-white border border-rose-300/40';
    default:
      return 'bg-emerald-500/30 text-emerald-100';
  }
}

function getStatusShortLabel(status: OrderStatus): string {
  switch (status) {
    case 'Pending Confirmation':
      return 'Pending';
    default:
      return status;
  }
}

export function DashboardView({
  dateRange,
  onDateRangeChange,
  onNavigate,
  onSyncHeaderMeta,
}: DashboardViewProps) {
  const { lang, t } = useI18n();
  const [analytics, setAnalytics] = useState<DashboardAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  async function loadAnalytics() {
    setLoading(true);
    setError('');
    try {
      const res = await apiFetch<{ analytics: DashboardAnalytics }>('/api/analytics');
      setAnalytics(res.analytics);
      if (onSyncHeaderMeta) {
        const alerts = [
          ...res.analytics.recentOrders.slice(0, 3).map((o) => ({
            id: o.id,
            text: `${t('অর্ডার', 'Order')} #${o.orderNumber} · ${o.customerName} (${formatBDT(
              o.totalAmount
            )})`,
            tab: 'orders',
          })),
        ];
        onSyncHeaderMeta({
          unreadCount: res.analytics.unreadInboxCount,
          pendingOrders: res.analytics.pendingOrders,
          recentAlerts: alerts,
        });
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('ড্যাশবোর্ড তথ্য লোড করা যায়নি।', 'Failed to load dashboard data.')
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAnalytics();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading && !analytics) {
    return (
      <div className="space-y-6">
        <div className="h-9 w-80 rounded-xl glass-panel animate-pulse" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="glass-panel rounded-2xl h-36 animate-pulse" />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 glass-panel rounded-2xl h-72 animate-pulse" />
          <div className="lg:col-span-4 glass-panel rounded-2xl h-72 animate-pulse" />
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className="lg:col-span-8 glass-panel rounded-2xl h-64 animate-pulse" />
          <div className="lg:col-span-4 glass-panel rounded-2xl h-64 animate-pulse" />
        </div>
      </div>
    );
  }

  if (error && !analytics) {
    return (
      <div className="glass-panel rounded-2xl p-8 flex flex-col sm:flex-row items-center justify-between gap-4">
        <div>
          <h3 className="text-base font-semibold text-rose-200">
            {t('ড্যাশবোর্ড লোড করতে সমস্যা হয়েছে', 'Unable to load dashboard')}
          </h3>
          <p className="text-xs text-emerald-200/75 mt-1">{error}</p>
        </div>
        <button
          onClick={loadAnalytics}
          className="flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 text-[#03150e] font-semibold text-sm cursor-pointer"
        >
          <RefreshCw className="w-4 h-4" />
          <span>{t('পুনরায় চেষ্টা করুন', 'Retry')}</span>
        </button>
      </div>
    );
  }

  if (!analytics) return null;

  const series = analytics.salesSeries[dateRange] || analytics.salesSeries['7d'];
  const maxVal = Math.max(60000, ...series.map((s) => s.amount));
  const chartW = 620;
  const chartH = 190;
  const padX = 28;
  const padY = 22;
  const plotW = chartW - padX * 2;
  const plotH = chartH - padY * 2;

  const coords = series.map((pt, idx) => {
    const x = series.length <= 1 ? padX + plotW / 2 : padX + (idx / (series.length - 1)) * plotW;
    const y = padY + plotH - (pt.amount / maxVal) * plotH;
    return { ...pt, x, y };
  });

  let linePath = '';
  if (coords.length > 0) {
    linePath = `M ${coords[0].x} ${coords[0].y}`;
    for (let i = 0; i < coords.length - 1; i++) {
      const p0 = coords[i];
      const p1 = coords[i + 1];
      const cpX = (p0.x + p1.x) / 2;
      linePath += ` C ${cpX} ${p0.y}, ${cpX} ${p1.y}, ${p1.x} ${p1.y}`;
    }
  }
  const areaPath =
    coords.length > 0
      ? `${linePath} L ${coords[coords.length - 1].x} ${padY + plotH} L ${coords[0].x} ${
          padY + plotH
        } Z`
      : '';

  const activePointIdx =
    hoveredIdx !== null && coords[hoveredIdx] ? hoveredIdx : Math.max(0, coords.length - 1);
  const activePoint = coords[activePointIdx];

  const kpis = [
    {
      id: 'messages',
      title: t('মোট মেসেজ', 'Total Messages'),
      value: new Intl.NumberFormat('en-US').format(analytics.totalMessages),
      trend: '+12.8%',
      icon: MessageSquareMore,
      color: 'mint' as const,
      tab: 'inbox',
    },
    {
      id: 'orders',
      title: t('নতুন অর্ডার', 'Total Orders'),
      value: new Intl.NumberFormat('en-US').format(analytics.totalOrders),
      trend: '+8.4%',
      icon: ShoppingCart,
      color: 'mint' as const,
      tab: 'orders',
    },
    {
      id: 'sales',
      title: t('মোট বিক্রি', 'Total Sales'),
      value: formatBDT(analytics.totalSalesAmount),
      trend: '+18.2%',
      icon: Coins,
      color: 'gold' as const,
      tab: 'orders',
    },
    {
      id: 'ai_rate',
      title: t('AI Response Rate', 'AI Response Rate'),
      value: `${analytics.aiResponseSuccessRate}%`,
      trend: '+2.1%',
      icon: Bot,
      color: 'mint' as const,
      tab: 'brain',
    },
  ];

  const yTicks = [maxVal, Math.round(maxVal * 0.66), Math.round(maxVal * 0.33), 0];

  return (
    <div className="space-y-5">
      {/* Greeting Headline */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl sm:text-2xl font-bold tracking-tight">
          <span className="text-white">{t('আসসালামু আলাইকুম, ', 'Assalamu Alaikum, ')}</span>
          <span className="text-[#34f5a4]">
            {t('আজকের ব্যবসার চিত্র দেখুন', "Here is today's business overview")}
          </span>
        </h1>
        <button
          onClick={loadAnalytics}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl glass-surface hover:border-emerald-400/35 text-xs text-emerald-100 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t('আপডেট', 'Refresh')}</span>
        </button>
      </div>

      {/* 4 KPI Cards Row */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {kpis.map((kpi) => {
          const Icon = kpi.icon;
          const isGold = kpi.color === 'gold';
          return (
            <button
              key={kpi.id}
              type="button"
              onClick={() => onNavigate(kpi.tab)}
              className="glass-panel rounded-2xl p-5 text-left hover:border-[#34f5a4]/40 transition-all cursor-pointer flex flex-col justify-between gap-3 group"
            >
              <div className="flex items-start gap-3.5">
                <div
                  className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 ${
                    isGold
                      ? 'bg-[#f5c451]/15 text-[#f5c451] border border-[#f5c451]/30'
                      : 'bg-[#34f5a4]/15 text-[#34f5a4] border border-[#34f5a4]/25'
                  }`}
                >
                  <Icon className="w-6 h-6" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-medium text-emerald-100/85">{kpi.title}</div>
                  <div className="text-2xl sm:text-[26px] font-bold text-white font-mono-num tracking-tight mt-0.5 truncate">
                    {kpi.value}
                  </div>
                </div>
              </div>

              <div className="flex items-end justify-between gap-2 pt-1">
                <div
                  className={`text-xs font-semibold font-mono-num ${
                    isGold ? 'text-[#f5c451]' : 'text-[#34f5a4]'
                  }`}
                >
                  ↑ {kpi.trend}
                </div>
                <SparklineWave color={kpi.color} id={kpi.id} />
              </div>
            </button>
          );
        })}
      </div>

      {/* Middle Row: Sales Performance Chart + AI Activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Sales Performance Chart */}
        <div className="lg:col-span-8 glass-panel rounded-2xl p-5 flex flex-col justify-between">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2.5">
              <BarChart3 className="w-5 h-5 text-[#34f5a4]" />
              <h2 className="text-base font-bold text-white">Sales Performance</h2>
            </div>

            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#031810]/80 border border-emerald-400/20">
              {(
                [
                  { id: '7d', label: t('7 দিন', '7 Days') },
                  { id: '30d', label: t('30 দিন', '30 Days') },
                  { id: '90d', label: t('90 দিন', '90 Days') },
                  { id: '1y', label: t('1 বছর', '1 Year') },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    onDateRangeChange(tab.id);
                    setHoveredIdx(null);
                  }}
                  className={`px-3 py-1 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap cursor-pointer ${
                    dateRange === tab.id
                      ? 'bg-[#34f5a4] text-[#03150e]'
                      : 'text-emerald-100/80 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="relative flex gap-3 items-stretch">
            {/* Y-Axis Labels */}
            <div className="flex flex-col justify-between py-4 text-[11px] text-emerald-200/70 font-mono-num text-right shrink-0 w-16">
              {yTicks.map((val, i) => (
                <span key={i}>{formatBDT(val)}</span>
              ))}
            </div>

            {/* SVG Chart */}
            <div className="flex-1 min-w-0 relative">
              <svg viewBox={`0 0 ${chartW} ${chartH + 24}`} className="w-full h-56 overflow-visible">
                <defs>
                  <linearGradient id="sales_area_grad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#34F5A4" stopOpacity="0.34" />
                    <stop offset="100%" stopColor="#34F5A4" stopOpacity="0.02" />
                  </linearGradient>
                </defs>

                {[0, 0.33, 0.66, 1].map((frac, idx) => {
                  const y = padY + frac * plotH;
                  return (
                    <line
                      key={idx}
                      x1={padX}
                      y1={y}
                      x2={chartW - padX}
                      y2={y}
                      stroke="rgba(52, 245, 164, 0.12)"
                      strokeWidth="1"
                    />
                  );
                })}

                {areaPath && <path d={areaPath} fill="url(#sales_area_grad)" />}

                {linePath && (
                  <path
                    d={linePath}
                    fill="none"
                    stroke="#4ADEA8"
                    strokeWidth="3"
                    strokeLinecap="round"
                    style={{ filter: 'drop-shadow(0 0 8px rgba(52, 245, 164, 0.65))' }}
                  />
                )}

                {activePoint && (
                  <line
                    x1={activePoint.x}
                    y1={activePoint.y}
                    x2={activePoint.x}
                    y2={padY + plotH}
                    stroke="rgba(52, 245, 164, 0.3)"
                    strokeDasharray="3 3"
                  />
                )}

                {coords.map((pt, idx) => {
                  const isActive = idx === activePointIdx;
                  return (
                    <g
                      key={pt.label}
                      className="cursor-pointer"
                      onMouseEnter={() => setHoveredIdx(idx)}
                      onClick={() => setHoveredIdx(idx)}
                    >
                      <circle cx={pt.x} cy={pt.y} r="14" fill="transparent" />
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={isActive ? 6.5 : 5}
                        fill="#86EFAC"
                        stroke="#03150e"
                        strokeWidth="2"
                        style={{ filter: 'drop-shadow(0 0 6px #34F5A4)' }}
                      />
                      <text
                        x={pt.x}
                        y={chartH + 14}
                        textAnchor="middle"
                        fill="rgba(209, 250, 229, 0.78)"
                        fontSize="11"
                      >
                        {pt.label}
                      </text>
                    </g>
                  );
                })}

                {activePoint && (
                  <g
                    transform={`translate(${Math.min(
                      chartW - 115,
                      Math.max(10, activePoint.x - 52)
                    )}, ${Math.max(0, activePoint.y - 40)})`}
                  >
                    <rect
                      x="0"
                      y="0"
                      width="104"
                      height="28"
                      rx="8"
                      fill="#041911"
                      stroke="rgba(52, 245, 164, 0.55)"
                      strokeWidth="1.2"
                    />
                    <text
                      x="52"
                      y="18"
                      textAnchor="middle"
                      fill="#ffffff"
                      fontSize="12"
                      fontWeight="700"
                      fontFamily="JetBrains Mono, monospace"
                    >
                      {formatBDT(activePoint.amount)}
                    </text>
                  </g>
                )}
              </svg>
            </div>
          </div>
        </div>

        {/* AI Activity Card */}
        <div className="lg:col-span-4 glass-panel rounded-2xl p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 pb-4 border-b border-emerald-400/15">
            <div className="flex items-center gap-2">
              <Sparkles className="w-5 h-5 text-[#f5c451]" />
              <h2 className="text-base font-bold text-white">AI Activity</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('inbox')}
              className="flex items-center gap-1 px-3 py-1 rounded-lg glass-surface hover:border-emerald-400/40 text-xs font-medium text-emerald-100 cursor-pointer"
            >
              <span>{t('সকল দেখুন', 'View All')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {analytics.aiActivities.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8 text-xs text-emerald-200/70">
              {t(
                'এখনো কোনো এআই অ্যাক্টিভিটি নেই। AI টেস্টিং চ্যাটে গিয়ে টেস্ট করুন।',
                'No AI activity yet. Try testing in AI Testing Chat.'
              )}
            </div>
          ) : (
            <div className="relative mt-4 space-y-5 flex-1">
              <div className="absolute left-[15px] top-3 bottom-4 w-px bg-gradient-to-b from-[#34f5a4] via-emerald-400/40 to-transparent" />

              {analytics.aiActivities.slice(0, 4).map((act) => {
                const Icon =
                  act.type === 'image'
                    ? ImageIcon
                    : act.type === 'order'
                      ? ShoppingCart
                      : MessageSquare;
                return (
                  <button
                    key={act.id}
                    type="button"
                    onClick={() => onNavigate(act.targetTab)}
                    className="w-full text-left relative pl-10 flex items-start justify-between gap-3 group cursor-pointer"
                  >
                    <span className="absolute left-0 top-0.5 w-8 h-8 rounded-full bg-[#093826] border border-[#34f5a4]/50 flex items-center justify-center shadow-[0_0_12px_rgba(52,245,164,0.28)]">
                      <Icon className="w-3.5 h-3.5 text-[#34f5a4]" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-medium text-white group-hover:text-[#34f5a4] transition-colors line-clamp-1">
                        {act.title}
                      </div>
                      <div className="text-xs text-emerald-200/70 mt-0.5">{act.subtitle}</div>
                    </div>
                    <div className="text-[11px] text-emerald-200/65 font-mono-num whitespace-nowrap shrink-0 pt-0.5">
                      {formatDateTimeLocale(act.timestamp, lang)}
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Bottom Row: Recent Orders Table + Top Products */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Recent Orders Table */}
        <div className="lg:col-span-8 glass-panel rounded-2xl p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2.5">
              <ShoppingCart className="w-5 h-5 text-[#f5c451]" />
              <h2 className="text-base font-bold text-white">Recent Orders</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('orders')}
              className="flex items-center gap-1 px-3 py-1 rounded-lg glass-surface hover:border-emerald-400/40 text-xs font-medium text-emerald-100 cursor-pointer"
            >
              <span>{t('সব দেখুন', 'View All')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {analytics.recentOrders.length === 0 ? (
            <div className="py-12 text-center text-sm text-emerald-200/70">
              {t('এখনো কোনো অর্ডার নেই।', 'No orders yet.')}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-emerald-400/15 text-xs text-emerald-200/75">
                    <th className="py-2.5 pr-3 font-medium">{t('অর্ডার ID', 'Order ID')}</th>
                    <th className="py-2.5 pr-3 font-medium">
                      {t('কাস্টমারের নাম', 'Customer Name')}
                    </th>
                    <th className="py-2.5 pr-3 font-medium">{t('প্রোডাক্ট', 'Product')}</th>
                    <th className="py-2.5 pr-3 font-medium">{t('মোট টাকা', 'Total')}</th>
                    <th className="py-2.5 pr-3 font-medium">{t('স্ট্যাটাস', 'Status')}</th>
                    <th className="py-2.5 font-medium text-right">{t('তারিখ', 'Date')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-emerald-400/10 text-sm">
                  {analytics.recentOrders.slice(0, 5).map((ord) => {
                    const firstItem = ord.items[0];
                    return (
                      <tr
                        key={ord.id}
                        onClick={() => onNavigate('orders')}
                        className="hover:bg-emerald-400/5 transition-colors cursor-pointer"
                      >
                        <td className="py-3 pr-3 font-mono-num text-xs text-emerald-100 whitespace-nowrap">
                          #{ord.orderNumber}
                        </td>
                        <td className="py-3 pr-3 text-white font-medium whitespace-nowrap">
                          {ord.customerName}
                        </td>
                        <td className="py-3 pr-3 text-emerald-100/85 max-w-[200px] truncate">
                          {firstItem
                            ? `${firstItem.productName} (${ord.totalQuantity} ${t('পিস', 'pcs')})`
                            : `${ord.totalQuantity} ${t('পিস', 'pcs')}`}
                        </td>
                        <td className="py-3 pr-3 font-mono-num text-white font-semibold whitespace-nowrap">
                          {formatBDT(ord.totalAmount)}
                        </td>
                        <td className="py-3 pr-3 whitespace-nowrap">
                          <span
                            className={`inline-block px-2.5 py-0.5 rounded-full text-[11px] font-semibold ${getStatusBadgeClass(
                              ord.status
                            )}`}
                          >
                            {getStatusShortLabel(ord.status)}
                          </span>
                        </td>
                        <td className="py-3 text-right text-xs text-emerald-200/70 font-mono-num whitespace-nowrap">
                          {formatDateTimeLocale(ord.createdAt, lang)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Top Products */}
        <div className="lg:col-span-4 glass-panel rounded-2xl p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <Star className="w-5 h-5 text-[#f5c451] fill-[#f5c451]" />
              <h2 className="text-base font-bold text-white">Top Products</h2>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('products')}
              className="flex items-center gap-1 px-3 py-1 rounded-lg glass-surface hover:border-emerald-400/40 text-xs font-medium text-emerald-100 cursor-pointer"
            >
              <span>{t('সব দেখুন', 'View All')}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {analytics.bestSellingProducts.length === 0 ? (
            <div className="py-12 text-center text-sm text-emerald-200/70">
              {t('প্রোডাক্ট সেন্টারে কোনো পণ্য নেই।', 'No products in Product Center.')}
            </div>
          ) : (
            <div className="space-y-3 flex-1">
              {analytics.bestSellingProducts.slice(0, 3).map((prod) => (
                <button
                  key={prod.productId}
                  type="button"
                  onClick={() => onNavigate('products')}
                  className="w-full text-left glass-surface rounded-xl p-2.5 hover:border-emerald-400/40 transition-colors flex items-center gap-3 cursor-pointer"
                >
                  <div className="w-14 h-12 rounded-lg overflow-hidden shrink-0 border border-emerald-400/20">
                    <ProductImage src={prod.imageUrl} alt={prod.productName} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-white truncate">
                      {prod.productName}
                    </div>
                    <div className="text-xs text-emerald-200/75 mt-0.5 font-mono-num">
                      {t('বিক্রি', 'Sold')}: {prod.totalQty} {t('পিস', 'pcs')}
                    </div>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-[#0d3b28] border border-emerald-400/25 text-[11px] font-semibold text-[#34f5a4] font-mono-num whitespace-nowrap shrink-0">
                    {t('স্টক', 'Stock')}: {prod.stock} {t('পিস', 'pcs')}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
