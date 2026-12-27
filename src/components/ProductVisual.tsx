import React, { useState } from 'react';

interface ProductVisualProps {
  imageUrl?: string | null;
  name: string;
  emoji: string;
  colorHex?: string;
  bgHex?: string;
  sizeClass?: string;
  width?: number;
  height?: number;
}

export const ProductVisual: React.FC<ProductVisualProps> = ({
  imageUrl,
  name,
  emoji,
  colorHex = '#075E54',
  bgHex = '#F0F2F5',
  sizeClass = 'w-full h-44',
  width = 400,
  height = 400,
}) => {
  const [imgError, setImgError] = useState(false);

  if (imageUrl && !imgError) {
    return (
      <div
        className={`relative overflow-hidden ${sizeClass}`}
        style={{ backgroundColor: bgHex }}
      >
        <img
          src={imageUrl}
          alt={name}
          width={width}
          height={height}
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setImgError(true)}
          className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
        />
      </div>
    );
  }

  return (
    <div
      className={`relative overflow-hidden flex flex-col items-center justify-center select-none ${sizeClass}`}
      style={{
        background: `radial-gradient(circle at 30% 25%, #FFFFFF 0%, ${bgHex} 80%)`,
      }}
    >
      <div
        className="w-20 h-20 rounded-2xl flex items-center justify-center text-5xl shadow-sm border"
        style={{
          backgroundColor: '#FFFFFF',
          borderColor: '#DCE3E8',
        }}
        aria-hidden="true"
      >
        {emoji ? (
          <span>{emoji}</span>
        ) : (
          <img
            src="/templates/default-product.svg"
            alt={name}
            width={64}
            height={64}
            loading="lazy"
            decoding="async"
            className="w-16 h-16 object-contain"
          />
        )}
      </div>
      <span
        className="mt-2.5 text-[11px] font-bold px-2.5 py-0.5 rounded-md truncate max-w-[85%] bg-[#E7F8EE] text-[#075E54]"
        style={colorHex !== '#075E54' ? { color: colorHex } : undefined}
      >
        {name}
      </span>
    </div>
  );
};
