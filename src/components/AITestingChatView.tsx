import { useEffect, useRef, useState, type ChangeEvent, type ClipboardEvent, type FormEvent } from 'react';
import {
  Send,
  RotateCcw,
  Database,
  Bot,
  User,
  CheckCircle2,
  Wrench,
  Mic,
  Square,
  ImagePlus,
  Check,
  X,
  ZoomIn,
} from 'lucide-react';
import type {
  ChatMessage,
  Conversation,
  MessageAttachment,
  Order,
  ToolTrace,
} from '../../shared/types';
import { apiFetch, formatBDT } from '../lib/api';
import { formatDateTimeLocale, useI18n } from '../lib/i18n';
import { syncWorkspaceSnapshotFromServer } from '../lib/localBackup';
import { ProductImage } from './ProductImage';

interface LocalUploadImage {
  id: string;
  previewUrl: string;
  mimeType: string;
  dataBase64: string;
  name: string;
}

async function resizeImageForChat(file: File): Promise<LocalUploadImage> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image'));
    reader.readAsDataURL(file);
  });
  try {
    const img = new Image();
    img.src = dataUrl;
    await new Promise<void>((res, rej) => {
      img.onload = () => res();
      img.onerror = () => rej();
    });
    const maxDim = 900;
    const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const outUrl = canvas.toDataURL('image/jpeg', 0.82);
      return {
        id: `up_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        previewUrl: outUrl,
        mimeType: 'image/jpeg',
        dataBase64: outUrl.split(',')[1] || '',
        name: file.name,
      };
    }
  } catch {
    // Fallback to raw image data URL
  }
  const [header, b64] = dataUrl.split(',');
  const mime = header?.match(/data:([^;]+)/)?.[1] || file.type || 'image/jpeg';
  return {
    id: `up_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    previewUrl: dataUrl,
    mimeType: mime,
    dataBase64: b64 || '',
    name: file.name,
  };
}

export function AITestingChatView() {
  const { lang, t } = useI18n();
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [recording, setRecording] = useState(false);
  const [selectedPhotos, setSelectedPhotos] = useState<MessageAttachment[]>([]);
  const [uploadedImages, setUploadedImages] = useState<LocalUploadImage[]>([]);
  const [lastOrder, setLastOrder] = useState<Order | null>(null);
  const [latestTraces, setLatestTraces] = useState<ToolTrace[]>([]);
  const [zoomedPhoto, setZoomedPhoto] = useState<MessageAttachment | null>(null);
  const [error, setError] = useState('');
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  const quickPrompts =
    lang === 'en'
      ? [
          'Where is your showroom and what are your contact numbers?',
          'Wholesale price koto? 12 pcs nile delivery charge koto porbe?',
          'Can I check the parcel in front of the rider? What is the return policy?',
          'Show me photos of your available three-piece products.',
          'Can I buy 1 piece for personal use or mixed designs for wholesale?',
          'My name is Kamal Hossain, phone 01712345678, address: Bogura. Confirm order.',
        ]
      : [
          'আপনাদের শোরুম কোথায় এবং যোগাযোগের নম্বর কী?',
          'Vai wholesale price koto? 12 pcs nile delivery charge koto porbe?',
          'রাইডারের সামনে মাল খুলে দেখে নেওয়া যাবে? রিটার্ন নিয়ম কী?',
          'আপনাদের স্টকে থাকা থ্রি-পিসের ছবি দেখান।',
          '১ পিস খুচরা নেওয়া যাবে নাকি মিক্স ডিজাইন করে নেওয়া যায়?',
          'আমার নাম কামাল হোসেন, ফোন 01712345678, ঠিকানা: স্টেশন রোড, বগুড়া। অর্ডার কনফার্ম করে দিন।',
        ];

  async function loadTestChat() {
    try {
      const res = await apiFetch<{ conversation: Conversation }>('/api/testing-chat');
      setConversation(res.conversation);
      const lastAi = [...res.conversation.messages].reverse().find((m) => m.sender === 'ai');
      if (lastAi?.toolTraces) setLatestTraces(lastAi.toolTraces);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('টেস্টিং চ্যাট লোড করা যায়নি।', 'Failed to load testing chat.')
      );
    }
  }

  useEffect(() => {
    loadTestChat();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [conversation?.messages.length, sending]);

  function togglePhotoSelection(att: MessageAttachment) {
    setSelectedPhotos((prev) => {
      const exists = prev.some((p) => p.url === att.url);
      if (exists) return prev.filter((p) => p.url !== att.url);
      if (prev.length >= 20) return prev;
      return [...prev, att];
    });
  }

  async function handleImagePick(e: ChangeEvent<HTMLInputElement>) {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList).slice(0, 10);
    e.target.value = '';
    const resized = await Promise.all(files.map((f) => resizeImageForChat(f)));
    setUploadedImages((prev) => [...prev, ...resized].slice(0, 10));
  }

  async function handleInputPaste(e: ClipboardEvent<HTMLInputElement>) {
    const items = Array.from(e.clipboardData?.items || []);
    const imageFiles = items
      .filter((item) => item.type.startsWith('image/'))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file))
      .slice(0, 10);
    if (imageFiles.length === 0) return;
    e.preventDefault();
    const resized = await Promise.all(imageFiles.map((f) => resizeImageForChat(f)));
    setUploadedImages((prev) => [...prev, ...resized].slice(0, 10));
  }

  async function sendMessage(textToSend: string) {
    const trimmed = textToSend.trim();
    const hasChosenPhotos = selectedPhotos.length > 0 || uploadedImages.length > 0;
    if ((!trimmed && !hasChosenPhotos) || sending) return;

    const chosenToSend = [...selectedPhotos];
    const uploadsToSend = [...uploadedImages];
    const displayText =
      trimmed ||
      t(
        `📷 এই ${chosenToSend.length + uploadsToSend.length}টি ছবি নিবো।`,
        `📷 I want these ${chosenToSend.length + uploadsToSend.length} photos.`
      );

    setSending(true);
    setError('');
    setInput('');
    setSelectedPhotos([]);
    setUploadedImages([]);

    const optimisticAtts: MessageAttachment[] = [
      ...chosenToSend,
      ...uploadsToSend.map((u) => ({
        type: 'image' as const,
        url: u.previewUrl,
        caption: u.name,
      })),
    ];

    const optimisticMsg: ChatMessage = {
      id: `temp_${Date.now()}`,
      conversationId: conversation?.id || 'conv_testing_sandbox',
      sender: 'customer',
      text: displayText,
      attachments: optimisticAtts.length > 0 ? optimisticAtts : undefined,
      timestamp: new Date().toISOString(),
    };
    setConversation((prev) =>
      prev
        ? { ...prev, messages: [...prev.messages, optimisticMsg] }
        : {
            id: 'conv_testing_sandbox',
            platform: 'testing',
            externalUserId: 'sandbox_tester',
            customerName: t('টেস্ট ক্রেতা (স্যান্ডবক্স)', 'Test Buyer (Sandbox)'),
            aiEnabled: true,
            unreadCount: 0,
            lastMessageText: displayText,
            lastMessageAt: optimisticMsg.timestamp,
            aiState: { selectedDesignIds: [], selectedDesignLabels: [] },
            messages: [optimisticMsg],
          }
    );

    try {
      const res = await apiFetch<{
        conversation: Conversation;
        toolTraces: ToolTrace[];
        createdOrder?: Order;
      }>('/api/testing-chat/message', {
        method: 'POST',
        body: JSON.stringify({
          text: displayText,
          selectedAttachments: chosenToSend.length > 0 ? chosenToSend : undefined,
          uploadedImages:
            uploadsToSend.length > 0
              ? uploadsToSend.map((u) => ({
                  mimeType: u.mimeType,
                  dataBase64: u.dataBase64,
                  name: u.name,
                }))
              : undefined,
        }),
      });
      setConversation(res.conversation);
      setLatestTraces(res.toolTraces || []);
      if (res.createdOrder) {
        setLastOrder(res.createdOrder);
        void syncWorkspaceSnapshotFromServer();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('এআই উত্তর তৈরি করতে ব্যর্থ হয়েছে।', 'Failed to generate AI reply.')
      );
      await loadTestChat();
    } finally {
      setSending(false);
    }
  }

  async function sendVoiceMessage(blob: Blob) {
    setSending(true);
    setError('');
    const mimeType = blob.type || 'audio/webm';
    const labelText = t('🎤 ভয়েস মেসেজ পাঠানো হয়েছে', '🎤 Voice message sent');

    const optimisticMsg: ChatMessage = {
      id: `temp_${Date.now()}`,
      conversationId: conversation?.id || 'conv_testing_sandbox',
      sender: 'customer',
      text: labelText,
      timestamp: new Date().toISOString(),
    };
    setConversation((prev) =>
      prev ? { ...prev, messages: [...prev.messages, optimisticMsg] } : prev
    );

    try {
      const arrayBuf = await blob.arrayBuffer();
      let binary = '';
      const bytes = new Uint8Array(arrayBuf);
      for (let i = 0; i < bytes.length; i++) {
        binary += String.fromCharCode(bytes[i]);
      }
      const audioBase64 = btoa(binary);

      const res = await apiFetch<{
        conversation: Conversation;
        toolTraces: ToolTrace[];
        createdOrder?: Order;
      }>('/api/testing-chat/message', {
        method: 'POST',
        body: JSON.stringify({
          text: labelText,
          audioBase64,
          audioMimeType: mimeType,
        }),
      });
      setConversation(res.conversation);
      setLatestTraces(res.toolTraces || []);
      if (res.createdOrder) {
        setLastOrder(res.createdOrder);
        void syncWorkspaceSnapshotFromServer();
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('ভয়েস মেসেজ প্রসেস করা যায়নি।', 'Failed to process voice message.')
      );
      await loadTestChat();
    } finally {
      setSending(false);
    }
  }

  async function toggleVoiceRecording() {
    if (recording) {
      mediaRecorderRef.current?.stop();
      setRecording(false);
      return;
    }

    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setError(t('এই ব্রাউজারে ভয়েস রেকর্ডিং সমর্থিত নয়।', 'Voice recording is not supported in this browser.'));
      return;
    }

    try {
      setError('');
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const recorder = new MediaRecorder(stream);
      audioChunksRef.current = [];

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((tr) => tr.stop());
        const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size > 0) {
          void sendVoiceMessage(blob);
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setRecording(true);
    } catch {
      setError(
        t(
          'মাইক্রোফোন অনুমতি পাওয়া যায়নি। ব্রাউজার থেকে মাইক্রোফোন অনুমোদন দিন।',
          'Microphone permission denied. Please allow microphone access.'
        )
      );
      setRecording(false);
    }
  }

  async function handleReset() {
    setError('');
    setLastOrder(null);
    setLatestTraces([]);
    setSelectedPhotos([]);
    setUploadedImages([]);
    const res = await apiFetch<{ conversation: Conversation }>('/api/testing-chat/reset', {
      method: 'POST',
    });
    setConversation(res.conversation);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    sendMessage(input);
  }

  const aiState = conversation?.aiState;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight">
            {t('এআই টেস্টিং চ্যাট', 'AI Testing Chat')}
          </h2>
          <p className="text-sm text-emerald-200/70 mt-0.5">
            {t(
              'মেসেঞ্জার ও হোয়াটসঅ্যাপে লাইভ করার আগে প্রোডাক্ট, ৩০টি করে ছবি ব্যাচ, দাম, ডেলিভারি ও অর্ডার কনফার্মেশন পরীক্ষা করুন',
              'Test product specs, 30-photo batches, pricing, delivery charges, and order confirmation before going live'
            )}
          </p>
        </div>
        <button
          onClick={handleReset}
          className="flex items-center gap-2 px-4 py-2 rounded-xl glass-surface hover:border-emerald-400/40 text-sm text-emerald-100 cursor-pointer"
        >
          <RotateCcw className="w-4 h-4" />
          <span>{t('নতুন টেস্ট শুরু করুন', 'Start New Test')}</span>
        </button>
      </div>

      {/* Quick test prompts */}
      <div className="flex flex-wrap gap-2">
        {quickPrompts.map((q) => (
          <button
            key={q}
            type="button"
            disabled={sending}
            onClick={() => sendMessage(q)}
            className="text-xs px-3 py-1.5 rounded-lg glass-surface hover:border-emerald-400/45 text-emerald-100 transition-colors cursor-pointer disabled:opacity-50"
          >
            {q}
          </button>
        ))}
      </div>

      {error && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-200">
          {error}
        </div>
      )}

      {lastOrder && (
        <div className="rounded-xl bg-emerald-500/15 border border-emerald-400/35 px-4 py-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-sm text-emerald-100">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <span>
              {t('টেস্ট থেকে বাস্তব অর্ডার তৈরি হয়েছে:', 'Real order created from test:')}{' '}
              <strong className="font-mono-num">{lastOrder.orderNumber}</strong> ·{' '}
              {t('মোট', 'Total')}{' '}
              <strong className="font-mono-num">{formatBDT(lastOrder.totalAmount)}</strong>
            </span>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Chat Column */}
        <div className="lg:col-span-7 glass-panel rounded-2xl flex flex-col h-[700px] overflow-hidden">
          <div ref={scrollRef} className="flex-1 overflow-y-auto p-5 space-y-4">
            {!conversation || conversation.messages.length === 0 ? (
              <div className="h-full flex flex-col items-center justify-center text-center px-6">
                <Bot className="w-10 h-10 text-emerald-400/70 mb-3" />
                <p className="text-base font-medium text-white">
                  {t('ক্রেতা হিসেবে এআই-এর সাথে কথা বলুন', 'Chat with AI as a wholesale buyer')}
                </p>
                <p className="text-xs text-emerald-300/70 mt-1 max-w-md">
                  {t(
                    'উপরের যেকোনো নমুনা প্রশ্নে ক্লিক করুন অথবা নিচে লিখুন — যেমন: "ভাই, জমজম থ্রিপিছের ছবি দেখান"',
                    'Click any quick prompt above or type below — e.g. "Show me photos of Zamzam three-piece"'
                  )}
                </p>
              </div>
            ) : (
              conversation.messages.map((msg) => {
                const isCustomer = msg.sender === 'customer';
                const attCount = msg.attachments?.length || 0;
                return (
                  <div
                    key={msg.id}
                    className={`flex gap-3 ${isCustomer ? 'justify-end' : 'justify-start'}`}
                  >
                    {!isCustomer && (
                      <div className="w-8 h-8 rounded-lg bg-emerald-500/20 border border-emerald-400/30 flex items-center justify-center shrink-0">
                        <Bot className="w-4 h-4 text-emerald-300" />
                      </div>
                    )}
                    <div
                      className={`${attCount > 0 ? 'max-w-[94%]' : 'max-w-[85%]'} rounded-2xl px-4 py-3 space-y-2.5 ${
                        isCustomer
                          ? 'bg-emerald-500 text-[#03120c] font-medium'
                          : 'glass-surface text-emerald-50'
                      }`}
                    >
                      <p className="text-sm whitespace-pre-wrap leading-relaxed">{msg.text}</p>

                      {msg.attachments && attCount > 0 && (
                        <div className="space-y-2.5 pt-1">
                          <div className="flex items-center justify-between gap-2 text-xs font-medium text-emerald-300/85 font-mono-num">
                            <span>
                              {t(`প্রেরিত ছবি: ${attCount}টি`, `Photos sent: ${attCount}`)}
                            </span>
                            {!isCustomer && (
                              <span className="text-[11px] text-amber-300/90">
                                {t('ছবিতে ক্লিক করে বাছাই করুন', 'Click photos to pick')}
                              </span>
                            )}
                          </div>
                          <div
                            className={`grid gap-3 ${
                              attCount === 1
                                ? 'grid-cols-1 max-w-sm'
                                : attCount > 4
                                  ? 'grid-cols-1 sm:grid-cols-2 max-h-[560px] overflow-y-auto pr-1'
                                  : 'grid-cols-1 sm:grid-cols-2'
                            }`}
                          >
                            {msg.attachments.map((att, idx) => {
                              const isSelected =
                                !isCustomer && selectedPhotos.some((p) => p.url === att.url);
                              return (
                                <div
                                  key={`${att.url}-${idx}`}
                                  className={`group relative rounded-xl overflow-hidden border transition-all bg-[#04100b] ${
                                    isSelected
                                      ? 'border-amber-400 ring-2 ring-amber-400/70'
                                      : 'border-emerald-400/25 hover:border-emerald-400/55'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    disabled={isCustomer}
                                    onClick={() => !isCustomer && togglePhotoSelection(att)}
                                    className={`block w-full text-left ${
                                      isCustomer ? 'cursor-default' : 'cursor-pointer'
                                    }`}
                                  >
                                    <div className="aspect-[3/4] w-full overflow-hidden bg-[#061811]">
                                      <ProductImage
                                        src={att.url}
                                        alt={att.caption || 'Product'}
                                        className="w-full h-full object-cover object-top transition-transform duration-200 group-hover:scale-[1.02]"
                                      />
                                    </div>
                                    {att.caption && (
                                      <div className="px-3 py-2 text-xs text-emerald-100/90 truncate border-t border-emerald-400/10">
                                        {att.caption}
                                      </div>
                                    )}
                                  </button>

                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setZoomedPhoto(att);
                                    }}
                                    title={t('বড় করে দেখুন', 'View full size')}
                                    className="absolute top-2.5 left-2.5 w-8 h-8 rounded-lg bg-black/65 hover:bg-black/85 text-white flex items-center justify-center border border-white/15 opacity-90 hover:opacity-100 transition-opacity cursor-pointer"
                                  >
                                    <ZoomIn className="w-4 h-4" />
                                  </button>

                                  {isSelected && (
                                    <span className="pointer-events-none absolute top-2.5 right-2.5 w-7 h-7 rounded-full bg-amber-400 text-[#03120c] flex items-center justify-center shadow-lg">
                                      <Check className="w-4 h-4 stroke-[3]" />
                                    </span>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div
                        className={`text-[10px] font-mono-num ${
                          isCustomer ? 'text-[#05291a]' : 'text-emerald-300/60'
                        }`}
                      >
                        {formatDateTimeLocale(msg.timestamp, lang)}
                      </div>
                    </div>
                    {isCustomer && (
                      <div className="w-8 h-8 rounded-lg bg-emerald-400/15 border border-emerald-400/25 flex items-center justify-center shrink-0">
                        <User className="w-4 h-4 text-emerald-200" />
                      </div>
                    )}
                  </div>
                );
              })
            )}

            {sending && (
              <div className="flex items-center gap-2.5 text-xs text-emerald-300/80">
                <Bot className="w-4 h-4 animate-bounce text-emerald-400" />
                <span>{t('এআই উত্তর তৈরি করছে...', 'AI is generating reply...')}</span>
              </div>
            )}
          </div>

          {(selectedPhotos.length > 0 || uploadedImages.length > 0) && (
            <div className="px-4 py-2.5 border-t border-emerald-400/15 bg-[#061811] flex items-center gap-2.5 overflow-x-auto">
              <span className="text-xs font-medium text-amber-300 shrink-0">
                {t(
                  `বাছাইকৃত (${selectedPhotos.length + uploadedImages.length}টি):`,
                  `Selected (${selectedPhotos.length + uploadedImages.length}):`
                )}
              </span>
              {selectedPhotos.map((p) => (
                <div
                  key={p.url}
                  className="relative w-11 h-11 rounded-lg overflow-hidden border border-amber-400/60 shrink-0"
                >
                  <ProductImage src={p.url} alt={p.caption || 'Selected'} />
                  <button
                    type="button"
                    onClick={() => togglePhotoSelection(p)}
                    className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-rose-500 text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              ))}
              {uploadedImages.map((u) => (
                <div
                  key={u.id}
                  className="relative w-11 h-11 rounded-lg overflow-hidden border border-emerald-400/60 shrink-0"
                >
                  <img src={u.previewUrl} alt={u.name} className="w-full h-full object-cover" />
                  <button
                    type="button"
                    onClick={() => setUploadedImages((prev) => prev.filter((x) => x.id !== u.id))}
                    className="absolute -top-0.5 -right-0.5 w-4 h-4 rounded-full bg-rose-500 text-white flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}

          <form
            onSubmit={handleSubmit}
            className="p-4 border-t border-emerald-400/15 flex items-center gap-2 bg-[#04100b]/60"
          >
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              multiple
              onChange={handleImagePick}
              className="hidden"
            />
            <button
              type="button"
              disabled={sending || recording}
              onClick={() => imageInputRef.current?.click()}
              title={t('পছন্দের ছবি যুক্ত করুন', 'Attach photos')}
              className="p-2.5 rounded-xl border glass-surface border-emerald-400/25 text-emerald-200 hover:border-emerald-400/50 transition-colors cursor-pointer disabled:opacity-50 shrink-0"
            >
              <ImagePlus className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={sending}
              onClick={toggleVoiceRecording}
              title={
                recording
                  ? t('রেকর্ডিং বন্ধ করে পাঠান', 'Stop & send voice')
                  : t('ভয়েস মেসেজ রেকর্ড করুন', 'Record voice message')
              }
              className={`p-2.5 rounded-xl border transition-colors cursor-pointer disabled:opacity-50 shrink-0 ${
                recording
                  ? 'bg-rose-500/20 border-rose-400 text-rose-300 animate-pulse'
                  : 'glass-surface border-emerald-400/25 text-emerald-200 hover:border-emerald-400/50'
              }`}
            >
              {recording ? <Square className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onPaste={handleInputPaste}
              disabled={sending || recording}
              placeholder={
                recording
                  ? t(
                      'ভয়েস রেকর্ড হচ্ছে... কথা বলা শেষ হলে লাল বাটনে চাপুন',
                      'Recording voice... click red button to send'
                    )
                  : selectedPhotos.length > 0 || uploadedImages.length > 0
                    ? t(
                        'লিখতে পারেন (যেমন: ১০ পিস, নাম/ঠিকানা/ফোন) অথবা সরাসরি পাঠান...',
                        'Optional note (e.g. 10 pcs, name/address/phone) or send photos...'
                      )
                    : t(
                        'ক্রেতার মতো লিখুন (যেমন: ছবি দেখান, দাম কত)...',
                        'Type a buyer question (e.g. Show photos, wholesale price)...'
                      )
              }
              className="flex-1 glass-input rounded-xl px-4 py-2.5 text-sm"
            />
            <button
              type="submit"
              disabled={
                sending ||
                recording ||
                (!input.trim() && selectedPhotos.length === 0 && uploadedImages.length === 0)
              }
              className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03120c] font-semibold text-sm cursor-pointer disabled:opacity-50 shrink-0"
            >
              <Send className="w-4 h-4" />
              <span>{t('পাঠান', 'Send')}</span>
            </button>
          </form>
        </div>

        {/* Right Inspector: Tool Traces + Persistent State */}
        <div className="lg:col-span-5 space-y-5">
          {/* Database & Tool Usage Inspector */}
          <div className="glass-panel rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-2 pb-2.5 border-b border-emerald-400/15">
              <Wrench className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">
                {t('ব্যবহৃত ডাটাবেস তথ্য ও এআই টুলস', 'Database Lookups & AI Tools Used')}
              </h3>
            </div>

            {latestTraces.length === 0 ? (
              <p className="text-xs text-emerald-300/65 py-3">
                {t(
                  'মেসেজ পাঠালে এআই প্রোডাক্ট সেন্টার ও অর্ডার ডাটাবেসের কোন কোন টুল ব্যবহার করেছে তা এখানে দেখাবে।',
                  'Send a message to inspect which Product Center & Order tools the AI called.'
                )}
              </p>
            ) : (
              <div className="space-y-2.5 max-h-60 overflow-y-auto pr-1">
                {latestTraces.map((tr, i) => (
                  <div key={i} className="glass-surface rounded-xl p-3 space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-mono-num font-semibold text-emerald-300">
                        {tr.toolName}
                      </span>
                      {tr.sourceRecordIds && tr.sourceRecordIds.length > 0 && (
                        <span className="text-[11px] font-mono-num text-emerald-200/60 truncate max-w-[140px]">
                          {tr.sourceRecordIds.length > 3
                            ? `${tr.sourceRecordIds.slice(0, 2).join(', ')} (+${tr.sourceRecordIds.length - 2})`
                            : tr.sourceRecordIds.join(', ')}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-emerald-100/90">{tr.resultSummary}</p>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Conversation Memory State */}
          <div className="glass-panel rounded-2xl p-5 space-y-3">
            <div className="flex items-center gap-2 pb-2.5 border-b border-emerald-400/15">
              <Database className="w-4 h-4 text-amber-300" />
              <h3 className="text-sm font-semibold text-white">
                {t('সংরক্ষিত কথোপকথন স্টেট (AI Memory)', 'Saved Conversation State (AI Memory)')}
              </h3>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="glass-surface rounded-xl p-3">
                <div className="text-emerald-300/65">{t('নির্বাচিত পণ্য', 'Selected Product')}</div>
                <div className="text-white font-medium mt-0.5 truncate">
                  {aiState?.selectedProductName || t('নির্ধারিত নয়', 'Not selected')}
                </div>
              </div>
              <div className="glass-surface rounded-xl p-3">
                <div className="text-emerald-300/65">{t('পরিমাণ', 'Quantity')}</div>
                <div className="text-white font-mono-num font-medium mt-0.5">
                  {aiState?.quantity
                    ? `${aiState.quantity} ${t('পিস', 'pcs')}`
                    : t('নির্ধারিত নয়', 'Not set')}
                </div>
              </div>
              <div className="glass-surface rounded-xl p-3 col-span-2">
                <div className="text-emerald-300/65">
                  {t('বাছাইকৃত ডিজাইনসমূহ', 'Selected Designs')}
                </div>
                <div className="text-emerald-200 mt-0.5">
                  {aiState?.selectedDesignLabels && aiState.selectedDesignLabels.length > 0
                    ? aiState.selectedDesignLabels.join(', ')
                    : t('এখনো বাছাই করা হয়নি', 'None selected yet')}
                </div>
              </div>
              <div className="glass-surface rounded-xl p-3">
                <div className="text-emerald-300/65">{t('ক্রেতার নাম', 'Customer Name')}</div>
                <div className="text-white mt-0.5">{aiState?.customerName || '—'}</div>
              </div>
              <div className="glass-surface rounded-xl p-3">
                <div className="text-emerald-300/65">{t('মোবাইল নম্বর', 'Phone Number')}</div>
                <div className="text-white font-mono-num mt-0.5">{aiState?.customerPhone || '—'}</div>
              </div>
              <div className="glass-surface rounded-xl p-3 col-span-2">
                <div className="text-emerald-300/65">{t('ডেলিভারি ঠিকানা', 'Delivery Address')}</div>
                <div className="text-white mt-0.5">{aiState?.deliveryAddress || '—'}</div>
              </div>
            </div>
          </div>
        </div>
      </div>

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
