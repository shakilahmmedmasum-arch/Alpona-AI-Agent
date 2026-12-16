import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  Bot,
  UserCheck,
  Send,
  Image as ImageIcon,
  PauseCircle,
  PlayCircle,
  MessageSquare,
  Phone,
  X,
  Check,
  RefreshCw,
  ZoomIn,
} from 'lucide-react';
import type { Conversation, Product } from '../../shared/types';
import { apiFetch } from '../lib/api';
import { formatDateTimeLocale, getPlatformLabel, useI18n } from '../lib/i18n';
import { ProductImage } from './ProductImage';

export function UnifiedInboxView() {
  const { lang, t } = useI18n();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [activeConv, setActiveConv] = useState<Conversation | null>(null);
  const [platformFilter, setPlatformFilter] = useState<'all' | 'messenger' | 'whatsapp'>('all');
  const [replyText, setReplyText] = useState('');
  const [sending, setSending] = useState(false);
  const [products, setProducts] = useState<Product[]>([]);
  const [imagePickerOpen, setImagePickerOpen] = useState(false);
  const [pickerProductId, setPickerProductId] = useState<string>('');
  const [selectedImageIds, setSelectedImageIds] = useState<string[]>([]);
  const [deliveryNotice, setDeliveryNotice] = useState('');
  const [zoomedPhoto, setZoomedPhoto] = useState<{ url: string; caption?: string } | null>(null);
  const [error, setError] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);

  async function loadConversations() {
    try {
      const res = await apiFetch<{ conversations: Conversation[] }>('/api/conversations');
      setConversations(res.conversations);
      if (!selectedId && res.conversations[0]) {
        setSelectedId(res.conversations[0].id);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('কথোপকথন লোড করা যায়নি।', 'Failed to load conversations.')
      );
    }
  }

  async function loadConversationDetail(id: string) {
    try {
      const res = await apiFetch<{ conversation: Conversation }>(`/api/conversations/${id}`);
      setActiveConv(res.conversation);
      setConversations((prev) => prev.map((c) => (c.id === id ? res.conversation : c)));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('মেসেজ লোড করা যায়নি।', 'Failed to load messages.')
      );
    }
  }

  useEffect(() => {
    loadConversations();
    apiFetch<{ products: Product[] }>('/api/products')
      .then((r) => {
        setProducts(r.products);
        if (r.products[0]) setPickerProductId(r.products[0].id);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (selectedId) {
      loadConversationDetail(selectedId);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [activeConv?.messages.length]);

  async function handleToggleAI() {
    if (!activeConv) return;
    try {
      const res = await apiFetch<{ conversation: Conversation }>(
        `/api/conversations/${activeConv.id}/toggle-ai`,
        {
          method: 'POST',
          body: JSON.stringify({
            aiEnabled: !activeConv.aiEnabled,
            reason: activeConv.aiEnabled
              ? t('মানব প্রতিনিধি চ্যাটটি নিয়ন্ত্রণে নিয়েছেন', 'Human agent took over conversation')
              : undefined,
          }),
        }
      );
      setActiveConv(res.conversation);
      setConversations((prev) => prev.map((c) => (c.id === res.conversation.id ? res.conversation : c)));
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('এআই স্ট্যাটাস পরিবর্তন ব্যর্থ হয়েছে।', 'Failed to toggle AI status.')
      );
    }
  }

  async function handleSendMessage(e?: FormEvent) {
    if (e) e.preventDefault();
    if (!activeConv) return;
    if (!replyText.trim() && selectedImageIds.length === 0) return;

    setSending(true);
    setError('');
    setDeliveryNotice('');
    try {
      const res = await apiFetch<{
        conversation: Conversation;
        platformDelivery: { sent: boolean; error?: string };
      }>(`/api/conversations/${activeConv.id}/send`, {
        method: 'POST',
        body: JSON.stringify({
          text: replyText.trim(),
          productId: selectedImageIds.length > 0 ? pickerProductId : undefined,
          imageIds: selectedImageIds.length > 0 ? selectedImageIds : undefined,
        }),
      });
      setActiveConv(res.conversation);
      setConversations((prev) => prev.map((c) => (c.id === res.conversation.id ? res.conversation : c)));
      setReplyText('');
      setSelectedImageIds([]);
      setImagePickerOpen(false);

      if (!res.platformDelivery.sent && res.platformDelivery.error) {
        setDeliveryNotice(
          t(
            `ইনবক্সে বার্তা সেভ হয়েছে, তবে বাইরের প্ল্যাটফর্মে পাঠানো যায়নি: ${res.platformDelivery.error}`,
            `Saved to inbox, but external delivery failed: ${res.platformDelivery.error}`
          )
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : t('বার্তা পাঠানো যায়নি।', 'Failed to send message.'));
    } finally {
      setSending(false);
    }
  }

  const filteredList = conversations.filter((c) =>
    platformFilter === 'all' ? true : c.platform === platformFilter
  );

  const pickerProduct = products.find((p) => p.id === pickerProductId);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight">
            {t('ইউনিফাইড ইনবক্স', 'Unified Inbox')}
          </h2>
          <p className="text-sm text-emerald-200/70 mt-0.5">
            {t(
              'ফেসবুক মেসেঞ্জার ও হোয়াটসঅ্যাপ বিজনেসের সব কাস্টমার চ্যাট এক জায়গায় পরিচালনা করুন',
              'Manage all Facebook Messenger and WhatsApp Business customer chats in one place'
            )}
          </p>
        </div>
        <button
          onClick={loadConversations}
          className="flex items-center gap-2 px-3.5 py-2 rounded-xl glass-surface hover:border-emerald-400/35 text-xs font-medium text-emerald-100 cursor-pointer"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          <span>{t('রিফ্রেশ', 'Refresh')}</span>
        </button>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {deliveryNotice && (
        <div className="rounded-xl bg-amber-500/10 border border-amber-400/30 px-4 py-2.5 text-xs text-amber-200">
          {deliveryNotice}
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 h-[650px]">
        {/* Left: Conversation List */}
        <div className="lg:col-span-3 glass-panel rounded-2xl flex flex-col overflow-hidden">
          <div className="p-3 border-b border-emerald-400/15">
            <div className="grid grid-cols-3 gap-1 p-1 bg-[#04100b] rounded-xl">
              {[
                { id: 'all', label: t('সব', 'All') },
                { id: 'messenger', label: t('মেসেঞ্জার', 'Messenger') },
                { id: 'whatsapp', label: t('হোয়াটসঅ্যাপ', 'WhatsApp') },
              ].map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setPlatformFilter(tab.id as 'all' | 'messenger' | 'whatsapp')}
                  className={`py-1.5 rounded-lg text-xs font-medium transition-colors cursor-pointer ${
                    platformFilter === tab.id
                      ? 'bg-emerald-500 text-[#03120c]'
                      : 'text-emerald-200/70 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-emerald-400/10">
            {filteredList.length === 0 ? (
              <div className="p-6 text-center text-xs text-emerald-300/65">
                {t('এই প্ল্যাটফর্মে কোনো কথোপকথন নেই।', 'No conversations on this platform.')}
              </div>
            ) : (
              filteredList.map((conv) => {
                const isSelected = conv.id === selectedId;
                return (
                  <button
                    key={conv.id}
                    onClick={() => setSelectedId(conv.id)}
                    className={`w-full text-left p-3.5 transition-colors cursor-pointer ${
                      isSelected ? 'bg-emerald-500/15' : 'hover:bg-emerald-400/5'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white truncate">
                        {conv.customerName}
                      </span>
                      {conv.unreadCount > 0 && (
                        <span className="text-[11px] font-mono-num font-bold text-emerald-300">
                          +{conv.unreadCount}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 text-[11px] text-emerald-300/70 mt-0.5">
                      <span>{getPlatformLabel(conv.platform, lang)}</span>
                      <span>·</span>
                      <span className={conv.aiEnabled ? 'text-emerald-300' : 'text-amber-300'}>
                        {conv.aiEnabled ? t('এআই সক্রিয়', 'AI Active') : t('মানব নিয়ন্ত্রণে', 'Human Takeover')}
                      </span>
                    </div>
                    <p className="text-xs text-emerald-100/70 truncate mt-1.5">
                      {conv.lastMessageText || t('কোনো বার্তা নেই', 'No messages')}
                    </p>
                  </button>
                );
              })
            )}
          </div>
        </div>

        {/* Center: Message Thread */}
        <div className="lg:col-span-6 glass-panel rounded-2xl flex flex-col overflow-hidden">
          {!activeConv ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
              <MessageSquare className="w-10 h-10 text-emerald-400/60 mb-2" />
              <p className="text-sm text-emerald-100">
                {t('বাম পাশ থেকে একটি কথোপকথন নির্বাচন করুন', 'Select a conversation from the left')}
              </p>
            </div>
          ) : (
            <>
              {/* Thread Header */}
              <div className="px-4 py-3.5 border-b border-emerald-400/15 flex flex-wrap items-center justify-between gap-3 bg-[#04120d]/40">
                <div>
                  <div className="text-sm font-semibold text-white">{activeConv.customerName}</div>
                  <div className="text-xs text-emerald-300/70 flex items-center gap-2 mt-0.5">
                    <span>{getPlatformLabel(activeConv.platform, lang)}</span>
                    {activeConv.customerPhone && (
                      <>
                        <span>·</span>
                        <span className="font-mono-num flex items-center gap-1">
                          <Phone className="w-3 h-3" />
                          {activeConv.customerPhone}
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <button
                  onClick={handleToggleAI}
                  className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-colors cursor-pointer ${
                    activeConv.aiEnabled
                      ? 'bg-amber-500/20 text-amber-200 border border-amber-400/30 hover:bg-amber-500/30'
                      : 'bg-emerald-500 text-[#03120c] hover:bg-emerald-400'
                  }`}
                >
                  {activeConv.aiEnabled ? (
                    <>
                      <PauseCircle className="w-3.5 h-3.5" />
                      <span>{t('এআই পজ করে নিজে উত্তর দিন', 'Pause AI & Take Over')}</span>
                    </>
                  ) : (
                    <>
                      <PlayCircle className="w-3.5 h-3.5" />
                      <span>{t('এআই পুনরায় চালু করুন', 'Resume AI')}</span>
                    </>
                  )}
                </button>
              </div>

              {!activeConv.aiEnabled && (
                <div className="px-4 py-2 bg-amber-500/10 border-b border-amber-400/20 text-xs text-amber-200 flex items-center gap-2">
                  <UserCheck className="w-4 h-4 shrink-0" />
                  <span>
                    {t('এআই বর্তমানে পজ রয়েছে', 'AI is currently paused')} (
                    {activeConv.humanTakeoverReason || t('ম্যানুয়াল নিয়ন্ত্রণ', 'Manual takeover')})
                  </span>
                </div>
              )}

              {/* Messages */}
              <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-3.5">
                {activeConv.messages.map((msg) => {
                  const isCustomer = msg.sender === 'customer';
                  const attCount = msg.attachments?.length || 0;
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isCustomer ? 'items-start' : 'items-end'}`}
                    >
                      <div
                        className={`${attCount > 0 ? 'max-w-[92%]' : 'max-w-[85%]'} rounded-2xl px-4 py-2.5 space-y-2 ${
                          isCustomer
                            ? 'glass-surface text-emerald-50'
                            : msg.sender === 'ai'
                              ? 'bg-emerald-500/20 border border-emerald-400/30 text-emerald-50'
                              : 'bg-emerald-500 text-[#03120c] font-medium'
                        }`}
                      >
                        <div className="flex items-center gap-2 text-[10px] opacity-80">
                          {msg.sender === 'ai' && <Bot className="w-3 h-3" />}
                          <span>
                            {msg.sender === 'customer'
                              ? activeConv.customerName
                              : msg.sender === 'ai'
                                ? t('আলপনা এআই', 'Alpona AI')
                                : t('মানব প্রতিনিধি', 'Human Agent')}
                          </span>
                          <span>·</span>
                          <span className="font-mono-num">
                            {formatDateTimeLocale(msg.timestamp, lang)}
                          </span>
                        </div>

                        <p className="text-sm whitespace-pre-wrap leading-relaxed">{msg.text}</p>

                        {msg.attachments && attCount > 0 && (
                          <div
                            className={`grid gap-3 pt-1 ${
                              attCount === 1
                                ? 'grid-cols-1 max-w-sm'
                                : attCount > 4
                                  ? 'grid-cols-1 sm:grid-cols-2 max-h-[540px] overflow-y-auto pr-1'
                                  : 'grid-cols-1 sm:grid-cols-2'
                            }`}
                          >
                            {msg.attachments.map((att, idx) => (
                              <button
                                key={`${att.url}-${idx}`}
                                type="button"
                                onClick={() => setZoomedPhoto({ url: att.url, caption: att.caption })}
                                className="group relative text-left rounded-xl overflow-hidden border border-emerald-400/25 hover:border-emerald-400/55 bg-[#04100b] cursor-pointer"
                              >
                                <div className="aspect-[3/4] w-full overflow-hidden bg-[#061811]">
                                  <ProductImage
                                    src={att.url}
                                    alt={att.caption || 'Product'}
                                    className="w-full h-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.02]"
                                  />
                                </div>
                                <span className="absolute top-2.5 right-2.5 w-8 h-8 rounded-lg bg-black/65 text-white flex items-center justify-center border border-white/15 opacity-85 group-hover:opacity-100">
                                  <ZoomIn className="w-4 h-4" />
                                </span>
                                {att.caption && (
                                  <div className="px-2.5 py-1.5 text-xs text-emerald-100/90 truncate border-t border-emerald-400/10">
                                    {att.caption}
                                  </div>
                                )}
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Composer */}
              <form
                onSubmit={handleSendMessage}
                className="p-3.5 border-t border-emerald-400/15 bg-[#04100b]/60 space-y-2"
              >
                {selectedImageIds.length > 0 && (
                  <div className="text-xs text-emerald-300 flex items-center justify-between">
                    <span>
                      {t(
                        `${selectedImageIds.length}টি পণ্যের ছবি সংযুক্ত করা হয়েছে`,
                        `${selectedImageIds.length} product photos attached`
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedImageIds([])}
                      className="text-rose-300 hover:underline cursor-pointer"
                    >
                      {t('মুছুন', 'Clear')}
                    </button>
                  </div>
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setImagePickerOpen(true)}
                    className="p-2.5 rounded-xl glass-surface hover:border-emerald-400/40 text-emerald-200 cursor-pointer shrink-0"
                    title={t('প্রোডাক্ট সেন্টার থেকে ছবি পাঠান', 'Send photos from Product Center')}
                  >
                    <ImageIcon className="w-4 h-4" />
                  </button>
                  <input
                    type="text"
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    placeholder={t('ক্রেতাকে উত্তর লিখুন...', 'Write a reply to the customer...')}
                    className="flex-1 glass-input rounded-xl px-3.5 py-2.5 text-sm"
                  />
                  <button
                    type="submit"
                    disabled={sending || (!replyText.trim() && selectedImageIds.length === 0)}
                    className="flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03120c] font-semibold text-sm cursor-pointer disabled:opacity-50 shrink-0"
                  >
                    <Send className="w-4 h-4" />
                    <span>{t('পাঠান', 'Send')}</span>
                  </button>
                </div>
              </form>
            </>
          )}
        </div>

        {/* Right: Customer Context & AI State */}
        <div className="lg:col-span-3 glass-panel rounded-2xl p-4 flex flex-col gap-4 overflow-y-auto">
          <h3 className="text-sm font-semibold text-white pb-2.5 border-b border-emerald-400/15">
            {t('কথোপকথনের তথ্য ও অবস্থা', 'Conversation Details & State')}
          </h3>

          {!activeConv ? (
            <p className="text-xs text-emerald-300/65">
              {t('কোনো চ্যাট নির্বাচিত নয়।', 'No chat selected.')}
            </p>
          ) : (
            <div className="space-y-3 text-xs">
              <div className="glass-surface rounded-xl p-3">
                <div className="text-emerald-300/65">{t('আগ্রহী পণ্য', 'Product of Interest')}</div>
                <div className="text-white font-medium mt-0.5">
                  {activeConv.aiState.selectedProductName || t('এখনো নির্ধারিত নয়', 'Not set yet')}
                </div>
              </div>
              <div className="glass-surface rounded-xl p-3">
                <div className="text-emerald-300/65">{t('নির্বাচিত ডিজাইন', 'Selected Designs')}</div>
                <div className="text-emerald-200 mt-0.5">
                  {activeConv.aiState.selectedDesignLabels?.length
                    ? activeConv.aiState.selectedDesignLabels.join(', ')
                    : '—'}
                </div>
              </div>
              <div className="glass-surface rounded-xl p-3">
                <div className="text-emerald-300/65">{t('পরিমাণ', 'Quantity')}</div>
                <div className="text-white font-mono-num mt-0.5">
                  {activeConv.aiState.quantity
                    ? `${activeConv.aiState.quantity} ${t('পিস', 'pcs')}`
                    : '—'}
                </div>
              </div>
              <div className="glass-surface rounded-xl p-3">
                <div className="text-emerald-300/65">{t('ঠিকানা', 'Address')}</div>
                <div className="text-white mt-0.5">{activeConv.aiState.deliveryAddress || '—'}</div>
              </div>
              {activeConv.aiState.orderCreatedId && (
                <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/30 p-3 text-emerald-200">
                  {t('অর্ডার আইডি:', 'Order ID:')}{' '}
                  <span className="font-mono-num">{activeConv.aiState.orderCreatedId}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Product Image Picker Modal */}
      {imagePickerOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-2xl glass-panel rounded-2xl p-5 space-y-4">
            <div className="flex items-center justify-between pb-3 border-b border-emerald-400/15">
              <h3 className="text-base font-semibold text-white">
                {t('প্রোডাক্ট সেন্টার থেকে ছবি নির্বাচন করুন', 'Select Photos from Product Center')}
              </h3>
              <button
                onClick={() => setImagePickerOpen(false)}
                className="p-1.5 rounded-lg text-emerald-200 hover:bg-emerald-400/10 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <select
              value={pickerProductId}
              onChange={(e) => {
                setPickerProductId(e.target.value);
                setSelectedImageIds([]);
              }}
              className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
            >
              {products.map((p) => (
                <option key={p.id} value={p.id} className="bg-[#05100c]">
                  {p.name} ({p.images.length} {t('টি ছবি', 'photos')})
                </option>
              ))}
            </select>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 max-h-72 overflow-y-auto">
              {pickerProduct?.images.map((img) => {
                const chosen = selectedImageIds.includes(img.id);
                return (
                  <button
                    key={img.id}
                    type="button"
                    onClick={() =>
                      setSelectedImageIds((prev) =>
                        prev.includes(img.id)
                          ? prev.filter((x) => x !== img.id)
                          : [...prev, img.id]
                      )
                    }
                    className={`rounded-xl overflow-hidden border text-left transition-all cursor-pointer ${
                      chosen
                        ? 'border-emerald-400 ring-2 ring-emerald-400/40'
                        : 'border-emerald-400/15 opacity-85 hover:opacity-100'
                    }`}
                  >
                    <div className="aspect-[4/3] relative">
                      <ProductImage src={img.url} alt={img.designCode} />
                      {chosen && (
                        <span className="absolute top-2 right-2 w-6 h-6 rounded-full bg-emerald-500 text-[#03120c] flex items-center justify-center">
                          <Check className="w-4 h-4" />
                        </span>
                      )}
                    </div>
                    <div className="p-2 text-xs bg-[#04100b] text-emerald-100 truncate">
                      {img.designCode} · {img.colorName}
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-emerald-400/15">
              <button
                type="button"
                onClick={() => setImagePickerOpen(false)}
                className="px-4 py-2 rounded-xl glass-surface text-xs text-emerald-100 cursor-pointer"
              >
                {t('বন্ধ করুন', 'Close')}
              </button>
              <button
                type="button"
                onClick={() => handleSendMessage()}
                disabled={selectedImageIds.length === 0 || sending}
                className="px-4 py-2 rounded-xl bg-emerald-500 text-[#03120c] font-semibold text-xs cursor-pointer disabled:opacity-50"
              >
                {t(
                  `নির্বাচিত ছবি পাঠান (${selectedImageIds.length})`,
                  `Send Selected (${selectedImageIds.length})`
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {zoomedPhoto && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/85 backdrop-blur-sm"
          onClick={() => setZoomedPhoto(null)}
        >
          <div
            className="relative max-w-2xl w-full max-h-[90vh] flex flex-col rounded-2xl overflow-hidden glass-panel"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-emerald-400/15">
              <span className="text-sm font-medium text-white truncate">
                {zoomedPhoto.caption || t('পণ্যের ছবি', 'Product Photo')}
              </span>
              <button
                type="button"
                onClick={() => setZoomedPhoto(null)}
                className="p-1.5 rounded-lg text-emerald-200 hover:bg-emerald-400/15 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-auto bg-[#030d09] flex items-center justify-center p-3">
              <img
                src={zoomedPhoto.url}
                alt={zoomedPhoto.caption || 'Product'}
                referrerPolicy="no-referrer"
                className="max-h-[75vh] w-auto object-contain rounded-lg"
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
