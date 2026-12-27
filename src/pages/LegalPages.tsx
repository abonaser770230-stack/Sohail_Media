import React from 'react';
import { ArrowRight } from 'lucide-react';

interface LegalPageProps {
  mode: 'privacy' | 'data-deletion';
  onNavigate: (path: string) => void;
}

export const LegalPage: React.FC<LegalPageProps> = ({ mode, onNavigate }) => {
  return (
    <div className="min-h-screen bg-white text-[#111111] py-8 px-4">
      <div className="max-w-3xl mx-auto bg-white rounded-3xl border border-black/10 p-6 sm:p-10 space-y-6">
        <button
          type="button"
          onClick={() => onNavigate('/')}
          className="flex items-center gap-1.5 text-sm font-bold text-[#075E54] hover:opacity-80"
        >
          <ArrowRight className="w-4 h-4" />
          <span>العودة للرئيسية</span>
        </button>

        {mode === 'privacy' ? (
          <div className="space-y-4">
            <h1 className="font-display font-extrabold text-2xl">
              🔒 سياسة الخصوصية — منصة Snookita Media
            </h1>
            <p className="text-sm leading-relaxed text-[#111111]/80">
              تلتزم منصة <strong>Snookita Media</strong> بحماية خصوصية بيانات الزبائن والتجار عبر
              جميع القنوات المدعومة مع عزل كامل لكل متجر.
            </p>
            <h2 className="font-display font-bold text-lg">1. البيانات التي نجمعها</h2>
            <ul className="list-disc pr-5 text-sm space-y-1.5 text-[#111111]/80">
              <li>الاسم، رقم الجوال، والموقع لغرض تنفيذ وتوصيل الطلبات فقط.</li>
              <li>سجل المحادثات والطلبات داخل المتجر الذي يختاره الزبون، مع عزل كامل بين المتاجر.</li>
              <li>صورة إشعار التحويل أو رقم العملية عند الدفع بالمحافظ الإلكترونية للتحقق المحاسبي.</li>
            </ul>
            <h2 className="font-display font-bold text-lg">2. أمن البيانات والتشفير</h2>
            <p className="text-sm leading-relaxed text-[#111111]/80">
              تُحفظ كلمات المرور مشفرة مع تفعيل التحقق الثنائي (2FA)، وقفل تلقائي عند 5 محاولات
              خاطئة، ونسخ احتياطي يومي منتظم.
            </p>
          </div>
        ) : (
          <div className="space-y-4">
            <h1 className="font-display font-extrabold text-2xl">
              🗑️ تعليمات حذف البيانات — منصة Snookita Media
            </h1>
            <p className="text-sm leading-relaxed text-[#111111]/80">
              يحق لأي مستخدم طلب حذف بياناته الشخصية وسجل محادثاته من منصة Snookita Media في أي وقت عبر
              التواصل المباشر مع المتجر المعني أو إدارة المنصة.
            </p>
          </div>
        )}
      </div>
    </div>
  );
};
