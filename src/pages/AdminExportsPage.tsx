import React from 'react';
import { Download } from 'lucide-react';

interface AdminExportsPageProps {
  onNavigate: (path: string) => void;
}

export const AdminExportsPage: React.FC<AdminExportsPageProps> = () => {
  return (
    <div
      dir="rtl"
      className="min-h-screen bg-[#F0F2F5] flex items-center justify-center p-6"
    >
      <a
        href="/api/exports/download-all.zip"
        download="snookita-full-project.zip"
        className="min-h-[60px] px-10 py-4 rounded-2xl bg-[#25D366] hover:bg-[#1FB859] active:scale-[0.99] text-[#054640] font-display font-extrabold text-lg sm:text-xl shadow-lg inline-flex items-center justify-center gap-3 transition-all whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#075E54]"
      >
        <Download className="w-6 h-6 shrink-0" />
        <span>تحميل الكل - ZIP</span>
      </a>
    </div>
  );
};
