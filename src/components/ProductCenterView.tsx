import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from 'react';
import {
  Plus,
  Search,
  Edit3,
  Trash2,
  Upload,
  ArrowUp,
  ArrowDown,
  X,
  ImagePlus,
  Film,
  RefreshCw,
  Power,
  FolderUp,
  LayoutGrid,
  List,
  Wand2,
  AlertTriangle,
} from 'lucide-react';
import type { Product, ProductImage as ProductImageType } from '../../shared/types';
import {
  apiFetch,
  formatBDT,
  uploadMediaFilesFast,
  type UploadedMediaFile,
} from '../lib/api';
import { useI18n } from '../lib/i18n';
import { syncWorkspaceSnapshotFromServer } from '../lib/localBackup';
import { ProductImage } from './ProductImage';

const EMPTY_FORM = {
  sku: '',
  name: '',
  category: 'জমজম থ্রি-পিস',
  wholesalePrice: 1150,
  minOrderQty: 6,
  stock: 100,
  fabric: '',
  quality: '',
  designDetails: '',
  colorInfo: '',
  offerInfo: '',
  deliveryInfo: '',
  description: '',
  active: true,
  videoUrl: '',
  images: [] as ProductImageType[],
};

function filterSupportedImages(files: FileList | File[]): File[] {
  const arr = Array.from(files);
  return arr.filter(
    (f) =>
      f.type.startsWith('image/') ||
      /\.(jpe?g|jfif|png|webp|avif|bmp|gif|heic|heif)$/i.test(f.name)
  );
}

export function ProductCenterView() {
  const { t } = useI18n();
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [editorOpen, setEditorOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_FORM });

  const [uploadingImages, setUploadingImages] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<{ done: number; total: number } | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [galleryMode, setGalleryMode] = useState<'compact' | 'detailed'>('compact');
  const [confirmClearAll, setConfirmClearAll] = useState(false);

  const [quickUploadTargetId, setQuickUploadTargetId] = useState<string | null>(null);
  const [quickUploadProgress, setQuickUploadProgress] = useState<{
    productId: string;
    done: number;
    total: number;
  } | null>(null);

  const [uploadingVideo, setUploadingVideo] = useState(false);
  const [saving, setSaving] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<Product | null>(null);
  const [deletingProduct, setDeletingProduct] = useState(false);
  const [error, setError] = useState('');

  const multiImageInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const quickCardInputRef = useRef<HTMLInputElement | null>(null);
  const quickUploadTargetIdRef = useRef<string | null>(null);
  const replaceImageInputRef = useRef<HTMLInputElement | null>(null);
  const replaceTargetIdxRef = useRef<number | null>(null);
  const videoInputRef = useRef<HTMLInputElement | null>(null);

const DRAFT_STORAGE_KEY = 'alpona_new_product_draft_v1';

  async function loadProducts() {
    setLoading(true);
    try {
      const res = await apiFetch<{ products: Product[] }>('/api/products');
      setProducts(res.products);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('পণ্য লোড করা যায়নি।', 'Failed to load products.')
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadProducts();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!editorOpen || editingId) return;
    if (!form.name.trim() && form.images.length === 0 && !form.sku.trim()) return;
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(form));
    } catch {
      // Ignore storage quota issues
    }
  }, [editorOpen, editingId, form]);

  function openNewProductModal() {
    setEditingId(null);
    let initialForm = { ...EMPTY_FORM, images: [] as ProductImageType[] };
    try {
      const savedDraft = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (savedDraft) {
        const parsed = JSON.parse(savedDraft) as typeof EMPTY_FORM;
        if (parsed && (parsed.name?.trim() || (parsed.images && parsed.images.length > 0))) {
          initialForm = { ...EMPTY_FORM, ...parsed, images: parsed.images || [] };
        }
      }
    } catch {
      // Ignore corrupt draft
    }
    setForm(initialForm);
    setConfirmClearAll(false);
    setGalleryMode(initialForm.images.length > 12 ? 'compact' : 'compact');
    setError('');
    setEditorOpen(true);
  }

  function clearNewDraft() {
    try {
      localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // Ignore
    }
    setForm({ ...EMPTY_FORM, images: [] });
  }

  function openEditModal(product: Product) {
    setEditingId(product.id);
    setForm({
      sku: product.sku,
      name: product.name,
      category: product.category,
      wholesalePrice: product.wholesalePrice,
      minOrderQty: product.minOrderQty,
      stock: product.stock,
      fabric: product.fabric,
      quality: product.quality,
      designDetails: product.designDetails,
      colorInfo: product.colorInfo,
      offerInfo: product.offerInfo,
      deliveryInfo: product.deliveryInfo,
      description: product.description,
      active: product.active,
      videoUrl: product.videoUrl || '',
      images: [...product.images].sort((a, b) => a.order - b.order),
    });
    setConfirmClearAll(false);
    setGalleryMode(product.images.length > 12 ? 'compact' : 'detailed');
    setError('');
    setEditorOpen(true);
  }

  function mapUploadedToImages(
    uploaded: UploadedMediaFile[],
    startIndex: number,
    skuPrefix: string
  ): ProductImageType[] {
    const cleanPrefix = (skuPrefix || 'DES').trim() || 'DES';
    return uploaded.map((u, idx) => ({
      id: `img_${Date.now()}_${startIndex + idx}_${Math.random().toString(36).slice(2, 6)}`,
      url: u.url,
      designCode: `${cleanPrefix}-${startIndex + idx + 1}`,
      colorName: '',
      caption: u.originalName.replace(/\.[^/.]+$/, ''),
      order: startIndex + idx,
    }));
  }

  async function processEditorFiles(rawFiles: File[]) {
    const validFiles = filterSupportedImages(rawFiles);
    if (validFiles.length === 0) {
      setError(t('শুধুমাত্র JPG, PNG বা WebP ছবি নির্বাচন করুন।', 'Please select JPG, PNG, or WebP images.'));
      return;
    }

    const remainingSlots = Math.max(0, 100 - form.images.length);
    if (remainingSlots === 0) {
      setError(t('প্রতিটি পণ্যে সর্বোচ্চ ১০০টি ছবি যুক্ত করা যাবে।', 'Max 100 photos allowed per product.'));
      return;
    }

    const selectedFiles = validFiles.slice(0, remainingSlots);
    setUploadingImages(true);
    setUploadProgress({ done: 0, total: selectedFiles.length });
    setError('');

    let runningCount = form.images.length;
    try {
      await uploadMediaFilesFast(selectedFiles, {
        onProgress: (done, total) => {
          setUploadProgress({ done, total });
        },
        onBatchUploaded: (batch) => {
          const batchStart = runningCount;
          runningCount += batch.length;
          setForm((prev) => {
            const mapped = mapUploadedToImages(batch, prev.images.length, prev.sku);
            const combined = [...prev.images, ...mapped].slice(0, 100);
            return {
              ...prev,
              images: combined.map((img, i) => ({ ...img, order: i })),
            };
          });
          if (batchStart + batch.length > 12) {
            setGalleryMode('compact');
          }
        },
        onPartialFailures: (failedCount) => {
          setError(
            t(
              `${failedCount}টি ছবি পড়া বা আপলোড করা যায়নি, বাকিগুলো সফলভাবে যুক্ত হয়েছে।`,
              `${failedCount} file(s) could not be processed; all remaining photos uploaded cleanly.`
            )
          );
        },
      });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('ছবি আপলোড করতে ব্যর্থ হয়েছে।', 'Failed to upload photos.')
      );
    } finally {
      setUploadingImages(false);
      setUploadProgress(null);
    }
  }

  async function handleMultiImageUpload(e: ChangeEvent<HTMLInputElement>) {
    const selectedRaw = e.target.files ? Array.from(e.target.files) : [];
    e.target.value = '';
    if (selectedRaw.length === 0) return;
    await processEditorFiles(selectedRaw);
  }

  async function handleDropFiles(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    if (uploadingImages) return;
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      await processEditorFiles(Array.from(e.dataTransfer.files));
    }
  }

  async function handleQuickCardUpload(e: ChangeEvent<HTMLInputElement>) {
    const selectedRaw = e.target.files ? Array.from(e.target.files) : [];
    const targetId = quickUploadTargetIdRef.current || quickUploadTargetId;
    e.target.value = '';
    if (selectedRaw.length === 0 || !targetId) return;

    const product = products.find((p) => p.id === targetId);
    if (!product) return;

    const validFiles = filterSupportedImages(selectedRaw);
    if (validFiles.length === 0) {
      setError(t('অনুগ্রহ করে ছবির ফাইল নির্বাচন করুন।', 'Please select valid image files.'));
      return;
    }

    const remainingSlots = Math.max(0, 100 - product.images.length);
    if (remainingSlots === 0) {
      setError(t('এই পণ্যে ইতোমধ্যে ১০০টি ছবি রয়েছে।', 'This product already has 100 photos.'));
      return;
    }

    const selectedFiles = validFiles.slice(0, remainingSlots);
    setQuickUploadProgress({ productId: targetId, done: 0, total: selectedFiles.length });
    setError('');

    try {
      const uploaded = await uploadMediaFilesFast(selectedFiles, {
        onProgress: (done, total) => {
          setQuickUploadProgress({ productId: targetId, done, total });
        },
      });
      const existingSorted = [...product.images].sort((a, b) => a.order - b.order);
      const newImages = mapUploadedToImages(uploaded, existingSorted.length, product.sku);
      const combined = [...existingSorted, ...newImages]
        .slice(0, 100)
        .map((img, i) => ({ ...img, order: i }));

      const res = await apiFetch<{ product: Product }>(`/api/products/${product.id}`, {
        method: 'PUT',
        body: JSON.stringify({ images: combined }),
      });
      setProducts((prev) => prev.map((p) => (p.id === product.id ? res.product : p)));
      await syncWorkspaceSnapshotFromServer();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('দ্রুত ছবি আপলোড ব্যর্থ হয়েছে।', 'Quick photo upload failed.')
      );
    } finally {
      quickUploadTargetIdRef.current = null;
      setQuickUploadTargetId(null);
      setQuickUploadProgress(null);
    }
  }

  async function handleReplaceImageFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    const targetIdx = replaceTargetIdxRef.current;
    e.target.value = '';
    if (!file || targetIdx === null) return;
    setUploadingImages(true);
    setError('');
    try {
      const uploaded = await uploadMediaFilesFast([file]);
      if (uploaded[0]) {
        setForm((prev) => {
          const updated = [...prev.images];
          if (updated[targetIdx]) {
            updated[targetIdx] = {
              ...updated[targetIdx],
              url: uploaded[0].url,
            };
          }
          return { ...prev, images: updated };
        });
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('ছবি পরিবর্তন করতে সমস্যা হয়েছে।', 'Failed to replace photo.')
      );
    } finally {
      setUploadingImages(false);
      replaceTargetIdxRef.current = null;
    }
  }

  async function handleVideoUpload(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingVideo(true);
    setError('');
    try {
      const uploaded = await uploadMediaFilesFast([file]);
      if (uploaded[0]) {
        setForm((prev) => ({ ...prev, videoUrl: uploaded[0].url }));
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('ভিডিও আপলোড ব্যর্থ হয়েছে।', 'Failed to upload video.')
      );
    } finally {
      setUploadingVideo(false);
    }
  }

  function handleAutoNumberCodes() {
    const prefix = (form.sku || 'DES').trim() || 'DES';
    setForm((prev) => ({
      ...prev,
      images: prev.images.map((img, i) => ({
        ...img,
        designCode: `${prefix}-${i + 1}`,
        order: i,
      })),
    }));
  }

  function moveImage(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= form.images.length) return;
    setForm((prev) => {
      const arr = [...prev.images];
      const temp = arr[index];
      arr[index] = arr[target];
      arr[target] = temp;
      return {
        ...prev,
        images: arr.map((img, i) => ({ ...img, order: i })),
      };
    });
  }

  function removeImage(index: number) {
    setForm((prev) => ({
      ...prev,
      images: prev.images
        .filter((_, idx) => idx !== index)
        .map((img, i) => ({ ...img, order: i })),
    }));
  }

  async function handleSaveProduct(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    setError('');
    try {
      const payload = {
        ...form,
        wholesalePrice: Number(form.wholesalePrice),
        minOrderQty: Number(form.minOrderQty),
        stock: Number(form.stock),
        images: form.images.map((img, i) => ({ ...img, order: i })),
      };

      if (editingId) {
        const res = await apiFetch<{ product: Product }>(`/api/products/${editingId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        setProducts((prev) => prev.map((p) => (p.id === editingId ? res.product : p)));
      } else {
        const res = await apiFetch<{ product: Product }>('/api/products', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        setProducts((prev) => [res.product, ...prev]);
        try {
          localStorage.removeItem(DRAFT_STORAGE_KEY);
        } catch {
          // Ignore
        }
      }
      await syncWorkspaceSnapshotFromServer();
      setEditorOpen(false);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('পণ্য সংরক্ষণ করা যায়নি।', 'Failed to save product.')
      );
    } finally {
      setSaving(false);
    }
  }

  async function handleToggleActive(product: Product) {
    try {
      const res = await apiFetch<{ product: Product }>(`/api/products/${product.id}`, {
        method: 'PUT',
        body: JSON.stringify({ active: !product.active }),
      });
      setProducts((prev) => prev.map((p) => (p.id === product.id ? res.product : p)));
      await syncWorkspaceSnapshotFromServer();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : t('স্ট্যাটাস পরিবর্তন করা যায়নি।', 'Failed to update status.')
      );
    }
  }

  async function confirmDeleteProduct() {
    if (!deleteTarget) return;
    setDeletingProduct(true);
    setError('');
    try {
      await apiFetch(`/api/products/${deleteTarget.id}`, { method: 'DELETE' });
      setProducts((prev) => prev.filter((p) => p.id !== deleteTarget.id));
      setDeleteTarget(null);
      await syncWorkspaceSnapshotFromServer({ allowDeleteAllProducts: true });
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t('পণ্য মুছে ফেলা যায়নি।', 'Failed to delete product.')
      );
    } finally {
      setDeletingProduct(false);
    }
  }

  const filteredProducts = products.filter((p) => {
    if (statusFilter === 'active' && !p.active) return false;
    if (statusFilter === 'inactive' && p.active) return false;
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      p.category.toLowerCase().includes(q) ||
      p.fabric.toLowerCase().includes(q)
    );
  });

  const progressPct = uploadProgress
    ? Math.round((uploadProgress.done / Math.max(1, uploadProgress.total)) * 100)
    : 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-bold text-white tracking-tight">
            {t('প্রোডাক্ট সেন্টার', 'Product Center')}
          </h2>
          <p className="text-sm text-emerald-200/70 mt-0.5">
            {t(
              'এআই-এর প্রধান জ্ঞানভান্ডার — এক ক্লিকে বা ড্র্যাগ-অ্যান্ড-ড্রপে প্রতিটি পণ্যে ১০০টি পর্যন্ত ছবি দ্রুত যোগ করুন',
              'Primary AI catalog — easily bulk-upload up to 100 photos per product in seconds'
            )}
          </p>
        </div>
        <button
          onClick={openNewProductModal}
          className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03120c] font-semibold text-sm transition-colors cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>{t('নতুন পণ্য যোগ করুন', 'Add Product')}</span>
        </button>
      </div>

      {/* Filter & Search Bar */}
      <div className="glass-panel rounded-2xl p-4 flex flex-wrap items-center justify-between gap-4">
        <div className="relative flex-1 min-w-[240px] max-w-md">
          <Search className="w-4 h-4 text-emerald-400/70 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t(
              'পণ্যের নাম, SKU, কাপড় বা ক্যাটাগরি খুঁজুন...',
              'Search product name, SKU, fabric, or category...'
            )}
            className="w-full glass-input rounded-xl pl-10 pr-4 py-2 text-sm"
          />
        </div>

        <div className="flex items-center gap-1 p-1 bg-[#04100b] rounded-xl border border-emerald-400/15">
          {[
            { id: 'all', label: `${t('সব', 'All')} (${products.length})` },
            {
              id: 'active',
              label: `${t('সক্রিয়', 'Active')} (${products.filter((p) => p.active).length})`,
            },
            {
              id: 'inactive',
              label: `${t('নিষ্ক্রিয়', 'Inactive')} (${products.filter((p) => !p.active).length})`,
            },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setStatusFilter(tab.id as 'all' | 'active' | 'inactive')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                statusFilter === tab.id
                  ? 'bg-emerald-500 text-[#03120c]'
                  : 'text-emerald-200/75 hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {error && !editorOpen && (
        <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-200 flex flex-wrap items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => {
              setError('');
              void loadProducts();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-xs font-semibold text-rose-100 cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{t('পুনরায় লোড করুন', 'Reload')}</span>
          </button>
        </div>
      )}

      {/* Product Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="glass-panel rounded-2xl h-80 animate-pulse" />
          ))}
        </div>
      ) : filteredProducts.length === 0 && error ? (
        <div className="glass-panel rounded-2xl p-12 text-center">
          <p className="text-base text-rose-200 font-medium">
            {t('প্রোডাক্ট লোড করতে সমস্যা হয়েছে', 'Could not load products')}
          </p>
          <p className="text-sm text-emerald-300/70 mt-1">{error}</p>
          <button
            type="button"
            onClick={() => {
              setError('');
              void loadProducts();
            }}
            className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 text-[#03120c] font-semibold text-sm cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
            <span>{t('আবার চেষ্টা করুন', 'Try Again')}</span>
          </button>
        </div>
      ) : filteredProducts.length === 0 ? (
        <div className="glass-panel rounded-2xl p-12 text-center">
          <p className="text-base text-emerald-100 font-medium">
            {t('কোনো পণ্য পাওয়া যায়নি', 'No products found')}
          </p>
          <p className="text-sm text-emerald-300/65 mt-1">
            {t(
              'নতুন থ্রি-পিস পণ্য যুক্ত করুন যাতে এআই কাস্টমারদের সাথে কথা বলতে ও ছবি পাঠাতে পারে।',
              'Add wholesale three-piece products so AI can share accurate details and photos.'
            )}
          </p>
          <button
            onClick={openNewProductModal}
            className="mt-4 inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-500 text-[#03120c] font-semibold text-sm cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>{t('প্রথম পণ্য যোগ করুন', 'Add First Product')}</span>
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {filteredProducts.map((product) => {
            const isQuickUploading = quickUploadProgress?.productId === product.id;
            return (
              <div
                key={product.id}
                className="glass-panel rounded-2xl overflow-hidden flex flex-col justify-between"
              >
                <div>
                  <div className="relative aspect-[4/3] bg-[#04100b] overflow-hidden">
                    <ProductImage
                      src={product.images[0]?.url}
                      alt={product.name}
                      fallbackLabel={product.name}
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent pointer-events-none" />
                    <div className="absolute bottom-3 left-4 right-4 flex items-end justify-between gap-2">
                      <div className="text-xs text-emerald-100/90 font-mono-num">
                        {product.sku} · {product.images.length}/100 {t('ছবি', 'photos')}
                      </div>
                      <span
                        className={`text-xs font-medium ${
                          product.active ? 'text-emerald-300' : 'text-rose-300'
                        }`}
                      >
                        {product.active ? t('সক্রিয়', 'Active') : t('নিষ্ক্রিয়', 'Inactive')}
                      </span>
                    </div>
                  </div>

                  <div className="p-5 space-y-3">
                    <div>
                      <div className="text-xs text-emerald-300/70">
                        {product.category} · {t('সর্বনিম্ন', 'MOQ')} {product.minOrderQty}{' '}
                        {t('পিস', 'pcs')}
                      </div>
                      <h3 className="text-base font-semibold text-white mt-0.5 line-clamp-1">
                        {product.name}
                      </h3>
                    </div>

                    <div className="flex items-baseline justify-between pt-2 border-t border-emerald-400/10">
                      <div>
                        <span className="text-xs text-emerald-300/65 block">
                          {t('পাইকারি মূল্য', 'Wholesale Price')}
                        </span>
                        <span className="text-lg font-bold text-amber-300 font-mono-num">
                          {formatBDT(product.wholesalePrice)}
                        </span>
                      </div>
                      <div className="text-right">
                        <span className="text-xs text-emerald-300/65 block">
                          {t('বর্তমান স্টক', 'Available Stock')}
                        </span>
                        <span
                          className={`text-sm font-semibold font-mono-num ${
                            product.stock > 20 ? 'text-emerald-300' : 'text-amber-300'
                          }`}
                        >
                          {product.stock} {t('পিস', 'pcs')}
                        </span>
                      </div>
                    </div>

                    <p className="text-xs text-emerald-200/70 line-clamp-2 leading-relaxed">
                      {product.fabric} · {product.quality}
                    </p>

                    {isQuickUploading && quickUploadProgress && (
                      <div className="space-y-1 pt-1">
                        <div className="flex justify-between text-[11px] text-emerald-300 font-mono-num">
                          <span>{t('দ্রুত আপলোড হচ্ছে...', 'Fast uploading...')}</span>
                          <span>
                            {quickUploadProgress.done}/{quickUploadProgress.total}
                          </span>
                        </div>
                        <div className="h-1.5 rounded-full bg-[#04100b] overflow-hidden">
                          <div
                            className="h-full bg-[#34f5a4] transition-all duration-200"
                            style={{
                              width: `${Math.round(
                                (quickUploadProgress.done /
                                  Math.max(1, quickUploadProgress.total)) *
                                  100
                              )}%`,
                            }}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                </div>

                <div className="px-5 py-3.5 border-t border-emerald-400/10 flex items-center justify-between gap-2 bg-[#04120d]/40">
                  <button
                    onClick={() => handleToggleActive(product)}
                    className="flex items-center gap-1.5 text-xs text-emerald-200/80 hover:text-white cursor-pointer"
                  >
                    <Power className="w-3.5 h-3.5" />
                    <span>
                      {product.active ? t('নিষ্ক্রিয়', 'Deactivate') : t('সক্রিয়', 'Activate')}
                    </span>
                  </button>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={isQuickUploading || product.images.length >= 100}
                      onClick={() => {
                        quickUploadTargetIdRef.current = product.id;
                        setQuickUploadTargetId(product.id);
                        quickCardInputRef.current?.click();
                      }}
                      className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/30 text-xs font-medium text-emerald-200 cursor-pointer disabled:opacity-40"
                      title={t(
                        'এই পণ্যে সরাসরি আরও ছবি যোগ করুন',
                        'Quickly add more photos to this product'
                      )}
                    >
                      <ImagePlus className="w-3.5 h-3.5" />
                      <span>{t('+ ছবি', '+ Photos')}</span>
                    </button>
                    <button
                      onClick={() => openEditModal(product)}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg glass-surface hover:border-emerald-400/40 text-xs text-emerald-100 cursor-pointer"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>{t('এডিট', 'Edit')}</span>
                    </button>
                    <button
                      onClick={() => setDeleteTarget(product)}
                      className="p-1.5 rounded-lg text-rose-300/75 hover:text-rose-200 hover:bg-rose-500/15 transition-colors cursor-pointer"
                      title={t('পণ্য মুছুন', 'Delete Product')}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Hidden inputs for bulk upload, folder upload, quick card upload, & replace */}
      <input
        ref={multiImageInputRef}
        type="file"
        multiple
        accept="image/*"
        onChange={handleMultiImageUpload}
        className="hidden"
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        accept="image/*"
        onChange={handleMultiImageUpload}
        className="hidden"
      />
      <input
        ref={quickCardInputRef}
        type="file"
        multiple
        accept="image/*"
        onChange={handleQuickCardUpload}
        className="hidden"
      />
      <input
        ref={replaceImageInputRef}
        type="file"
        accept="image/*"
        onChange={handleReplaceImageFile}
        className="hidden"
      />
      <input
        ref={videoInputRef}
        type="file"
        accept="video/mp4,video/webm"
        onChange={handleVideoUpload}
        className="hidden"
      />

      {/* Product Create / Edit Modal */}
      {editorOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-5xl max-h-[92vh] overflow-y-auto glass-panel rounded-2xl p-6 shadow-2xl">
            <div className="flex items-center justify-between pb-4 border-b border-emerald-400/15">
              <div>
                <h3 className="text-lg font-bold text-white">
                  {editingId
                    ? t('পণ্য ও ডিজাইন সম্পাদনা', 'Edit Product & Designs')
                    : t('নতুন পাইকারি পণ্য যোগ করুন', 'Add New Wholesale Product')}
                </h3>
                <p className="text-xs text-emerald-300/70 mt-0.5">
                  {t(
                    'অটো-কম্প্রেশন ও প্যারালাল ব্যাচ আপলোডের মাধ্যমে একসাথে ১০০টি ছবি কয়েক সেকেন্ডেই যোগ করুন',
                    'Auto-compressed parallel batch upload lets you add up to 100 photos in seconds'
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                {!editingId && (form.name.trim() || form.images.length > 0) && (
                  <button
                    type="button"
                    onClick={clearNewDraft}
                    className="px-3 py-1.5 rounded-lg glass-surface text-xs text-amber-200 hover:border-amber-400/40 cursor-pointer"
                  >
                    {t('ফর্ম রিসেট', 'Reset Form')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="p-2 rounded-xl text-emerald-200/70 hover:text-white hover:bg-emerald-400/10 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {error && (
              <div className="mt-4 rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-200">
                {error}
              </div>
            )}

            <form onSubmit={handleSaveProduct} className="mt-5 space-y-6">
              {/* Multi-Image Fast Bulk Uploader FIRST or prominent? Keep info + uploader clean */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                    {t('পণ্যের নাম *', 'Product Name *')}
                  </label>
                  <input
                    type="text"
                    required
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    placeholder={t(
                      'যেমন: জমজম সুইস কটন থ্রি-পিস',
                      'e.g. Zamzam Swiss Cotton Three-Piece'
                    )}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                    {t('ইউনিক প্রোডাক্ট আইডি / SKU', 'Unique Product ID / SKU')}
                  </label>
                  <input
                    type="text"
                    value={form.sku}
                    onChange={(e) => setForm({ ...form, sku: e.target.value })}
                    placeholder="ALP-ZM-101"
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                    {t('ক্যাটাগরি', 'Category')}
                  </label>
                  <input
                    type="text"
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value })}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                    {t('পাইকারি দাম (টাকা) *', 'Wholesale Price (BDT) *')}
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={form.wholesalePrice}
                    onChange={(e) => setForm({ ...form, wholesalePrice: Number(e.target.value) })}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                    {t('সর্বনিম্ন অর্ডার (MOQ) *', 'Minimum Order (MOQ) *')}
                  </label>
                  <input
                    type="number"
                    required
                    min={1}
                    value={form.minOrderQty}
                    onChange={(e) => setForm({ ...form, minOrderQty: Number(e.target.value) })}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                    {t('উপলব্ধ স্টক (পিস) *', 'Available Stock (pcs) *')}
                  </label>
                  <input
                    type="number"
                    required
                    min={0}
                    value={form.stock}
                    onChange={(e) => setForm({ ...form, stock: Number(e.target.value) })}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm font-mono-num"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                    {t('কাপড়ের তথ্য (Fabric)', 'Fabric Details')}
                  </label>
                  <input
                    type="text"
                    value={form.fabric}
                    onChange={(e) => setForm({ ...form, fabric: e.target.value })}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                    {t('মানের তথ্য (Quality)', 'Quality Grade')}
                  </label>
                  <input
                    type="text"
                    value={form.quality}
                    onChange={(e) => setForm({ ...form, quality: e.target.value })}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                    {t('রঙের তথ্য (Colors)', 'Color Info')}
                  </label>
                  <input
                    type="text"
                    value={form.colorInfo}
                    onChange={(e) => setForm({ ...form, colorInfo: e.target.value })}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                    {t('অফার তথ্য (Offers)', 'Offer Info')}
                  </label>
                  <input
                    type="text"
                    value={form.offerInfo}
                    onChange={(e) => setForm({ ...form, offerInfo: e.target.value })}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                    {t('ডিজাইনের বিবরণ', 'Design Details')}
                  </label>
                  <input
                    type="text"
                    value={form.designDetails}
                    onChange={(e) => setForm({ ...form, designDetails: e.target.value })}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                    {t('ডেলিভারি তথ্য', 'Delivery Info')}
                  </label>
                  <input
                    type="text"
                    value={form.deliveryInfo}
                    onChange={(e) => setForm({ ...form, deliveryInfo: e.target.value })}
                    className="w-full glass-input rounded-xl px-3.5 py-2.5 text-sm"
                  />
                </div>
                <div className="sm:col-span-3">
                  <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                    {t('পণ্যের বিস্তারিত বিবরণ', 'Full Product Description')}
                  </label>
                  <textarea
                    rows={2}
                    value={form.description}
                    onChange={(e) => setForm({ ...form, description: e.target.value })}
                    className="w-full glass-input rounded-xl px-3.5 py-2 text-sm"
                  />
                </div>
              </div>

              {/* Fast 100-Image Drag & Drop + Batch Uploader */}
              <div className="pt-4 border-t border-emerald-400/15 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="text-sm font-semibold text-white">
                      {t(
                        `পণ্যের ও ডিজাইনের ছবিসমূহ (${form.images.length}/১০০)`,
                        `Product & Design Photos (${form.images.length}/100)`
                      )}
                    </h4>
                    <p className="text-xs text-emerald-300/65">
                      {t(
                        'ছবি বা পুরো ফোল্ডার ড্র্যাগ করে ছাড়ুন অথবা বাটনে ক্লিক করে একসাথে ১০০টি ছবি দ্রুত আপলোড করুন',
                        'Drag & drop photos or pick an entire folder to batch-upload up to 100 images fast'
                      )}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={uploadingImages || form.images.length >= 100}
                      onClick={() => multiImageInputRef.current?.click()}
                      className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03120c] text-xs font-semibold cursor-pointer disabled:opacity-50"
                    >
                      <ImagePlus className="w-4 h-4" />
                      <span>{t('ছবি সিলেক্ট (১–১০০)', 'Select Photos (1–100)')}</span>
                    </button>

                    <button
                      type="button"
                      disabled={uploadingImages || form.images.length >= 100}
                      onClick={() => folderInputRef.current?.click()}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-xl glass-surface hover:border-emerald-400/40 text-xs font-medium text-emerald-100 cursor-pointer disabled:opacity-50"
                    >
                      <FolderUp className="w-4 h-4" />
                      <span>{t('ফোল্ডার আপলোড', 'Upload Folder')}</span>
                    </button>
                  </div>
                </div>

                {/* Dropzone */}
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setIsDragging(true);
                  }}
                  onDragLeave={(e) => {
                    e.preventDefault();
                    setIsDragging(false);
                  }}
                  onDrop={handleDropFiles}
                  onClick={() => {
                    if (!uploadingImages && form.images.length < 100) {
                      multiImageInputRef.current?.click();
                    }
                  }}
                  className={`border-2 border-dashed rounded-2xl p-5 text-center transition-colors cursor-pointer ${
                    isDragging
                      ? 'border-[#34f5a4] bg-[#34f5a4]/10'
                      : 'border-emerald-400/30 hover:bg-emerald-400/5'
                  }`}
                >
                  {uploadingImages && uploadProgress ? (
                    <div className="space-y-2 max-w-md mx-auto">
                      <div className="flex items-center justify-between text-xs font-semibold text-emerald-200 font-mono-num">
                        <span>
                          {t(
                            `দ্রুত ব্যাচ আপলোড হচ্ছে: ${uploadProgress.done}/${uploadProgress.total} ছবি`,
                            `Fast batch uploading: ${uploadProgress.done}/${uploadProgress.total} photos`
                          )}
                        </span>
                        <span>{progressPct}%</span>
                      </div>
                      <div className="h-2 rounded-full bg-[#04100b] overflow-hidden border border-emerald-400/20">
                        <div
                          className="h-full bg-[#34f5a4] transition-all duration-200"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col sm:flex-row items-center justify-center gap-3">
                      <Upload className="w-6 h-6 text-[#34f5a4] shrink-0" />
                      <div className="text-left">
                        <div className="text-sm font-medium text-emerald-50">
                          {t(
                            'এখানে ১০০টি পর্যন্ত ছবি ড্র্যাগ করে ছাড়ুন বা ক্লিক করুন',
                            'Drag & drop up to 100 images here, or click to browse'
                          )}
                        </div>
                        <div className="text-xs text-emerald-300/65">
                          {t(
                            'বড় ছবি স্বয়ংক্রিয়ভাবে WebP-তে অপটিমাইজ হয়ে কয়েক সেকেন্ডেই আপলোড হবে',
                            'Large photos are auto-optimized to WebP and uploaded concurrently in seconds'
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* Gallery Management Toolbar & Preview */}
                {form.images.length > 0 && (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 bg-[#04120d]/60 rounded-xl px-3 py-2 border border-emerald-400/15">
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleAutoNumberCodes}
                          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg glass-surface hover:border-emerald-400/40 text-xs text-emerald-100 cursor-pointer"
                        >
                          <Wand2 className="w-3.5 h-3.5 text-[#f5c451]" />
                          <span>{t('অটো ডিজাইন কোড সাজান', 'Auto-Number Codes')}</span>
                        </button>

                        {!confirmClearAll ? (
                          <button
                            type="button"
                            onClick={() => setConfirmClearAll(true)}
                            className="px-2.5 py-1.5 rounded-lg text-xs text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                          >
                            {t('সব ছবি মুছুন', 'Clear All')}
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                setForm((prev) => ({ ...prev, images: [] }));
                                setConfirmClearAll(false);
                              }}
                              className="px-2.5 py-1 rounded-lg bg-rose-500 text-white text-xs font-semibold cursor-pointer"
                            >
                              {t('নিশ্চিত মুছুন', 'Confirm Clear')}
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmClearAll(false)}
                              className="px-2 py-1 rounded-lg glass-surface text-xs text-emerald-100 cursor-pointer"
                            >
                              {t('না', 'Cancel')}
                            </button>
                          </div>
                        )}
                      </div>

                      <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#04100b] border border-emerald-400/15">
                        <button
                          type="button"
                          onClick={() => setGalleryMode('compact')}
                          className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs cursor-pointer ${
                            galleryMode === 'compact'
                              ? 'bg-emerald-500 text-[#03120c] font-semibold'
                              : 'text-emerald-200/75 hover:text-white'
                          }`}
                        >
                          <LayoutGrid className="w-3.5 h-3.5" />
                          <span>{t('কম্প্যাক্ট গ্রিড', 'Compact Grid')}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setGalleryMode('detailed')}
                          className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-xs cursor-pointer ${
                            galleryMode === 'detailed'
                              ? 'bg-emerald-500 text-[#03120c] font-semibold'
                              : 'text-emerald-200/75 hover:text-white'
                          }`}
                        >
                          <List className="w-3.5 h-3.5" />
                          <span>{t('বিস্তারিত এডিট', 'Detailed Edit')}</span>
                        </button>
                      </div>
                    </div>

                    {galleryMode === 'compact' ? (
                      <div className="grid grid-cols-3 sm:grid-cols-5 md:grid-cols-6 gap-2.5 max-h-80 overflow-y-auto pr-1">
                        {form.images.map((img, idx) => (
                          <div
                            key={img.id}
                            className="glass-surface rounded-xl overflow-hidden group relative"
                          >
                            <div className="aspect-square relative">
                              <ProductImage src={img.url} alt={img.designCode} />
                              <span className="absolute top-1 left-1 bg-black/75 text-[10px] font-mono-num px-1.5 py-0.5 rounded text-emerald-200">
                                #{idx + 1}
                              </span>
                              <button
                                type="button"
                                onClick={() => removeImage(idx)}
                                className="absolute top-1 right-1 p-1 rounded-md bg-black/75 text-rose-300 hover:bg-rose-500 hover:text-white transition-colors cursor-pointer"
                                title={t('ছবি মুছুন', 'Delete Photo')}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            </div>
                            <div className="px-2 py-1 text-[10px] font-mono-num text-emerald-100 truncate bg-[#04100b]">
                              {img.designCode}
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 max-h-80 overflow-y-auto pr-1">
                        {form.images.map((img, idx) => (
                          <div
                            key={img.id}
                            className="glass-surface rounded-xl p-2.5 flex items-start gap-3"
                          >
                            <div className="w-20 h-20 rounded-lg overflow-hidden shrink-0 border border-emerald-400/15 relative">
                              <ProductImage src={img.url} alt={img.designCode} />
                              <span className="absolute top-1 left-1 bg-black/75 text-[10px] font-mono-num px-1.5 py-0.5 rounded text-emerald-200">
                                #{idx + 1}
                              </span>
                            </div>
                            <div className="flex-1 min-w-0 space-y-1.5">
                              <input
                                type="text"
                                value={img.designCode}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setForm((prev) => {
                                    const arr = [...prev.images];
                                    arr[idx] = { ...arr[idx], designCode: val };
                                    return { ...prev, images: arr };
                                  });
                                }}
                                placeholder={t('ডিজাইন কোড', 'Design Code')}
                                className="w-full glass-input rounded-lg px-2 py-1 text-xs font-mono-num"
                              />
                              <input
                                type="text"
                                value={img.colorName}
                                onChange={(e) => {
                                  const val = e.target.value;
                                  setForm((prev) => {
                                    const arr = [...prev.images];
                                    arr[idx] = { ...arr[idx], colorName: val };
                                    return { ...prev, images: arr };
                                  });
                                }}
                                placeholder={t('রঙের নাম', 'Color Name')}
                                className="w-full glass-input rounded-lg px-2 py-1 text-xs"
                              />
                              <div className="flex items-center justify-between pt-1">
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => moveImage(idx, -1)}
                                    disabled={idx === 0}
                                    className="p-1 rounded bg-emerald-400/10 text-emerald-200 disabled:opacity-30 cursor-pointer"
                                    title={t('উপরে নিন', 'Move Up')}
                                  >
                                    <ArrowUp className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => moveImage(idx, 1)}
                                    disabled={idx === form.images.length - 1}
                                    className="p-1 rounded bg-emerald-400/10 text-emerald-200 disabled:opacity-30 cursor-pointer"
                                    title={t('নিচে নিন', 'Move Down')}
                                  >
                                    <ArrowDown className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      replaceTargetIdxRef.current = idx;
                                      replaceImageInputRef.current?.click();
                                    }}
                                    className="p-1 rounded bg-emerald-400/10 text-emerald-200 cursor-pointer"
                                    title={t('ছবি পরিবর্তন করুন', 'Replace Photo')}
                                  >
                                    <RefreshCw className="w-3 h-3" />
                                  </button>
                                </div>
                                <button
                                  type="button"
                                  onClick={() => removeImage(idx)}
                                  className="p-1 rounded text-rose-300 hover:bg-rose-500/20 cursor-pointer"
                                  title={t('ছবি মুছুন', 'Delete Photo')}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Optional Product Video + Status */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-4 border-t border-emerald-400/15">
                <div>
                  <label className="block text-xs font-medium text-emerald-200/85 mb-1.5">
                    {t(
                      'ঐচ্ছিক পণ্যের ভিডিও (URL বা আপলোড)',
                      'Optional Product Video (URL or Upload)'
                    )}
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={form.videoUrl}
                      onChange={(e) => setForm({ ...form, videoUrl: e.target.value })}
                      placeholder={t('https://... অথবা আপলোড করুন', 'https://... or upload')}
                      className="flex-1 glass-input rounded-xl px-3.5 py-2 text-sm"
                    />
                    <button
                      type="button"
                      disabled={uploadingVideo}
                      onClick={() => videoInputRef.current?.click()}
                      className="flex items-center gap-1.5 px-3 py-2 rounded-xl glass-surface text-xs text-emerald-100 cursor-pointer shrink-0"
                    >
                      <Film className="w-4 h-4" />
                      <span>{uploadingVideo ? '...' : t('ভিডিও', 'Video')}</span>
                    </button>
                  </div>
                </div>
                <div className="flex items-center justify-between glass-surface rounded-xl px-4 py-3">
                  <div>
                    <div className="text-sm font-medium text-white">
                      {t('পণ্যের স্ট্যাটাস', 'Product Status')}
                    </div>
                    <div className="text-xs text-emerald-300/65">
                      {t(
                        'সক্রিয় থাকলে এআই ক্রেতাদের কাছে এই পণ্য প্রস্তাব করবে',
                        'When active, AI can present and quote this product to buyers'
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setForm({ ...form, active: !form.active })}
                    className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold cursor-pointer ${
                      form.active
                        ? 'bg-emerald-500 text-[#03120c]'
                        : 'bg-rose-500/20 text-rose-200'
                    }`}
                  >
                    {form.active ? t('সক্রিয়', 'Active') : t('নিষ্ক্রিয়', 'Inactive')}
                  </button>
                </div>
              </div>

              {error && (
                <div className="rounded-xl bg-rose-500/10 border border-rose-500/30 px-4 py-3 text-sm text-rose-200">
                  {error}
                </div>
              )}

              <div className="flex items-center justify-end gap-3 pt-4 border-t border-emerald-400/15">
                <button
                  type="button"
                  onClick={() => setEditorOpen(false)}
                  className="px-4 py-2.5 rounded-xl glass-surface text-sm text-emerald-100 cursor-pointer"
                >
                  {t('বাতিল', 'Cancel')}
                </button>
                <button
                  type="submit"
                  disabled={saving || uploadingImages}
                  className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-[#03120c] font-semibold text-sm cursor-pointer disabled:opacity-50"
                >
                  {saving
                    ? t('সংরক্ষণ হচ্ছে...', 'Saving...')
                    : editingId
                      ? t('আপডেট সংরক্ষণ করুন', 'Save Updates')
                      : t('পণ্য তৈরি করুন', 'Create Product')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Delete Product Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm">
          <div className="w-full max-w-md glass-panel rounded-2xl p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="p-2.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-300 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-bold text-white">
                  {t('পণ্যটি মুছে ফেলবেন?', 'Delete this product?')}
                </h3>
                <p className="text-xs text-emerald-200/75 mt-1 leading-relaxed">
                  {t(
                    `"${deleteTarget.name}" (${deleteTarget.images.length}টি ছবি সহ) প্রোডাক্ট সেন্টার থেকে স্থায়ীভাবে মুছে ফেলা হবে।`,
                    `"${deleteTarget.name}" (including ${deleteTarget.images.length} photos) will be permanently deleted from Product Center.`
                  )}
                </p>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deletingProduct}
                className="px-4 py-2 rounded-xl glass-surface text-xs text-emerald-100 cursor-pointer"
              >
                {t('বাতিল', 'Cancel')}
              </button>
              <button
                type="button"
                onClick={confirmDeleteProduct}
                disabled={deletingProduct}
                className="px-4 py-2 rounded-xl bg-rose-500 hover:bg-rose-400 text-white font-semibold text-xs cursor-pointer disabled:opacity-50"
              >
                {deletingProduct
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
