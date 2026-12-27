import React, { useCallback, useEffect, useRef, useState } from 'react';
import { RotateCcw } from 'lucide-react';

interface PatternLockProps {
  value: string;
  onChange: (encodedPattern: string) => void;
  label?: string;
  minNodes?: number;
}

const NODE_COORDS: Array<{ id: number; x: number; y: number }> = [
  { id: 1, x: 40, y: 40 },
  { id: 2, x: 120, y: 40 },
  { id: 3, x: 200, y: 40 },
  { id: 4, x: 40, y: 120 },
  { id: 5, x: 120, y: 120 },
  { id: 6, x: 200, y: 120 },
  { id: 7, x: 40, y: 200 },
  { id: 8, x: 120, y: 200 },
  { id: 9, x: 200, y: 200 },
];

export const PatternLock: React.FC<PatternLockProps> = ({
  value,
  onChange,
  label = 'ارسم نمط القفل (4 نقاط على الأقل)',
  minNodes = 4,
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [drawing, setDrawing] = useState(false);
  const [nodes, setNodes] = useState<number[]>(() => {
    if (value.startsWith('pattern:')) {
      return value
        .slice('pattern:'.length)
        .split('-')
        .map(Number)
        .filter((n) => n >= 1 && n <= 9);
    }
    return [];
  });
  const [pointerPos, setPointerPos] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    if (!value) {
      setNodes([]);
    }
  }, [value]);

  const commitNodes = useCallback(
    (nextNodes: number[]) => {
      setNodes(nextNodes);
      if (nextNodes.length >= minNodes) {
        onChange(`pattern:${nextNodes.join('-')}`);
      } else {
        onChange('');
      }
    },
    [minNodes, onChange],
  );

  const getSvgCoords = (clientX: number, clientY: number) => {
    const svg = svgRef.current;
    if (!svg) return null;
    const rect = svg.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * 240;
    const y = ((clientY - rect.top) / rect.height) * 240;
    return { x, y };
  };

  const findHitNode = (x: number, y: number) => {
    return NODE_COORDS.find((n) => Math.hypot(n.x - x, n.y - y) <= 26);
  };

  const addNodeIfHit = (clientX: number, clientY: number) => {
    const pt = getSvgCoords(clientX, clientY);
    if (!pt) return;
    setPointerPos(pt);
    const hit = findHitNode(pt.x, pt.y);
    if (hit && !nodes.includes(hit.id)) {
      commitNodes([...nodes, hit.id]);
    }
  };

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = getSvgCoords(e.clientX, e.clientY);
    setDrawing(true);
    setPointerPos(pt);
    if (pt) {
      const hit = findHitNode(pt.x, pt.y);
      if (hit) {
        commitNodes([hit.id]);
      } else {
        commitNodes([]);
      }
    }
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!drawing) return;
    addNodeIfHit(e.clientX, e.clientY);
  };

  const handlePointerUp = () => {
    setDrawing(false);
    setPointerPos(null);
  };

  const selectedPoints = nodes
    .map((id) => NODE_COORDS.find((c) => c.id === id))
    .filter((c): c is { id: number; x: number; y: number } => Boolean(c));

  const polylinePoints = [
    ...selectedPoints.map((p) => `${p.x},${p.y}`),
    ...(drawing && pointerPos && selectedPoints.length > 0
      ? [`${pointerPos.x},${pointerPos.y}`]
      : []),
  ].join(' ');

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-[#111111]">{label}</span>
        <button
          type="button"
          onClick={() => {
            setDrawing(false);
            setPointerPos(null);
            commitNodes([]);
          }}
          className="px-2.5 py-1 rounded-lg bg-black/5 hover:bg-black/10 text-[11px] font-bold text-[#111111] inline-flex items-center gap-1"
        >
          <RotateCcw className="w-3 h-3" />
          <span>مسح النمط</span>
        </button>
      </div>

      <div className="flex flex-col items-center bg-[#111111] rounded-2xl p-3 border-2 border-[#25D366]/45 select-none touch-none">
        <svg
          ref={svgRef}
          viewBox="0 0 240 240"
          className="w-52 h-52 cursor-crosshair touch-none"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          {polylinePoints && (
            <polyline
              points={polylinePoints}
              fill="none"
              stroke="#25D366"
              strokeWidth="6"
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={0.88}
            />
          )}

          {NODE_COORDS.map((node) => {
            const idx = nodes.indexOf(node.id);
            const active = idx >= 0;
            return (
              <g key={node.id}>
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={active ? 20 : 16}
                  fill={active ? 'rgba(37, 211, 102, 0.22)' : 'rgba(255, 255, 255, 0.08)'}
                  stroke={active ? '#25D366' : 'rgba(255,255,255,0.35)'}
                  strokeWidth={active ? 2.5 : 1.5}
                />
                <circle
                  cx={node.x}
                  cy={node.y}
                  r={7}
                  fill={active ? '#25D366' : '#FFFFFF'}
                />
                {active && (
                  <text
                    x={node.x}
                    y={node.y - 24}
                    textAnchor="middle"
                    fill="#25D366"
                    fontSize="10"
                    fontWeight="bold"
                  >
                    {idx + 1}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        <p className="text-[11px] font-bold text-white/85 mt-1">
          {nodes.length === 0
            ? 'اسحب بإصبعك أو الماوس لتوصيل النقاط'
            : nodes.length < minNodes
              ? `تم توصيل ${nodes.length} نقاط — يلزم ${minNodes} نقاط على الأقل`
              : `✅ تم رسم النمط (${nodes.length} نقاط)`}
        </p>
      </div>
    </div>
  );
};
