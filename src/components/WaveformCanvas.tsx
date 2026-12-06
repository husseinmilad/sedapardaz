import React, {useCallback, useEffect, useRef, useState} from 'react';
import {formatTimeCompact, type TrimMode} from '../types/audio';

interface WaveformCanvasProps {
  peaks: number[];
  duration: number;
  currentTime: number;
  trimStart: number;
  trimEnd: number;
  mode: TrimMode;
  zoom: number;
  isDark: boolean;
  onChangeRange: (start: number, end: number) => void;
  onSeek: (time: number) => void;
}

type DragTarget = 'start' | 'end' | 'playhead' | null;

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

export const WaveformCanvas: React.FC<WaveformCanvasProps> = ({
  peaks,
  duration,
  currentTime,
  trimStart,
  trimEnd,
  mode,
  zoom,
  isDark,
  onChangeRange,
  onSeek,
}) => {
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [dragTarget, setDragTarget] = useState<DragTarget>(null);
  const [containerWidth, setContainerWidth] = useState(640);

  useEffect(() => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setContainerWidth(Math.floor(entry.contentRect.width));
        }
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const canvasWidth = Math.max(containerWidth, Math.floor(containerWidth * zoom));
  const canvasHeight = 168;
  const rulerHeight = 24;
  const waveTop = rulerHeight + 6;
  const waveHeight = canvasHeight - waveTop - 10;

  const timeToX = useCallback(
    (time: number) => {
      if (duration <= 0) return 0;
      return Math.max(0, Math.min(canvasWidth, (time / duration) * canvasWidth));
    },
    [canvasWidth, duration],
  );

  const xToTime = useCallback(
    (clientX: number) => {
      const canvas = canvasRef.current;
      if (!canvas || duration <= 0) return 0;
      const rect = canvas.getBoundingClientRect();
      const x = Math.max(0, Math.min(rect.width, clientX - rect.left));
      return (x / rect.width) * duration;
    },
    [duration],
  );

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = canvasWidth * dpr;
    canvas.height = canvasHeight * dpr;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.scale(dpr, dpr);
    ctx.clearRect(0, 0, canvasWidth, canvasHeight);

    // Background subtle grid
    ctx.fillStyle = isDark ? '#0B1622' : '#F0F6FB';
    ctx.fillRect(0, 0, canvasWidth, canvasHeight);

    // Ruler baseline
    ctx.strokeStyle = isDark ? 'rgba(147, 172, 194, 0.14)' : 'rgba(15, 23, 42, 0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, rulerHeight);
    ctx.lineTo(canvasWidth, rulerHeight);
    ctx.stroke();

    // Time ruler ticks (LTR visual timeline for universal audio precision)
    const tickCount = Math.max(4, Math.min(20, Math.floor(canvasWidth / 90)));
    ctx.fillStyle = isDark ? '#7E9BB5' : '#5A6E82';
    ctx.font = '500 11px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= tickCount; i++) {
      const ratio = i / tickCount;
      const x = Math.round(ratio * canvasWidth);
      const t = ratio * duration;
      ctx.beginPath();
      ctx.moveTo(x + 0.5, rulerHeight - 5);
      ctx.lineTo(x + 0.5, rulerHeight);
      ctx.stroke();

      if (i < tickCount) {
        ctx.fillText(formatTimeCompact(t), x + 4, rulerHeight / 2);
      }
    }

    const startX = timeToX(trimStart);
    const endX = timeToX(trimEnd);
    const playX = timeToX(currentTime);

    // Highlight selected region
    if (mode === 'keep') {
      // Dim outside selection
      ctx.fillStyle = isDark ? 'rgba(4, 10, 18, 0.52)' : 'rgba(15, 23, 42, 0.08)';
      ctx.fillRect(0, rulerHeight, startX, canvasHeight - rulerHeight);
      ctx.fillRect(endX, rulerHeight, canvasWidth - endX, canvasHeight - rulerHeight);

      // Selected active oceanic tint
      ctx.fillStyle = isDark ? 'rgba(56, 189, 248, 0.11)' : 'rgba(2, 132, 199, 0.10)';
      ctx.fillRect(startX, rulerHeight, Math.max(0, endX - startX), canvasHeight - rulerHeight);
    } else {
      // Remove middle mode: tint the cut-out region in soft crimson
      ctx.fillStyle = isDark ? 'rgba(248, 113, 113, 0.16)' : 'rgba(220, 38, 38, 0.12)';
      ctx.fillRect(startX, rulerHeight, Math.max(0, endX - startX), canvasHeight - rulerHeight);
    }

    // Center axis line
    const midY = waveTop + waveHeight / 2;
    ctx.strokeStyle = isDark ? 'rgba(147, 172, 194, 0.12)' : 'rgba(15, 23, 42, 0.07)';
    ctx.beginPath();
    ctx.moveTo(0, midY);
    ctx.lineTo(canvasWidth, midY);
    ctx.stroke();

    // Waveform bars
    const totalBars = peaks.length || 1;
    const step = canvasWidth / totalBars;
    const barW = Math.max(2, Math.min(5, step * 0.62));
    const radius = barW / 2;

    for (let i = 0; i < totalBars; i++) {
      const amp = peaks[i] ?? 0.2;
      const barH = Math.max(6, amp * (waveHeight - 8));
      const x = i * step + (step - barW) / 2;
      const y = midY - barH / 2;
      const centerX = x + barW / 2;

      const insideRange = centerX >= startX && centerX <= endX;
      const isKept = mode === 'keep' ? insideRange : !insideRange;

      if (isKept) {
        ctx.fillStyle =
          centerX <= playX
            ? isDark
              ? '#7DD3FC'
              : '#0369A1'
            : isDark
              ? '#38BDF8'
              : '#0284C7';
      } else {
        ctx.fillStyle =
          mode === 'remove'
            ? isDark
              ? 'rgba(248, 113, 113, 0.45)'
              : 'rgba(220, 38, 38, 0.35)'
            : isDark
              ? 'rgba(147, 172, 194, 0.25)'
              : 'rgba(71, 90, 110, 0.26)';
      }

      drawRoundedRect(ctx, x, y, barW, barH, radius);
      ctx.fill();
    }

    // Selection boundary lines
    const handleColor =
      mode === 'remove'
        ? isDark
          ? '#F87171'
          : '#DC2626'
        : isDark
          ? '#38BDF8'
          : '#0284C7';

    for (const bx of [startX, endX]) {
      ctx.strokeStyle = handleColor;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(bx, rulerHeight);
      ctx.lineTo(bx, canvasHeight);
      ctx.stroke();

      // Tactile top/bottom grip caps
      ctx.fillStyle = handleColor;
      drawRoundedRect(ctx, bx - 7, rulerHeight + 2, 14, 20, 5);
      ctx.fill();

      ctx.fillStyle = isDark ? '#042033' : '#FFFFFF';
      ctx.fillRect(bx - 2, rulerHeight + 7, 1.5, 10);
      ctx.fillRect(bx + 1, rulerHeight + 7, 1.5, 10);
    }

    // Playhead indicator
    ctx.strokeStyle = isDark ? '#F8FAFC' : '#0F172A';
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.moveTo(playX, rulerHeight);
    ctx.lineTo(playX, canvasHeight);
    ctx.stroke();

    ctx.fillStyle = isDark ? '#F8FAFC' : '#0F172A';
    ctx.beginPath();
    ctx.arc(playX, rulerHeight + 4, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }, [
    peaks,
    duration,
    currentTime,
    trimStart,
    trimEnd,
    mode,
    canvasWidth,
    canvasHeight,
    waveTop,
    waveHeight,
    isDark,
    timeToX,
  ]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas || duration <= 0) return;
    const rect = canvas.getBoundingClientRect();
    const clickX = e.clientX - rect.left;
    const startX = timeToX(trimStart);
    const endX = timeToX(trimEnd);

    // 24px radius around handles = 48px generous touch hitbox
    const distStart = Math.abs(clickX - startX);
    const distEnd = Math.abs(clickX - endX);

    let target: DragTarget = 'playhead';
    if (distStart <= 24 && distStart <= distEnd) {
      target = 'start';
    } else if (distEnd <= 24) {
      target = 'end';
    }

    setDragTarget(target);
    canvas.setPointerCapture(e.pointerId);

    const t = xToTime(e.clientX);
    if (target === 'playhead') {
      onSeek(t);
    } else if (target === 'start') {
      const clamped = Math.max(0, Math.min(trimEnd - 0.1, t));
      onChangeRange(clamped, trimEnd);
    } else if (target === 'end') {
      const clamped = Math.min(duration, Math.max(trimStart + 0.1, t));
      onChangeRange(trimStart, clamped);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!dragTarget || duration <= 0) return;
    const t = xToTime(e.clientX);
    if (dragTarget === 'start') {
      const clamped = Math.max(0, Math.min(trimEnd - 0.1, t));
      onChangeRange(clamped, trimEnd);
    } else if (dragTarget === 'end') {
      const clamped = Math.min(duration, Math.max(trimStart + 0.1, t));
      onChangeRange(trimStart, clamped);
    } else {
      onSeek(t);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (dragTarget) {
      setDragTarget(null);
      try {
        canvasRef.current?.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore if not captured
      }
    }
  };

  return (
    <div
      ref={scrollContainerRef}
      dir="ltr"
      className="relative w-full overflow-x-auto rounded-2xl border border-[#CBD7E3] dark:border-[#243A52] bg-[#F0F6FB] dark:bg-[#0B1622] select-none"
    >
      <canvas
        ref={canvasRef}
        style={{width: `${canvasWidth}px`, height: `${canvasHeight}px`}}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="block touch-none cursor-crosshair"
        aria-label="نمودار تعاملی شکل موج صدا"
      />
    </div>
  );
};
