import React, { useEffect, useState } from 'react';
import { ArrowRight, CheckCircle2, KeyRound, Lock, ShieldCheck } from 'lucide-react';
import { auth, authFetch, getCustomSession } from '../lib/firebase.ts';
import { PatternLock } from '../components/PatternLock.tsx';

interface SetPasswordPageProps {
  onNavigate: (path: string) => void;
}

export const SetPasswordPage: React.FC<SetPasswordPageProps> = ({ onNavigate }) => {
  const [hasPassword, setHasPassword] = useState<boolean | null>(null);
  const [isSuperAdminSession, setIsSuperAdminSession] = useState(false);

  const [identifier, setIdentifier] = useState('');
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [mode, setMode] = useState<'pattern' | 'text'>('pattern');
  const [pattern1, setPattern1] = useState('');
  const [pattern2, setPattern2] = useState('');
  const [textPass1, setTextPass1] = useState('');
  const [textPass2, setTextPass2] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');

  useEffect(() => {
    const check = async () => {
      try {
        const res = await fetch('/api/auth/super-admin/status');
        if (res.ok) {
          const json = await res.json();
          setHasPassword(Boolean(json.hasPassword));
        }
      } catch {
        setHasPassword(false);
      }

      const custom = getCustomSession();
      if (custom?.account.role === 'super_admin') {
        setIsSuperAdminSession(true);
        return;
      }
      if (auth.currentUser) {
        try {
          const me = await authFetch('/api/me');
          if (me.ok) {
            const j = await me.json();
            setIsSuperAdminSession(j.account?.role === 'super_admin' || j.user?.role === 'admin');
          }
        } catch {
          setIsSuperAdminSession(false);
        }
      }
    };
    void check();
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setSuccessMsg('');

    const secret1 = mode === 'pattern' ? pattern1 : textPass1;
    const secret2 = mode === 'pattern' ? pattern2 : textPass2;

    if (!secret1) {
      setError(mode === 'pattern' ? 'يرجى رسم النمط (4 نقاط على الأقل)' : 'يرجى كتابة كلمة السر');
      return;
    }
    if (secret1 !== secret2) {
      setError(mode === 'pattern' ? 'النمط غير متطابق — أعد رسم نفس النمط مرتين' : 'كلمتا السر غير متطابقتين');
      return;
    }

    setBusy(true);
    try {
      if (isSuperAdminSession) {
        const res = await authFetch('/api/auth/super-admin/update-pattern', {
          method: 'POST',
          body: JSON.stringify({ patternPassword: secret1 }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'تعذر حفظ كلمة سر النمط');
        setSuccessMsg(json.message || 'تم حفظ كلمة سر النمط للأدمن الرئيسي بنجاح 🔐');
      } else {
        const res = await fetch('/api/auth/super-admin/set-pattern', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ identifier, patternPassword: secret1, bootstrapSecret }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || 'تعذر تعيين كلمة سر النمط');
        setSuccessMsg(json.message || 'تم تعيين كلمة سر النمط بنجاح! يمكنك تسجيل الدخول الآن.');
        setHasPassword(true);
      }
      setPattern1('');
      setPattern2('');
      setTextPass1('');
      setTextPass2('');
      setBootstrapSecret('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تعيين كلمة السر');
    } finally {
      setBusy(false);
    }
  };

  if (hasPassword === null) {
    return (
      <div className="min-h-screen bg-white flex items-center justify-center p-6">
        <div className="w-9 h-9 rounded-full border-4 border-[#128C7E] border-t-transparent animate-spin" />
      </div>
    );
  }

  // If password is already set AND Super Admin is NOT signed in, ask them to log in first
  if (hasPassword && !isSuperAdminSession) {
    return (
      <div className="min-h-screen bg-white text-[#111111] flex items-center justify-center p-4 pb-20">
        <div className="max-w-md w-full bg-white rounded-3xl border border-black/15 p-7 text-center space-y-4 shadow-sm">
          <div className="w-12 h-12 rounded-2xl bg-[#111111] text-[#25D366] flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="font-display font-extrabold text-xl">تعيين كلمة السر — الأدمن الرئيسي</h1>
          <p className="text-xs text-[#111111]/70">
            تم تعيين كلمة سر النمط مسبقاً. لتغييرها، سجّل الدخول أولاً بحساب الأدمن الرئيسي من الصفحة الرئيسية.
          </p>
          <button
            type="button"
            onClick={() => onNavigate('/')}
            className="w-full py-3 rounded-xl bg-[#128C7E] hover:bg-[#075E54] text-white font-bold text-sm"
          >
            العودة إلى الصفحة الرئيسية
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white text-[#111111] pb-20">
      <header className="bg-[#075E54] text-white border-b border-black/10">
        <div className="max-w-3xl mx-auto px-4 py-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('/')}
              className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center"
            >
              <ArrowRight className="w-5 h-5" />
            </button>
            <div>
              <h1 className="font-display font-extrabold text-lg">
                تعيين كلمة السر — الأدمن الرئيسي
              </h1>
              <p className="text-[11px] text-white/85">
                إعداد أو تحديث كلمة سر النمط (Pattern Lock) الخاصة بالأدمن الرئيسي
              </p>
            </div>
          </div>
          <ShieldCheck className="w-6 h-6 text-[#25D366]" />
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-6">
        <form
          onSubmit={handleSubmit}
          className="bg-white rounded-3xl border border-black/15 p-6 space-y-5 shadow-sm"
        >
          <div className="p-4 rounded-2xl bg-[#F0FDF4] border border-[#128C7E]/30 text-xs space-y-1">
            <p className="font-bold text-[#075E54] flex items-center gap-1.5">
              <KeyRound className="w-4 h-4" />
              <span>كلمة سر النمط لا تُحفظ كنص مكشوف</span>
            </p>
            <p className="text-[#111111]/75">
              يتم تشفير النمط مباشرة على الخادم لحسابات الأدمن الرئيسي المعتمدة فقط.
            </p>
          </div>

          {error && (
            <div className="p-3.5 rounded-2xl bg-[#111111] text-white text-xs font-bold">{error}</div>
          )}

          {successMsg && (
            <div className="p-4 rounded-2xl bg-[#F0FDF4] border-2 border-[#25D366] text-[#075E54] space-y-2">
              <p className="font-bold text-sm flex items-center gap-1.5">
                <CheckCircle2 className="w-5 h-5" />
                <span>{successMsg}</span>
              </p>
              <button
                type="button"
                onClick={() => onNavigate('/')}
                className="px-4 py-2 rounded-xl bg-[#128C7E] text-white text-xs font-bold"
              >
                العودة لتسجيل الدخول بالنمط
              </button>
            </div>
          )}

          {!isSuperAdminSession && (
            <>
              <div>
                <label className="block text-xs font-bold mb-1">
                  معرّف الأدمن الرئيسي (الرقم أو الإيميل) *
                </label>
                <input
                  type="text"
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="أدخل رقم الجوال أو الإيميل الخاص بالأدمن"
                  className="w-full px-3.5 py-3 rounded-xl bg-white border border-black/20 text-sm font-bold"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">مفتاح التهيئة الأولية من إعدادات الخادم *</label>
                <input
                  type="password"
                  autoComplete="off"
                  value={bootstrapSecret}
                  onChange={(e) => setBootstrapSecret(e.target.value)}
                  placeholder="أدخل SUPER_ADMIN_BOOTSTRAP_SECRET"
                  className="w-full px-3.5 py-3 rounded-xl bg-white border border-black/20 text-sm font-bold"
                  required
                />
              </div>
            </>
          )}

          <div className="grid grid-cols-2 gap-2 bg-[#F0FDF4] p-1.5 rounded-2xl border border-[#128C7E]/25">
            <button
              type="button"
              onClick={() => setMode('pattern')}
              className={`py-2.5 rounded-xl text-xs font-bold transition ${
                mode === 'pattern' ? 'bg-[#128C7E] text-white' : 'text-[#111111]'
              }`}
            >
              كلمة سر نمط (3×3 نقاط)
            </button>
            <button
              type="button"
              onClick={() => setMode('text')}
              className={`py-2.5 rounded-xl text-xs font-bold transition ${
                mode === 'text' ? 'bg-[#128C7E] text-white' : 'text-[#111111]'
              }`}
            >
              كلمة سر نصية
            </button>
          </div>

          {mode === 'pattern' ? (
            <div className="grid sm:grid-cols-2 gap-4">
              <PatternLock
                value={pattern1}
                onChange={setPattern1}
                label="1. ارسم النمط المطلوب"
              />
              <PatternLock
                value={pattern2}
                onChange={setPattern2}
                label="2. أعد رسم نفس النمط للتأكيد"
              />
            </div>
          ) : (
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold mb-1">كلمة السر الجديدة (6 أحرف+)</label>
                <input
                  type="password"
                  minLength={6}
                  value={textPass1}
                  onChange={(e) => setTextPass1(e.target.value)}
                  className="w-full px-3.5 py-3 rounded-xl bg-white border border-black/20 text-sm font-bold"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold mb-1">تأكيد كلمة السر</label>
                <input
                  type="password"
                  minLength={6}
                  value={textPass2}
                  onChange={(e) => setTextPass2(e.target.value)}
                  className="w-full px-3.5 py-3 rounded-xl bg-white border border-black/20 text-sm font-bold"
                  required
                />
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={busy}
            className="w-full py-3.5 rounded-2xl bg-[#25D366] hover:bg-[#128C7E] hover:text-white text-[#111111] font-display font-extrabold text-sm transition"
          >
            {busy ? 'جاري التشفير والحفظ...' : 'حفظ كلمة سر النمط 🔐'}
          </button>
        </form>
      </main>
    </div>
  );
};
