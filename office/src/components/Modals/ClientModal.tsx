import { UI } from '../../lib/uiText';
import React, { useState, useEffect, useRef } from 'react';
import { isNativeShell } from '../../lib/hubEndpoint';
import { X, UserPlus, FolderOpen, RefreshCw, FolderSearch, Edit3 } from 'lucide-react';
import { Client, DEFAULT_CLIENTS_BASE_PATH } from '../../types';

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onSave: (client: Omit<Client, 'id'>, editId?: string) => void;
  clientToEdit?: Client | null;
  clientsBasePath?: string;
}

export const ClientModal: React.FC<Props> = ({ 
  isOpen, 
  onClose, 
  onSave, 
  clientToEdit,
  clientsBasePath = DEFAULT_CLIENTS_BASE_PATH 
}) => {
  const phoneNoPaths = isNativeShell();
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [national, setNational] = useState('');
  const [poa, setPoa] = useState('');
  const [address, setAddress] = useState('');
  const [email, setEmail] = useState('');
  const [status, setStatus] = useState('active');
  const [notes, setNotes] = useState('');
  const [folderPath, setFolderPath] = useState('');
  const [isManualPath, setIsManualPath] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Initialize or populate when opening
  useEffect(() => {
    if (isOpen) {
      if (clientToEdit) {
        setName(clientToEdit.name || '');
        setPhone(clientToEdit.phone || '');
        setNational(clientToEdit.national || '');
        setPoa(clientToEdit.poa || '');
        setAddress(clientToEdit.address || '');
        setEmail(clientToEdit.email || '');
        setStatus(clientToEdit.status || 'active');
        setNotes(clientToEdit.notes || '');
        setFolderPath(clientToEdit.folder_path || `${clientsBasePath}\\${clientToEdit.name || ''}`);
        setIsManualPath(Boolean(clientToEdit.folder_path));
      } else {
        setName('');
        setPhone('');
        setNational('');
        setPoa('');
        setAddress('');
        setEmail('');
        setStatus('active');
        setNotes('');
        setFolderPath('');
        setIsManualPath(false);
      }
    }
  }, [isOpen, clientToEdit, clientsBasePath]);

  // Auto-generate folder path when typing client name (if not overridden manually)
  const handleNameChange = (val: string) => {
    setName(val);
    if (!isManualPath) {
      const cleanName = val.trim();
      setFolderPath(cleanName ? `${clientsBasePath}\\${cleanName}` : '');
    }
  };

  const handleResetDefaultPath = () => {
    setIsManualPath(false);
    const cleanName = name.trim();
    setFolderPath(cleanName ? `${clientsBasePath}\\${cleanName}` : '');
  };

  const handleBrowseFolder = () => {
    if (fileInputRef.current) {
      fileInputRef.current.click();
    }
  };

  const handleFolderSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (files && files.length > 0) {
      const firstFile = files[0];
      // If webkitRelativePath is available
      const relPath = firstFile.webkitRelativePath || '';
      const folderName = relPath.split('/')[0] || firstFile.name;
      const computedPath = `${clientsBasePath}\\${folderName}`;
      setFolderPath(computedPath);
      setIsManualPath(true);
    }
  };

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setFormError('الرجاء إدخال اسم الموكل بالكامل!');
      return;
    }
    if (!phone.trim()) {
      setFormError('الرجاء إدخال رقم هاتف الموكل!');
      return;
    }
    setFormError(null);

    const computedFolder = folderPath.trim() || `${clientsBasePath}\\${name.trim()}`;

    onSave(
      {
        name: name.trim(),
        phone: phone.trim(),
        national: national.trim(),
        poa: poa.trim(),
        address: address.trim(),
        email: email.trim() || undefined,
        status: status || 'active',
        notes: notes.trim() || undefined,
        folder_path: computedFolder,
        created_at: clientToEdit?.created_at || new Date().toISOString(),
      },
      clientToEdit ? clientToEdit.id : undefined
    );

    onClose();
  };

  const isEditing = Boolean(clientToEdit);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 modal-backdrop-clean animate-in fade-in duration-150" onClick={onClose}>
      <div 
        className="w-full max-w-lg modal-surface-clean rounded-2xl p-6 shadow-2xl space-y-4 fast-gpu"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Hidden directory input */}
        <input 
          type="file" 
          ref={fileInputRef}
          onChange={handleFolderSelected}
          className="hidden"
          {...{ webkitdirectory: '', directory: '' }}
          multiple
        />

        <div className="flex items-center justify-between border-b border-slate-200 dark:border-white/10 pb-3">
          <div className="flex items-center gap-2 text-amber-600 dark:text-amber-400 font-bold text-base">
            {isEditing ? <Edit3 className="w-5 h-5" /> : <UserPlus className="w-5 h-5" />}
            <span>{isEditing ? `تعديل بيانات الموكل: ${clientToEdit?.name}` : 'تسجيل موكل جديد وإنشاء ملفه الخاص'}</span>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 p-1 rounded-lg hover:bg-slate-100 dark:hover:bg-white/10 transition-colors cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        {formError && (
          <div className="p-3 bg-rose-500/10 border border-rose-500/30 rounded-xl text-xs text-rose-600 dark:text-rose-400 font-medium">
            ⚠️ {formError}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-3.5 text-xs">
          <div>
            <label className="block text-slate-700 dark:text-slate-300 font-medium mb-1.5">اسم الموكل بالكامل *</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => handleNameChange(e.target.value)}
              placeholder="مثال: أحمد عبد الله محمود"
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">رقم الهاتف / واتساب *</label>
              <input
                type="text"
                required
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="01xxxxxxxxx"
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">الرقم القومي (14 رقم)</label>
              <input
                type="text"
                value={national}
                onChange={(e) => setNational(e.target.value)}
                placeholder="29000000000000"
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
              />
            </div>
          </div>

          <div>
            <label className="block text-slate-300 font-medium mb-1.5">رقم وسنة ومكتب التوثيق للتوكيل</label>
            <input
              type="text"
              value={poa}
              onChange={(e) => setPoa(e.target.value)}
              placeholder="مثال: 1234 ب لسنة 2025 توثيق الأهرام النموذجي"
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">العنوان</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="المدينة / المنطقة / المحافظة"
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
              />
            </div>
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">البريد الإلكتروني</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="client@example.com"
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-slate-300 font-medium mb-1.5">حالة الموكل</label>
              <select
                value={status}
                onChange={(e) => setStatus(e.target.value)}
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 bg-slate-900/90 border border-white/10 focus:outline-none transition-all cursor-pointer"
              >
                <option value="active">نشط</option>
                <option value="archived">مؤرشف / منتهي</option>
              </select>
            </div>
            <div className="sm:col-span-2">
              <label className="block text-slate-300 font-medium mb-1.5">ملاحظات ملف الموكل</label>
              <input
                type="text"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="ملاحظات إدارية أو بيانات تواصل إضافية..."
                className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 placeholder:text-slate-500 focus:outline-none transition-all"
              />
            </div>
          </div>

          {/* Client Folder Path with Browse Button & Auto-naming — على الهاتف لا مسارات */}
          {!phoneNoPaths && (
          <div className="p-3 liquid-glass rounded-xl border border-white/10 space-y-1.5 bg-white/[0.02]">
            <div className="flex items-center justify-between">
              <label className="block text-amber-300 font-bold text-xs flex items-center gap-1.5">
                <FolderOpen className="w-3.5 h-3.5 text-amber-400" />
                <span>مسار مجلد الموكل الخاص على الجهاز:</span>
              </label>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={handleBrowseFolder}
                  className="flex items-center gap-1 px-2 py-0.5 liquid-glass-btn bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 rounded-lg text-[10px] font-bold border border-amber-400/30 transition-all cursor-pointer"
                  title={UI.t11}
                >
                  <FolderSearch className="w-3 h-3" />
                  <span>استعراض...</span>
                </button>
                <button
                  type="button"
                  onClick={handleResetDefaultPath}
                  className="p-1 text-slate-400 hover:text-amber-300 rounded transition-colors cursor-pointer"
                  title="استعادة المسار الافتراضي التلقائي"
                >
                  <RefreshCw className="w-3 h-3" />
                </button>
              </div>
            </div>

            <input
              type="text"
              value={folderPath}
              onChange={(e) => {
                setFolderPath(e.target.value);
                setIsManualPath(true);
              }}
              placeholder={`${clientsBasePath}\\اسم_الموكل`}
              className="w-full liquid-glass-input rounded-xl px-3 py-2 text-slate-100 font-mono text-[11px] focus:outline-none transition-all"
            />
            <p className="text-[10px] text-slate-400 leading-tight">
              ⚡ يُنشأ هذا المجلد تلقائياً باسم الموكل داخل مجلد الموكلين الرئيسي؛ ويفتح مباشرة بالضغط على زر "فتح المجلد".
            </p>
          </div>
          )}

          <div className="flex justify-end gap-2.5 pt-3 border-t border-white/10">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 liquid-glass-btn bg-white/[0.05] hover:bg-white/[0.1] text-slate-200 rounded-xl transition-all font-medium border border-white/10 cursor-pointer"
            >
              إلغاء
            </button>
            <button
              type="submit"
              className="px-4 py-2 liquid-glass-btn bg-gradient-to-r from-amber-500 to-amber-600 hover:from-amber-400 hover:to-amber-500 text-slate-950 font-bold rounded-xl transition-all border-amber-400/40 shadow-[0_0_12px_var(--accent-glow)] cursor-pointer"
            >
              {isEditing ? 'حفظ التعديلات' : 'حفظ الموكل وإنشاء ملفه'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
