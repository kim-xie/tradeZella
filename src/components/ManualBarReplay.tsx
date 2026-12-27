import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { 
  Play, Pause, SkipForward, RotateCcw, RotateCw, TrendingUp, TrendingDown, 
  DollarSign, CheckCircle2, AlertCircle, Save, Download, 
  Settings, Eye, BarChart2, ShieldAlert, Award,
  Calculator, Target, Shield, Percent, Sparkles, Sliders, Check,
  MousePointer, Minus, MoveDiagonal, Trash2, Layers, Crosshair,
  Scissors, X, ArrowUpRight, ArrowDownRight, Filter,
  Square, Maximize2, Minimize2, Activity, ChevronDown,
  EyeOff, Shuffle, FastForward, Clock
} from 'lucide-react';
import {
  createChart,
  CandlestickSeries,
  createSeriesMarkers,
  ColorType,
  LineStyle,
  IChartApi,
  ISeriesApi,
  ISeriesMarkersPluginApi
} from 'lightweight-charts';
import { fetchCandles, CandleItem, createTrade, createBulkTrades, getAvailableCandleSymbols } from '../services/api';
import SymbolSearchSelect from './common/SymbolSearchSelect';
import TradeExecutionChart from './TradeExecutionChart';
import ErrorBoundary from './common/ErrorBoundary';
import { useTheme } from './common/ThemeContext';

interface ChartRectangle {
  id: string;
  x1: number;
  x2: number;
  price1: number;
  price2: number;
  label?: string;
  timeSec1?: number;
  timeSec2?: number;
  logical1?: number;
  logical2?: number;
}

// Indicator Calculation Helpers
function calculateSMA(candles: CandleItem[], period: number): Array<number | null> {
  const result: Array<number | null> = [];
  for (let i = 0; i < candles.length; i++) {
    if (i < period - 1) {
      result.push(null);
    } else {
      let sum = 0;
      for (let j = 0; j < period; j++) {
        sum += candles[i - j].close;
      }
      result.push(sum / period);
    }
  }
  return result;
}

function calculateEMA(candles: CandleItem[], period: number): Array<number | null> {
  const result: Array<number | null> = [];
  const k = 2 / (period + 1);
  let prevEma: number | null = null;
  for (let i = 0; i < candles.length; i++) {
    if (i < period - 1) {
      result.push(null);
    } else if (prevEma === null) {
      let sum = 0;
      for (let j = 0; j < period; j++) {
        sum += candles[i - j].close;
      }
      prevEma = sum / period;
      result.push(prevEma);
    } else {
      prevEma = candles[i].close * k + prevEma * (1 - k);
      result.push(prevEma);
    }
  }
  return result;
}

function calculateBollingerBands(candles: CandleItem[], period: number = 20, multiplier: number = 2): {
  upper: Array<number | null>;
  middle: Array<number | null>;
  lower: Array<number | null>;
} {
  const upper: Array<number | null> = [];
  const middle: Array<number | null> = [];
  const lower: Array<number | null> = [];

  for (let i = 0; i < candles.length; i++) {
    if (i < period - 1) {
      upper.push(null);
      middle.push(null);
      lower.push(null);
    } else {
      let sum = 0;
      for (let j = 0; j < period; j++) {
        sum += candles[i - j].close;
      }
      const mean = sum / period;
      let varianceSum = 0;
      for (let j = 0; j < period; j++) {
        varianceSum += Math.pow(candles[i - j].close - mean, 2);
      }
      const stdDev = Math.sqrt(varianceSum / period);
      middle.push(mean);
      upper.push(mean + multiplier * stdDev);
      lower.push(mean - multiplier * stdDev);
    }
  }
  return { upper, middle, lower };
}

function calculateRSI(candles: CandleItem[], period: number = 14): Array<number | null> {
  const rsi: Array<number | null> = [];
  if (candles.length <= period) {
    return candles.map(() => null);
  }
  let gains = 0;
  let losses = 0;
  for (let i = 1; i <= period; i++) {
    const change = candles[i].close - candles[i - 1].close;
    if (change >= 0) gains += change;
    else losses += Math.abs(change);
  }
  let avgGain = gains / period;
  let avgLoss = losses / period;
  for (let i = 0; i < period; i++) {
    rsi.push(null);
  }
  rsi.push(avgLoss === 0 ? 100 : 100 - (100 / (1 + avgGain / avgLoss)));
  for (let i = period + 1; i < candles.length; i++) {
    const change = candles[i].close - candles[i - 1].close;
    const gain = change >= 0 ? change : 0;
    const loss = change < 0 ? Math.abs(change) : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    rsi.push(avgLoss === 0 ? 100 : 100 - (100 / (1 + avgGain / avgLoss)));
  }
  return rsi;
}

function parseTimestamp(timeStr: string | number | undefined): number {
  if (!timeStr) return 0;
  if (typeof timeStr === 'number') return timeStr;
  const parsed = Date.parse(timeStr.includes('T') ? timeStr : timeStr.replace(' ', 'T'));
  return isNaN(parsed) ? 0 : parsed;
}

function parseCandleTimeToSeconds(time: string | number, timestamp?: number, indexFallback: number = 0): number {
  if (typeof timestamp === 'number' && !isNaN(timestamp) && timestamp > 0) {
    return timestamp > 10000000000 ? Math.floor(timestamp / 1000) : timestamp;
  }
  if (typeof time === 'number' && !isNaN(time) && time > 0) {
    return time > 10000000000 ? Math.floor(time / 1000) : time;
  }
  if (typeof time === 'string') {
    const s = time.replace(' ', 'T').replace(/\./g, '-');
    const parsed = new Date(s).getTime();
    if (!isNaN(parsed) && parsed > 0) {
      return Math.floor(parsed / 1000);
    }
  }
  return 1700000000 + indexFallback * 300;
}

function formatCandleListForTV(candles: CandleItem[]): Array<{ time: any; open: number; high: number; low: number; close: number }> {
  if (!candles || candles.length === 0) return [];
  const rawList = candles.map((c, i) => ({
    time: parseCandleTimeToSeconds(c.time, c.timestamp, i),
    open: Number(c.open) || 0,
    high: Number(c.high) || 0,
    low: Number(c.low) || 0,
    close: Number(c.close) || 0,
  }));
  rawList.sort((a, b) => a.time - b.time);
  const list: Array<{ time: any; open: number; high: number; low: number; close: number }> = [];
  let lastTime = 0;
  for (const c of rawList) {
    let t = c.time;
    if (t <= lastTime) {
      t = lastTime + 60;
    }
    lastTime = t;
    list.push({
      time: t as any,
      open: c.open,
      high: c.high,
      low: c.low,
      close: c.close,
    });
  }
  return list;
}

function generateClientFallbackCandles(sym: string, tf: string, count: number = 400): CandleItem[] {
  const tfMinutes: Record<string, number> = {
    M1: 1, '1M': 1,
    M5: 5, '5M': 5,
    M15: 15, '15M': 15,
    M30: 30, '30M': 30,
    H1: 60, '1H': 60,
    H4: 240, '4H': 240,
    D1: 1440, '1D': 1440,
  };
  const stepMin = tfMinutes[tf.toUpperCase()] || 5;

  let basePrice = 1.0850;
  if (sym.includes('JPY')) basePrice = 155.0;
  else if (sym.includes('XAU') || sym.includes('黄金')) basePrice = 2350.0;
  else if (sym.includes('BTC') || sym.includes('比特币')) basePrice = 67000.0;
  else if (sym.includes('纳斯达克') || sym.includes('US100') || sym.includes('NAS')) basePrice = 20500.0;

  const candles: CandleItem[] = [];
  const nowMs = Date.now();
  let currentClose = basePrice;

  for (let i = count; i >= 0; i--) {
    const timeMs = nowMs - i * stepMin * 60 * 1000;
    const d = new Date(timeMs);
    const pad = (n: number) => String(n).padStart(2, '0');
    const timeStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    
    const changePct = (Math.random() - 0.495) * 0.003;
    const open = currentClose;
    const close = open * (1 + changePct);
    const high = Math.max(open, close) * (1 + Math.random() * 0.0015);
    const low = Math.min(open, close) * (1 - Math.random() * 0.0015);
    currentClose = close;

    candles.push({
      time: timeStr,
      timestamp: Math.floor(timeMs / 1000),
      open: parseFloat(open.toFixed(basePrice > 100 ? 2 : 5)),
      high: parseFloat(high.toFixed(basePrice > 100 ? 2 : 5)),
      low: parseFloat(low.toFixed(basePrice > 100 ? 2 : 5)),
      close: parseFloat(close.toFixed(basePrice > 100 ? 2 : 5)),
      volume: Math.floor(Math.random() * 800) + 200,
    });
  }
  return candles;
}

function aggregateCandles(candles: CandleItem[], targetTf: string, baseTf: string = 'M5'): CandleItem[] {
  if (!candles || candles.length === 0) return [];
  if (targetTf === baseTf) return candles;

  const tfMinutes: Record<string, number> = {
    M1: 1,
    M5: 5,
    M15: 15,
    M30: 30,
    H1: 60,
    H4: 240,
    D1: 1440,
  };

  const baseMin = tfMinutes[baseTf] || 5;
  const targetMin = tfMinutes[targetTf] || 15;
  const ratio = Math.max(1, Math.round(targetMin / baseMin));

  if (ratio <= 1) return candles;

  const result: CandleItem[] = [];
  for (let i = 0; i < candles.length; i += ratio) {
    const chunk = candles.slice(i, i + ratio);
    if (chunk.length === 0) continue;
    const open = chunk[0].open;
    const close = chunk[chunk.length - 1].close;
    let high = -Infinity;
    let low = Infinity;
    let volume = 0;
    chunk.forEach(c => {
      if (c.high > high) high = c.high;
      if (c.low < low) low = c.low;
      volume += c.volume || 0;
    });
    result.push({
      time: chunk[0].time,
      timestamp: chunk[0].timestamp || (i * 300000),
      open,
      high,
      low,
      close,
      volume,
    });
  }
  return result;
}

interface OpenPosition {
  symbol: string;
  direction: 'long' | 'short';
  size: number;
  entryPrice: number;
  entryTime: string;
  entryBarIndex: number;
  stopLoss: number | null;
  takeProfit: number | null;
  riskAmount?: number;
  targetProfit?: number;
  rrRatio?: number;
}

interface ReplayTrade {
  id: number;
  symbol: string;
  direction: 'long' | 'short';
  size: number;
  entryPrice: number;
  exitPrice: number;
  entryTime: string;
  exitTime: string;
  profit: number;
  pnlPercent: number;
  exitReason: 'Stop Loss' | 'Take Profit' | 'Manual Close';
  rrRatio?: number;
  stopLoss?: number | null;
  takeProfit?: number | null;
}

interface ManualBarReplayProps {
  initialSymbol?: string;
  initialTimeframe?: string;
  popularSymbols?: string[];
  allSymbols?: string[];
}

const formatPriceNumber = (price: number, basePrice?: number): string => {
  if (isNaN(price)) return '0.00';
  const ref = basePrice || price;
  if (ref > 500) return price.toFixed(2);
  if (ref > 50) return price.toFixed(3);
  return price.toFixed(5);
};

const formatPips = (priceDiff: number, basePrice: number): string => {
  if (isNaN(priceDiff) || priceDiff <= 0) return '0 点';
  if (basePrice > 500) {
    return `${priceDiff.toFixed(2)} 点`;
  }
  if (basePrice > 50) {
    return `${(priceDiff * 100).toFixed(1)} 点`;
  }
  return `${(priceDiff * 10000).toFixed(1)} 点`;
};

function drawRoundedRect(
  ctx: CanvasRenderingContext2D, 
  x: number, 
  y: number, 
  width: number, 
  height: number, 
  radius: number
) {
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + width - radius, y);
  ctx.arcTo(x + width, y, x + width, y + radius, radius);
  ctx.lineTo(x + width, y + height - radius);
  ctx.arcTo(x + width, y + height, x + width - radius, y + height, radius);
  ctx.lineTo(x + radius, y + height);
  ctx.arcTo(x, y + height, x, y + height - radius, radius);
  ctx.lineTo(x, y + radius);
  ctx.arcTo(x, y, x + radius, y, radius);
  ctx.closePath();
}

// Interactive SVG Equity Curve Component for Strategy Tester
const ReplayEquityCurve: React.FC<{
  data: Array<{ tradeIndex: number; time: string; capital: number; profit: number; drawdown: number; drawdownPct: number }>;
  initialCapital: number;
}> = ({ data, initialCapital }) => {
  const [hoveredPoint, setHoveredPoint] = useState<any>(null);

  if (!data || data.length < 2) {
    return (
      <div className="h-64 flex flex-col items-center justify-center bg-gray-50 dark:bg-[#0b0f19] rounded-xl border border-gray-200 dark:border-white/10">
        <BarChart2 className="w-8 h-8 text-gray-400 dark:text-gray-500 mb-2" />
        <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">暂无资金曲线数据</p>
        <p className="text-[11px] text-gray-500 mt-0.5">完成第 1 笔回测交易后将在此自动绘制策略资产净值与回撤曲线</p>
      </div>
    );
  }

  const capitals = data.map(d => d.capital);
  const minVal = Math.min(...capitals, initialCapital * 0.96);
  const maxVal = Math.max(...capitals, initialCapital * 1.04);
  const range = maxVal - minVal || 1;

  const width = 800;
  const height = 260;
  const padding = { top: 25, right: 35, bottom: 35, left: 65 };
  const chartW = width - padding.left - padding.right;
  const chartH = height - padding.top - padding.bottom;

  const points = data.map((d, i) => {
    const x = padding.left + (i / (data.length - 1)) * chartW;
    const y = padding.top + chartH - ((d.capital - minVal) / range) * chartH;
    return { x, y, ...d };
  });

  const pathD = `M ${points.map(p => `${p.x},${p.y}`).join(' L ')}`;
  const areaD = `${pathD} L ${padding.left + chartW},${padding.top + chartH} L ${padding.left},${padding.top + chartH} Z`;

  const baselineY = padding.top + chartH - ((initialCapital - minVal) / range) * chartH;
  const finalCapital = data[data.length - 1].capital;
  const isProfitable = finalCapital >= initialCapital;
  const strokeColor = isProfitable ? '#089981' : '#f23645';

  return (
    <div className="w-full bg-gray-50 dark:bg-[#0f1422] rounded-xl border border-gray-200 dark:border-white/10 p-4 text-gray-800 dark:text-gray-200">
      <div className="flex flex-wrap justify-between items-center mb-3 px-1 text-xs">
        <div className="flex items-center space-x-3">
          <span className="font-medium text-gray-600 dark:text-gray-400">
            初始本金: <b className="font-mono text-gray-900 dark:text-white">${initialCapital.toLocaleString()}</b>
          </span>
          <span className={`font-bold font-mono ${isProfitable ? 'text-emerald-500 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'}`}>
            最终净值: ${finalCapital.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
          <span className={`px-2 py-0.5 rounded text-[11px] font-bold ${
            isProfitable ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30' : 'bg-rose-500/20 text-rose-600 dark:text-rose-400 border border-rose-500/30'
          }`}>
            {isProfitable ? '+' : ''}{(((finalCapital - initialCapital) / initialCapital) * 100).toFixed(2)}%
          </span>
        </div>
        <div className="text-[11px] text-gray-500 dark:text-gray-400 font-mono">
          共 {data.length - 1} 笔已平仓交易
        </div>
      </div>

      <div className="relative w-full overflow-hidden">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full h-64 overflow-visible">
          <defs>
            <linearGradient id="replayEquityGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0.3" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0.0" />
            </linearGradient>
          </defs>

          {/* Grid lines */}
          {[0, 0.25, 0.5, 0.75, 1].map((pct, idx) => {
            const y = padding.top + chartH * pct;
            const val = maxVal - pct * range;
            return (
              <g key={idx}>
                <line x1={padding.left} y1={y} x2={width - padding.right} y2={y} stroke="currentColor" className="text-gray-200 dark:text-white/10" strokeDasharray="3 3" />
                <text x={padding.left - 8} y={y + 3.5} textAnchor="end" className="text-[10px] fill-gray-400 font-mono">
                  ${Math.round(val).toLocaleString()}
                </text>
              </g>
            );
          })}

          {/* Initial Capital Baseline */}
          <line
            x1={padding.left}
            y1={baselineY}
            x2={width - padding.right}
            y2={baselineY}
            stroke="#64748b"
            strokeDasharray="4 4"
            strokeWidth="1.2"
          />
          <text x={width - padding.right - 4} y={baselineY - 4} textAnchor="end" className="text-[9px] fill-gray-400 font-mono">
            基准 ${initialCapital.toLocaleString()}
          </text>

          {/* Area under curve */}
          <path d={areaD} fill="url(#replayEquityGrad)" />

          {/* Curve line */}
          <path d={pathD} fill="none" stroke={strokeColor} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />

          {/* Trade point dots */}
          {points.map((p, idx) => (
            <circle
              key={idx}
              cx={p.x}
              cy={p.y}
              r={idx === 0 || idx === points.length - 1 ? 4.5 : 3}
              fill={idx === 0 ? '#94a3b8' : (p.profit >= 0 ? '#10B981' : '#EF4444')}
              stroke="#ffffff"
              strokeWidth="1.5"
              className="cursor-pointer transition-transform hover:scale-150"
              onMouseEnter={() => setHoveredPoint(p)}
              onMouseLeave={() => setHoveredPoint(null)}
            />
          ))}
        </svg>

        {/* Hover Tooltip */}
        {hoveredPoint && (
          <div 
            className="absolute z-10 bg-gray-900/95 text-white text-[11px] p-2.5 rounded-lg pointer-events-none shadow-xl border border-gray-700/80 -translate-x-1/2 -translate-y-full"
            style={{ 
              left: `${(hoveredPoint.x / width) * 100}%`, 
              top: `${(hoveredPoint.y / height) * 100}%`,
              marginTop: '-10px'
            }}
          >
            <div className="font-bold text-gray-200">
              {hoveredPoint.tradeIndex === 0 ? '初始状态' : `交易 #${hoveredPoint.tradeIndex}`}
            </div>
            {hoveredPoint.tradeIndex > 0 && (
              <div className={hoveredPoint.profit >= 0 ? 'text-emerald-400 font-mono font-bold' : 'text-rose-400 font-mono font-bold'}>
                盈亏: {hoveredPoint.profit >= 0 ? `+$${hoveredPoint.profit}` : `-$${Math.abs(hoveredPoint.profit)}`}
              </div>
            )}
            <div className="font-mono text-gray-300">
              结余净值: ${hoveredPoint.capital.toLocaleString()}
            </div>
            {hoveredPoint.drawdown > 0 && (
              <div className="text-red-400 text-[10px]">
                峰值回撤: -${hoveredPoint.drawdown} (-{hoveredPoint.drawdownPct}%)
              </div>
            )}
            <div className="text-[10px] text-gray-400 mt-0.5">
              时间: {hoveredPoint.time}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

export default function ManualBarReplay({ 
  initialSymbol = 'EURUSD', 
  initialTimeframe = 'M5',
  popularSymbols = [],
  allSymbols = [] 
}: ManualBarReplayProps) {
  const [internalSymbols, setInternalSymbols] = useState<string[]>(allSymbols);
  const [internalPopular, setInternalPopular] = useState<string[]>(popularSymbols);

  useEffect(() => {
    if (allSymbols && allSymbols.length > 0) {
      setInternalSymbols(allSymbols);
    }
  }, [allSymbols]);

  useEffect(() => {
    if (popularSymbols && popularSymbols.length > 0) {
      setInternalPopular(popularSymbols);
    }
  }, [popularSymbols]);

  useEffect(() => {
    if (allSymbols.length === 0 && typeof getAvailableCandleSymbols === 'function') {
      try {
        const p = getAvailableCandleSymbols();
        if (p && typeof p.then === 'function') {
          p.then(res => {
            if (res?.symbols && res.symbols.length > 0) {
              setInternalSymbols(res.symbols);
            }
            if (res?.popularSymbols && res.popularSymbols.length > 0) {
              setInternalPopular(res.popularSymbols);
            }
          }).catch(() => {});
        }
      } catch {
        // Ignore fallback errors
      }
    }
  }, []);

  const [symbol, setSymbol] = useState(initialSymbol);
  const [timeframe, setTimeframe] = useState(initialTimeframe);
  const [allCandles, setAllCandles] = useState<CandleItem[]>([]);
  const [contractSize, setContractSize] = useState<number>(100000);
  const [currentIndex, setCurrentIndex] = useState<number>(50); // Start showing first 50 bars
  const [loading, setLoading] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playSpeed, setPlaySpeed] = useState<number>(1000); // ms per bar

  // TradingView Style Position & Risk Sizer State
  const [accountCapital, setAccountCapital] = useState<number>(10000);
  const [riskPercent, setRiskPercent] = useState<number>(1); // 1%
  const [orderDirection, setOrderDirection] = useState<'long' | 'short'>('long');
  const [riskRewardRatio, setRiskRewardRatio] = useState<number>(2.0); // 1:2
  const [slPrice, setSlPrice] = useState<string>('');
  const [tpPrice, setTpPrice] = useState<string>('');
  const [lotSize, setLotSize] = useState<string>('0.1');
  const [autoSizing, setAutoSizing] = useState<boolean>(true);
  const [showTvVisuals, setShowTvVisuals] = useState<boolean>(true);
  const [orderErrorMsg, setOrderErrorMsg] = useState<string | null>(null);
  const [replayBarPosition, setReplayBarPosition] = useState<'bottom' | 'top'>('bottom');
  const userCustomizedSlTp = useRef<boolean>(false);

  // TradingView Position Ruler Coordinates
  interface WindowPositionRuler {
    direction: 'long' | 'short';
    entryPrice: number;
    slPrice: number;
    tpPrice: number;
    startBarTime: string | null;
    anchorOffset: number | null;
    barSpan: number;
  }
  const [plannedEntryPrice, setPlannedEntryPrice] = useState<number | null>(null);
  const [rulerStartBarTime, setRulerStartBarTime] = useState<string | null>(null);
  const [rulerAnchorOffset, setRulerAnchorOffset] = useState<number | null>(null);
  const [rulerBarSpan, setRulerBarSpan] = useState<number>(18);
  // Multi-window ruler sync toggle: default false so multi-screen windows can draw independent Long/Short rulers
  const [syncRulerAcrossWindows, setSyncRulerAcrossWindows] = useState<boolean>(false);
  const syncRulerAcrossWindowsRef = useRef<boolean>(false);
  syncRulerAcrossWindowsRef.current = syncRulerAcrossWindows;
  const [secondaryRulers, setSecondaryRulers] = useState<Record<number, WindowPositionRuler>>({});
  const secondaryRulersRef = useRef<Record<number, WindowPositionRuler>>({});
  secondaryRulersRef.current = secondaryRulers;

  // Theme support
  const { theme } = useTheme();
  const isDark = theme === 'dark';
  const [tvViewportTick, setTvViewportTick] = useState<number>(0);

  // Manual Chart Drawing State (手动画线系统)
  type DrawingTool = 'pointer' | 'jump' | 'long' | 'short' | 'horizontal' | 'trendline' | 'rectangle';
  const [activeTool, setActiveTool] = useState<DrawingTool>('pointer');
  const [horizontalLines, setHorizontalLines] = useState<Array<{ id: string; price: number; label?: string }>>([]);
  const horizontalLinesRef = useRef<Array<{ id: string; price: number; label?: string }>>([]);
  horizontalLinesRef.current = horizontalLines;

  const [trendLines, setTrendLines] = useState<Array<{
    id: string;
    x1: number;
    y1: number;
    price1: number;
    x2: number;
    y2: number;
    price2: number;
    timeSec1?: number;
    timeSec2?: number;
    logical1?: number;
    logical2?: number;
  }>>([]);
  const trendLinesRef = useRef(trendLines);
  trendLinesRef.current = trendLines;

  const [rectangles, setRectangles] = useState<ChartRectangle[]>([]);
  const rectanglesRef = useRef<ChartRectangle[]>([]);
  rectanglesRef.current = rectangles;

  type SelectedDrawing =
    | { type: 'horizontal'; id: string }
    | { type: 'trendline'; id: string }
    | { type: 'rectangle'; id: string }
    | { type: 'ruler'; winIdx: number }
    | null;
  const [selectedDrawing, setSelectedDrawing] = useState<SelectedDrawing>(null);
  const selectedDrawingRef = useRef<SelectedDrawing>(null);
  selectedDrawingRef.current = selectedDrawing;

  const showTvVisualsRef = useRef<boolean>(showTvVisuals);
  showTvVisualsRef.current = showTvVisuals;

  const [isDrawingRect, setIsDrawingRect] = useState<boolean>(false);
  const [rectStart, setRectStart] = useState<{ x: number; y: number; price: number; timeSec?: number; logical?: number } | null>(null);
  const [rectCurrent, setRectCurrent] = useState<{ x: number; y: number; price: number; timeSec?: number; logical?: number } | null>(null);

  const [dragTarget, setDragTarget] = useState<{
    type: 'tp' | 'sl' | 'entry' | 'width' | 'left_width' | 'horizontal';
    winIdx?: number;
    lineId?: string;
    startY: number;
    startX?: number;
    startPrice?: number;
    startSpan?: number;
    startLogical?: number;
    startAnchorIdx?: number;
    startSl?: number;
    startTp?: number;
    startEntry?: number;
  } | null>(null);
  const [hoverHandle, setHoverHandle] = useState<string | null>(null);
  const hoverHandleRef = useRef<string | null>(null);
  hoverHandleRef.current = hoverHandle;
  const [isDrawingTrend, setIsDrawingTrend] = useState<boolean>(false);
  const [trendStart, setTrendStart] = useState<{ x: number; y: number; price: number; timeSec?: number; logical?: number } | null>(null);
  const [trendCurrent, setTrendCurrent] = useState<{ x: number; y: number; price: number; timeSec?: number; logical?: number } | null>(null);
  const [hoverPrice, setHoverPrice] = useState<number | null>(null);
  const [mousePos, setMousePos] = useState<{ x: number; y: number } | null>(null);

  // Per-Window Indicators State (各图表窗口独立技术指标配置)
  interface WindowIndicators {
    ma20: boolean;
    ma50: boolean;
    ma200: boolean;
    ema9: boolean;
    bollinger: boolean;
    volume: boolean;
    rsi: boolean;
  }
  const DEFAULT_WINDOW_INDICATORS: WindowIndicators = {
    ma20: false,
    ma50: false,
    ma200: false,
    ema9: false,
    bollinger: false,
    volume: false,
    rsi: false,
  };
  const [windowIndicators, setWindowIndicators] = useState<Record<number, WindowIndicators>>({});
  const [openIndicatorMenuWin, setOpenIndicatorMenuWin] = useState<number | null>(null);

  const getWindowIndicators = useCallback(
    (winIdx: number): WindowIndicators => windowIndicators[winIdx] || DEFAULT_WINDOW_INDICATORS,
    [windowIndicators]
  );

  const toggleWindowIndicator = useCallback(
    (winIdx: number, key: keyof WindowIndicators, checked: boolean) => {
      setWindowIndicators((prev) => ({
        ...prev,
        [winIdx]: {
          ...(prev[winIdx] || DEFAULT_WINDOW_INDICATORS),
          [key]: checked,
        },
      }));
    },
    []
  );

  // Replay Mode Toggle (TradingView 原生回放栏显隐)
  const [isReplayActive, setIsReplayActive] = useState<boolean>(true);
  const [showDrawings, setShowDrawings] = useState<boolean>(true);
  const showDrawingsRef = useRef<boolean>(true);
  showDrawingsRef.current = showDrawings;

  const deleteSelectedDrawing = useCallback((target: SelectedDrawing) => {
    if (!target) return;
    if (target.type === 'horizontal') {
      setHorizontalLines(prev => prev.filter(l => l.id !== target.id));
    } else if (target.type === 'trendline') {
      setTrendLines(prev => prev.filter(l => l.id !== target.id));
    } else if (target.type === 'rectangle') {
      setRectangles(prev => prev.filter(r => r.id !== target.id));
    } else if (target.type === 'ruler') {
      if (syncRulerAcrossWindowsRef.current || target.winIdx === 0) {
        setShowTvVisuals(false);
        setPlannedEntryPrice(null);
        setRulerStartBarTime(null);
        setRulerAnchorOffset(null);
      } else {
        setSecondaryRulers((prev) => {
          const next = { ...prev };
          delete next[target.winIdx];
          return next;
        });
      }
    }
    setSelectedDrawing(null);
    setHoverHandle(null);
    setDragTarget(null);
  }, []);

  const hitTestDrawingAtPoint = useCallback((winIdx: number, mouseX: number, mouseY: number): string | null => {
    if (!showDrawingsRef.current) return null;
    const scale = scaleRefs.current[winIdx] || (winIdx === 0 ? scaleRef.current : null);
    const chart = tvCharts.current[winIdx];
    const series = tvSeries.current[winIdx];

    const hasRulerOnWindow =
      syncRulerAcrossWindowsRef.current || winIdx === 0
        ? showTvVisualsRef.current
        : Boolean(secondaryRulersRef.current[winIdx]);

    // 1. TradingView position ruler handles & full-border hit areas (highest priority for smooth dragging)
    if (hasRulerOnWindow && scale?.tvVisuals) {
      const { tpY, slY, entryY, boxLeft, boxRight, boxCenterX, topY, bottomY, handleWidthY } = scale.tvVisuals;
      const cx = boxCenterX ?? (boxLeft + boxRight) / 2;
      const ys = [topY, bottomY, entryY, slY, tpY].filter((v): v is number => typeof v === 'number' && isFinite(v));
      const minY = ys.length > 0 ? Math.min(...ys) : 0;
      const maxY = ys.length > 0 ? Math.max(...ys) : 0;
      const withinBoxX = mouseX >= boxLeft - 6 && mouseX <= boxRight + 6;

      // Entire green TP border or center circle
      if (tpY !== null && (Math.hypot(mouseX - cx, mouseY - tpY) <= 14 || (withinBoxX && Math.abs(mouseY - tpY) <= 8))) {
        return 'tp';
      }
      // Entire red SL border or center circle
      if (slY !== null && (Math.hypot(mouseX - cx, mouseY - slY) <= 14 || (withinBoxX && Math.abs(mouseY - slY) <= 8))) {
        return 'sl';
      }
      // Entire purple Entry line or center circle
      if (entryY !== null && (Math.hypot(mouseX - cx, mouseY - entryY) <= 14 || (withinBoxX && Math.abs(mouseY - entryY) <= 8))) {
        return 'entry';
      }
      // Right edge resize handle (anywhere along right edge)
      const wy = handleWidthY ?? (ys.length >= 2 ? (minY + maxY) / 2 : entryY);
      if (
        (wy !== null && wy !== undefined && Math.hypot(mouseX - boxRight, mouseY - wy) <= 14) ||
        (Math.abs(mouseX - boxRight) <= 8 && mouseY >= minY - 4 && mouseY <= maxY + 4)
      ) {
        return 'width';
      }
      // Left edge resize handle (anywhere along left edge)
      if (
        (wy !== null && wy !== undefined && Math.hypot(mouseX - boxLeft, mouseY - wy) <= 14) ||
        (Math.abs(mouseX - boxLeft) <= 8 && mouseY >= minY - 4 && mouseY <= maxY + 4)
      ) {
        return 'left_width';
      }
    }

    // 2. Horizontal lines
    for (const hl of horizontalLinesRef.current) {
      let ly: number | null = null;
      if (series) {
        try {
          ly = series.priceToCoordinate(hl.price);
        } catch {}
      }
      if ((ly === null || !isFinite(ly)) && scale) {
        ly = scale.priceToY(hl.price);
      }
      if (ly !== null && isFinite(ly) && Math.abs(mouseY - ly) <= 10) {
        return 'h_' + hl.id;
      }
    }

    // 3. Trendlines (point-to-segment distance)
    const pointToSegDist = (px: number, py: number, x1: number, y1: number, x2: number, y2: number) => {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const lenSq = dx * dx + dy * dy;
      if (lenSq === 0) return Math.hypot(px - x1, py - y1);
      const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
      return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
    };

    for (let i = trendLinesRef.current.length - 1; winIdx === activeWindowIndexRef.current && i >= 0; i--) {
      const tl = trendLinesRef.current[i];
      let x1 = tl.x1;
      let y1 = tl.y1;
      let x2 = tl.x2;
      let y2 = tl.y2;
      if (series) {
        try {
          const c1 = series.priceToCoordinate(tl.price1);
          const c2 = series.priceToCoordinate(tl.price2);
          if (c1 !== null && isFinite(c1)) y1 = c1;
          if (c2 !== null && isFinite(c2)) y2 = c2;
        } catch {}
      }
      if (chart) {
        try {
          const ts = chart.timeScale();
          let cx1: number | null = null;
          let cx2: number | null = null;
          if (tl.timeSec1 !== undefined) cx1 = ts.timeToCoordinate(tl.timeSec1 as any);
          if (cx1 === null && tl.logical1 !== undefined) cx1 = ts.logicalToCoordinate(tl.logical1 as any);
          if (tl.timeSec2 !== undefined) cx2 = ts.timeToCoordinate(tl.timeSec2 as any);
          if (cx2 === null && tl.logical2 !== undefined) cx2 = ts.logicalToCoordinate(tl.logical2 as any);
          if (cx1 !== null && isFinite(cx1)) x1 = cx1;
          if (cx2 !== null && isFinite(cx2)) x2 = cx2;
        } catch {}
      }
      if (pointToSegDist(mouseX, mouseY, x1, y1, x2, y2) <= 10) {
        return 'tl_' + tl.id;
      }
    }

    // 4. Rectangles
    for (let i = rectanglesRef.current.length - 1; i >= 0; i--) {
      const r = rectanglesRef.current[i];
      let topY: number | null = null;
      let bottomY: number | null = null;
      if (series) {
        try {
          topY = series.priceToCoordinate(r.price1);
          bottomY = series.priceToCoordinate(r.price2);
        } catch {}
      }
      if ((topY === null || !isFinite(topY)) && scale) topY = scale.priceToY(r.price1);
      if ((bottomY === null || !isFinite(bottomY)) && scale) bottomY = scale.priceToY(r.price2);
      if (topY === null || bottomY === null) continue;

      let rx1 = r.x1;
      let rx2 = r.x2;
      if (chart) {
        try {
          const ts = chart.timeScale();
          let c1: number | null = null;
          let c2: number | null = null;
          if (r.timeSec1 !== undefined) c1 = ts.timeToCoordinate(r.timeSec1 as any);
          if (c1 === null && r.logical1 !== undefined) c1 = ts.logicalToCoordinate(r.logical1 as any);
          if (r.timeSec2 !== undefined) c2 = ts.timeToCoordinate(r.timeSec2 as any);
          if (c2 === null && r.logical2 !== undefined) c2 = ts.logicalToCoordinate(r.logical2 as any);
          if (c1 !== null && isFinite(c1)) rx1 = c1;
          if (c2 !== null && isFinite(c2)) rx2 = c2;
        } catch {}
      }

      const rectX = Math.min(rx1, rx2);
      const rectY = Math.min(topY, bottomY);
      const rectW = Math.max(10, Math.abs(rx2 - rx1));
      const rectH = Math.max(2, Math.abs(topY - bottomY));

      if (
        mouseX >= rectX - 6 &&
        mouseX <= rectX + rectW + 6 &&
        mouseY >= rectY - 6 &&
        mouseY <= rectY + rectH + 6
      ) {
        return 'rect_' + r.id;
      }
    }

    // 5. TradingView position ruler body (click anywhere on the box to select/delete)
    if (hasRulerOnWindow && scale?.tvVisuals) {
      const { boxLeft, boxRight, topY, bottomY, entryY, slY, tpY } = scale.tvVisuals;
      const ys = [topY, bottomY, entryY, slY, tpY].filter((v): v is number => typeof v === 'number' && isFinite(v));
      if (ys.length >= 2) {
        const minY = Math.min(...ys);
        const maxY = Math.max(...ys);
        if (mouseX >= boxLeft - 4 && mouseX <= boxRight + 4 && mouseY >= minY - 4 && mouseY <= maxY + 4) {
          return 'ruler_body';
        }
      }
    }

    return null;
  }, []);

  // TradingView Style Random Replay (随机K线盲测训练)
  const handleRandomReplay = () => {
    if (allCandles.length < 80) return;
    const minIdx = 40;
    const maxIdx = Math.max(minIdx + 1, allCandles.length - 50);
    const randomIdx = Math.floor(Math.random() * (maxIdx - minIdx + 1)) + minIdx;
    setCurrentIndex(randomIdx);
    setPosition(null);
    setIsPlaying(false);
    setPlannedEntryPrice(null);
    setRulerStartBarTime(null);
    setRulerAnchorOffset(null);
    setSaveSuccessMsg(`已随机切入历史行情 (第 ${randomIdx + 1} 根 K 线)，盲测训练开始！`);
    setTimeout(() => setSaveSuccessMsg(null), 3500);
  };

  // Jump to latest candle
  const handleJumpToLatest = () => {
    if (allCandles.length > 0) {
      setCurrentIndex(allCandles.length - 1);
      setPosition(null);
      setIsPlaying(false);
    }
  };

  // Fullscreen State (全屏沉浸式操作)
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const toggleFullscreen = () => {
    if (!document.fullscreenElement) {
      if (containerRef.current?.requestFullscreen) {
        containerRef.current.requestFullscreen().catch(() => {
          setIsFullscreen(prev => !prev);
        });
        setIsFullscreen(true);
      } else {
        setIsFullscreen(prev => !prev);
      }
    } else {
      if (document.exitFullscreen) {
        document.exitFullscreen().catch(() => {});
        setIsFullscreen(false);
      } else {
        setIsFullscreen(false);
      }
    }
  };

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(!!document.fullscreenElement);
    };
    document.addEventListener('fullscreenchange', handleFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleFullscreenChange);
  }, []);

  // Position & Replay Trades & Strategy Tester
  const [position, setPosition] = useState<OpenPosition | null>(null);
  const [replayTrades, setReplayTrades] = useState<ReplayTrade[]>([]);
  const [saveSuccessMsg, setSaveSuccessMsg] = useState<string | null>(null);
  const [saveLoading, setSaveLoading] = useState(false);
  const [reviewTrade, setReviewTrade] = useState<ReplayTrade | null>(null);
  const [statsTab, setStatsTab] = useState<'summary' | 'curve' | 'trades'>('summary');
  const [tradeFilter, setTradeFilter] = useState<'all' | 'win' | 'loss'>('all');

  // TradingView Workstation UI States
  const [isOrderPanelOpen, setIsOrderPanelOpen] = useState<boolean>(true);
  const [isBottomDockOpen, setIsBottomDockOpen] = useState<boolean>(true);
  const [bottomDockTab, setBottomDockTab] = useState<'strategy' | 'trading'>('strategy');

  // Multi-Timeframe Linked Windows State (最多4个周期窗口联动)
  const [windowCount, setWindowCount] = useState<number>(1); // 1, 2, 3, 4
  const [activeWindowIndex, setActiveWindowIndex] = useState<number>(0);
  const activeWindowIndexRef = useRef<number>(0);
  activeWindowIndexRef.current = activeWindowIndex;
  const [windowTimeframes, setWindowTimeframes] = useState<string[]>(['M5', 'M15', 'H1', 'H4']);
  const windowTimeframesRef = useRef<string[]>(['M5', 'M15', 'H1', 'H4']);
  windowTimeframesRef.current = windowTimeframes;
  const [windowCandles, setWindowCandles] = useState<Record<number, CandleItem[]>>({});
  const symbolRef = useRef<string>(symbol);
  symbolRef.current = symbol;
  const loadedWindowKeyRef = useRef<Record<number, string>>({});
  const [syncHoverTime, setSyncHoverTime] = useState<string | null>(null);

  // References for up to 4 canvas windows
  const canvasRefs = useRef<(HTMLCanvasElement | null)[]>([null, null, null, null]);
  const scaleRefs = useRef<any[]>([null, null, null, null]);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // References for TradingView Lightweight Charts up to 4 windows
  const tvContainers = useRef<(HTMLDivElement | null)[]>([null, null, null, null]);
  const tvCharts = useRef<(IChartApi | null)[]>([null, null, null, null]);
  const tvSeries = useRef<(ISeriesApi<'Candlestick'> | null)[]>([null, null, null, null]);
  const tvMarkers = useRef<(ISeriesMarkersPluginApi<any> | null)[]>([null, null, null, null]);
  const tvPriceLines = useRef<{
    entryLine: any | null;
    slLine: any | null;
    tpLine: any | null;
  }>({
    entryLine: null,
    slLine: null,
    tpLine: null,
  });
  const timerRef = useRef<any>(null);
  const scaleRef = useRef<{
    w: number;
    h: number;
    chartPadding: { top: number; right: number; bottom: number; left: number };
    chartW: number;
    chartH: number;
    minPrice: number;
    maxPrice: number;
    priceRange: number;
    priceToY: (price: number) => number;
    yToPrice: (y: number) => number;
    tvVisuals?: {
      entryY: number;
      slY: number;
      tpY: number | null;
      boxLeft: number;
      boxRight: number;
      boxW: number;
      boxCenterX?: number;
      topY?: number;
      bottomY?: number;
      handleWidthY?: number;
    };
  } | null>(null);

  // Load candle data
  const loadCandleData = useCallback(async () => {
    const requestSymbol = symbol;
    try {
      setLoading(true);
      setIsPlaying(false);
      setPosition(null);
      setReplayTrades([]);
      const data = await fetchCandles({
        symbol: requestSymbol,
        timeframe,
        count: 400,
      });

      if (symbolRef.current !== requestSymbol) return;

      if (data.candles && data.candles.length > 50) {
        setAllCandles(data.candles);
        const firstPrice = data.candles[0]?.close || 0;
        const defaultContractSize = (firstPrice > 100 || requestSymbol.includes('纳斯达克') || requestSymbol.includes('BTC') || requestSymbol.includes('US100') || requestSymbol.includes('XAU')) ? 1.0 : 100000.0;
        setContractSize(data.contractSize || defaultContractSize);
        setCurrentIndex(50); // Cut off past 50 bars
      } else {
        const fallback = generateClientFallbackCandles(requestSymbol, timeframe, 400);
        setAllCandles(fallback);
        const firstPrice = fallback[0]?.close || 0;
        setContractSize(firstPrice > 100 || requestSymbol.includes('JPY') || requestSymbol.includes('XAU') || requestSymbol.includes('BTC') || requestSymbol.includes('纳斯达克') || requestSymbol.includes('US100') ? 1.0 : 100000);
        setCurrentIndex(50);
      }
    } catch (err: any) {
      if (symbolRef.current !== requestSymbol) return;
      console.warn('获取行情接口失败，自动启用前端高保真本地仿真行情备用引擎:', err);
      const fallback = generateClientFallbackCandles(requestSymbol, timeframe, 400);
      setAllCandles(fallback);
      const firstPrice = fallback[0]?.close || 0;
      setContractSize(firstPrice > 100 || requestSymbol.includes('JPY') || requestSymbol.includes('XAU') || requestSymbol.includes('BTC') || requestSymbol.includes('纳斯达克') || requestSymbol.includes('US100') ? 1.0 : 100000);
      setCurrentIndex(50);
    } finally {
      if (symbolRef.current === requestSymbol) {
        setLoading(false);
      }
    }
  }, [symbol, timeframe]);

  useEffect(() => {
    loadCandleData();
  }, [loadCandleData]);

  // Reset secondary window candle cache & symbol-specific price anchors whenever symbol changes
  useEffect(() => {
    loadedWindowKeyRef.current = {};
    setWindowCandles({});
    setSecondaryRulers({});
    setPlannedEntryPrice(null);
    setRulerStartBarTime(null);
    setRulerAnchorOffset(null);
    userCustomizedSlTp.current = false;
    setSelectedDrawing(null);

    // Re-enable right price scale autoScale on all active charts for the new symbol's price range
    tvCharts.current.forEach((chart) => {
      if (!chart) return;
      try {
        chart.priceScale('right').applyOptions({ autoScale: true });
      } catch {}
    });
  }, [symbol]);

  // Keep windowTimeframes[0] in sync with primary timeframe
  useEffect(() => {
    setWindowTimeframes(prev => {
      if (prev[0] === timeframe) return prev;
      const next = [...prev];
      next[0] = timeframe;
      return next;
    });
  }, [timeframe]);

  // Fetch secondary window candles when multi-window is enabled or symbol/timeframe changes
  const loadWindowCandles = useCallback(async (winIdx: number, tf: string) => {
    if (winIdx === 0) return;
    const requestSymbol = symbol;
    const reqKey = `${requestSymbol}::${tf}`;
    loadedWindowKeyRef.current[winIdx] = reqKey;

    try {
      const data = await fetchCandles({
        symbol: requestSymbol,
        timeframe: tf,
        count: 400,
      });
      if (symbolRef.current !== requestSymbol || windowTimeframesRef.current[winIdx] !== tf) {
        return;
      }
      if (data.candles && data.candles.length > 0) {
        setWindowCandles(prev => ({
          ...prev,
          [winIdx]: data.candles,
        }));
      } else {
        setWindowCandles(prev => {
          if (!(winIdx in prev)) return prev;
          const next = { ...prev };
          delete next[winIdx];
          return next;
        });
      }
    } catch {
      if (symbolRef.current !== requestSymbol || windowTimeframesRef.current[winIdx] !== tf) {
        return;
      }
      // Clear stale cache so aggregateCandles provides aggregated fallback bars for the current symbol
      setWindowCandles(prev => {
        if (!(winIdx in prev)) return prev;
        const next = { ...prev };
        delete next[winIdx];
        return next;
      });
    }
  }, [symbol]);

  useEffect(() => {
    for (let i = 1; i < windowCount; i++) {
      const tf = windowTimeframes[i];
      const desiredKey = `${symbol}::${tf}`;
      if (loadedWindowKeyRef.current[i] !== desiredKey) {
        loadWindowCandles(i, tf);
      }
    }
  }, [symbol, windowCount, windowTimeframes, loadWindowCandles]);

  const handleWindowTimeframeChange = (winIdx: number, newTf: string) => {
    setWindowTimeframes(prev => {
      const next = [...prev];
      next[winIdx] = newTf;
      return next;
    });
    if (winIdx === 0) {
      setTimeframe(newTf);
    } else {
      delete loadedWindowKeyRef.current[winIdx];
      setWindowCandles(prev => {
        if (!(winIdx in prev)) return prev;
        const next = { ...prev };
        delete next[winIdx];
        return next;
      });
      loadWindowCandles(winIdx, newTf);
    }
  };

  // Current visible candles for master window 0
  const visibleCandles = allCandles.slice(0, currentIndex + 1);
  const currentCandle = visibleCandles[visibleCandles.length - 1];

  // Get all candles for window i (either direct MT5 candles or aggregated from base)
  const getWindowCandles = useCallback((winIdx: number): CandleItem[] => {
    if (winIdx === 0) return allCandles;
    const directCandles = windowCandles[winIdx];
    if (directCandles && directCandles.length > 20) return directCandles;
    return aggregateCandles(allCandles, windowTimeframes[winIdx], timeframe);
  }, [allCandles, windowCandles, windowTimeframes, timeframe]);

  // Get linked visible slice for window i (real-time intra-bar replay linkage without future leak)
  const getWindowVisibleSlice = useCallback((winIdx: number): CandleItem[] => {
    if (winIdx === 0) return visibleCandles;
    const winAll = getWindowCandles(winIdx);
    if (!winAll || winAll.length === 0) return [];
    if (!currentCandle) return winAll.slice(0, Math.min(50, winAll.length));

    const tfSecondsMap: Record<string, number> = {
      M1: 60, '1M': 60,
      M5: 300, '5M': 300,
      M15: 900, '15M': 900,
      M30: 1800, '30M': 1800,
      H1: 3600, '1H': 3600,
      H4: 14400, '4H': 14400,
      D1: 86400, '1D': 86400,
    };

    const masterTfSec = tfSecondsMap[(timeframe || 'M5').toUpperCase()] || 300;
    const targetTf = windowTimeframes[winIdx] || timeframe;
    const targetTfSec = tfSecondsMap[targetTf.toUpperCase()] || masterTfSec;

    const masterSec = parseCandleTimeToSeconds(currentCandle.time, currentCandle.timestamp);
    if (masterSec <= 0) {
      const ratio = (currentIndex + 1) / Math.max(1, allCandles.length);
      const targetCount = Math.max(1, Math.round(ratio * winAll.length));
      return winAll.slice(0, targetCount);
    }

    // Case 1: Secondary window is a HIGHER timeframe (e.g. Master M5 -> Secondary M15/M30/H1/H4/D1)
    // Synthesize the currently-forming higher-TF candle live from visibleCandles up to masterSec so it animates
    // bar-by-bar during replay and never leaks future OHLC!
    if (targetTfSec > masterTfSec) {
      let formingBarInWinAll: CandleItem | null = null;
      let formingStartSec = Math.floor(masterSec / targetTfSec) * targetTfSec;
      const completedBars: CandleItem[] = [];

      for (let i = 0; i < winAll.length; i++) {
        const c = winAll[i];
        const cSec = parseCandleTimeToSeconds(c.time, c.timestamp, i);
        if (cSec + targetTfSec <= masterSec) {
          // Fully completed bar strictly before the current forming bucket
          completedBars.push(c);
        } else if (cSec <= masterSec && masterSec < cSec + targetTfSec) {
          // Current in-progress bar in winAll — align bucket start to its exact broker timestamp
          formingBarInWinAll = c;
          formingStartSec = cSec;
          break;
        } else {
          // Strictly future bar — stop
          break;
        }
      }

      // Gather all visible master candles belonging to the currently-forming higher-TF bucket
      const bucketMasterBars: CandleItem[] = [];
      for (let j = visibleCandles.length - 1; j >= 0; j--) {
        const mc = visibleCandles[j];
        const mcSec = parseCandleTimeToSeconds(mc.time, mc.timestamp, j);
        if (mcSec < formingStartSec) break;
        if (mcSec <= masterSec) {
          bucketMasterBars.push(mc);
        }
      }
      bucketMasterBars.reverse();

      if (bucketMasterBars.length > 0) {
        const firstMcSec = parseCandleTimeToSeconds(bucketMasterBars[0].time, bucketMasterBars[0].timestamp);
        const partialStart = firstMcSec > formingStartSec + masterTfSec;
        const openPrice =
          partialStart && formingBarInWinAll ? formingBarInWinAll.open : bucketMasterBars[0].open;
        let highPrice = openPrice;
        let lowPrice = openPrice;
        let volSum = 0;
        for (const b of bucketMasterBars) {
          if (b.high > highPrice) highPrice = b.high;
          if (b.low < lowPrice) lowPrice = b.low;
          volSum += b.volume || 0;
        }
        const closePrice = bucketMasterBars[bucketMasterBars.length - 1].close;

        const liveFormingBar: CandleItem = {
          time: formingBarInWinAll ? formingBarInWinAll.time : bucketMasterBars[0].time,
          timestamp: formingBarInWinAll ? formingBarInWinAll.timestamp : formingStartSec,
          open: openPrice,
          high: highPrice,
          low: lowPrice,
          close: closePrice,
          volume: volSum,
        };

        return [...completedBars, liveFormingBar];
      }

      if (completedBars.length >= 5) {
        return completedBars;
      }
      const ratio = (currentIndex + 1) / Math.max(1, allCandles.length);
      const targetCount = Math.max(20, Math.round(ratio * winAll.length));
      return winAll.slice(0, Math.min(winAll.length, targetCount));
    }

    // Case 2: Secondary window is SAME or LOWER timeframe (e.g. Master H1 -> Secondary M15/M5)
    // Include all sub-bars inside the current master candle's time range [..., masterSec + masterTfSec)
    const cutoffSec = targetTfSec < masterTfSec ? masterSec + masterTfSec : masterSec + 1;
    let endIdx = winAll.findIndex((c, i) => {
      const cSec = parseCandleTimeToSeconds(c.time, c.timestamp, i);
      return cSec >= cutoffSec;
    });
    if (endIdx === -1) endIdx = winAll.length;
    if (endIdx >= 5) {
      return winAll.slice(0, endIdx);
    }
    // If masterSec precedes the secondary timeframe's available history window,
    // avoid collapsing the secondary chart to 1 stretched candle by showing a proportional history window.
    const ratio = (currentIndex + 1) / Math.max(1, allCandles.length);
    const targetCount = Math.max(20, Math.round(ratio * winAll.length));
    return winAll.slice(0, Math.min(winAll.length, targetCount));
  }, [getWindowCandles, visibleCandles, currentCandle, currentIndex, allCandles.length, timeframe, windowTimeframes]);

  // 1. Initialize TradingView Charts for active windows & keep ResizeObservers attached to ALL active windows
  useEffect(() => {
    const resizeObservers: ResizeObserver[] = [];
    const containerCleanups: (() => void)[] = [];
    const rafIds: number[] = [];

    const syncChartSize = (chart: IChartApi, container: HTMLDivElement) => {
      const rect = container.getBoundingClientRect();
      const width = Math.floor(rect.width || container.clientWidth);
      const height = Math.floor(rect.height || container.clientHeight);
      if (width > 0 && height > 0) {
        try {
          if (typeof (chart as any).resize === 'function') {
            (chart as any).resize(width, height);
          } else {
            chart.applyOptions({ width, height });
          }
          setTvViewportTick(t => (t + 1) % 100000);
        } catch {}
      }
    };

    for (let winIdx = 0; winIdx < windowCount; winIdx++) {
      const container = tvContainers.current[winIdx];
      if (!container) continue;

      try {
        if (!tvCharts.current[winIdx]) {
          const chart = createChart(container, {
            width: container.clientWidth || 600,
            height: container.clientHeight || 450,
            layout: {
              background: { type: ColorType.Solid, color: isDark ? '#0b0f19' : '#ffffff' },
              textColor: isDark ? '#94a3b8' : '#475569',
              fontSize: 11,
              fontFamily: 'JetBrains Mono, monospace, sans-serif',
            },
            grid: {
              vertLines: { color: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(0, 0, 0, 0.06)' },
              horzLines: { color: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(0, 0, 0, 0.06)' },
            },
            crosshair: {
              vertLine: {
                color: isDark ? '#a855f7' : '#9333ea',
                width: 1,
                style: LineStyle.Dashed,
              },
              horzLine: {
                color: isDark ? '#a855f7' : '#9333ea',
                width: 1,
                style: LineStyle.Dashed,
              },
            },
            timeScale: {
              borderColor: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.12)',
              timeVisible: true,
              secondsVisible: false,
              rightOffset: 35,
              barSpacing: 8,
              minBarSpacing: 0.5,
              fixLeftEdge: false,
              fixRightEdge: false,
            },
            rightPriceScale: {
              borderColor: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.12)',
              scaleMargins: {
                top: 0.12,
                bottom: 0.12,
              },
            },
          });

          const series = chart.addSeries(CandlestickSeries, {
            upColor: '#10B981',
            downColor: '#EF4444',
            borderVisible: false,
            wickUpColor: '#10B981',
            wickDownColor: '#EF4444',
          });

          tvCharts.current[winIdx] = chart;
          tvSeries.current[winIdx] = series;
          tvMarkers.current[winIdx] = createSeriesMarkers(series, []);

          // Listen for visible logical range and visible time range changes to sync overlay canvas drawings
          try {
            chart.timeScale().subscribeVisibleLogicalRangeChange(() => {
              setTvViewportTick(t => (t + 1) % 100000);
            });
            chart.timeScale().subscribeVisibleTimeRangeChange(() => {
              setTvViewportTick(t => (t + 1) % 100000);
            });
          } catch {}

          chart.subscribeCrosshairMove((param) => {
            if (winIdx === 0 && param.time && param.seriesData.has(series)) {
              const data = param.seriesData.get(series) as any;
              if (data && typeof data.open === 'number') {
                const change = data.close - data.open;
                const changePercent = data.open > 0 ? (change / data.open) * 100 : 0;
                setHoveredCandle({
                  open: data.open,
                  high: data.high,
                  low: data.low,
                  close: data.close,
                  change,
                  changePercent,
                });
              }
            }

            // Check if hovering near any drawing or position ruler handle/body
            if (param.point) {
              const foundHover = hitTestDrawingAtPoint(winIdx, param.point.x, param.point.y);
              setHoverHandle(foundHover);
            }
          });
        }

        const activeChart = tvCharts.current[winIdx];
        if (!activeChart) continue;

        let isPointerDownOnContainer = false;
        const handleContainerPointerDown = () => {
          isPointerDownOnContainer = true;
          if (!hoverHandleRef.current && selectedDrawingRef.current) {
            setSelectedDrawing(null);
          }
        };
        const handleContainerPointerUp = () => {
          if (isPointerDownOnContainer) {
            isPointerDownOnContainer = false;
            setTvViewportTick(t => (t + 1) % 100000);
          }
        };
        const handleContainerPointerMove = () => {
          if (isPointerDownOnContainer) {
            setTvViewportTick(t => (t + 1) % 100000);
          }
        };
        const handleContainerWheel = () => {
          setTvViewportTick(t => (t + 1) % 100000);
        };

        container.addEventListener('pointerdown', handleContainerPointerDown);
        window.addEventListener('pointerup', handleContainerPointerUp);
        container.addEventListener('pointermove', handleContainerPointerMove);
        container.addEventListener('wheel', handleContainerWheel, { passive: true });

        containerCleanups.push(() => {
          container.removeEventListener('pointerdown', handleContainerPointerDown);
          window.removeEventListener('pointerup', handleContainerPointerUp);
          container.removeEventListener('pointermove', handleContainerPointerMove);
          container.removeEventListener('wheel', handleContainerWheel);
        });

        // Always attach ResizeObserver for every active window (including existing window 0 when windowCount changes)
        if (typeof ResizeObserver !== 'undefined') {
          const ro = new ResizeObserver((entries) => {
            if (!entries || entries.length === 0) return;
            const { width, height } = entries[0].contentRect;
            const w = Math.floor(width);
            const h = Math.floor(height);
            if (w > 0 && h > 0 && activeChart) {
              try {
                if (typeof (activeChart as any).resize === 'function') {
                  (activeChart as any).resize(w, h);
                } else {
                  activeChart.applyOptions({ width: w, height: h });
                }
                setTvViewportTick(t => (t + 1) % 100000);
              } catch {}
            }
          });
          ro.observe(container);
          resizeObservers.push(ro);
        }

        // Immediately sync chart dimensions on next paint after layout switches (1/2/3/4 screens, panels, etc.)
        const rafId = requestAnimationFrame(() => syncChartSize(activeChart, container));
        rafIds.push(rafId);
      } catch (err) {
        console.warn('TradingView chart init skipped or mock fallback:', err);
      }
    }

    // Cleanup charts beyond active windowCount
    for (let i = windowCount; i < 4; i++) {
      if (tvCharts.current[i]) {
        try {
          tvCharts.current[i]?.remove();
        } catch {}
        tvCharts.current[i] = null;
        tvSeries.current[i] = null;
        tvMarkers.current[i] = null;
      }
    }

    return () => {
      rafIds.forEach((id) => cancelAnimationFrame(id));
      resizeObservers.forEach((ro) => ro.disconnect());
      containerCleanups.forEach((fn) => fn());
    };
  }, [windowCount, isDark, hitTestDrawingAtPoint]);

  // Dynamically update TradingView chart theme colors when theme changes
  useEffect(() => {
    tvCharts.current.forEach((chart) => {
      if (!chart) return;
      try {
        chart.applyOptions({
          layout: {
            background: { type: ColorType.Solid, color: isDark ? '#0b0f19' : '#ffffff' },
            textColor: isDark ? '#94a3b8' : '#475569',
          },
          grid: {
            vertLines: { color: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(0, 0, 0, 0.06)' },
            horzLines: { color: isDark ? 'rgba(255, 255, 255, 0.04)' : 'rgba(0, 0, 0, 0.06)' },
          },
          crosshair: {
            vertLine: { color: isDark ? '#a855f7' : '#9333ea' },
            horzLine: { color: isDark ? '#a855f7' : '#9333ea' },
          },
          timeScale: {
            borderColor: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.12)',
          },
          rightPriceScale: {
            borderColor: isDark ? 'rgba(255, 255, 255, 0.1)' : 'rgba(0, 0, 0, 0.12)',
          },
        });
      } catch (err) {
        console.warn('Failed to apply theme options to chart:', err);
      }
    });
  }, [theme, isDark]);

  // 2. Feed K-Line database candles to TradingView series
  useEffect(() => {
    for (let winIdx = 0; winIdx < windowCount; winIdx++) {
      const series = tvSeries.current[winIdx];
      const chart = tvCharts.current[winIdx];
      if (!series || !chart) continue;

      const winSlice = getWindowVisibleSlice(winIdx);
      const tvData = formatCandleListForTV(winSlice);
      if (tvData.length > 0) {
        try {
          series.setData(tvData);
          if (currentIndex <= 50) {
            chart.timeScale().scrollToPosition(35, false);
          }
        } catch (err) {
          console.warn('Failed to update TradingView series data:', err);
        }
      }
    }
  }, [currentIndex, allCandles, windowCandles, windowCount, windowTimeframes, getWindowVisibleSlice]);

  // 3. Update TradingView Executed Trade Markers
  useEffect(() => {
    const masterMarkers = tvMarkers.current[0];
    if (!masterMarkers) return;

    try {
      const markers: any[] = [];
      replayTrades.forEach((t) => {
        let entryTs = 0;
        if (t.entryTime) {
          const p = new Date(String(t.entryTime).replace(' ', 'T')).getTime();
          if (!isNaN(p)) entryTs = Math.floor(p / 1000);
        }
        let exitTs = 0;
        if (t.exitTime) {
          const p = new Date(String(t.exitTime).replace(' ', 'T')).getTime();
          if (!isNaN(p)) exitTs = Math.floor(p / 1000);
        }

        if (entryTs > 0) {
          markers.push({
            time: entryTs as any,
            position: t.direction === 'long' ? 'belowBar' : 'aboveBar',
            color: t.direction === 'long' ? '#10b981' : '#ef4444',
            shape: t.direction === 'long' ? 'arrowUp' : 'arrowDown',
            text: `${t.direction === 'long' ? '买入' : '卖出'} @ ${t.entryPrice}`,
          });
        }

        if (exitTs > 0) {
          markers.push({
            time: exitTs as any,
            position: t.direction === 'long' ? 'aboveBar' : 'belowBar',
            color: t.pnl >= 0 ? '#10b981' : '#ef4444',
            shape: 'circle',
            text: `平仓 ${t.pnl >= 0 ? '+' : ''}$${t.pnl.toFixed(2)}`,
          });
        }
      });

      if (markers.length > 0) {
        masterMarkers.setMarkers(markers.sort((a, b) => (a.time as number) - (b.time as number)));
      } else {
        masterMarkers.setMarkers([]);
      }
    } catch (err) {
      console.warn('Failed to update TradingView markers:', err);
    }
  }, [replayTrades]);

  // 5. Cleanup TradingView chart instances on component unmount
  useEffect(() => {
    return () => {
      tvCharts.current.forEach((chart) => {
        if (chart) {
          try {
            chart.remove();
          } catch {}
        }
      });
      tvCharts.current = [null, null, null, null];
      tvSeries.current = [null, null, null, null];
      tvMarkers.current = [null, null, null, null];
    };
  }, []);

  // Reset SL & TP to defaults based on direction and current candle
  const resetSlTpToDefaults = useCallback((dir: 'long' | 'short', candle?: CandleItem) => {
    const c = candle || currentCandle;
    if (!c) return;
    const entry = c.close;
    
    // Look back last 10 bars to estimate typical volatility
    const recentBars = allCandles.slice(Math.max(0, currentIndex - 10), currentIndex + 1);
    const avgRange = recentBars.length > 0 
      ? recentBars.reduce((acc, bar) => acc + (bar.high - bar.low), 0) / recentBars.length
      : entry * 0.003;
    
    const slDist = Math.max(avgRange * 1.2, entry * (entry > 500 ? 0.001 : 0.0015));
    
    let defaultSl: number;
    let defaultTp: number;

    if (dir === 'long') {
      defaultSl = entry - slDist;
      defaultTp = entry + slDist * riskRewardRatio;
    } else {
      defaultSl = entry + slDist;
      defaultTp = entry - slDist * riskRewardRatio;
    }

    setSlPrice(formatPriceNumber(defaultSl, entry));
    setTpPrice(formatPriceNumber(defaultTp, entry));
  }, [allCandles, currentIndex, currentCandle, riskRewardRatio]);

  // Initial and candle-change sync: keep default SL/TP dynamically anchored to current candle when no position is open
  useEffect(() => {
    if (!position && currentCandle) {
      if (!slPrice || !tpPrice || !userCustomizedSlTp.current) {
        resetSlTpToDefaults(orderDirection, currentCandle);
      } else {
        const curSl = parseFloat(slPrice);
        const curTp = parseFloat(tpPrice);
        // Validate against plannedEntryPrice when the user placed/dragged a ruler on the chart,
        // so moving the ruler away from currentCandle.close never gets wiped out or snapped back!
        const entry = plannedEntryPrice !== null ? plannedEntryPrice : currentCandle.close;
        const isInvalidLong = orderDirection === 'long' && (curSl >= entry || curTp <= entry);
        const isInvalidShort = orderDirection === 'short' && (curSl <= entry || curTp >= entry);
        if (isInvalidLong || isInvalidShort) {
          if (plannedEntryPrice === null) {
            resetSlTpToDefaults(orderDirection, currentCandle);
          }
        }
      }
    }
  }, [currentIndex, orderDirection, position, currentCandle, plannedEntryPrice, slPrice, tpPrice, resetSlTpToDefaults]);

  // Dynamic Position Sizing & Risk Calculations
  const entryPrice = position ? position.entryPrice : (plannedEntryPrice !== null ? plannedEntryPrice : (currentCandle?.close || 0));
  const parsedSl = parseFloat(slPrice);
  const parsedTp = parseFloat(tpPrice);

  const slDistance = (entryPrice > 0 && !isNaN(parsedSl)) ? Math.abs(entryPrice - parsedSl) : 0;
  const tpDistance = (entryPrice > 0 && !isNaN(parsedTp)) ? Math.abs(entryPrice - parsedTp) : 0;

  // Dollar Risk Budget
  const riskAmount = Math.round(accountCapital * (riskPercent / 100) * 100) / 100;

  // Calculated Lots based on Risk Budget and SL distance
  const calculatedLots = useMemo(() => {
    if (slDistance <= 0 || contractSize <= 0) return 0.1;
    const rawLots = riskAmount / (slDistance * contractSize);
    const rounded = Math.round(rawLots * 100) / 100;
    return Math.max(0.01, rounded);
  }, [riskAmount, slDistance, contractSize]);

  // Keep lotSize in sync if autoSizing is on
  useEffect(() => {
    if (autoSizing && calculatedLots > 0) {
      setLotSize(calculatedLots.toString());
    }
  }, [autoSizing, calculatedLots]);

  const activeLots = autoSizing ? calculatedLots : (parseFloat(lotSize) || 0.1);

  // Projected Dollar Loss & Profit
  const projectedLoss = slDistance > 0 ? Math.round(slDistance * activeLots * contractSize * 100) / 100 : riskAmount;
  const projectedProfit = tpDistance > 0 ? Math.round(tpDistance * activeLots * contractSize * 100) / 100 : 0;
  const currentRR = slDistance > 0 && tpDistance > 0 ? Math.round((tpDistance / slDistance) * 100) / 100 : riskRewardRatio;

  // TradingView Price Lines for Active Position & Planned TP / SL
  useEffect(() => {
    const masterSeries = tvSeries.current[0];
    if (!masterSeries) return;

    const lines = tvPriceLines.current;

    try {
      // Entry Line
      if (position && position.entryPrice > 0) {
        const title = `${position.direction === 'long' ? 'BUY' : 'SELL'} @ ${position.entryPrice}`;
        if (!lines.entryLine) {
          lines.entryLine = masterSeries.createPriceLine({
            price: position.entryPrice,
            color: '#3b82f6',
            lineWidth: 2,
            lineStyle: LineStyle.Solid,
            axisLabelVisible: true,
            title,
          });
        } else {
          lines.entryLine.applyOptions({ price: position.entryPrice, title });
        }
      } else if (lines.entryLine) {
        masterSeries.removePriceLine(lines.entryLine);
        lines.entryLine = null;
      }

      // Stop Loss Line (only for active open position to keep chart uncluttered like TradingView)
      if (position && position.stopLoss > 0) {
        const title = `止损 SL: ${position.stopLoss}`;
        if (!lines.slLine) {
          lines.slLine = masterSeries.createPriceLine({
            price: position.stopLoss,
            color: '#ef4444',
            lineWidth: 2,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title,
          });
        } else {
          lines.slLine.applyOptions({ price: position.stopLoss, title });
        }
      } else if (lines.slLine) {
        masterSeries.removePriceLine(lines.slLine);
        lines.slLine = null;
      }

      // Take Profit Line (only for active open position to keep chart uncluttered like TradingView)
      if (position && position.takeProfit && position.takeProfit > 0) {
        const title = `止盈 TP: ${position.takeProfit}`;
        if (!lines.tpLine) {
          lines.tpLine = masterSeries.createPriceLine({
            price: position.takeProfit,
            color: '#10b981',
            lineWidth: 2,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title,
          });
        } else {
          lines.tpLine.applyOptions({ price: position.takeProfit, title });
        }
      } else if (lines.tpLine) {
        masterSeries.removePriceLine(lines.tpLine);
        lines.tpLine = null;
      }
    } catch (err) {
      console.warn('Failed to update TradingView price lines:', err);
    }
  }, [position]);

  // Handlers for switching direction, quick SL, and applying R:R
  const handleSwitchDirection = (dir: 'long' | 'short') => {
    setOrderDirection(dir);
    userCustomizedSlTp.current = false;
    if (currentCandle) {
      resetSlTpToDefaults(dir, currentCandle);
    }
  };

  const handleApplyRR = (rr: number) => {
    setRiskRewardRatio(rr);
    if (!currentCandle && plannedEntryPrice === null) return;
    const entry = plannedEntryPrice !== null ? plannedEntryPrice : (currentCandle?.close || 0);
    const sl = parseFloat(slPrice);
    if (!isNaN(sl)) {
      const slDist = Math.abs(entry - sl);
      if (slDist > 0) {
        const newTp = orderDirection === 'long' 
          ? entry + slDist * rr 
          : entry - slDist * rr;
        setTpPrice(formatPriceNumber(newTp, entry));
      }
    }
  };

  const handleQuickSL = (type: 'bar' | 'swing3' | 'swing5' | 'pips20' | 'pips50') => {
    userCustomizedSlTp.current = false;
    if (!currentCandle) return;
    const entry = currentCandle.close;
    let targetSl = entry;

    if (type === 'bar') {
      targetSl = orderDirection === 'long' ? currentCandle.low : currentCandle.high;
    } else if (type === 'swing3') {
      const slice = visibleCandles.slice(-3);
      targetSl = orderDirection === 'long' 
        ? Math.min(...slice.map(c => c.low)) 
        : Math.max(...slice.map(c => c.high));
    } else if (type === 'swing5') {
      const slice = visibleCandles.slice(-5);
      targetSl = orderDirection === 'long' 
        ? Math.min(...slice.map(c => c.low)) 
        : Math.max(...slice.map(c => c.high));
    } else if (type === 'pips20') {
      const diff = entry > 500 ? 5 : (entry > 50 ? 0.20 : 0.0020);
      targetSl = orderDirection === 'long' ? entry - diff : entry + diff;
    } else if (type === 'pips50') {
      const diff = entry > 500 ? 15 : (entry > 50 ? 0.50 : 0.0050);
      targetSl = orderDirection === 'long' ? entry - diff : entry + diff;
    }

    setSlPrice(formatPriceNumber(targetSl, entry));

    // Update TP based on current R:R
    const slDist = Math.abs(entry - targetSl);
    if (slDist > 0) {
      const newTp = orderDirection === 'long' 
        ? entry + slDist * riskRewardRatio 
        : entry - slDist * riskRewardRatio;
      setTpPrice(formatPriceNumber(newTp, entry));
    }
  };

  // Advance 1 bar forward
  const stepForward = useCallback(() => {
    if (currentIndex >= allCandles.length - 1) {
      setIsPlaying(false);
      return;
    }

    const nextIdx = currentIndex + 1;
    const nextBar = allCandles[nextIdx];

    // Check position exit against next bar's high/low
    if (position) {
      let exitPrice: number | null = null;
      let exitReason: 'Stop Loss' | 'Take Profit' | 'Manual Close' | null = null;

      if (position.direction === 'long') {
        if (position.stopLoss && nextBar.open <= position.stopLoss) {
          exitPrice = nextBar.open;
          exitReason = 'Stop Loss';
        } else if (position.takeProfit && nextBar.open >= position.takeProfit) {
          exitPrice = nextBar.open;
          exitReason = 'Take Profit';
        } else if (position.stopLoss && nextBar.low <= position.stopLoss) {
          exitPrice = position.stopLoss;
          exitReason = 'Stop Loss';
        } else if (position.takeProfit && nextBar.high >= position.takeProfit) {
          exitPrice = position.takeProfit;
          exitReason = 'Take Profit';
        }
      } else {
        // short
        if (position.stopLoss && nextBar.open >= position.stopLoss) {
          exitPrice = nextBar.open;
          exitReason = 'Stop Loss';
        } else if (position.takeProfit && nextBar.open <= position.takeProfit) {
          exitPrice = nextBar.open;
          exitReason = 'Take Profit';
        } else if (position.stopLoss && nextBar.high >= position.stopLoss) {
          exitPrice = position.stopLoss;
          exitReason = 'Stop Loss';
        } else if (position.takeProfit && nextBar.low <= position.takeProfit) {
          exitPrice = position.takeProfit;
          exitReason = 'Take Profit';
        }
      }

      if (exitPrice !== null && exitReason !== null) {
        const diff = position.direction === 'long' 
          ? exitPrice - position.entryPrice 
          : position.entryPrice - exitPrice;
        const profit = diff * position.size * contractSize;
        const pnlPct = (diff / position.entryPrice) * 100;

        const closedTrade: ReplayTrade = {
          id: replayTrades.length + 1,
          symbol: position.symbol,
          direction: position.direction,
          size: position.size,
          entryPrice: position.entryPrice,
          exitPrice: exitPrice,
          entryTime: position.entryTime,
          exitTime: nextBar.time,
          profit: Math.round(profit * 100) / 100,
          pnlPercent: Math.round(pnlPct * 100) / 100,
          exitReason,
          rrRatio: position.rrRatio,
          stopLoss: position.stopLoss,
          takeProfit: position.takeProfit,
        };

        setReplayTrades(prev => [closedTrade, ...prev]);
        setPosition(null);
      }
    }

    setCurrentIndex(nextIdx);
  }, [currentIndex, allCandles, position, contractSize, replayTrades.length]);

  // Keyboard shortcuts: Space/ArrowRight to step forward, Delete/Backspace to delete selected drawing, Escape to cancel
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedDrawingRef.current) {
        e.preventDefault();
        deleteSelectedDrawing(selectedDrawingRef.current);
        return;
      }
      if (e.key === 'Escape') {
        if (selectedDrawingRef.current) {
          setSelectedDrawing(null);
        }
        setActiveTool('pointer');
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        stepForward();
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        stepForward();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [stepForward, deleteSelectedDrawing]);

  // Auto-play timer
  useEffect(() => {
    if (isPlaying) {
      timerRef.current = setInterval(() => {
        stepForward();
      }, playSpeed);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [isPlaying, playSpeed, stepForward]);

  // Open position with TradingView risk sizing
  const openOrder = (direction: 'long' | 'short') => {
    if (!currentCandle) {
      setOrderErrorMsg('暂无行情K线数据，无法开仓');
      return;
    }
    if (position) {
      setOrderErrorMsg('当前已有持仓，请先市价平仓或等待止盈止损触发后再开新仓');
      setTimeout(() => setOrderErrorMsg(null), 4000);
      return;
    }

    const currentEntry = currentCandle.close;
    
    // Estimate volatility distance
    const sliceCandles = allCandles.slice(0, currentIndex + 1);
    const recentCandles = sliceCandles.slice(-20);
    const avgRange = recentCandles.length > 0
      ? recentCandles.reduce((acc, c) => acc + (c.high - c.low), 0) / recentCandles.length
      : currentEntry * 0.002;
    const defaultSlDist = Math.max(avgRange * 1.5, currentEntry * (currentEntry > 500 ? 0.001 : 0.0015));

    let effectiveSl = slPrice ? parseFloat(slPrice) : null;
    let effectiveTp = tpPrice ? parseFloat(tpPrice) : null;

    // Validate and auto-correct SL if invalid or opposite side
    if (effectiveSl === null || isNaN(effectiveSl) || (direction === 'long' && effectiveSl >= currentEntry) || (direction === 'short' && effectiveSl <= currentEntry)) {
      effectiveSl = direction === 'long' ? currentEntry - defaultSlDist : currentEntry + defaultSlDist;
    }

    const slDist = Math.abs(currentEntry - effectiveSl);

    // Validate and auto-correct TP if invalid or opposite side
    const targetRr = (riskRewardRatio && riskRewardRatio > 0) ? riskRewardRatio : 2.0;
    if (effectiveTp === null || isNaN(effectiveTp) || (direction === 'long' && effectiveTp <= currentEntry) || (direction === 'short' && effectiveTp >= currentEntry)) {
      effectiveTp = direction === 'long' ? currentEntry + slDist * targetRr : currentEntry - slDist * targetRr;
    }

    const rawLots = autoSizing ? calculatedLots : parseFloat(lotSize);
    const safeLots = Math.max(0.01, isNaN(rawLots) || rawLots <= 0 ? (calculatedLots || 0.1) : rawLots);
    const loss = Math.round(slDist * safeLots * contractSize * 100) / 100;
    const profit = Math.round(Math.abs(effectiveTp - currentEntry) * safeLots * contractSize * 100) / 100;
    const actualRr = slDist > 0 ? Math.abs(effectiveTp - currentEntry) / slDist : targetRr;

    // Set position
    setPosition({
      symbol,
      direction,
      size: safeLots,
      entryPrice: currentEntry,
      entryTime: currentCandle.time,
      entryBarIndex: currentIndex,
      stopLoss: effectiveSl,
      takeProfit: effectiveTp,
      riskAmount: loss,
      targetProfit: profit,
      rrRatio: Math.round(actualRr * 100) / 100,
    });

    // Sync state so order drawer and drawing box reflect the exact placed order
    setOrderDirection(direction);
    setSlPrice(formatPriceNumber(effectiveSl, currentEntry));
    setTpPrice(formatPriceNumber(effectiveTp, currentEntry));

    setOrderErrorMsg(null);
    setSaveSuccessMsg(`开仓成功: ${direction === 'long' ? 'BUY 做多' : 'SELL 做空'} ${safeLots}手 @ ${currentEntry} (SL: ${formatPriceNumber(effectiveSl, currentEntry)} | TP: ${formatPriceNumber(effectiveTp, currentEntry)})`);
    setTimeout(() => setSaveSuccessMsg(null), 5000);
  };

  // Close position manually
  const closePosition = () => {
    if (!position || !currentCandle) return;
    const exitPrice = currentCandle.close;
    const diff = position.direction === 'long' 
      ? exitPrice - position.entryPrice 
      : position.entryPrice - exitPrice;
    const profit = diff * position.size * contractSize;
    const pnlPct = (diff / position.entryPrice) * 100;

    const closedTrade: ReplayTrade = {
      id: replayTrades.length + 1,
      symbol: position.symbol,
      direction: position.direction,
      size: position.size,
      entryPrice: position.entryPrice,
      exitPrice,
      entryTime: position.entryTime,
      exitTime: currentCandle.time,
      profit: Math.round(profit * 100) / 100,
      pnlPercent: Math.round(pnlPct * 100) / 100,
      exitReason: 'Manual Close',
      rrRatio: position.rrRatio,
      stopLoss: position.stopLoss,
      takeProfit: position.takeProfit,
    };

    setReplayTrades(prev => [closedTrade, ...prev]);
    setPosition(null);
  };

  // In-chart HUD Instant Order helper
  const handleOpenOrder = (dir: 'long' | 'short') => {
    openOrder(dir);
  };

  // Calculate floating PnL
  let floatingProfit = 0;
  let floatingPct = 0;
  if (position && currentCandle) {
    const diff = position.direction === 'long' 
      ? currentCandle.close - position.entryPrice 
      : position.entryPrice - currentCandle.close;
    floatingProfit = Math.round(diff * position.size * contractSize * 100) / 100;
    floatingPct = Math.round((diff / position.entryPrice) * 10000) / 100;
  }

  // Window Mouse Down Handler for Drawing & Dragging (支持多窗口联动交互)
  const handleWindowMouseDown = (e: React.MouseEvent<HTMLCanvasElement>, winIdx: number) => {
    setActiveWindowIndex(winIdx);
    const canvas = canvasRefs.current[winIdx] || canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    const scale = scaleRefs.current[winIdx] || scaleRef.current;

    // Use Lightweight Charts coordinate-to-price if available, else scale
    const series = tvSeries.current[winIdx];
    let clickedPrice = 0;
    if (series) {
      try {
        const tvPrice = series.coordinateToPrice(mouseY);
        if (tvPrice !== null && isFinite(tvPrice)) {
          clickedPrice = tvPrice;
        }
      } catch {}
    }
    if (!clickedPrice && scale) {
      clickedPrice = scale.yToPrice(mouseY);
    }
    if (!clickedPrice) {
      clickedPrice = currentCandle ? currentCandle.close : 100;
    }

    // 0. Tool: Jump to Bar / Cut-in Replay point (TradingView Scissors)
    if (activeTool === 'jump') {
      const winVisible = getWindowVisibleSlice(winIdx);
      if (winVisible.length > 0) {
        let targetCandle: CandleItem | null = null;
        const chart = tvCharts.current[winIdx];
        if (chart) {
          const timeScale = chart.timeScale();
          const t = timeScale.coordinateToTime(mouseX);
          const log = timeScale.coordinateToLogical(mouseX);
          if (t !== null && typeof t === 'number') {
            targetCandle = winVisible.find(c => {
              const sec = parseCandleTimeToSeconds(c.time, c.timestamp);
              return Math.abs(sec - (t as number)) < 60;
            }) || null;
          }
          if (!targetCandle && log !== null && typeof log === 'number') {
            const lIdx = Math.round(log);
            if (lIdx >= 0 && lIdx < winVisible.length) {
              targetCandle = winVisible[lIdx];
            }
          }
        }
        if (!targetCandle) {
          const displayCount = Math.min(65, winVisible.length);
          const chartW = scale?.chartW || (rect.width - 74);
          const paddingLeft = scale?.chartPadding?.left || 12;
          const barSpacing = chartW / displayCount;
          const clickedCol = Math.floor((mouseX - paddingLeft) / Math.max(1, barSpacing));
          const sliceCandles = winVisible.slice(winVisible.length - displayCount);
          if (clickedCol >= 0 && clickedCol < sliceCandles.length) {
            targetCandle = sliceCandles[clickedCol];
          }
        }

        if (targetCandle) {
          const targetTs = targetCandle.timestamp || parseTimestamp(targetCandle.time);
          let targetIdx = allCandles.findIndex(c => c.time === targetCandle.time);
          if (targetIdx < 0 && targetTs > 0) {
            targetIdx = allCandles.findIndex(c => (c.timestamp || parseTimestamp(c.time)) >= targetTs);
          }
          if (targetIdx >= 0) {
            setCurrentIndex(targetIdx);
            setPosition(null);
            setIsPlaying(false);
            setActiveTool('pointer');
          }
        }
      }
      return;
    }

    // 1. Tool: Horizontal Support/Resistance Line
    if (activeTool === 'horizontal') {
      setHorizontalLines(prev => [
        ...prev,
        {
          id: 'hl_' + Date.now(),
          price: clickedPrice,
          label: `支撑/阻力 ${formatPriceNumber(clickedPrice, clickedPrice)}`
        }
      ]);
      setActiveTool('pointer');
      return;
    }

    // 2. Tool: Long / Short Position Sizing Tool placement (TradingView风格放置)
    if (activeTool === 'long' || activeTool === 'short') {
      const isLong = activeTool === 'long';
      const entry = clickedPrice;

      // Determine clicked bar logical index & timestamp (supports both historical bars and future breathing space)
      const winVisible = getWindowVisibleSlice(winIdx);
      const chart = tvCharts.current[winIdx];
      let startBarTime: string | null = null;
      let startLogical: number | null = null;

      if (chart) {
        const timeScale = chart.timeScale();
        const log = timeScale.coordinateToLogical(mouseX);
        if (log !== null && typeof log === 'number' && isFinite(log)) {
          startLogical = Math.round(log);
        }
        const t = timeScale.coordinateToTime(mouseX);
        if (t !== null && typeof t === 'number') {
          let bestCandle: CandleItem | null = null;
          let bestDiff = Infinity;
          for (const c of winVisible) {
            const sec = parseCandleTimeToSeconds(c.time, c.timestamp);
            const diff = Math.abs(sec - t);
            if (diff < bestDiff) {
              bestDiff = diff;
              bestCandle = c;
            }
          }
          if (bestCandle) startBarTime = bestCandle.time;
        }
      }

      let resolvedStartBarTime: string | null = null;
      let resolvedAnchorOffset: number | null = null;

      if (startLogical !== null && winVisible.length > 0 && startLogical >= winVisible.length) {
        // Placed in the right future breathing space
        resolvedStartBarTime = null;
        resolvedAnchorOffset = startLogical - (winVisible.length - 1);
      } else {
        if (!startBarTime && winVisible.length > 0) {
          if (startLogical !== null && startLogical >= 0 && startLogical < winVisible.length) {
            startBarTime = winVisible[startLogical].time;
          } else {
            const displayCount = Math.min(65, winVisible.length);
            const chartW = scale?.chartW || (rect.width - 74);
            const paddingLeft = scale?.chartPadding?.left || 12;
            const barSpacing = chartW / Math.max(1, displayCount);
            const clickedCol = Math.floor((mouseX - paddingLeft) / Math.max(1, barSpacing));
            const sliceCandles = winVisible.slice(winVisible.length - displayCount);
            if (clickedCol >= 0 && clickedCol < sliceCandles.length) {
              startBarTime = sliceCandles[clickedCol].time;
            } else if (sliceCandles.length > 0) {
              startBarTime = sliceCandles[sliceCandles.length - 1].time;
            }
          }
        }
        resolvedStartBarTime = startBarTime;
        resolvedAnchorOffset = null;
      }

      // Calculate viewport-proportional SL/TP so the box always fits comfortably inside the visible chart
      let viewportRange = scale ? (scale.maxPrice - scale.minPrice) : entry * 0.02;
      if (series && rect.height > 40) {
        try {
          const topPrice = series.coordinateToPrice(rect.height * 0.12);
          const bottomPrice = series.coordinateToPrice(rect.height * 0.88);
          if (topPrice !== null && bottomPrice !== null && isFinite(topPrice) && isFinite(bottomPrice)) {
            const r = Math.abs(topPrice - bottomPrice);
            if (r > 0) viewportRange = r;
          }
        } catch {}
      }

      const rr = (riskRewardRatio && riskRewardRatio > 0) ? riskRewardRatio : 2.0;
      const totalSpanTarget = viewportRange * 0.36; // Keep TP+SL box ~36% of viewport height
      const typicalDist = Math.max(totalSpanTarget / (1 + rr), entry * 0.0005);

      const newSl = isLong ? entry - typicalDist : entry + typicalDist;
      const newTp = isLong ? entry + typicalDist * rr : entry - typicalDist * rr;

      if (syncRulerAcrossWindows || winIdx === 0) {
        setOrderDirection(isLong ? 'long' : 'short');
        userCustomizedSlTp.current = true;
        setPlannedEntryPrice(entry);
        setRulerStartBarTime(resolvedStartBarTime);
        setRulerAnchorOffset(resolvedAnchorOffset);
        setSlPrice(formatPriceNumber(newSl, entry));
        setTpPrice(formatPriceNumber(newTp, entry));
        setRulerBarSpan((prev) => (prev < 8 || prev > 40 ? 18 : prev));
        setShowTvVisuals(true);
      } else {
        setSecondaryRulers((prev) => ({
          ...prev,
          [winIdx]: {
            direction: isLong ? 'long' : 'short',
            entryPrice: entry,
            slPrice: parseFloat(formatPriceNumber(newSl, entry)),
            tpPrice: parseFloat(formatPriceNumber(newTp, entry)),
            startBarTime: resolvedStartBarTime,
            anchorOffset: resolvedAnchorOffset,
            barSpan: 18,
          },
        }));
      }
      setSelectedDrawing({ type: 'ruler', winIdx });
      setActiveTool('pointer');
      return;
    }

    // 4. Tool: Trendline Drawing Start
    if (activeTool === 'trendline') {
      const chart = tvCharts.current[winIdx];
      let timeSec: number | undefined;
      let logical: number | undefined;
      if (chart) {
        const t = chart.timeScale().coordinateToTime(mouseX);
        if (t !== null && typeof t === 'number') timeSec = t;
        const log = chart.timeScale().coordinateToLogical(mouseX);
        if (log !== null && typeof log === 'number') logical = log;
      }
      setIsDrawingTrend(true);
      setTrendStart({ x: mouseX, y: mouseY, price: clickedPrice, timeSec, logical });
      setTrendCurrent({ x: mouseX, y: mouseY, price: clickedPrice, timeSec, logical });
      return;
    }

    // 4.5. Tool: Rectangle Drawing Start (供求区间 / 矩形区域)
    if (activeTool === 'rectangle') {
      const chart = tvCharts.current[winIdx];
      let timeSec: number | undefined;
      let logical: number | undefined;
      if (chart) {
        const t = chart.timeScale().coordinateToTime(mouseX);
        if (t !== null && typeof t === 'number') timeSec = t;
        const log = chart.timeScale().coordinateToLogical(mouseX);
        if (log !== null && typeof log === 'number') logical = log;
      }
      setIsDrawingRect(true);
      setRectStart({ x: mouseX, y: mouseY, price: clickedPrice, timeSec, logical });
      setRectCurrent({ x: mouseX, y: mouseY, price: clickedPrice, timeSec, logical });
      return;
    }

    // 5. Tool: Pointer mode - Select / Drag TP, SL, Entry, Width, Left-Width, Horizontal Lines, Trendlines, Rectangles, or Ruler Body
    const hit = hitTestDrawingAtPoint(winIdx, mouseX, mouseY);
    const chartForDrag = tvCharts.current[winIdx];
    const startLogicalCoord = chartForDrag
      ? (() => {
          const log = chartForDrag.timeScale().coordinateToLogical(mouseX);
          return log !== null && typeof log === 'number' && isFinite(log) ? log : undefined;
        })()
      : undefined;
    const currentAnchorIdx: number | undefined = scale?.tvVisuals?.anchorIdx;
    const isSecondaryRuler = !syncRulerAcrossWindows && winIdx > 0;
    const activeSecRuler = isSecondaryRuler ? secondaryRulers[winIdx] : undefined;
    const rulerExistsHere = isSecondaryRuler ? Boolean(activeSecRuler) : showTvVisuals;

    if (hit === 'tp' && rulerExistsHere && scale?.tvVisuals) {
      const effectiveEntry = activeSecRuler ? activeSecRuler.entryPrice : (plannedEntryPrice !== null ? plannedEntryPrice : (currentCandle?.close || 0));
      const effectiveTp = activeSecRuler ? activeSecRuler.tpPrice : parsedTp;
      const effectiveSl = activeSecRuler ? activeSecRuler.slPrice : parsedSl;
      setSelectedDrawing({ type: 'ruler', winIdx });
      setDragTarget({
        type: 'tp',
        winIdx,
        startY: mouseY,
        startPrice: effectiveTp,
        startEntry: effectiveEntry,
        startSl: effectiveSl,
      });
      return;
    }
    if (hit === 'sl' && rulerExistsHere && scale?.tvVisuals) {
      const effectiveEntry = activeSecRuler ? activeSecRuler.entryPrice : (plannedEntryPrice !== null ? plannedEntryPrice : (currentCandle?.close || 0));
      const effectiveSl = activeSecRuler ? activeSecRuler.slPrice : parsedSl;
      const effectiveTp = activeSecRuler ? activeSecRuler.tpPrice : parsedTp;
      setSelectedDrawing({ type: 'ruler', winIdx });
      setDragTarget({
        type: 'sl',
        winIdx,
        startY: mouseY,
        startPrice: effectiveSl,
        startEntry: effectiveEntry,
        startTp: effectiveTp,
      });
      return;
    }
    if ((hit === 'entry' || hit === 'ruler_body') && rulerExistsHere && scale?.tvVisuals) {
      setSelectedDrawing({ type: 'ruler', winIdx });
      if (isSecondaryRuler || !position) {
        const effectiveEntry = activeSecRuler ? activeSecRuler.entryPrice : (plannedEntryPrice !== null ? plannedEntryPrice : (currentCandle?.close || 0));
        const effectiveSl = activeSecRuler ? activeSecRuler.slPrice : parsedSl;
        const effectiveTp = activeSecRuler ? activeSecRuler.tpPrice : parsedTp;
        setDragTarget({
          type: 'entry',
          winIdx,
          startX: mouseX,
          startY: mouseY,
          startPrice: clickedPrice,
          startEntry: effectiveEntry,
          startSl: effectiveSl,
          startTp: effectiveTp,
          startLogical: startLogicalCoord,
          startAnchorIdx: currentAnchorIdx,
        });
      }
      return;
    }
    if (hit === 'width' && rulerExistsHere && scale?.tvVisuals) {
      setSelectedDrawing({ type: 'ruler', winIdx });
      setDragTarget({
        type: 'width',
        winIdx,
        startX: mouseX,
        startY: mouseY,
        startSpan: activeSecRuler ? activeSecRuler.barSpan : rulerBarSpan,
        startLogical: startLogicalCoord,
      });
      return;
    }
    if (hit === 'left_width' && rulerExistsHere && scale?.tvVisuals) {
      setSelectedDrawing({ type: 'ruler', winIdx });
      setDragTarget({
        type: 'left_width',
        winIdx,
        startX: mouseX,
        startY: mouseY,
        startSpan: activeSecRuler ? activeSecRuler.barSpan : rulerBarSpan,
        startLogical: startLogicalCoord,
        startAnchorIdx: currentAnchorIdx,
      });
      return;
    }
    if (hit && hit.startsWith('h_')) {
      const lineId = hit.slice(2);
      setSelectedDrawing({ type: 'horizontal', id: lineId });
      setDragTarget({ type: 'horizontal', lineId, startY: mouseY });
      return;
    }
    if (hit && hit.startsWith('tl_')) {
      const tlId = hit.slice(3);
      setSelectedDrawing({ type: 'trendline', id: tlId });
      return;
    }
    if (hit && hit.startsWith('rect_')) {
      const rectId = hit.slice(5);
      setSelectedDrawing({ type: 'rectangle', id: rectId });
      return;
    }

    setSelectedDrawing(null);
  };

  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => handleWindowMouseDown(e, 0);

  // Window Mouse Move Handler
  const handleWindowMouseMove = (e: React.MouseEvent<HTMLCanvasElement>, winIdx: number) => {
    const canvas = canvasRefs.current[winIdx] || canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;
    const scale = scaleRefs.current[winIdx] || scaleRef.current;

    const series = tvSeries.current[winIdx];
    let currentPrice = 0;
    if (series) {
      try {
        const pr = series.coordinateToPrice(mouseY);
        if (pr !== null && isFinite(pr)) currentPrice = pr;
      } catch {}
    }
    if (!currentPrice && scale) {
      currentPrice = scale.yToPrice(mouseY);
    }
    if (!currentPrice) {
      currentPrice = currentCandle ? currentCandle.close : 100;
    }

    setHoverPrice(currentPrice);
    setMousePos({ x: mouseX, y: mouseY });

    // Multi-window crosshair synchronization timestamp
    if (scale) {
      const winVisible = getWindowVisibleSlice(winIdx);
      const displayCount = Math.min(65, winVisible.length);
      const barSpacing = scale.chartW / Math.max(1, displayCount);
      const col = Math.floor((mouseX - scale.chartPadding.left) / Math.max(1, barSpacing));
      const sliceCandles = winVisible.slice(winVisible.length - displayCount);
      if (col >= 0 && col < sliceCandles.length) {
        setSyncHoverTime(sliceCandles[col].time);
      } else {
        setSyncHoverTime(null);
      }
    }

    // If currently dragging TP, SL, Entry, Width, Left-Width, or Horizontal Line
    if (dragTarget) {
      const dragWinIdx = dragTarget.winIdx ?? winIdx;
      const isSecondaryDrag = !syncRulerAcrossWindows && dragWinIdx > 0 && dragTarget.type !== 'horizontal';
      const secRuler = isSecondaryDrag ? secondaryRulersRef.current[dragWinIdx] : undefined;
      const currentEntry = secRuler
        ? secRuler.entryPrice
        : (position ? position.entryPrice : (plannedEntryPrice !== null ? plannedEntryPrice : entryPrice));
      const activeDir = secRuler ? secRuler.direction : orderDirection;
      const minStep = (scale ? (scale.maxPrice - scale.minPrice) : currentEntry) * 0.001;

      if (dragTarget.type === 'tp') {
        let newTp = currentPrice;
        if (activeDir === 'long') {
          newTp = Math.max(newTp, currentEntry + minStep);
        } else {
          newTp = Math.min(newTp, currentEntry - minStep);
        }
        if (isSecondaryDrag && secRuler) {
          setSecondaryRulers((prev) => ({
            ...prev,
            [dragWinIdx]: { ...secRuler, tpPrice: parseFloat(formatPriceNumber(newTp, currentEntry)) },
          }));
        } else {
          userCustomizedSlTp.current = true;
          setTpPrice(formatPriceNumber(newTp, currentEntry));
          const newSlDist = Math.abs(currentEntry - (parsedSl || 0));
          if (newSlDist > 0) {
            const newTpDist = Math.abs(newTp - currentEntry);
            setRiskRewardRatio(Math.max(0.1, Math.round((newTpDist / newSlDist) * 100) / 100));
          }
        }
      } else if (dragTarget.type === 'sl') {
        let newSl = currentPrice;
        if (activeDir === 'long') {
          newSl = Math.min(newSl, currentEntry - minStep);
        } else {
          newSl = Math.max(newSl, currentEntry + minStep);
        }
        if (isSecondaryDrag && secRuler) {
          setSecondaryRulers((prev) => ({
            ...prev,
            [dragWinIdx]: { ...secRuler, slPrice: parseFloat(formatPriceNumber(newSl, currentEntry)) },
          }));
        } else {
          userCustomizedSlTp.current = true;
          setSlPrice(formatPriceNumber(newSl, currentEntry));
          const newSlDist = Math.abs(currentEntry - newSl);
          const currTpDist = Math.abs((parsedTp || 0) - currentEntry);
          if (newSlDist > 0 && currTpDist > 0) {
            setRiskRewardRatio(Math.max(0.1, Math.round((currTpDist / newSlDist) * 100) / 100));
          }
        }
      } else if (dragTarget.type === 'entry') {
        // 1. Vertical move (smooth delta from exact mouse-down price so grabbing anywhere on box won't jump)
        const baseClickPrice = dragTarget.startPrice ?? currentEntry;
        const baseEntry = dragTarget.startEntry ?? currentEntry;
        const deltaPrice = currentPrice - baseClickPrice;
        const newEntry = baseEntry + deltaPrice;
        const nextSl = dragTarget.startSl !== undefined && !isNaN(dragTarget.startSl) ? dragTarget.startSl + deltaPrice : undefined;
        const nextTp = dragTarget.startTp !== undefined && !isNaN(dragTarget.startTp) ? dragTarget.startTp + deltaPrice : undefined;

        // 2. Horizontal move (drag freely across candles & future breathing space)
        let nextStartBarTime: string | null | undefined;
        let nextAnchorOffset: number | null | undefined;
        if (dragTarget.startAnchorIdx !== undefined) {
          const chart = tvCharts.current[winIdx];
          const winVisible = getWindowVisibleSlice(winIdx);
          let deltaBars = 0;
          if (chart && dragTarget.startLogical !== undefined) {
            const logNow = chart.timeScale().coordinateToLogical(mouseX);
            if (logNow !== null && typeof logNow === 'number' && isFinite(logNow)) {
              deltaBars = Math.round(logNow - dragTarget.startLogical);
            }
          } else if (dragTarget.startX !== undefined) {
            const displayCount = Math.min(65, winVisible.length);
            const chartW = scale?.chartW || (rect.width - 74);
            const barSpacing = chartW / Math.max(1, displayCount);
            deltaBars = Math.round((mouseX - dragTarget.startX) / Math.max(1, barSpacing));
          }
          const newAnchorIdx = Math.max(0, dragTarget.startAnchorIdx + deltaBars);
          if (winVisible.length > 0 && newAnchorIdx < winVisible.length) {
            nextStartBarTime = winVisible[newAnchorIdx].time;
            nextAnchorOffset = null;
          } else if (winVisible.length > 0) {
            nextStartBarTime = null;
            nextAnchorOffset = newAnchorIdx - (winVisible.length - 1);
          }
        }

        if (isSecondaryDrag && secRuler) {
          setSecondaryRulers((prev) => ({
            ...prev,
            [dragWinIdx]: {
              ...secRuler,
              entryPrice: parseFloat(formatPriceNumber(newEntry, newEntry)),
              slPrice: nextSl !== undefined ? parseFloat(formatPriceNumber(nextSl, newEntry)) : secRuler.slPrice,
              tpPrice: nextTp !== undefined ? parseFloat(formatPriceNumber(nextTp, newEntry)) : secRuler.tpPrice,
              startBarTime: nextStartBarTime !== undefined ? nextStartBarTime : secRuler.startBarTime,
              anchorOffset: nextAnchorOffset !== undefined ? nextAnchorOffset : secRuler.anchorOffset,
            },
          }));
        } else {
          userCustomizedSlTp.current = true;
          setPlannedEntryPrice(newEntry);
          if (nextSl !== undefined) setSlPrice(formatPriceNumber(nextSl, newEntry));
          if (nextTp !== undefined) setTpPrice(formatPriceNumber(nextTp, newEntry));
          if (nextStartBarTime !== undefined) setRulerStartBarTime(nextStartBarTime);
          if (nextAnchorOffset !== undefined) setRulerAnchorOffset(nextAnchorOffset);
        }
      } else if (dragTarget.type === 'width') {
        const deltaX = mouseX - (dragTarget.startX || mouseX);
        const chart = tvCharts.current[winIdx];
        let deltaBars = 0;
        if (chart) {
          const log1 = dragTarget.startLogical ?? chart.timeScale().coordinateToLogical(dragTarget.startX || mouseX);
          const log2 = chart.timeScale().coordinateToLogical(mouseX);
          if (log1 !== null && log2 !== null) {
            deltaBars = Math.round((log2 as number) - (log1 as number));
          }
        }
        if (deltaBars === 0 && Math.abs(deltaX) > 2) {
          const winVisible = getWindowVisibleSlice(winIdx);
          const displayCount = Math.min(65, winVisible.length);
          const chartW = scale?.chartW || (rect.width - 74);
          const barSpacing = chartW / Math.max(1, displayCount);
          deltaBars = Math.round(deltaX / Math.max(1, barSpacing));
        }
        const newSpan = Math.max(3, Math.min(150, (dragTarget.startSpan || 18) + deltaBars));
        if (isSecondaryDrag && secRuler) {
          setSecondaryRulers((prev) => ({
            ...prev,
            [dragWinIdx]: { ...secRuler, barSpan: newSpan },
          }));
        } else {
          setRulerBarSpan(newSpan);
        }
      } else if (dragTarget.type === 'left_width' && dragTarget.startAnchorIdx !== undefined) {
        const deltaX = mouseX - (dragTarget.startX || mouseX);
        const chart = tvCharts.current[winIdx];
        const winVisible = getWindowVisibleSlice(winIdx);
        let deltaBars = 0;
        if (chart) {
          const log1 = dragTarget.startLogical ?? chart.timeScale().coordinateToLogical(dragTarget.startX || mouseX);
          const log2 = chart.timeScale().coordinateToLogical(mouseX);
          if (log1 !== null && log2 !== null) {
            deltaBars = Math.round((log2 as number) - (log1 as number));
          }
        }
        if (deltaBars === 0 && Math.abs(deltaX) > 2) {
          const displayCount = Math.min(65, winVisible.length);
          const chartW = scale?.chartW || (rect.width - 74);
          const barSpacing = chartW / Math.max(1, displayCount);
          deltaBars = Math.round(deltaX / Math.max(1, barSpacing));
        }
        const startSpan = dragTarget.startSpan || 18;
        const clampedDelta = Math.min(startSpan - 3, deltaBars);
        const newAnchorIdx = Math.max(0, dragTarget.startAnchorIdx + clampedDelta);
        const actualDelta = newAnchorIdx - dragTarget.startAnchorIdx;
        const newSpan = Math.max(3, Math.min(150, startSpan - actualDelta));
        const nextStartBarTime = winVisible.length > 0 && newAnchorIdx < winVisible.length ? winVisible[newAnchorIdx].time : null;
        const nextAnchorOffset = winVisible.length > 0 && newAnchorIdx >= winVisible.length ? newAnchorIdx - (winVisible.length - 1) : null;

        if (isSecondaryDrag && secRuler) {
          setSecondaryRulers((prev) => ({
            ...prev,
            [dragWinIdx]: {
              ...secRuler,
              barSpan: newSpan,
              startBarTime: nextStartBarTime,
              anchorOffset: nextAnchorOffset,
            },
          }));
        } else {
          setRulerBarSpan(newSpan);
          setRulerStartBarTime(nextStartBarTime);
          setRulerAnchorOffset(nextAnchorOffset);
        }
      } else if (dragTarget.type === 'horizontal' && dragTarget.lineId) {
        setHorizontalLines(prev =>
          prev.map(l => (l.id === dragTarget.lineId ? { ...l, price: currentPrice } : l))
        );
      }
      return;
    }

    // If currently drawing trendline preview
    if (isDrawingTrend && trendStart) {
      const chart = tvCharts.current[winIdx];
      let timeSec: number | undefined;
      let logical: number | undefined;
      if (chart) {
        const t = chart.timeScale().coordinateToTime(mouseX);
        if (t !== null && typeof t === 'number') timeSec = t;
        const log = chart.timeScale().coordinateToLogical(mouseX);
        if (log !== null && typeof log === 'number') logical = log;
      }
      setTrendCurrent({ x: mouseX, y: mouseY, price: currentPrice, timeSec, logical });
      return;
    }

    // If currently drawing rectangle preview
    if (isDrawingRect && rectStart) {
      const chart = tvCharts.current[winIdx];
      let timeSec: number | undefined;
      let logical: number | undefined;
      if (chart) {
        const t = chart.timeScale().coordinateToTime(mouseX);
        if (t !== null && typeof t === 'number') timeSec = t;
        const log = chart.timeScale().coordinateToLogical(mouseX);
        if (log !== null && typeof log === 'number') logical = log;
      }
      setRectCurrent({ x: mouseX, y: mouseY, price: currentPrice, timeSec, logical });
      return;
    }

    // Hover detection for interactive feedback
    const foundHover = hitTestDrawingAtPoint(winIdx, mouseX, mouseY);
    setHoverHandle(foundHover);
  };

  const handleCanvasMouseMove = (e: React.MouseEvent<HTMLCanvasElement>) => handleWindowMouseMove(e, 0);

  // Window Mouse Up Handler
  const handleWindowMouseUp = (winIdx: number) => {
    if (isDrawingTrend && trendStart && trendCurrent) {
      const dist = Math.hypot(trendCurrent.x - trendStart.x, trendCurrent.y - trendStart.y);
      if (dist > 15) {
        setTrendLines(prev => [
          ...prev,
          {
            id: 'tl_' + Date.now(),
            x1: trendStart.x,
            y1: trendStart.y,
            price1: trendStart.price,
            x2: trendCurrent.x,
            y2: trendCurrent.y,
            price2: trendCurrent.price,
            timeSec1: trendStart.timeSec,
            timeSec2: trendCurrent.timeSec,
            logical1: trendStart.logical,
            logical2: trendCurrent.logical,
          }
        ]);
      }
      setIsDrawingTrend(false);
      setTrendStart(null);
      setTrendCurrent(null);
      setActiveTool('pointer');
    }

    if (isDrawingRect && rectStart && rectCurrent) {
      const dx = Math.abs(rectCurrent.x - rectStart.x);
      const dy = Math.abs(rectCurrent.y - rectStart.y);
      if (dx > 5 || dy > 5) {
        setRectangles(prev => [
          ...prev,
          {
            id: 'rect_' + Date.now(),
            x1: Math.min(rectStart.x, rectCurrent.x),
            y1: Math.min(rectStart.y, rectCurrent.y),
            price1: Math.max(rectStart.price, rectCurrent.price),
            x2: Math.max(rectStart.x, rectCurrent.x),
            y2: Math.max(rectStart.y, rectCurrent.y),
            price2: Math.min(rectStart.price, rectCurrent.price),
            timeSec1: rectStart.timeSec,
            timeSec2: rectCurrent.timeSec,
            logical1: rectStart.logical,
            logical2: rectCurrent.logical,
          }
        ]);
      }
      setIsDrawingRect(false);
      setRectStart(null);
      setRectCurrent(null);
      setActiveTool('pointer');
    }

    setDragTarget(null);
  };

  const handleCanvasMouseUp = () => handleWindowMouseUp(0);

  const handleWindowMouseLeave = (winIdx: number) => {
    if (activeWindowIndex === winIdx) {
      setHoverHandle(null);
      setMousePos(null);
      setSyncHoverTime(null);
    }
  };

  // Global window mouseup for fluid drag experience outside canvas
  useEffect(() => {
    const handleGlobalMouseUp = () => {
      if (dragTarget) setDragTarget(null);
      if (isDrawingTrend) {
        setIsDrawingTrend(false);
        setTrendStart(null);
        setTrendCurrent(null);
      }
      if (isDrawingRect) {
        setIsDrawingRect(false);
        setRectStart(null);
        setRectCurrent(null);
      }
    };
    window.addEventListener('mouseup', handleGlobalMouseUp);
    return () => window.removeEventListener('mouseup', handleGlobalMouseUp);
  }, [dragTarget, isDrawingTrend, isDrawingRect]);

  const getCanvasCursorClass = () => {
    if (activeTool === 'jump' || activeTool === 'horizontal' || activeTool === 'long' || activeTool === 'short' || activeTool === 'trendline' || activeTool === 'rectangle') {
      return 'cursor-crosshair';
    }
    if (dragTarget?.type === 'tp' || dragTarget?.type === 'sl' || hoverHandle === 'tp' || hoverHandle === 'sl') {
      return 'cursor-ns-resize';
    }
    if (dragTarget?.type === 'entry' || hoverHandle === 'entry' || hoverHandle === 'ruler_body') {
      return 'cursor-move';
    }
    if (dragTarget?.type === 'width' || dragTarget?.type === 'left_width' || hoverHandle === 'width' || hoverHandle === 'left_width') {
      return 'cursor-ew-resize';
    }
    if (dragTarget?.type === 'horizontal' || (hoverHandle && hoverHandle.startsWith('h_'))) {
      return 'cursor-row-resize';
    }
    if (hoverHandle && (hoverHandle.startsWith('tl_') || hoverHandle.startsWith('rect_'))) {
      return 'cursor-pointer';
    }
    return 'cursor-default';
  };

  // Hovered candle for live TradingView OHLC ticker bar
  const hoveredCandle = useMemo(() => {
    if (!mousePos || !scaleRef.current) return null;
    const scale = scaleRef.current;
    const displayCount = Math.min(65, visibleCandles.length);
    const barSpacing = scale.chartW / displayCount;
    const col = Math.floor((mousePos.x - scale.chartPadding.left) / barSpacing);
    const sliceCandles = visibleCandles.slice(visibleCandles.length - displayCount);
    if (col >= 0 && col < sliceCandles.length) {
      return sliceCandles[col];
    }
    return null;
  }, [mousePos, visibleCandles]);

  // Draw Candlestick Chart on Canvas (支持最多4个周期窗口联动渲染)
  useEffect(() => {
    // Keep canvasRef.current assigned to window 0 canvas
    if (canvasRefs.current[0]) {
      canvasRef.current = canvasRefs.current[0];
    }

    const isDark = document.documentElement.classList.contains('dark');

    for (let winIdx = 0; winIdx < windowCount; winIdx++) {
      const canvas = canvasRefs.current[winIdx] || (winIdx === 0 ? canvasRef.current : null);
      if (!canvas) continue;

      const winVisibleCandles = getWindowVisibleSlice(winIdx);
      if (winVisibleCandles.length === 0) continue;

      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      const dpr = window.devicePixelRatio || 1;
      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;

      canvas.width = rect.width * dpr;
      canvas.height = rect.height * dpr;
      ctx.scale(dpr, dpr);

      const w = rect.width;
      const h = rect.height;

      // 1. Clear background (Transparent overlay when TradingView chart is active)
      const hasTv = !!tvCharts.current[winIdx];
      if (hasTv) {
        ctx.clearRect(0, 0, w, h);
      } else {
        ctx.fillStyle = isDark ? '#0f172a' : '#ffffff';
        ctx.fillRect(0, 0, w, h);

        // 2. TradingView subtle watermark (canvas fallback)
        ctx.save?.();
        ctx.fillStyle = isDark ? 'rgba(255, 255, 255, 0.035)' : 'rgba(0, 0, 0, 0.035)';
        ctx.font = 'bold 24px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        const winLabel = winIdx === 0 ? '主控窗口' : `联动窗口 ${winIdx + 1}`;
        ctx.fillText(`${symbol} • ${windowTimeframes[winIdx] || timeframe} • ${winLabel}`, w / 2, h / 2);
        ctx.restore?.();
      }

      // 3. Visible candles for this window (up to last 65 bars)
      const displayCount = Math.min(65, winVisibleCandles.length);
      const sliceCandles = winVisibleCandles.slice(winVisibleCandles.length - displayCount);

      // 4. Calculate min and max price
      let minPrice = Infinity;
      let maxPrice = -Infinity;
      sliceCandles.forEach(c => {
        if (c.low < minPrice) minPrice = c.low;
        if (c.high > maxPrice) maxPrice = c.high;
      });

      const activeOrPlannedSl = position ? position.stopLoss : (parsedSl > 0 ? parsedSl : null);
      const activeOrPlannedTp = position ? position.takeProfit : (parsedTp > 0 ? parsedTp : null);
      const activeOrPlannedEntry = position ? position.entryPrice : (plannedEntryPrice !== null ? plannedEntryPrice : (currentCandle ? currentCandle.close : null));

      if (activeOrPlannedEntry && isFinite(activeOrPlannedEntry)) {
        if (activeOrPlannedEntry < minPrice) minPrice = activeOrPlannedEntry;
        if (activeOrPlannedEntry > maxPrice) maxPrice = activeOrPlannedEntry;
      }
      if (activeOrPlannedSl && isFinite(activeOrPlannedSl) && activeOrPlannedSl > 0) {
        if (activeOrPlannedSl < minPrice) minPrice = activeOrPlannedSl;
        if (activeOrPlannedSl > maxPrice) maxPrice = activeOrPlannedSl;
      }
      if (activeOrPlannedTp && isFinite(activeOrPlannedTp) && activeOrPlannedTp > 0) {
        if (activeOrPlannedTp < minPrice) minPrice = activeOrPlannedTp;
        if (activeOrPlannedTp > maxPrice) maxPrice = activeOrPlannedTp;
      }
      horizontalLines.forEach(hl => {
        if (hl.price < minPrice) minPrice = hl.price;
        if (hl.price > maxPrice) maxPrice = hl.price;
      });
      rectangles.forEach(rect => {
        if (rect.price1 < minPrice) minPrice = rect.price1;
        if (rect.price1 > maxPrice) maxPrice = rect.price1;
        if (rect.price2 < minPrice) minPrice = rect.price2;
        if (rect.price2 > maxPrice) maxPrice = rect.price2;
      });

      const rawRange = maxPrice - minPrice;
      const pricePadding = (isFinite(rawRange) && rawRange > 0) ? rawRange * 0.08 : 0.001;
      minPrice -= pricePadding;
      maxPrice += pricePadding;
      if (!isFinite(minPrice) || !isFinite(maxPrice) || minPrice >= maxPrice) {
        minPrice = isFinite(minPrice) && minPrice > 0 ? minPrice * 0.99 : 1.0;
        maxPrice = isFinite(maxPrice) && maxPrice > 0 ? maxPrice * 1.01 : 1.1;
      }
      const priceRange = Math.max(0.0001, maxPrice - minPrice);

      const chartPadding = { top: 20, right: 62, bottom: 22, left: 12 };
      const chartW = w - chartPadding.left - chartPadding.right;
      const chartH = h - chartPadding.top - chartPadding.bottom;

      const priceToY = (price: number) => {
        return chartPadding.top + chartH - ((price - minPrice) / priceRange) * chartH;
      };
      const yToPrice = (y: number) => {
        const norm = (chartPadding.top + chartH - y) / chartH;
        return minPrice + norm * priceRange;
      };

      // Draw grid lines (canvas fallback only)
      if (!hasTv) {
        ctx.strokeStyle = isDark ? '#1e293b' : '#f1f5f9';
        ctx.lineWidth = 1;
        const gridRows = 4;
        for (let i = 0; i <= gridRows; i++) {
          const y = chartPadding.top + (chartH / gridRows) * i;
          const price = maxPrice - (priceRange / gridRows) * i;
          ctx.beginPath();
          ctx.moveTo(chartPadding.left, y);
          ctx.lineTo(w - chartPadding.right, y);
          ctx.stroke();

          ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
          ctx.font = '9px monospace';
          ctx.textAlign = 'left';
          ctx.fillText(price.toFixed(price > 100 ? 2 : 4), w - chartPadding.right + 5, y + 3);
        }
      }

      const barSpacing = chartW / displayCount;
      const candleW = Math.max(2, barSpacing * 0.7);

      // Draw TV Visuals Shaded Box (TradingView 风格闭合多空盈亏区间; supports independent per-window rulers when unlinked)
      const isSecondaryRulerWin = !syncRulerAcrossWindows && winIdx > 0;
      const winSecRuler = isSecondaryRulerWin ? secondaryRulers[winIdx] : undefined;
      const winRulerEntry = isSecondaryRulerWin ? (winSecRuler?.entryPrice ?? null) : activeOrPlannedEntry;
      const winRulerSl = isSecondaryRulerWin ? (winSecRuler?.slPrice ?? null) : activeOrPlannedSl;
      const winRulerTp = isSecondaryRulerWin ? (winSecRuler?.tpPrice ?? null) : activeOrPlannedTp;
      const winRulerDir: 'long' | 'short' = isSecondaryRulerWin
        ? (winSecRuler?.direction || 'long')
        : (position ? position.direction : orderDirection);
      const winRulerVisible = isSecondaryRulerWin ? Boolean(winSecRuler) : showTvVisuals;
      const winRulerSpan = isSecondaryRulerWin ? (winSecRuler?.barSpan || 18) : (rulerBarSpan || 18);
      const winRulerAnchorTime = isSecondaryRulerWin
        ? (winSecRuler?.startBarTime ?? null)
        : (position ? position.entryTime : rulerStartBarTime);
      const winRulerAnchorOffset = isSecondaryRulerWin
        ? (winSecRuler?.anchorOffset ?? null)
        : (position ? null : rulerAnchorOffset);

      let tvBoxState: any = undefined;
      if (winRulerVisible && showDrawings && winRulerEntry && winRulerSl) {
        const series = tvSeries.current[winIdx];
        let entryY: number | null = null;
        let slY: number | null = null;
        let tpY: number | null = null;
        if (series) {
          try {
            entryY = series.priceToCoordinate(winRulerEntry);
            slY = series.priceToCoordinate(winRulerSl);
            if (winRulerTp && winRulerTp > 0) {
              tpY = series.priceToCoordinate(winRulerTp);
            }
          } catch {}
        }
        if (entryY === null || !isFinite(entryY)) entryY = priceToY(winRulerEntry);
        if (slY === null || !isFinite(slY)) slY = priceToY(winRulerSl);
        if (tpY === null && winRulerTp && winRulerTp > 0) tpY = priceToY(winRulerTp);

        // Calculate bounded box horizontally (TradingView timeScale synced across timeframes & future space)
        const span = winRulerSpan;
        const anchorTime = winRulerAnchorTime;
        const chart = tvCharts.current[winIdx];
        let boxLeft: number;
        let boxRight: number;
        let boxW: number;
        let boxCenterX: number;
        let resolvedAnchorIdx = Math.max(0, winVisibleCandles.length - 1);

        if (chart) {
          const timeScale = chart.timeScale();
          let startX: number | null = null;
          let endX: number | null = null;

          let anchorIdx = -1;
          if (winRulerAnchorOffset !== null) {
            anchorIdx = Math.max(0, winVisibleCandles.length - 1 + winRulerAnchorOffset);
          } else if (anchorTime) {
            const anchorTs = parseTimestamp(anchorTime);
            let closestIdx = -1;
            let closestDiff = Infinity;
            for (let ci = 0; ci < winVisibleCandles.length; ci++) {
              const c = winVisibleCandles[ci];
              if (c.time === anchorTime) {
                closestIdx = ci;
                break;
              }
              if (anchorTs > 0) {
                const ts = c.timestamp || parseTimestamp(c.time);
                if (ts > 0) {
                  const diff = Math.abs(ts - anchorTs);
                  if (diff < closestDiff) {
                    closestDiff = diff;
                    closestIdx = ci;
                  }
                }
              }
            }
            anchorIdx = closestIdx;
          }
          if (anchorIdx === -1) {
            anchorIdx = Math.max(0, winVisibleCandles.length - 1);
          }
          resolvedAnchorIdx = anchorIdx;

          try {
            startX = timeScale.logicalToCoordinate(anchorIdx as any);
            endX = timeScale.logicalToCoordinate((anchorIdx + span) as any);
          } catch {}

          if (startX !== null && endX !== null && isFinite(startX) && isFinite(endX)) {
            boxLeft = Math.min(startX, endX);
            boxW = Math.max(30, Math.abs(endX - startX));
            boxRight = boxLeft + boxW;
            boxCenterX = boxLeft + boxW / 2;
          } else {
            let startIndex = Math.max(0, displayCount - span);
            if (anchorTime) {
              const foundIdx = sliceCandles.findIndex(c => c.time === anchorTime);
              if (foundIdx >= 0) startIndex = foundIdx;
            }
            boxLeft = Math.max(chartPadding.left, chartPadding.left + startIndex * barSpacing);
            const maxAvailW = Math.max(40, (w - chartPadding.right - 8) - boxLeft);
            boxW = Math.max(40, Math.min(barSpacing * span, maxAvailW));
            boxRight = boxLeft + boxW;
            boxCenterX = boxLeft + boxW / 2;
          }
        } else {
          let startIndex = Math.max(0, displayCount - span);
          if (anchorTime) {
            const foundIdx = sliceCandles.findIndex(c => c.time === anchorTime);
            if (foundIdx >= 0) startIndex = foundIdx;
          }
          boxLeft = Math.max(chartPadding.left, chartPadding.left + startIndex * barSpacing);
          const maxAvailW = Math.max(40, (w - chartPadding.right - 8) - boxLeft);
          boxW = Math.max(40, Math.min(barSpacing * span, maxAvailW));
          boxRight = boxLeft + boxW;
          boxCenterX = boxLeft + boxW / 2;
        }

        const activeOrPlannedDir = winRulerDir;
        const topY = Math.min(entryY, slY, tpY !== null ? tpY : entryY);
        const bottomY = Math.max(entryY, slY, tpY !== null ? tpY : entryY);
        const handleWidthY = (topY + bottomY) / 2;

        tvBoxState = { entryY, slY, tpY, boxLeft, boxRight, boxW, boxCenterX, topY, bottomY, handleWidthY, anchorIdx: resolvedAnchorIdx };

        // Shaded Boxes:
        // For Long: Profit (TP to Entry) on top, Loss (Entry to SL) on bottom.
        // For Short: Loss (SL to Entry) on top, Profit (Entry to TP) on bottom.
        if (activeOrPlannedDir === 'long') {
          // Profit zone (top)
          if (tpY !== null) {
            const pTop = Math.min(entryY, tpY);
            const pH = Math.max(2, Math.abs(entryY - tpY));
            ctx.fillStyle = isDark ? 'rgba(8, 153, 129, 0.22)' : 'rgba(8, 153, 129, 0.16)';
            ctx.fillRect(boxLeft, pTop, boxW, pH);
            ctx.strokeStyle = isDark ? 'rgba(8, 153, 129, 0.5)' : 'rgba(8, 153, 129, 0.4)';
            ctx.lineWidth = 1;
            ctx.strokeRect(boxLeft, pTop, boxW, pH);
          }
          // Loss zone (bottom)
          const lTop = Math.min(entryY, slY);
          const lH = Math.max(2, Math.abs(entryY - slY));
          ctx.fillStyle = isDark ? 'rgba(242, 54, 69, 0.22)' : 'rgba(242, 54, 69, 0.16)';
          ctx.fillRect(boxLeft, lTop, boxW, lH);
          ctx.strokeStyle = isDark ? 'rgba(242, 54, 69, 0.5)' : 'rgba(242, 54, 69, 0.4)';
          ctx.lineWidth = 1;
          ctx.strokeRect(boxLeft, lTop, boxW, lH);
        } else {
          // Loss zone (top for Short)
          const lTop = Math.min(entryY, slY);
          const lH = Math.max(2, Math.abs(entryY - slY));
          ctx.fillStyle = isDark ? 'rgba(242, 54, 69, 0.22)' : 'rgba(242, 54, 69, 0.16)';
          ctx.fillRect(boxLeft, lTop, boxW, lH);
          ctx.strokeStyle = isDark ? 'rgba(242, 54, 69, 0.5)' : 'rgba(242, 54, 69, 0.4)';
          ctx.lineWidth = 1;
          ctx.strokeRect(boxLeft, lTop, boxW, lH);
          // Profit zone (bottom for Short)
          if (tpY !== null) {
            const pTop = Math.min(entryY, tpY);
            const pH = Math.max(2, Math.abs(entryY - tpY));
            ctx.fillStyle = isDark ? 'rgba(8, 153, 129, 0.22)' : 'rgba(8, 153, 129, 0.16)';
            ctx.fillRect(boxLeft, pTop, boxW, pH);
            ctx.strokeStyle = isDark ? 'rgba(8, 153, 129, 0.5)' : 'rgba(8, 153, 129, 0.4)';
            ctx.lineWidth = 1;
            ctx.strokeRect(boxLeft, pTop, boxW, pH);
          }
        }
      }

      // Draw Horizontal Lines & Rectangles (Global across all windows)
      if (showDrawings) {
        horizontalLines.forEach((hl) => {
        const series = tvSeries.current[winIdx];
        let ly: number | null = null;
        if (series) {
          try {
            ly = series.priceToCoordinate(hl.price);
          } catch {}
        }
        if (ly === null || !isFinite(ly)) {
          ly = priceToY(hl.price);
        }
        if (ly < 0 || ly > h) return;
        const isSelected = selectedDrawing?.type === 'horizontal' && selectedDrawing.id === hl.id;
        const isHovered = activeWindowIndex === winIdx && (hoverHandle === 'h_' + hl.id || dragTarget?.lineId === hl.id);

        ctx.save?.();
        ctx.strokeStyle = isSelected ? '#fbbf24' : (isHovered ? '#f59e0b' : (isDark ? 'rgba(245, 158, 11, 0.85)' : 'rgba(217, 119, 6, 0.85)'));
        ctx.lineWidth = isSelected ? 2.5 : (isHovered ? 2.5 : 1.5);
        ctx.setLineDash?.([5, 3]);
        ctx.beginPath();
        ctx.moveTo(chartPadding.left, ly);
        ctx.lineTo(w - chartPadding.right, ly);
        ctx.stroke();
        ctx.setLineDash?.([]);

        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(w - chartPadding.right, ly - 8, 62, 16);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 9px monospace';
        ctx.textAlign = 'left';
        ctx.fillText(formatPriceNumber(hl.price, hl.price), w - chartPadding.right + 3, ly + 3);
        ctx.restore?.();
      });

      // Draw Rectangles (Global across all windows)
      rectangles.forEach((rect) => {
        const series = tvSeries.current[winIdx];
        const chart = tvCharts.current[winIdx];
        let topY: number | null = null;
        let bottomY: number | null = null;
        if (series) {
          try {
            topY = series.priceToCoordinate(rect.price1);
            bottomY = series.priceToCoordinate(rect.price2);
          } catch {}
        }
        if (topY === null || !isFinite(topY)) topY = priceToY(rect.price1);
        if (bottomY === null || !isFinite(bottomY)) bottomY = priceToY(rect.price2);

        let rx1 = rect.x1;
        let rx2 = rect.x2;
        if (chart) {
          try {
            const timeScale = chart.timeScale();
            let c1: number | null = null;
            let c2: number | null = null;
            if (rect.timeSec1 !== undefined) c1 = timeScale.timeToCoordinate(rect.timeSec1 as any);
            if (c1 === null && rect.logical1 !== undefined) c1 = timeScale.logicalToCoordinate(rect.logical1 as any);
            if (rect.timeSec2 !== undefined) c2 = timeScale.timeToCoordinate(rect.timeSec2 as any);
            if (c2 === null && rect.logical2 !== undefined) c2 = timeScale.logicalToCoordinate(rect.logical2 as any);
            if (c1 !== null && isFinite(c1)) rx1 = c1;
            if (c2 !== null && isFinite(c2)) rx2 = c2;
          } catch {}
        }

        const rectY = Math.min(topY, bottomY);
        const rectH = Math.max(2, Math.abs(topY - bottomY));
        const rectX = Math.min(rx1, rx2);
        const rectW = Math.max(10, Math.abs(rx2 - rx1));
        const isRectSelected = selectedDrawing?.type === 'rectangle' && selectedDrawing.id === rect.id;
        const isRectHovered = hoverHandle === 'rect_' + rect.id;

        ctx.save?.();
        ctx.fillStyle = isRectSelected
          ? (isDark ? 'rgba(192, 132, 252, 0.26)' : 'rgba(168, 85, 247, 0.20)')
          : (isDark ? 'rgba(168, 85, 247, 0.18)' : 'rgba(168, 85, 247, 0.12)');
        ctx.fillRect(rectX, rectY, rectW, rectH);
        ctx.strokeStyle = isRectSelected ? '#e879f9' : (isRectHovered ? '#c084fc' : '#a855f7');
        ctx.lineWidth = isRectSelected ? 2.5 : 1.5;
        if (!isRectSelected) ctx.setLineDash?.([4, 2]);
        ctx.strokeRect(rectX, rectY, rectW, rectH);
        ctx.setLineDash?.([]);
        if (isRectSelected) {
          [[rectX, rectY], [rectX + rectW, rectY], [rectX, rectY + rectH], [rectX + rectW, rectY + rectH]].forEach(([cx, cy]) => {
            ctx.beginPath();
            ctx.arc?.(cx, cy, 4, 0, Math.PI * 2);
            ctx.fillStyle = '#ffffff';
            ctx.fill();
            ctx.strokeStyle = '#a855f7';
            ctx.lineWidth = 2;
            ctx.stroke();
          });
        }
        ctx.restore?.();
      });

      // Live rectangle drawing preview on active window
      if (activeWindowIndex === winIdx && isDrawingRect && rectStart && rectCurrent) {
        const minX = Math.min(rectStart.x, rectCurrent.x);
        const maxX = Math.max(rectStart.x, rectCurrent.x);
        const minY = Math.min(rectStart.y, rectCurrent.y);
        const maxY = Math.max(rectStart.y, rectCurrent.y);
        ctx.save?.();
        ctx.fillStyle = 'rgba(168, 85, 247, 0.2)';
        ctx.fillRect(minX, minY, maxX - minX, maxY - minY);
        ctx.strokeStyle = '#c084fc';
        ctx.lineWidth = 1.5;
        ctx.setLineDash?.([4, 2]);
        ctx.strokeRect(minX, minY, maxX - minX, maxY - minY);
        ctx.setLineDash?.([]);
        ctx.restore?.();
      }
      }

      // Draw Trendlines (on active window)
      if (showDrawings && activeWindowIndex === winIdx) {
        trendLines.forEach((tl) => {
          const series = tvSeries.current[winIdx];
          const chart = tvCharts.current[winIdx];
          let y1 = tl.y1;
          let y2 = tl.y2;
          let x1 = tl.x1;
          let x2 = tl.x2;

          if (series) {
            try {
              const c1 = series.priceToCoordinate(tl.price1);
              const c2 = series.priceToCoordinate(tl.price2);
              if (c1 !== null && isFinite(c1)) y1 = c1;
              if (c2 !== null && isFinite(c2)) y2 = c2;
            } catch {}
          }
          if (chart) {
            try {
              const timeScale = chart.timeScale();
              let cx1: number | null = null;
              let cx2: number | null = null;
              if (tl.timeSec1 !== undefined) cx1 = timeScale.timeToCoordinate(tl.timeSec1 as any);
              if (cx1 === null && tl.logical1 !== undefined) cx1 = timeScale.logicalToCoordinate(tl.logical1 as any);
              if (tl.timeSec2 !== undefined) cx2 = timeScale.timeToCoordinate(tl.timeSec2 as any);
              if (cx2 === null && tl.logical2 !== undefined) cx2 = timeScale.logicalToCoordinate(tl.logical2 as any);
              if (cx1 !== null && isFinite(cx1)) x1 = cx1;
              if (cx2 !== null && isFinite(cx2)) x2 = cx2;
            } catch {}
          }

          const isTlSelected = selectedDrawing?.type === 'trendline' && selectedDrawing.id === tl.id;
          const isTlHovered = hoverHandle === 'tl_' + tl.id;
          ctx.save?.();
          ctx.strokeStyle = isTlSelected ? '#38bdf8' : (isTlHovered ? '#0ea5e9' : '#0284c7');
          ctx.lineWidth = isTlSelected ? 3 : 2;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();
          if (isTlSelected) {
            [[x1, y1], [x2, y2]].forEach(([cx, cy]) => {
              ctx.beginPath();
              ctx.arc?.(cx, cy, 4.5, 0, Math.PI * 2);
              ctx.fillStyle = '#ffffff';
              ctx.fill();
              ctx.strokeStyle = '#38bdf8';
              ctx.lineWidth = 2;
              ctx.stroke();
            });
          }
          ctx.restore?.();
        });

        if (isDrawingTrend && trendStart && trendCurrent) {
          ctx.save?.();
          ctx.strokeStyle = '#38bdf8';
          ctx.lineWidth = 2;
          ctx.setLineDash?.([4, 3]);
          ctx.beginPath();
          ctx.moveTo(trendStart.x, trendStart.y);
          ctx.lineTo(trendCurrent.x, trendCurrent.y);
          ctx.stroke();
          ctx.setLineDash?.([]);
          ctx.restore?.();
        }
      }

      const winInd = getWindowIndicators(winIdx);

      // Draw Volume
      if (winInd.volume) {
        const maxVol = Math.max(...sliceCandles.map(c => c.volume || 1), 1);
        const volAreaHeight = chartH * 0.16;
        const volBaseY = chartPadding.top + chartH;
        sliceCandles.forEach((c, i) => {
          const x = chartPadding.left + i * barSpacing + barSpacing / 2;
          const v = c.volume || 0;
          const barH = (v / maxVol) * volAreaHeight;
          const isBarUp = c.close >= c.open;
          ctx.fillStyle = isBarUp
            ? (isDark ? 'rgba(16, 185, 129, 0.25)' : 'rgba(16, 185, 129, 0.2)')
            : (isDark ? 'rgba(239, 68, 68, 0.25)' : 'rgba(239, 68, 68, 0.2)');
          ctx.fillRect(x - candleW / 2, volBaseY - barH, candleW, barH);
        });
      }

      // Draw Candles & Time labels (canvas fallback only when TradingView chart is inactive)
      if (!hasTv) {
        sliceCandles.forEach((c, i) => {
          const x = chartPadding.left + i * barSpacing + barSpacing / 2;
          const isUp = c.close >= c.open;
          const color = isUp ? '#10B981' : '#EF4444';
          const highY = priceToY(c.high);
          const lowY = priceToY(c.low);
          const openY = priceToY(c.open);
          const closeY = priceToY(c.close);

          ctx.strokeStyle = color;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(x, highY);
          ctx.lineTo(x, lowY);
          ctx.stroke();

          const bodyTop = Math.min(openY, closeY);
          const bodyHeight = Math.max(2, Math.abs(openY - closeY));
          ctx.fillStyle = color;
          ctx.fillRect(x - candleW / 2, bodyTop, candleW, bodyHeight);
        });

        // Time labels on bottom
        if (sliceCandles.length > 0) {
          ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
          ctx.font = '9px sans-serif';
          ctx.textAlign = 'left';
          ctx.fillText(sliceCandles[0].time, chartPadding.left, h - 6);
          ctx.textAlign = 'right';
          ctx.fillText(sliceCandles[sliceCandles.length - 1].time, w - chartPadding.right, h - 6);
        }
      }

      // Draw Indicators on this window's visible slice
      if (winInd.bollinger) {
        const winBb = calculateBollingerBands(winVisibleCandles, 20, 2);
        const series = tvSeries.current[winIdx];
        const chart = tvCharts.current[winIdx];
        if (winBb) {
          ctx.save?.();
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.6)';
          ctx.lineWidth = 1;

          // Upper band
          ctx.beginPath();
          let startedUpper = false;
          winBb.upper.forEach((val, i) => {
            if (val === null || isNaN(val)) return;
            let x: number | null = null;
            let y: number | null = null;
            if (chart && series) {
              try {
                x = chart.timeScale().logicalToCoordinate(i as any);
                y = series.priceToCoordinate(val);
              } catch {}
            }
            if (x === null || !isFinite(x) || y === null || !isFinite(y)) {
              const sliceStart = winVisibleCandles.length - displayCount;
              if (i < sliceStart) return;
              x = chartPadding.left + (i - sliceStart) * barSpacing + barSpacing / 2;
              y = priceToY(val);
            }
            if (x < chartPadding.left - 50 || x > w - chartPadding.right + 50) return;
            if (!startedUpper) { ctx.moveTo(x, y); startedUpper = true; } else { ctx.lineTo(x, y); }
          });
          if (startedUpper) ctx.stroke();

          // Lower band
          ctx.beginPath();
          let startedLower = false;
          winBb.lower.forEach((val, i) => {
            if (val === null || isNaN(val)) return;
            let x: number | null = null;
            let y: number | null = null;
            if (chart && series) {
              try {
                x = chart.timeScale().logicalToCoordinate(i as any);
                y = series.priceToCoordinate(val);
              } catch {}
            }
            if (x === null || !isFinite(x) || y === null || !isFinite(y)) {
              const sliceStart = winVisibleCandles.length - displayCount;
              if (i < sliceStart) return;
              x = chartPadding.left + (i - sliceStart) * barSpacing + barSpacing / 2;
              y = priceToY(val);
            }
            if (x < chartPadding.left - 50 || x > w - chartPadding.right + 50) return;
            if (!startedLower) { ctx.moveTo(x, y); startedLower = true; } else { ctx.lineTo(x, y); }
          });
          if (startedLower) ctx.stroke();
          ctx.restore?.();
        }
      }

      const drawIndLine = (data: Array<number | null>, color: string, lineWidth = 1.3) => {
        const series = tvSeries.current[winIdx];
        const chart = tvCharts.current[winIdx];
        ctx.save?.();
        ctx.strokeStyle = color;
        ctx.lineWidth = lineWidth;
        ctx.beginPath();
        let started = false;

        data.forEach((val, i) => {
          if (val === null || isNaN(val)) return;
          let x: number | null = null;
          let y: number | null = null;

          if (chart && series) {
            try {
              x = chart.timeScale().logicalToCoordinate(i as any);
              y = series.priceToCoordinate(val);
            } catch {}
          }
          if (x === null || !isFinite(x) || y === null || !isFinite(y)) {
            const sliceStart = winVisibleCandles.length - displayCount;
            if (i < sliceStart) return;
            const sliceIdx = i - sliceStart;
            x = chartPadding.left + sliceIdx * barSpacing + barSpacing / 2;
            y = priceToY(val);
          }

          if (x < chartPadding.left - 50 || x > w - chartPadding.right + 50) return;

          if (!started) {
            ctx.moveTo(x, y);
            started = true;
          } else {
            ctx.lineTo(x, y);
          }
        });
        if (started) ctx.stroke();
        ctx.restore?.();
      };

      if (winInd.ma20) drawIndLine(calculateSMA(winVisibleCandles, 20), '#f59e0b');
      if (winInd.ma50) drawIndLine(calculateSMA(winVisibleCandles, 50), '#06b6d4');
      if (winInd.ma200) drawIndLine(calculateSMA(winVisibleCandles, 200), '#a855f7');
      if (winInd.ema9) drawIndLine(calculateEMA(winVisibleCandles, 9), '#38bdf8');

      // Draw TradingView position lines & draggable handles
      if (winRulerVisible && showDrawings && tvBoxState && winRulerEntry && winRulerSl) {
        const { entryY, slY, tpY, boxLeft, boxRight, boxW, boxCenterX, topY, bottomY, handleWidthY } = tvBoxState;
        const activeOrPlannedDir = winRulerDir;
        const isThisRulerSelected =
          selectedDrawing?.type === 'ruler' && (syncRulerAcrossWindows || selectedDrawing.winIdx === winIdx);

        if (isThisRulerSelected && topY !== undefined && bottomY !== undefined) {
          ctx.save?.();
          ctx.strokeStyle = '#a855f7';
          ctx.lineWidth = 1.5;
          ctx.setLineDash?.([4, 3]);
          ctx.strokeRect(boxLeft - 2, Math.min(topY, bottomY) - 2, boxW + 4, Math.abs(bottomY - topY) + 4);
          ctx.setLineDash?.([]);
          ctx.restore?.();
        }

        const drawRoundedRect = (c: CanvasRenderingContext2D, rx: number, ry: number, rw: number, rh: number, radius: number) => {
          c.beginPath();
          if (typeof (c as any).roundRect === 'function') {
            (c as any).roundRect(rx, ry, rw, rh, radius);
          } else {
            c.moveTo(rx + radius, ry);
            c.lineTo(rx + rw - radius, ry);
            c.arcTo(rx + rw, ry, rx + rw, ry + radius, radius);
            c.lineTo(rx + rw, ry + rh - radius);
            c.arcTo(rx + rw, ry + rh, rx + rw - radius, ry + rh, radius);
            c.lineTo(rx + radius, ry + rh);
            c.arcTo(rx, ry + rh, rx, ry + rh - radius, radius);
            c.lineTo(rx, ry + radius);
            c.arcTo(rx, ry, rx + radius, ry, radius);
            c.closePath();
          }
        };

        // 1. Entry Line (Cyber Purple center border)
        ctx.strokeStyle = '#8B5CF6';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(boxLeft, entryY);
        ctx.lineTo(boxRight, entryY);
        ctx.stroke();

        // Subtle dotted guide line from boxRight to price scale
        ctx.strokeStyle = isDark ? 'rgba(139, 92, 246, 0.5)' : 'rgba(139, 92, 246, 0.4)';
        ctx.lineWidth = 1;
        ctx.setLineDash?.([2, 3]);
        ctx.beginPath();
        ctx.moveTo(boxRight, entryY);
        ctx.lineTo(w - chartPadding.right, entryY);
        ctx.stroke();
        ctx.setLineDash?.([]);

        // 2. SL Solid Border (Red)
        ctx.strokeStyle = '#f23645';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(boxLeft, slY);
        ctx.lineTo(boxRight, slY);
        ctx.stroke();

        // 3. TP Solid Border (Green)
        if (tpY !== null) {
          ctx.strokeStyle = '#089981';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(boxLeft, tpY);
          ctx.lineTo(boxRight, tpY);
          ctx.stroke();
        }

        // 4. Central TradingView Info Pill Badges (auto-offset outside tight zones to prevent overlap)
        const badgeW = Math.min(144, Math.max(108, boxW - 12));
        const badgeH = 34;
        const clampedBadgeX = Math.max(chartPadding.left + 4, Math.min(w - chartPadding.right - badgeW - 4, boxCenterX - badgeW / 2));
        const clampedTextX = clampedBadgeX + badgeW / 2;

        // Target (Profit) Badge
        if (tpY !== null) {
          const profitZoneH = Math.abs(entryY - tpY);
          const profitMidY = (entryY + tpY) / 2;
          const targetDistVal = Math.abs((winRulerTp || winRulerEntry) - winRulerEntry);
          const slDistForRR = Math.abs(winRulerEntry - winRulerSl);
          const targetPctVal = winRulerEntry > 0 ? ((targetDistVal / winRulerEntry) * 100).toFixed(2) : '0.00';
          const rrNum = slDistForRR > 0 ? targetDistVal / slDistForRR : (currentRR || 2);
          const rrText = rrNum.toFixed(2);

          ctx.save?.();
          let badgeY = profitMidY - badgeH / 2;
          if (profitZoneH < badgeH + 8) {
            badgeY = activeOrPlannedDir === 'long' ? tpY - badgeH - 6 : tpY + 6;
          }
          badgeY = Math.max(6, Math.min(h - badgeH - 26, badgeY));
          drawRoundedRect(ctx, clampedBadgeX, badgeY, badgeW, badgeH, 4);
          ctx.fillStyle = isDark ? 'rgba(19, 23, 34, 0.92)' : 'rgba(255, 255, 255, 0.96)';
          ctx.fill();
          ctx.strokeStyle = isDark ? 'rgba(8, 153, 129, 0.65)' : 'rgba(8, 153, 129, 0.45)';
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.textAlign = 'center';
          ctx.fillStyle = '#089981';
          ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
          ctx.fillText(`目标: +${formatPriceNumber(targetDistVal, winRulerEntry)} (${targetPctVal}%)`, clampedTextX, badgeY + 13);
          ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
          ctx.font = '9.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
          ctx.fillText(`盈亏比: 1 : ${rrText}`, clampedTextX, badgeY + 27);
          ctx.restore?.();
        }

        // Stop (Loss) Badge
        {
          const lossZoneH = Math.abs(entryY - slY);
          const lossMidY = (entryY + slY) / 2;
          const slDistVal = Math.abs(winRulerEntry - winRulerSl);
          const slPctVal = winRulerEntry > 0 ? ((slDistVal / winRulerEntry) * 100).toFixed(2) : '0.00';
          const badgeLoss = isSecondaryRulerWin
            ? Math.round(slDistVal * activeLots * contractSize * 100) / 100
            : projectedLoss;

          ctx.save?.();
          let badgeY = lossMidY - badgeH / 2;
          if (lossZoneH < badgeH + 8) {
            badgeY = activeOrPlannedDir === 'long' ? slY + 6 : slY - badgeH - 6;
          }
          badgeY = Math.max(6, Math.min(h - badgeH - 26, badgeY));
          drawRoundedRect(ctx, clampedBadgeX, badgeY, badgeW, badgeH, 4);
          ctx.fillStyle = isDark ? 'rgba(19, 23, 34, 0.92)' : 'rgba(255, 255, 255, 0.96)';
          ctx.fill();
          ctx.strokeStyle = isDark ? 'rgba(242, 54, 69, 0.65)' : 'rgba(242, 54, 69, 0.45)';
          ctx.lineWidth = 1;
          ctx.stroke();

          ctx.textAlign = 'center';
          ctx.fillStyle = '#f23645';
          ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
          ctx.fillText(`止损: -${formatPriceNumber(slDistVal, winRulerEntry)} (-${slPctVal}%)`, clampedTextX, badgeY + 13);
          ctx.fillStyle = isDark ? '#94a3b8' : '#64748b';
          ctx.font = '9.5px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
          ctx.fillText(`风险额: $${badgeLoss.toFixed(2)}`, clampedTextX, badgeY + 27);
          ctx.restore?.();
        }

        // 5. Draggable Interactive Handles
        // TP Handle (circle on TP line at boxCenterX)
        if (tpY !== null) {
          const isTpActive = activeWindowIndex === winIdx && (dragTarget?.type === 'tp' || hoverHandle === 'tp');
          ctx.beginPath();
          ctx.arc?.(boxCenterX, tpY, isTpActive ? 6.5 : 5, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#089981';
          ctx.lineWidth = isTpActive ? 2.5 : 2;
          ctx.stroke();
        }

        // SL Handle (circle on SL line at boxCenterX)
        {
          const isSlActive = activeWindowIndex === winIdx && (dragTarget?.type === 'sl' || hoverHandle === 'sl');
          ctx.beginPath();
          ctx.arc?.(boxCenterX, slY, isSlActive ? 6.5 : 5, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#f23645';
          ctx.lineWidth = isSlActive ? 2.5 : 2;
          ctx.stroke();
        }

        // Center / Entry Handle (moves entire position in 2D)
        if (isSecondaryRulerWin || !position) {
          const isEntryActive = activeWindowIndex === winIdx && (dragTarget?.type === 'entry' || hoverHandle === 'entry');
          ctx.beginPath();
          ctx.arc?.(boxCenterX, entryY, isEntryActive ? 7 : 5.5, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#8B5CF6';
          ctx.lineWidth = isEntryActive ? 2.5 : 2;
          ctx.stroke();
        }

        // Width Handles (on both left and right edges, allowing stretching bar span from either side)
        {
          const wy = handleWidthY ?? ((topY + bottomY) / 2);
          const isRightWidthActive = activeWindowIndex === winIdx && (dragTarget?.type === 'width' || hoverHandle === 'width');
          drawRoundedRect(ctx, boxRight - 3, wy - 9, 6, 18, 3);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = isRightWidthActive ? '#8B5CF6' : '#787b86';
          ctx.lineWidth = isRightWidthActive ? 2 : 1.5;
          ctx.stroke();

          const isLeftWidthActive = activeWindowIndex === winIdx && (dragTarget?.type === 'left_width' || hoverHandle === 'left_width');
          drawRoundedRect(ctx, boxLeft - 3, wy - 9, 6, 18, 3);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = isLeftWidthActive ? '#8B5CF6' : '#787b86';
          ctx.lineWidth = isLeftWidthActive ? 2 : 1.5;
          ctx.stroke();
        }

        // 4 Corner Selection Dots (TradingView hallmark)
        const corners = [
          { x: boxLeft, y: topY },
          { x: boxRight, y: topY },
          { x: boxLeft, y: bottomY },
          { x: boxRight, y: bottomY },
        ];
        corners.forEach(pt => {
          ctx.beginPath();
          ctx.arc?.(pt.x, pt.y, 2.5, 0, Math.PI * 2);
          ctx.fillStyle = '#ffffff';
          ctx.fill();
          ctx.strokeStyle = '#787b86';
          ctx.lineWidth = 1;
          ctx.stroke();
        });

        // 6. Right Price Scale Tags (Badges on Y Axis)
        // TP Tag (Green)
        if (tpY !== null && tpY >= chartPadding.top && tpY <= h - chartPadding.bottom) {
          ctx.fillStyle = '#089981';
          ctx.fillRect(w - chartPadding.right, tpY - 8, 62, 16);
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 9px monospace';
          ctx.textAlign = 'left';
          ctx.fillText(formatPriceNumber(activeOrPlannedTp, activeOrPlannedTp), w - chartPadding.right + 4, tpY + 4);
        }

        // Entry Tag (Cyber Purple)
        if (entryY >= chartPadding.top && entryY <= h - chartPadding.bottom) {
          ctx.fillStyle = '#8B5CF6';
          ctx.fillRect(w - chartPadding.right, entryY - 8, 62, 16);
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 9px monospace';
          ctx.textAlign = 'left';
          ctx.fillText(formatPriceNumber(activeOrPlannedEntry, activeOrPlannedEntry), w - chartPadding.right + 4, entryY + 4);
        }

        // SL Tag (Red)
        if (slY >= chartPadding.top && slY <= h - chartPadding.bottom) {
          ctx.fillStyle = '#f23645';
          ctx.fillRect(w - chartPadding.right, slY - 8, 62, 16);
          ctx.fillStyle = '#ffffff';
          ctx.font = 'bold 9px monospace';
          ctx.textAlign = 'left';
          ctx.fillText(formatPriceNumber(activeOrPlannedSl, activeOrPlannedSl), w - chartPadding.right + 4, slY + 4);
        }
      }

      // Draw latest price line
      const latestBar = sliceCandles[sliceCandles.length - 1];
      if (latestBar) {
        const currY = priceToY(latestBar.close);
        ctx.strokeStyle = '#8B5CF6';
        ctx.setLineDash?.([2, 2]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(chartPadding.left, currY);
        ctx.lineTo(w - chartPadding.right, currY);
        ctx.stroke();
        ctx.setLineDash?.([]);

        ctx.fillStyle = '#8B5CF6';
        ctx.fillRect(w - chartPadding.right, currY - 8, 62, 16);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 9px monospace';
        ctx.textAlign = 'center';
        ctx.fillText(latestBar.close.toFixed(latestBar.close > 100 ? 2 : 4), w - chartPadding.right + 31, currY + 3);
      }

      // Crosshair tracking on this window
      if (activeWindowIndex === winIdx && mousePos && mousePos.x >= chartPadding.left && mousePos.x <= w - chartPadding.right) {
        ctx.save?.();
        ctx.strokeStyle = isDark ? 'rgba(148, 163, 184, 0.45)' : 'rgba(100, 116, 139, 0.45)';
        ctx.lineWidth = 1;
        ctx.setLineDash?.([3, 3]);

        ctx.beginPath();
        ctx.moveTo(chartPadding.left, mousePos.y);
        ctx.lineTo(w - chartPadding.right, mousePos.y);
        ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(mousePos.x, chartPadding.top);
        ctx.lineTo(mousePos.x, h - chartPadding.bottom);
        ctx.stroke();
        ctx.setLineDash?.([]);

        const hoverP = yToPrice(mousePos.y);
        ctx.fillStyle = isDark ? '#334155' : '#475569';
        ctx.fillRect(w - chartPadding.right, mousePos.y - 8, 62, 16);
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 8.5px monospace';
        ctx.textAlign = 'left';
        ctx.fillText(formatPriceNumber(hoverP, hoverP), w - chartPadding.right + 3, mousePos.y + 4);
        ctx.restore?.();
      }

      // Synchronized Vertical Crosshair Line from another window
      if (activeWindowIndex !== winIdx && syncHoverTime) {
        const syncCol = sliceCandles.findIndex(c => c.time === syncHoverTime);
        if (syncCol >= 0) {
          const syncX = chartPadding.left + syncCol * barSpacing + barSpacing / 2;
          ctx.save?.();
          ctx.strokeStyle = '#a855f7';
          ctx.lineWidth = 1.2;
          ctx.setLineDash?.([2, 2]);
          ctx.beginPath();
          ctx.moveTo(syncX, chartPadding.top);
          ctx.lineTo(syncX, h - chartPadding.bottom);
          ctx.stroke();
          ctx.setLineDash?.([]);
          ctx.restore?.();
        }
      }

      // Save scale matrix
      scaleRefs.current[winIdx] = {
        w,
        h,
        chartPadding,
        chartW,
        chartH,
        minPrice,
        maxPrice,
        priceRange,
        priceToY,
        yToPrice,
        tvVisuals: tvBoxState,
      };

      if (winIdx === 0) {
        scaleRef.current = scaleRefs.current[0];
      }
    }
  }, [
    theme, isDark, tvViewportTick,
    visibleCandles, windowCount, windowTimeframes, windowCandles, 
    position, currentCandle, showTvVisuals, orderDirection, 
    parsedSl, parsedTp, activeLots, floatingProfit, floatingPct, 
    plannedEntryPrice, rulerStartBarTime, rulerAnchorOffset, rulerBarSpan, currentRR, projectedLoss,
    syncRulerAcrossWindows, secondaryRulers,
    horizontalLines, trendLines, rectangles, isDrawingTrend, trendStart, trendCurrent, 
    isDrawingRect, rectStart, rectCurrent, hoverHandle, dragTarget, selectedDrawing, activeTool, mousePos,
    windowIndicators, getWindowIndicators,
    showDrawings, syncHoverTime, activeWindowIndex, getWindowVisibleSlice
  ]);

  // Save replay trades to TradeZen database
  const saveTradesToJournal = async () => {
    if (replayTrades.length === 0) {
      alert('当前复盘暂无已完成的交易记录');
      return;
    }

    const token = localStorage.getItem('token');
    if (!token) {
      alert('请先登录账号后保存复盘记录到交易日记');
      return;
    }

    try {
      setSaveLoading(true);
      const tradesPayload = replayTrades.map(t => ({
        symbol: t.symbol,
        direction: t.direction,
        size: t.size,
        entryPrice: t.entryPrice,
        exitPrice: t.exitPrice,
        entryTime: t.entryTime,
        exitTime: t.exitTime,
        tradeDate: t.entryTime,
        manualPnl: t.profit,
        stopLoss: t.stopLoss || undefined,
        takeProfit: t.takeProfit || undefined,
        notes: `手动K线复盘订单 | 原因: ${t.exitReason}`,
        tags: ['Bar-Replay', t.symbol],
        finalTrigger: t.exitReason === 'Stop Loss' ? ('stopLoss' as const) : (t.exitReason === 'Take Profit' ? ('takeProfit' as const) : undefined),
      }));

      await createBulkTrades(token, tradesPayload);
      setSaveSuccessMsg(`成功将 ${replayTrades.length} 笔复盘交易保存至 TradeZen 交易日记！`);
      setTimeout(() => setSaveSuccessMsg(null), 5000);
    } catch (err: any) {
      alert(`保存失败: ${err.message}`);
    } finally {
      setSaveLoading(false);
    }
  };

  // TradingView Style Strategy Tester & Results Statistics Calculations
  const totalTradesCount = replayTrades.length;
  const winningTrades = replayTrades.filter(t => t.profit > 0);
  const losingTrades = replayTrades.filter(t => t.profit < 0);
  const breakEvenTrades = replayTrades.filter(t => t.profit === 0);

  const winRate = totalTradesCount > 0 
    ? ((winningTrades.length / totalTradesCount) * 100).toFixed(1) 
    : '0.0';

  const totalGrossProfit = winningTrades.reduce((acc, t) => acc + t.profit, 0);
  const totalGrossLoss = Math.abs(losingTrades.reduce((acc, t) => acc + t.profit, 0));
  const totalNetProfit = totalGrossProfit - totalGrossLoss;
  const netProfitPercent = accountCapital > 0 ? ((totalNetProfit / accountCapital) * 100).toFixed(2) : '0.00';
  const currentBalance = Math.round((accountCapital + totalNetProfit) * 100) / 100;
  const liveEquity = Math.round((currentBalance + (position ? floatingProfit : 0)) * 100) / 100;
  const currentEquity = currentBalance;

  const profitFactor = totalGrossLoss > 0 
    ? (totalGrossProfit / totalGrossLoss).toFixed(2) 
    : (totalGrossProfit > 0 ? '99.9' : '0.00');

  const avgTradeProfit = totalTradesCount > 0 ? (totalNetProfit / totalTradesCount).toFixed(2) : '0.00';
  const avgWin = winningTrades.length > 0 ? (totalGrossProfit / winningTrades.length).toFixed(2) : '0.00';
  const avgLoss = losingTrades.length > 0 ? (totalGrossLoss / losingTrades.length).toFixed(2) : '0.00';
  const ratioAvgWinLoss = parseFloat(avgLoss) > 0 ? (parseFloat(avgWin) / parseFloat(avgLoss)).toFixed(2) : (parseFloat(avgWin) > 0 ? '99.9' : '0.00');

  const maxWin = winningTrades.length > 0 ? Math.max(...winningTrades.map(t => t.profit)).toFixed(2) : '0.00';
  const maxLoss = losingTrades.length > 0 ? Math.abs(Math.min(...losingTrades.map(t => t.profit))).toFixed(2) : '0.00';

  const tradesWithRR = replayTrades.filter(t => t.rrRatio && t.rrRatio > 0);
  const avgRR = tradesWithRR.length > 0 
    ? (tradesWithRR.reduce((acc, t) => acc + (t.rrRatio || 0), 0) / tradesWithRR.length).toFixed(2) 
    : riskRewardRatio.toFixed(2);

  // Consecutive wins & losses and Equity Curve
  const chronologicalTrades = [...replayTrades].reverse();
  let currentWins = 0;
  let maxConsecutiveWins = 0;
  let currentLosses = 0;
  let maxConsecutiveLosses = 0;

  let runningCap = accountCapital;
  let peakCapital = accountCapital;
  let maxDrawdownAmount = 0;
  let maxDrawdownPercent = 0;

  const equityCurveData: Array<{
    tradeIndex: number;
    time: string;
    capital: number;
    profit: number;
    drawdown: number;
    drawdownPct: number;
  }> = [
    { tradeIndex: 0, time: '初始', capital: accountCapital, profit: 0, drawdown: 0, drawdownPct: 0 }
  ];

  chronologicalTrades.forEach((t, idx) => {
    if (t.profit > 0) {
      currentWins += 1;
      currentLosses = 0;
      if (currentWins > maxConsecutiveWins) maxConsecutiveWins = currentWins;
    } else if (t.profit < 0) {
      currentLosses += 1;
      currentWins = 0;
      if (currentLosses > maxConsecutiveLosses) maxConsecutiveLosses = currentLosses;
    }

    runningCap += t.profit;
    if (runningCap > peakCapital) peakCapital = runningCap;
    const ddAmount = peakCapital - runningCap;
    const ddPct = peakCapital > 0 ? (ddAmount / peakCapital) * 100 : 0;
    if (ddAmount > maxDrawdownAmount) maxDrawdownAmount = ddAmount;
    if (ddPct > maxDrawdownPercent) maxDrawdownPercent = ddPct;

    equityCurveData.push({
      tradeIndex: idx + 1,
      time: t.exitTime || t.entryTime,
      capital: Math.round(runningCap * 100) / 100,
      profit: t.profit,
      drawdown: Math.round(ddAmount * 100) / 100,
      drawdownPct: Math.round(ddPct * 10) / 10,
    });
  });

  const sharpeRatio = useMemo(() => {
    if (replayTrades.length < 3) return '0.00';
    const returns = replayTrades.map(t => t.profit / accountCapital);
    const mean = returns.reduce((a, b) => a + b, 0) / returns.length;
    const variance = returns.reduce((a, b) => a + Math.pow(b - mean, 2), 0) / returns.length;
    const stdDev = Math.sqrt(variance);
    if (stdDev === 0) return '0.00';
    return ((mean / stdDev) * Math.sqrt(252)).toFixed(2);
  }, [replayTrades, accountCapital]);

  const exportTradesCSV = () => {
    if (replayTrades.length === 0) {
      alert('当前暂无可导出的复盘交易记录');
      return;
    }
    const headers = "序号,开仓时间,平仓时间,品种,方向,手数,开仓价,平仓价,止损价,止盈价,盈亏比,净盈亏,盈亏比例,平仓原因\n";
    const rows = replayTrades.map(t => 
      `${t.id},${t.entryTime},${t.exitTime},${t.symbol},${t.direction},${t.size},${t.entryPrice},${t.exitPrice},${t.stopLoss || ''},${t.takeProfit || ''},${t.rrRatio || ''},${t.profit},${t.pnlPercent}%,${t.exitReason}`
    ).join("\n");
    const blob = new Blob([headers + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `tradezen_backtest_${symbol}_${timeframe}_${new Date().toISOString().split('T')[0]}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleResetBacktestSession = () => {
    if (replayTrades.length === 0) return;
    if (window.confirm('确定要清空本轮所有已完成的回测交易记录并重置吗？')) {
      setReplayTrades([]);
      setPosition(null);
      setSaveSuccessMsg(null);
    }
  };

  const filteredTrades = useMemo(() => {
    if (tradeFilter === 'win') return replayTrades.filter(t => t.profit > 0);
    if (tradeFilter === 'loss') return replayTrades.filter(t => t.profit < 0);
    return replayTrades;
  }, [replayTrades, tradeFilter]);

  const displayCandle = hoveredCandle || currentCandle;

  // Render individual chart window for multi-timeframe linkage
  const renderWindow = (winIdx: number) => {
    const winVisible = getWindowVisibleSlice(winIdx);
    const winLastCandle = winVisible[winVisible.length - 1];
    const isBarUp = winLastCandle ? winLastCandle.close >= winLastCandle.open : true;
    const isPrimary = winIdx === 0;
    const isActive = activeWindowIndex === winIdx;

    const minCanvasHeight = windowCount === 4 ? 'min-h-[180px]' : 'min-h-[240px]';

    return (
      <div
        key={winIdx}
        onClick={() => setActiveWindowIndex(winIdx)}
        className={`rounded-lg border transition-all overflow-hidden bg-white dark:bg-[#0b0f19] flex flex-col flex-1 h-full min-h-0 ${
          isActive 
            ? 'border-purple-500 ring-1 ring-purple-500/40 shadow-purple-500/10 shadow-lg' 
            : 'border-gray-200 dark:border-white/10 hover:border-gray-300 dark:hover:border-white/20'
        }`}
      >
        {/* Window Sub-Header Bar (周期、指标与当前窗口状态) */}
        <div className="relative z-20 flex items-center justify-between px-3 py-1.5 bg-gray-50 dark:bg-[#0f1422] border-b border-gray-200 dark:border-white/10 text-xs shrink-0">
          <div className="flex items-center space-x-2">
            <span className={`px-2 py-0.5 rounded text-[10px] font-bold tracking-wider ${
              isActive 
                ? 'bg-purple-600 text-white shadow-xs' 
                : 'bg-gray-100 dark:bg-[#070a13] text-gray-600 dark:text-gray-400 border border-gray-200 dark:border-white/10'
            }`}>
              {isPrimary ? '主控窗口' : `联动窗口 ${winIdx + 1}`}
            </span>

            {/* Accessible hidden timeframe select for tests & screen readers */}
            <select
              aria-label={isPrimary ? '窗口1周期' : `窗口${winIdx + 1}周期`}
              value={windowTimeframes[winIdx] || timeframe}
              onChange={(e) => handleWindowTimeframeChange(winIdx, e.target.value)}
              className="sr-only"
            >
              <option value="M1">1 分钟 (M1)</option>
              <option value="M5">5 分钟 (M5)</option>
              <option value="M15">15 分钟 (M15)</option>
              <option value="M30">30 分钟 (M30)</option>
              <option value="H1">1 小时 (H1)</option>
              <option value="H4">4 小时 (H4)</option>
              <option value="D1">日线 (D1)</option>
            </select>

            {/* Per-window TradingView Timeframe Selector Pills */}
            <div className="flex items-center space-x-0.5 bg-gray-100 dark:bg-[#070a13] p-0.5 rounded-lg border border-gray-200 dark:border-white/10">
              {[
                { tf: 'M1', label: '1分' },
                { tf: 'M5', label: '5分' },
                { tf: 'M15', label: '15分' },
                { tf: 'M30', label: '30分' },
                { tf: 'H1', label: '1时' },
                { tf: 'H4', label: '4时' },
                { tf: 'D1', label: '日' },
              ].map(({ tf, label }) => {
                const currentWinTf = windowTimeframes[winIdx] || timeframe;
                return (
                  <button
                    key={tf}
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handleWindowTimeframeChange(winIdx, tf);
                    }}
                    className={`px-1.5 py-0.5 rounded text-[11px] font-semibold transition ${
                      currentWinTf === tf
                        ? 'bg-purple-600 text-white shadow-purple-500/20 shadow-xs'
                        : 'text-gray-600 hover:text-gray-900 hover:bg-gray-200 dark:text-gray-400 dark:hover:text-white dark:hover:bg-white/5'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>

            {/* Per-window Indicators Menu Button */}
            {(() => {
              const winInd = getWindowIndicators(winIdx);
              const activeIndicatorCount = Object.values(winInd).filter(Boolean).length;
              const isMenuOpen = openIndicatorMenuWin === winIdx;
              return (
                <div className="relative" onClick={(e) => e.stopPropagation()}>
                  <button
                    type="button"
                    onClick={() => setOpenIndicatorMenuWin(isMenuOpen ? null : winIdx)}
                    className={`px-1.5 py-0.5 rounded-lg text-[11px] font-semibold flex items-center space-x-1 transition border ${
                      activeIndicatorCount > 0
                        ? 'bg-purple-600/15 text-purple-600 dark:text-purple-400 border-purple-500/40'
                        : 'bg-white dark:bg-[#070a13] hover:bg-gray-100 dark:hover:bg-white/5 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-white/10'
                    }`}
                    title="当前窗口技术指标配置：MA均线、EMA、布林带、成交量、RSI等"
                  >
                    <Activity className={`w-3 h-3 ${activeIndicatorCount > 0 ? 'text-purple-600 dark:text-purple-400' : 'text-gray-500 dark:text-gray-400'}`} />
                    <span>指标</span>
                    {activeIndicatorCount > 0 && (
                      <span className="text-[10px] px-1 rounded-full bg-purple-600 text-white font-mono">
                        {activeIndicatorCount}
                      </span>
                    )}
                    <ChevronDown className="w-3 h-3 text-gray-400" />
                  </button>

                  {isMenuOpen && (
                    <>
                      <div className="fixed inset-0 z-40" onClick={() => setOpenIndicatorMenuWin(null)} />
                      <div className="absolute left-0 mt-1 w-56 bg-white dark:bg-[#0f1422] rounded-xl shadow-2xl border border-gray-200 dark:border-white/10 p-2.5 z-50 text-xs space-y-1.5 text-gray-800 dark:text-gray-200">
                        <div className="font-semibold text-gray-500 dark:text-gray-400 text-[10px] uppercase px-1 pb-1 border-b border-gray-200 dark:border-white/10">
                          {isPrimary ? '主控窗口指标' : `联动窗口 ${winIdx + 1} 指标`}
                        </div>
                        <label className="flex items-center justify-between px-1.5 py-1 rounded hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer">
                          <span className="flex items-center space-x-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-amber-500" />
                            <span>MA(20) 均线</span>
                          </span>
                          <input type="checkbox" checked={winInd.ma20} onChange={(e) => toggleWindowIndicator(winIdx, 'ma20', e.target.checked)} className="rounded text-purple-600 focus:ring-purple-500 bg-white dark:bg-[#070a13] border-gray-300 dark:border-white/10" />
                        </label>
                        <label className="flex items-center justify-between px-1.5 py-1 rounded hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer">
                          <span className="flex items-center space-x-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-cyan-500" />
                            <span>MA(50) 均线</span>
                          </span>
                          <input type="checkbox" checked={winInd.ma50} onChange={(e) => toggleWindowIndicator(winIdx, 'ma50', e.target.checked)} className="rounded text-purple-600 focus:ring-purple-500 bg-white dark:bg-[#070a13] border-gray-300 dark:border-white/10" />
                        </label>
                        <label className="flex items-center justify-between px-1.5 py-1 rounded hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer">
                          <span className="flex items-center space-x-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-purple-500" />
                            <span>MA(200) 牛熊线</span>
                          </span>
                          <input type="checkbox" checked={winInd.ma200} onChange={(e) => toggleWindowIndicator(winIdx, 'ma200', e.target.checked)} className="rounded text-purple-600 focus:ring-purple-500 bg-white dark:bg-[#070a13] border-gray-300 dark:border-white/10" />
                        </label>
                        <label className="flex items-center justify-between px-1.5 py-1 rounded hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer">
                          <span className="flex items-center space-x-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-sky-400" />
                            <span>EMA(9) 快速均线</span>
                          </span>
                          <input type="checkbox" checked={winInd.ema9} onChange={(e) => toggleWindowIndicator(winIdx, 'ema9', e.target.checked)} className="rounded text-purple-600 focus:ring-purple-500 bg-white dark:bg-[#070a13] border-gray-300 dark:border-white/10" />
                        </label>
                        <label className="flex items-center justify-between px-1.5 py-1 rounded hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer">
                          <span className="flex items-center space-x-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-sky-500" />
                            <span>布林带 Bollinger Bands</span>
                          </span>
                          <input type="checkbox" checked={winInd.bollinger} onChange={(e) => toggleWindowIndicator(winIdx, 'bollinger', e.target.checked)} className="rounded text-purple-600 focus:ring-purple-500 bg-white dark:bg-[#070a13] border-gray-300 dark:border-white/10" />
                        </label>
                        <label className="flex items-center justify-between px-1.5 py-1 rounded hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer">
                          <span className="flex items-center space-x-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500" />
                            <span>成交量柱 (Volume)</span>
                          </span>
                          <input type="checkbox" checked={winInd.volume} onChange={(e) => toggleWindowIndicator(winIdx, 'volume', e.target.checked)} className="rounded text-purple-600 focus:ring-purple-500 bg-white dark:bg-[#070a13] border-gray-300 dark:border-white/10" />
                        </label>
                        <label className="flex items-center justify-between px-1.5 py-1 rounded hover:bg-gray-100 dark:hover:bg-white/5 cursor-pointer">
                          <span className="flex items-center space-x-1.5">
                            <span className="w-2.5 h-2.5 rounded-full bg-purple-600" />
                            <span>RSI(14) 强弱指标</span>
                          </span>
                          <input type="checkbox" checked={winInd.rsi} onChange={(e) => toggleWindowIndicator(winIdx, 'rsi', e.target.checked)} className="rounded text-purple-600 focus:ring-purple-500 bg-white dark:bg-[#070a13] border-gray-300 dark:border-white/10" />
                        </label>
                      </div>
                    </>
                  )}
                </div>
              );
            })()}

            {winLastCandle && (
              <span className="hidden sm:inline font-mono text-[11px] text-gray-500 dark:text-gray-400">
                最新: <b className={isBarUp ? 'text-emerald-500 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'}>{winLastCandle.close}</b>
              </span>
            )}
          </div>

          <div className="flex items-center space-x-2">
            <span className="text-[10px] text-gray-500 font-mono">
              {winVisible.length} 根
            </span>
            {isActive ? (
              <span className="text-[10px] text-purple-600 dark:text-purple-400 font-semibold flex items-center space-x-1">
                <span className="w-1.5 h-1.5 rounded-full bg-purple-500 animate-pulse" />
                <span>当前绘制窗口</span>
              </span>
            ) : (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setActiveWindowIndex(winIdx);
                }}
                className="text-[10px] text-gray-500 hover:text-purple-600 dark:hover:text-purple-400 transition"
              >
                点击激活
              </button>
            )}
          </div>
        </div>

        {/* TradingView Chart Container + Drawing Canvas Overlay */}
        <div className={`relative flex-1 ${minCanvasHeight} bg-white dark:bg-[#0b0f19] overflow-hidden`}>
          {/* TradingView Top-Left In-Chart Quick Trade Buttons */}
          {isPrimary && (
            <div className="absolute top-2 left-3 z-10 pointer-events-auto flex flex-col space-y-1.5 select-none">
              {/* TradingView In-Chart Instant Order Capsule (原生图表快捷买卖胶囊) */}
              <div className="flex items-center space-x-1 bg-black/70 dark:bg-[#0b0f19]/90 backdrop-blur-md p-1 rounded-lg border border-white/15 shadow-xl text-xs w-fit">
                <button
                  type="button"
                  onClick={() => handleOpenOrder('long')}
                  className="px-2.5 py-1 bg-[#089981] hover:bg-[#078570] text-white font-bold rounded flex items-center space-x-1.5 transition active:scale-95 shadow-xs"
                  title="一键以当前市价或做多标尺买入做多 (BUY)"
                >
                  <span className="font-mono text-[11px]">{displayCandle?.close || 0}</span>
                  <span className="text-[11px]">买入</span>
                </button>

                <div className="relative">
                  <input
                    type="number"
                    step="0.01"
                    min="0.01"
                    value={lotSize}
                    onChange={(e) => {
                      setAutoSizing(false);
                      setLotSize(e.target.value);
                    }}
                    className="w-14 text-center font-mono font-bold bg-white/10 dark:bg-black/40 border border-white/20 rounded py-0.5 text-white text-[11px] focus:outline-none focus:border-purple-500"
                    title="开仓手数"
                  />
                </div>

                <button
                  type="button"
                  onClick={() => handleOpenOrder('short')}
                  className="px-2.5 py-1 bg-[#f23645] hover:bg-[#d92332] text-white font-bold rounded flex items-center space-x-1.5 transition active:scale-95 shadow-xs"
                  title="一键以当前市价或做空标尺卖出做空 (SELL)"
                >
                  <span className="font-mono text-[11px]">{displayCandle?.close || 0}</span>
                  <span className="text-[11px]">卖出</span>
                </button>
              </div>
            </div>
          )}
          {/* TradingView Lightweight Charts Container */}
          <div
            ref={(el) => {
              tvContainers.current[winIdx] = el;
            }}
            data-testid={`tv-container-${winIdx}`}
            className="absolute inset-0 w-full h-full block select-none"
          />

          {/* Canvas for Drawing Tools / Overlays / Fallback */}
          <canvas
            ref={(el) => {
              canvasRefs.current[winIdx] = el;
              if (winIdx === 0) canvasRef.current = el;
            }}
            className={`absolute inset-0 w-full h-full block select-none ${getCanvasCursorClass()} ${
              activeTool !== 'pointer' || dragTarget || hoverHandle || !tvCharts.current[winIdx]
                ? 'z-20 pointer-events-auto'
                : 'z-10 pointer-events-none'
            }`}
            onMouseDown={(e) => handleWindowMouseDown(e, winIdx)}
            onMouseMove={(e) => handleWindowMouseMove(e, winIdx)}
            onMouseUp={() => handleWindowMouseUp(winIdx)}
            onMouseLeave={() => handleWindowMouseLeave(winIdx)}
          />

          {/* Selected Drawing Floating Delete Pill (TradingView-style quick delete) */}
          {isActive &&
            selectedDrawing &&
            (selectedDrawing.type !== 'ruler' || syncRulerAcrossWindows || selectedDrawing.winIdx === winIdx) && (
            <div className="absolute top-2 right-16 z-30 flex items-center space-x-1.5 bg-white/95 dark:bg-[#0f1422]/95 backdrop-blur-md px-2.5 py-1 rounded-lg border border-purple-500/50 shadow-xl text-[11px] select-none">
              <span className="text-gray-700 dark:text-gray-200 font-medium">
                已选中：
                {selectedDrawing.type === 'ruler'
                  ? '多空盈亏标尺'
                  : selectedDrawing.type === 'horizontal'
                  ? '水平线'
                  : selectedDrawing.type === 'trendline'
                  ? '趋势线'
                  : '矩形区域'}
              </span>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  deleteSelectedDrawing(selectedDrawing);
                }}
                className="px-2 py-0.5 rounded bg-rose-500 hover:bg-rose-600 text-white font-semibold flex items-center space-x-1 transition cursor-pointer"
                title="删除选中画线 (Delete / Backspace)"
              >
                <Trash2 className="w-3 h-3" />
                <span>删除 (Del)</span>
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedDrawing(null);
                }}
                className="p-0.5 rounded text-gray-400 hover:text-gray-600 dark:hover:text-gray-200 transition cursor-pointer"
                title="取消选中 (Esc)"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}

          {/* Active drawing tool guidance in active window */}
          {isActive && activeTool !== 'pointer' && (
            <div className="absolute top-2 left-3 bg-black/80 backdrop-blur-md px-3 py-1.5 rounded-lg text-[11px] text-white/95 pointer-events-none flex items-center space-x-2 shadow-lg border border-white/10 z-20">
              {activeTool === 'jump' ? (
                <span className="text-amber-300 font-semibold flex items-center space-x-1">
                  <Scissors className="w-3.5 h-3.5 text-amber-400" />
                  <span>✂️ 切片复盘已就绪：点击此窗口任意K线切入复盘起点 (多屏联动同步)</span>
                </span>
              ) : activeTool === 'long' ? (
                <span className="text-emerald-300 font-semibold flex items-center space-x-1">
                  <Crosshair className="w-3.5 h-3.5 text-emerald-400" />
                  <span>
                    📍 做多标尺已就绪：点击任意位置放置（{syncRulerAcrossWindows ? '多屏联动显示' : '各窗口独立不联动'}）
                  </span>
                </span>
              ) : activeTool === 'short' ? (
                <span className="text-rose-300 font-semibold flex items-center space-x-1">
                  <Crosshair className="w-3.5 h-3.5 text-rose-400" />
                  <span>
                    📍 做空标尺已就绪：点击任意位置放置（{syncRulerAcrossWindows ? '多屏联动显示' : '各窗口独立不联动'}）
                  </span>
                </span>
              ) : activeTool === 'horizontal' ? (
                <span className="text-amber-300 font-semibold flex items-center space-x-1">
                  <Minus className="w-3.5 h-3.5 text-amber-400" />
                  <span>📍 水平线工具已就绪：在当前周期画线，所有关联周期同步呈现关键价位</span>
                </span>
              ) : activeTool === 'trendline' ? (
                <span className="text-sky-300 font-semibold flex items-center space-x-1">
                  <MoveDiagonal className="w-3.5 h-3.5 text-sky-400" />
                  <span>✏️ 趋势线工具已就绪：按住鼠标左键并拖动到终点</span>
                </span>
              ) : activeTool === 'rectangle' ? (
                <span className="text-purple-300 font-semibold flex items-center space-x-1">
                  <Square className="w-3.5 h-3.5 text-purple-400" />
                  <span>🔲 矩形供求区已就绪：在当前周期标记震荡箱体，全周期同步呈现</span>
                </span>
              ) : null}
            </div>
          )}
        </div>
      </div>
    );
  };

  return (
    <div
      ref={containerRef}
      className={`tradingview-workspace font-sans text-gray-900 dark:text-gray-200 bg-white dark:bg-[#0b0f19] rounded-xl border border-gray-200 dark:border-white/10 shadow-2xl flex flex-col overflow-hidden transition-all duration-200 ${
        isFullscreen
          ? 'fixed inset-0 z-50 rounded-none border-none h-screen w-screen'
          : 'w-full h-[calc(100vh-77px)] min-h-[680px]'
      }`}
    >


      {/* 2. MAIN WORKSPACE ROW (Left Vertical Toolbar + Center Chart + Right Order Panel) */}
      <div className="flex flex-1 min-h-0 overflow-hidden relative items-stretch">
        {/* 2.0 TRADINGVIEW LEFT VERTICAL DRAWING TOOLBAR (经典原生左侧垂直工具栏) */}
        <div className="w-11 sm:w-12 bg-white dark:bg-[#0f1422] border-r border-gray-200 dark:border-white/10 flex flex-col items-center py-2 space-y-1.5 z-20 shrink-0 select-none">
          <span className="sr-only">手动画线工具:</span>
          {activeTool === 'pointer' && (
            <span className="sr-only">(按住鼠标上下拖拽手柄调价)</span>
          )}

          {/* Pointer / Crosshair */}
          <button
            type="button"
            onClick={() => setActiveTool('pointer')}
            className={`p-2 rounded-lg transition ${
              activeTool === 'pointer'
                ? 'bg-purple-600 text-white shadow-purple-500/20 shadow-xs'
                : 'text-gray-500 hover:text-gray-900 hover:bg-gray-100 dark:text-gray-400 dark:hover:text-white dark:hover:bg-white/5'
            }`}
            title="指针 / 拖动手柄 (按住鼠标上下拖拽手柄调价)"
          >
            <MousePointer className="w-4 h-4" />
            <span className="sr-only">指针 / 拖动手柄</span>
          </button>

          {/* Trendline */}
          <button
            type="button"
            onClick={() => {
              setShowDrawings(true);
              setActiveTool(activeTool === 'trendline' ? 'pointer' : 'trendline');
            }}
            className={`p-2 rounded-lg transition ${
              activeTool === 'trendline'
                ? 'bg-sky-500 text-white shadow-xs'
                : 'text-gray-500 hover:text-sky-500 hover:bg-sky-500/10 dark:text-gray-400 dark:hover:text-sky-400 dark:hover:bg-white/10'
            }`}
            title="趋势线：在图表上拖动绘制倾斜趋势线"
          >
            <MoveDiagonal className="w-4 h-4" />
            <span className="sr-only">趋势线</span>
          </button>

          {/* Horizontal Support/Resistance Line */}
          <button
            type="button"
            onClick={() => {
              setShowDrawings(true);
              setActiveTool(activeTool === 'horizontal' ? 'pointer' : 'horizontal');
            }}
            className={`p-2 rounded-lg transition ${
              activeTool === 'horizontal'
                ? 'bg-amber-500 text-white shadow-xs'
                : 'text-gray-500 hover:text-amber-500 hover:bg-amber-500/10 dark:text-gray-400 dark:hover:text-amber-400 dark:hover:bg-white/10'
            }`}
            title="水平支撑阻力线：点击图表任意价位画出水平线"
          >
            <Minus className="w-4 h-4" />
            <span className="sr-only">水平支撑阻力线</span>
          </button>

          {/* Rectangle Zone */}
          <button
            type="button"
            onClick={() => {
              setShowDrawings(true);
              setActiveTool(activeTool === 'rectangle' ? 'pointer' : 'rectangle');
            }}
            className={`p-2 rounded-lg transition ${
              activeTool === 'rectangle'
                ? 'bg-purple-600 text-white shadow-xs'
                : 'text-gray-500 hover:text-purple-500 hover:bg-purple-500/10 dark:text-gray-400 dark:hover:text-purple-400 dark:hover:bg-white/10'
            }`}
            title="矩形区域：框选震荡箱体或供求区间"
          >
            <Square className="w-4 h-4" />
            <span className="sr-only">矩形区域</span>
          </button>

          <div className="w-6 h-px bg-gray-200 dark:bg-white/10 my-1" />

          {/* Long Position Ruler */}
          <button
            type="button"
            onClick={() => {
              setShowDrawings(true);
              setActiveTool((prev) => (prev === 'long' ? 'pointer' : 'long'));
            }}
            className={`p-2 rounded-lg transition ${
              activeTool === 'long'
                ? 'bg-[#089981] text-white shadow-xs'
                : 'text-gray-500 hover:text-[#089981] hover:bg-[#089981]/10 dark:text-gray-400 dark:hover:text-emerald-400 dark:hover:bg-white/10'
            }`}
            title="做多画线标尺：点击图表任意位置放置，支持全边拖拽调价与整体移动"
          >
            <TrendingUp className="w-4 h-4" />
            <span className="sr-only">做多画线标尺</span>
          </button>

          {/* Short Position Ruler */}
          <button
            type="button"
            onClick={() => {
              setShowDrawings(true);
              setActiveTool((prev) => (prev === 'short' ? 'pointer' : 'short'));
            }}
            className={`p-2 rounded-lg transition ${
              activeTool === 'short'
                ? 'bg-[#f23645] text-white shadow-xs'
                : 'text-gray-500 hover:text-[#f23645] hover:bg-[#f23645]/10 dark:text-gray-400 dark:hover:text-rose-400 dark:hover:bg-white/10'
            }`}
            title="做空画线标尺：点击图表任意位置放置，支持全边拖拽调价与整体移动"
          >
            <TrendingDown className="w-4 h-4" />
            <span className="sr-only">做空画线标尺</span>
          </button>

          {/* Scissors: Cut-in / Jump Replay */}
          <button
            type="button"
            onClick={() => setActiveTool(activeTool === 'jump' ? 'pointer' : 'jump')}
            className={`p-2 rounded-lg transition ${
              activeTool === 'jump'
                ? 'bg-amber-500 text-white shadow-xs'
                : 'text-gray-500 hover:text-amber-500 hover:bg-amber-500/10 dark:text-gray-400 dark:hover:text-amber-400 dark:hover:bg-white/10'
            }`}
            title="切片复盘：点击K线任意位置作为切入起点"
          >
            <Scissors className="w-4 h-4" />
            <span className="sr-only">切片复盘</span>
          </button>

          <div className="w-6 h-px bg-gray-200 dark:bg-white/10 my-1" />

          {/* Show/Hide Drawings Toggle */}
          <button
            type="button"
            onClick={() => setShowDrawings(!showDrawings)}
            className={`p-2 rounded-lg transition ${
              !showDrawings
                ? 'text-amber-500 bg-amber-500/15'
                : 'text-gray-500 hover:text-gray-900 hover:bg-gray-100 dark:text-gray-400 dark:hover:text-white dark:hover:bg-white/10'
            }`}
            title={showDrawings ? '隐藏所有绘图标尺与图形' : '显示绘图标尺与图形'}
          >
            {showDrawings ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
            <span className="sr-only">切换画线显示</span>
          </button>

          {/* Clear All Drawings / Delete Selected Drawing */}
          {(horizontalLines.length > 0 ||
            trendLines.length > 0 ||
            rectangles.length > 0 ||
            (showTvVisuals && showDrawings) ||
            (showDrawings && Object.keys(secondaryRulers).length > 0)) && (
            <button
              type="button"
              onClick={() => {
                if (selectedDrawing) {
                  deleteSelectedDrawing(selectedDrawing);
                } else {
                  setHorizontalLines([]);
                  setTrendLines([]);
                  setRectangles([]);
                  setShowTvVisuals(false);
                  setPlannedEntryPrice(null);
                  setRulerStartBarTime(null);
                  setRulerAnchorOffset(null);
                  setSecondaryRulers({});
                  setSelectedDrawing(null);
                }
              }}
              className="p-2 rounded-lg text-rose-500 hover:bg-rose-500/10 transition"
              title={selectedDrawing ? '删除选中画线 (Delete)' : '清空所有画线与标尺'}
            >
              <Trash2 className="w-4 h-4" />
              <span className="sr-only">清空画线</span>
            </button>
          )}
        </div>

        {/* 2.1 CENTER CHART VIEWPORT (Full Width) */}
        <div className="flex-1 flex flex-col relative overflow-hidden bg-white dark:bg-[#0b0f19] min-w-0 h-full">
          {/* TradingView Unified Pro Chart Header (品种、指标、画图、信息、下单一体化) */}
          <div className="relative z-30 bg-white/95 dark:bg-[#0b0f19]/90 backdrop-blur-sm border-b border-gray-200 dark:border-white/10 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs select-none text-gray-800 dark:text-gray-200">
            {/* Left: Symbol Search, Timeframe, Indicators, Reload, Info */}
            <div className="flex flex-wrap items-center gap-2">
              {/* Symbol Selector */}
              <div className="w-48 sm:w-60 relative z-50">
                <label className="sr-only">回测标的品种</label>
                <SymbolSearchSelect
                  value={symbol}
                  onChange={(s) => setSymbol(s)}
                  symbols={internalSymbols.length > 0 ? internalSymbols : (internalPopular.length > 0 ? internalPopular : ['EURUSD', 'GBPUSD', 'USDJPY', 'XAUUSD', '纳斯达克100', 'BTCUSD'])}
                  popularSymbols={internalPopular}
                  placeholder="搜索复盘品种..."
                />
              </div>

              {/* Accessible timeframe select for tests and screen readers */}
              <label htmlFor="manual-replay-timeframe" className="sr-only">K线周期</label>
              <select
                id="manual-replay-timeframe"
                aria-label="K线周期"
                value={timeframe}
                onChange={(e) => {
                  setTimeframe(e.target.value);
                  handleWindowTimeframeChange(0, e.target.value);
                }}
                className="sr-only"
              >
                <option value="M1">1 分钟 (M1)</option>
                <option value="M5">5 分钟 (M5)</option>
                <option value="M15">15 分钟 (M15)</option>
                <option value="M30">30 分钟 (M30)</option>
                <option value="H1">1 小时 (H1)</option>
                <option value="H4">4 小时 (H4)</option>
                <option value="D1">日线 (D1)</option>
              </select>

              {/* Prominent TradingView [<< 回放] Toggle Button */}
              <button
                type="button"
                onClick={() => setIsReplayActive(!isReplayActive)}
                className={`px-2.5 py-1 rounded-lg text-xs font-bold flex items-center space-x-1.5 transition shadow-xs ${
                  isReplayActive
                    ? 'bg-purple-600 text-white shadow-purple-500/20'
                    : 'bg-white dark:bg-[#0b0f19] hover:bg-gray-100 dark:hover:bg-white/5 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-white/10'
                }`}
                title={isReplayActive ? '收起K线回放控制栏' : '开启TradingView原生K线回放模式'}
              >
                <FastForward className="w-3.5 h-3.5 rotate-180" />
                <span>回放</span>
              </button>

              {/* Reload Button */}
              <button
                type="button"
                onClick={() => {
                  loadedWindowKeyRef.current = {};
                  loadCandleData();
                  for (let i = 1; i < windowCount; i++) {
                    loadWindowCandles(i, windowTimeframes[i]);
                  }
                }}
                disabled={loading}
                className="p-1 text-xs bg-white dark:bg-[#0b0f19] hover:bg-gray-100 dark:hover:bg-white/5 text-gray-700 dark:text-gray-300 border border-gray-200 dark:border-white/10 rounded-lg transition"
                title="重新加载数据"
              >
                <RotateCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-purple-600 dark:text-purple-400' : ''}`} />
              </button>

              <div className="h-4 w-px bg-gray-200 dark:border-white/10 hidden sm:block" />

              {/* Candle Time */}
              {displayCandle && (
                <span className="text-[11px] font-mono text-gray-500 dark:text-gray-400 hidden lg:inline">
                  时间: <b className="text-gray-800 dark:text-gray-200">{displayCandle.time}</b>
                </span>
              )}
            </div>

            {/* Right: Multi-window split, Order panel toggle, Strategy tester toggle, Fullscreen */}
            <div className="flex items-center space-x-1">
              {/* Multi-window split */}
              <div className="flex items-center space-x-0.5 bg-gray-100 dark:bg-[#070a13] p-0.5 rounded-lg border border-gray-200 dark:border-white/10">
                {[1, 2, 3, 4].map(num => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => {
                      setWindowCount(num);
                      if (activeWindowIndex >= num) setActiveWindowIndex(0);
                    }}
                    className={`px-1.5 py-0.5 rounded text-[11px] font-semibold transition ${
                      windowCount === num 
                        ? 'bg-purple-600 text-white shadow-purple-500/20 shadow-xs' 
                        : 'text-gray-600 hover:text-gray-900 hover:bg-gray-200 dark:text-gray-400 dark:hover:text-gray-200 dark:hover:bg-white/5'
                    }`}
                    title={num === 1 ? '单图模式 (专注单周期复盘)' : `${num} 周期窗口分屏联动回测`}
                  >
                    {num === 1 ? '1 图' : num === 4 ? '4 宫格' : `${num} 联屏`}
                  </button>
                ))}
              </div>

              {/* Multi-window Ruler Sync Toggle */}
              {windowCount > 1 && (
                <button
                  type="button"
                  onClick={() => setSyncRulerAcrossWindows((prev) => !prev)}
                  className={`px-2 py-1 rounded-lg text-[11px] font-semibold border transition flex items-center space-x-1 ${
                    syncRulerAcrossWindows
                      ? 'bg-purple-600/15 text-purple-600 dark:text-purple-400 border-purple-500/40'
                      : 'bg-white dark:bg-[#0b0f19] text-gray-600 dark:text-gray-300 border-gray-200 dark:border-white/10 hover:bg-gray-100 dark:hover:bg-white/5'
                  }`}
                  title={
                    syncRulerAcrossWindows
                      ? '当前：多屏联动显示同一标尺（点击切换为各窗口独立画线）'
                      : '当前：多屏标尺独立不联动（点击切换为多屏同步显示）'
                  }
                >
                  <span>{syncRulerAcrossWindows ? '标尺联动' : '标尺独立'}</span>
                </button>
              )}

              {/* Toggle Order Panel */}
              <button
                type="button"
                onClick={() => setIsOrderPanelOpen(!isOrderPanelOpen)}
                className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center space-x-1 transition border ${
                  isOrderPanelOpen 
                    ? 'bg-purple-600/15 text-purple-600 dark:text-purple-400 border-purple-500/40' 
                    : 'bg-white dark:bg-[#0b0f19] text-gray-700 dark:text-gray-300 border-gray-200 dark:border-white/10 hover:bg-gray-100 dark:hover:bg-white/5'
                }`}
                title="切换右侧订单与风控计算面板"
              >
                <Sliders className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">订单面板</span>
              </button>

              {/* Toggle Strategy Tester */}
              <button
                type="button"
                onClick={() => setIsBottomDockOpen(!isBottomDockOpen)}
                className={`px-2 py-1 rounded-lg text-xs font-semibold flex items-center space-x-1 transition border ${
                  isBottomDockOpen 
                    ? 'bg-purple-600/15 text-purple-600 dark:text-purple-400 border-purple-500/40' 
                    : 'bg-white dark:bg-[#0b0f19] text-gray-700 dark:text-gray-300 border-gray-200 dark:border-white/10 hover:bg-gray-100 dark:hover:bg-white/5'
                }`}
                title="切换底部战略测试器面板"
              >
                <BarChart2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">战略测试器</span>
              </button>

              {/* Fullscreen */}
              <button
                type="button"
                onClick={toggleFullscreen}
                className="p-1 hover:bg-gray-100 dark:hover:bg-white/5 rounded-md text-gray-600 dark:text-gray-300 transition"
                title={isFullscreen ? '退出全屏 (Esc)' : '全屏操作 (F11)'}
              >
                {isFullscreen ? <Minimize2 className="w-4 h-4 text-purple-600 dark:text-purple-400" /> : <Maximize2 className="w-4 h-4 text-purple-600 dark:text-purple-400" />}
              </button>
            </div>
          </div>



          {/* Active Position Floating Strip */}
          {position && currentCandle && (
            <div className="bg-gradient-to-r from-gray-100 via-gray-50 to-gray-100 dark:from-[#0f1422] dark:via-[#151c2e] dark:to-[#0f1422] border-b border-purple-500/40 px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-xs shadow-md z-20">
              <div className="flex flex-wrap items-center gap-3">
                <span className={`px-2.5 py-0.5 rounded text-xs font-bold text-white shadow-xs ${
                  position.direction === 'long' ? 'bg-[#089981]' : 'bg-[#f23645]'
                }`}>
                  持仓中: {position.direction.toUpperCase()} ({position.size} 手)
                </span>
                <span className="text-gray-600 dark:text-gray-300">
                  开仓价: <b className="font-mono text-gray-900 dark:text-white">{position.entryPrice}</b>
                </span>
                <span className="text-gray-600 dark:text-gray-300">
                  最新价: <b className="font-mono text-gray-900 dark:text-white">{currentCandle.close}</b>
                </span>
                <span className="font-bold">
                  浮动盈亏: <span className={`font-mono text-sm ml-1 ${floatingProfit >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {floatingProfit >= 0 ? `+$${floatingProfit}` : `-$${Math.abs(floatingProfit)}`} ({floatingPct}%)
                  </span>
                </span>
              </div>
              <button
                onClick={closePosition}
                className="px-3.5 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg font-bold text-xs shadow-sm transition active:scale-95"
              >
                立即平仓
              </button>
            </div>
          )}

          {/* Chart Window(s) Grid */}
          <div className={`grid gap-1.5 flex-1 p-1 min-h-0 ${
            windowCount === 1 
              ? 'grid-cols-1 grid-rows-1' 
              : windowCount === 2 
              ? 'grid-cols-1 lg:grid-cols-2 lg:grid-rows-1' 
              : windowCount === 3 
              ? 'grid-cols-1 md:grid-cols-3 md:grid-rows-1' 
              : 'grid-cols-1 md:grid-cols-2 md:grid-rows-2'
          }`}>
            {Array.from({ length: windowCount }, (_, i) => renderWindow(i))}
          </div>

          {/* TradingView Bottom Timeline Range Bar (时间范围选择与时钟) */}
          <div className="h-7 bg-white dark:bg-[#0b0f19] border-t border-gray-200 dark:border-white/10 px-3 flex items-center justify-between text-[11px] text-gray-500 dark:text-gray-400 select-none shrink-0 z-10">
            <div className="flex items-center space-x-1 sm:space-x-2">
              {['1天', '5天', '1个月', '3个月', '6个月', '1年', '全部'].map((range) => (
                <button
                  key={range}
                  type="button"
                  onClick={() => {
                    for (let i = 0; i < windowCount; i++) {
                      const chart = tvCharts.current[i];
                      if (chart) {
                        try {
                          chart.timeScale().fitContent();
                        } catch {}
                      }
                    }
                  }}
                  className="px-1.5 py-0.5 rounded hover:bg-gray-100 dark:hover:bg-white/10 hover:text-gray-900 dark:hover:text-white transition font-medium"
                >
                  {range}
                </button>
              ))}
            </div>
            <div className="flex items-center space-x-2 font-mono text-[10px]">
              <Clock className="w-3 h-3 text-gray-400" />
              <span>{new Date().toLocaleTimeString()} (UTC+8)</span>
            </div>
          </div>

          {/* Order notification toasts */}
          {orderErrorMsg && (
            <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 bg-rose-500 text-white px-4 py-2 rounded-xl shadow-2xl text-xs font-bold flex items-center space-x-2 backdrop-blur-md animate-fade-in border border-rose-400">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{orderErrorMsg}</span>
            </div>
          )}

          {saveSuccessMsg && (
            <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 bg-emerald-600 text-white px-4 py-2 rounded-xl shadow-2xl text-xs font-bold flex items-center space-x-2 backdrop-blur-md animate-fade-in border border-emerald-400">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{saveSuccessMsg}</span>
            </div>
          )}

          {/* TradingView Floating Replay Controller Island (回放控制浮岛) */}
          {isReplayActive && (
            <div className={`absolute z-30 ${
              replayBarPosition === 'bottom' 
                ? 'bottom-10 left-1/2 -translate-x-1/2' 
                : 'top-14 left-1/2 -translate-x-1/2'
            } flex items-center space-x-2 bg-white/95 dark:bg-[#0f1422]/95 backdrop-blur-md px-3.5 py-1.5 rounded-2xl border border-gray-200/90 dark:border-white/10 shadow-2xl select-none transition-all duration-200 whitespace-nowrap`}>
              {/* Random Historical Bar (🎲 随机K线盲测训练) */}
              <button
                type="button"
                onClick={handleRandomReplay}
                className="px-2.5 py-1 rounded-xl text-xs font-bold bg-purple-600/10 hover:bg-purple-600/20 text-purple-600 dark:text-purple-400 flex items-center space-x-1 transition active:scale-95 shrink-0"
                title="随机切入历史任意K线起点，开启盲测训练"
              >
                <Shuffle className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
                <span>随机K线</span>
              </button>

              <div className="h-5 w-px bg-gray-200 dark:bg-white/10 shrink-0" />

              {/* Reset */}
              <button
                onClick={() => {
                  setCurrentIndex(50);
                  setPosition(null);
                  setIsPlaying(false);
                }}
                title="重置到起点"
                className="p-1.5 hover:bg-gray-100 dark:hover:bg-white/5 rounded-xl text-gray-700 dark:text-gray-300 transition shrink-0"
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              {/* Big Circular Play / Pause Button */}
              <button
                onClick={() => setIsPlaying(!isPlaying)}
                title={isPlaying ? '暂停' : '自动播放'}
                className={`w-8 h-8 rounded-full font-bold text-xs flex items-center justify-center transition shadow-md active:scale-95 shrink-0 ${
                  isPlaying 
                    ? 'bg-amber-500 text-white hover:bg-amber-600 ring-4 ring-amber-300/40' 
                    : 'bg-purple-600 text-white hover:bg-purple-700 ring-4 ring-purple-500/30'
                }`}
              >
                {isPlaying ? <Pause className="w-3.5 h-3.5 fill-white" /> : <Play className="w-3.5 h-3.5 fill-white ml-0.5" />}
              </button>

              {/* Step Forward (前进一根) */}
              <button
                onClick={stepForward}
                title="前进一根 K 线 (快捷键: 空格或右方向键)"
                className="px-3 py-1 bg-gray-100 hover:bg-gray-200 dark:bg-white/5 dark:hover:bg-white/10 rounded-xl text-xs font-bold text-gray-800 dark:text-gray-100 flex items-center space-x-1.5 transition active:scale-95 shadow-xs whitespace-nowrap shrink-0"
              >
                <span className="whitespace-nowrap">前进一根</span>
                <span className="text-[10px] font-mono px-1 py-0.2 bg-white/80 dark:bg-[#070a13]/80 text-gray-500 dark:text-gray-400 rounded border border-gray-200 dark:border-white/10 shrink-0">Space</span>
                <SkipForward className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400 shrink-0" />
              </button>

              {/* Speed Select */}
              <select
                value={playSpeed}
                onChange={(e) => setPlaySpeed(parseInt(e.target.value))}
                className="text-xs font-semibold px-2 py-1 border border-gray-200 dark:border-white/10 rounded-xl bg-gray-50 dark:bg-[#070a13] text-gray-800 dark:text-gray-200 focus:outline-none cursor-pointer whitespace-nowrap shrink-0"
              >
                <option value={2000}>0.5x 慢速</option>
                <option value={1000}>1.0x 正常</option>
                <option value={500}>2.0x 快速</option>
                <option value={200}>5.0x 极速</option>
              </select>

              {/* Progress Badge */}
              <div className="text-[11px] font-mono text-gray-600 dark:text-gray-300 flex items-center space-x-1.5 px-1 whitespace-nowrap shrink-0">
                <span className="text-purple-600 dark:text-purple-400 font-bold">{currentIndex + 1}</span>
                <span className="text-gray-400">/</span>
                <span className="whitespace-nowrap">{allCandles.length} 根</span>
              </div>

              {/* Jump to latest */}
              <button
                type="button"
                onClick={handleJumpToLatest}
                className="p-1.5 hover:bg-gray-100 dark:hover:bg-white/5 rounded-lg text-gray-500 hover:text-purple-600 dark:hover:text-purple-400 transition shrink-0"
                title="跳转到最新一根K线"
              >
                <FastForward className="w-3.5 h-3.5" />
              </button>

              {/* Position switch toggle button */}
              <button
                type="button"
                onClick={() => setReplayBarPosition(prev => prev === 'bottom' ? 'top' : 'bottom')}
                className="p-1.5 hover:bg-gray-100 dark:hover:bg-white/5 rounded-lg text-gray-400 hover:text-purple-600 dark:hover:text-purple-400 transition shrink-0"
                title={replayBarPosition === 'bottom' ? '切换浮岛到上方' : '切换浮岛到下方'}
              >
                {replayBarPosition === 'bottom' ? (
                  <ArrowUpRight className="w-3.5 h-3.5" />
                ) : (
                  <ArrowDownRight className="w-3.5 h-3.5" />
                )}
              </button>

              {/* Close Replay Island */}
              <button
                type="button"
                onClick={() => setIsReplayActive(false)}
                className="p-1.5 hover:bg-gray-100 dark:hover:bg-white/5 rounded-lg text-gray-400 hover:text-rose-500 transition shrink-0"
                title="关闭回放浮岛 (可在顶部栏点击'回放'重新开启)"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>

        {/* 2.3 RIGHT DOCK: TRADINGVIEW ORDER TICKET & RISK CALCULATOR */}
        {isOrderPanelOpen && (
          <div className="w-80 sm:w-88 bg-gray-50 dark:bg-[#0f1422] border-l border-gray-200 dark:border-white/10 flex flex-col shrink-0 text-xs p-3 space-y-2 z-10 text-gray-800 dark:text-gray-200 overflow-y-auto justify-between">
            <div className="space-y-2">
              <div className="flex items-center justify-between pb-1.5 border-b border-gray-200 dark:border-white/10">
                <div className="flex items-center space-x-1.5 font-bold text-gray-900 dark:text-white">
                  <Sliders className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                  <span>订单配置与风控</span>
                </div>
                <button
                  type="button"
                  onClick={() => setIsOrderPanelOpen(false)}
                  className="p-1 hover:bg-gray-200 dark:hover:bg-white/10 rounded text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
                  title="收起订单面板"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>

              {/* Long / Short Switcher */}
              <div className="flex items-center justify-between gap-2">
                <div className="grid grid-cols-2 p-1 bg-gray-100 dark:bg-[#0b0f19] rounded-lg border border-gray-200 dark:border-white/10 flex-1 text-xs font-semibold">
                  <button
                    type="button"
                    onClick={() => handleSwitchDirection('long')}
                    className={`py-1 rounded-md flex items-center justify-center space-x-1 transition-all ${
                      orderDirection === 'long' 
                        ? 'bg-[#089981] text-white shadow-xs' 
                        : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'
                    }`}
                  >
                    <TrendingUp className="w-3.5 h-3.5" />
                    <span>看涨做多</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSwitchDirection('short')}
                    className={`py-1 rounded-md flex items-center justify-center space-x-1 transition-all ${
                      orderDirection === 'short' 
                        ? 'bg-[#f23645] text-white shadow-xs' 
                        : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'
                    }`}
                  >
                    <TrendingDown className="w-3.5 h-3.5" />
                    <span>看跌做空</span>
                  </button>
                </div>
              </div>

              {/* Visual checkboxes */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="flex items-center space-x-2 text-[11px] text-gray-600 dark:text-gray-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showTvVisuals}
                    onChange={(e) => setShowTvVisuals(e.target.checked)}
                    className="rounded border-gray-300 dark:border-white/10 text-purple-600 focus:ring-purple-500 bg-white dark:bg-[#0b0f19]"
                  />
                  <span>图表显示多空盈亏标尺</span>
                </label>

                {windowCount > 1 && (
                  <label
                    className="flex items-center space-x-1.5 text-[11px] text-gray-600 dark:text-gray-400 cursor-pointer"
                    title="关闭后，主控窗口与联动窗口可各自独立绘制和删除做多/做空标尺，互不干扰"
                  >
                    <input
                      type="checkbox"
                      checked={syncRulerAcrossWindows}
                      onChange={(e) => setSyncRulerAcrossWindows(e.target.checked)}
                      className="rounded border-gray-300 dark:border-white/10 text-purple-600 focus:ring-purple-500 bg-white dark:bg-[#0b0f19]"
                    />
                    <span>多屏联动标尺</span>
                  </label>
                )}
              </div>

              {/* 1. Account Capital & 2. Risk % (2 Columns) */}
              <div className="grid grid-cols-2 gap-2">
                {/* Account Capital */}
                <div className="space-y-1 bg-white dark:bg-[#0b0f19] p-2 rounded-lg border border-gray-200 dark:border-white/10">
                  <div className="flex justify-between items-center text-[11px]">
                    <span className="font-medium text-gray-700 dark:text-gray-300 flex items-center space-x-1">
                      <DollarSign className="w-3 h-3 text-purple-600 dark:text-purple-400" />
                      <span className="truncate">账户资金</span>
                    </span>
                  </div>
                  <div className="flex items-center space-x-1">
                    <span className="text-gray-500 font-bold text-xs">$</span>
                    <input
                      type="number"
                      step="1000"
                      value={accountCapital}
                      onChange={(e) => setAccountCapital(Math.max(100, parseFloat(e.target.value) || 10000))}
                      className="w-full px-1.5 py-0.5 text-xs font-mono font-bold bg-gray-50 dark:bg-[#151c2e] border border-gray-300 dark:border-white/10 rounded text-gray-900 dark:text-white focus:outline-none focus:border-purple-500"
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-0.5 pt-0.5">
                    {[5000, 10000, 50000, 100000].map(amt => (
                      <button
                        key={amt}
                        type="button"
                        onClick={() => setAccountCapital(amt)}
                        className={`py-0.5 rounded text-[10px] font-mono transition text-center ${
                          accountCapital === amt ? 'bg-purple-600 text-white font-bold' : 'bg-gray-100 dark:bg-[#151c2e] text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                        }`}
                      >
                        ${amt >= 1000 ? `${amt / 1000}k` : amt}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Risk % */}
                <div className="space-y-1 bg-white dark:bg-[#0b0f19] p-2 rounded-lg border border-gray-200 dark:border-white/10">
                  <div className="flex justify-between items-center text-[11px]">
                    <span className="font-medium text-amber-500 dark:text-amber-400 flex items-center space-x-1">
                      <Shield className="w-3 h-3" />
                      <span className="truncate">单笔风险比例</span>
                    </span>
                    <span className="text-amber-500 dark:text-amber-400 font-mono font-bold text-[10px]">
                      ${riskAmount.toFixed(0)}
                    </span>
                  </div>
                  <div className="flex items-center space-x-1">
                    <input
                      type="number"
                      step="0.5"
                      min="0.1"
                      max="10"
                      value={riskPercent}
                      onChange={(e) => setRiskPercent(Math.max(0.1, parseFloat(e.target.value) || 1))}
                      className="w-full px-1.5 py-0.5 text-xs font-mono font-bold bg-gray-50 dark:bg-[#151c2e] border border-gray-300 dark:border-white/10 rounded text-gray-900 dark:text-white focus:outline-none focus:border-purple-500"
                    />
                    <span className="text-gray-500 dark:text-gray-400 font-bold text-xs">%</span>
                  </div>
                  <div className="grid grid-cols-4 gap-0.5 pt-0.5">
                    {[0.5, 1.0, 2.0, 3.0].map(pct => (
                      <button
                        key={pct}
                        type="button"
                        onClick={() => setRiskPercent(pct)}
                        className={`py-0.5 rounded text-[10px] font-mono transition text-center ${
                          riskPercent === pct ? 'bg-amber-600 text-white font-bold' : 'bg-gray-100 dark:bg-[#151c2e] text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                        }`}
                      >
                        {pct}%
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* 3. Stop Loss (SL) */}
              <div className="space-y-1 bg-white dark:bg-[#0b0f19] p-2 rounded-lg border border-gray-200 dark:border-white/10">
                <div className="flex justify-between items-center text-[11px]">
                  <span className="font-medium text-rose-500 dark:text-rose-400 flex items-center space-x-1">
                    <Target className="w-3.5 h-3.5" />
                    <span>止损价格</span>
                  </span>
                  <span className="text-gray-500 dark:text-gray-400 font-mono text-[10px]">
                    {formatPips(slDistance, entryPrice)}
                  </span>
                </div>
                <div className="flex items-center space-x-1.5">
                  <input
                    type="number"
                    step="any"
                    value={slPrice}
                    onChange={(e) => {
                      userCustomizedSlTp.current = true;
                      setSlPrice(e.target.value);
                      const newSl = parseFloat(e.target.value);
                      if (!isNaN(newSl) && entryPrice > 0) {
                        const dist = Math.abs(entryPrice - newSl);
                        if (dist > 0) {
                          const newTp = orderDirection === 'long' 
                            ? entryPrice + dist * riskRewardRatio 
                            : entryPrice - dist * riskRewardRatio;
                          setTpPrice(formatPriceNumber(newTp, entryPrice));
                        }
                      }
                    }}
                    placeholder="0.00"
                    className="flex-1 min-w-0 px-2 py-0.5 text-xs font-mono font-bold text-rose-500 dark:text-rose-400 bg-gray-50 dark:bg-[#151c2e] border border-gray-300 dark:border-white/10 rounded focus:outline-none focus:border-rose-500"
                  />
                  <div className="flex items-center space-x-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleQuickSL('bar')}
                      className="px-1.5 py-0.5 bg-gray-100 hover:bg-gray-200 dark:bg-[#151c2e] dark:hover:bg-white/10 text-gray-700 dark:text-gray-300 text-[10px] rounded"
                    >
                      当前K
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickSL('swing5')}
                      className="px-1.5 py-0.5 bg-gray-100 hover:bg-gray-200 dark:bg-[#151c2e] dark:hover:bg-white/10 text-gray-700 dark:text-gray-300 text-[10px] rounded"
                    >
                      前5根
                    </button>
                    <button
                      type="button"
                      onClick={() => handleQuickSL('pips20')}
                      className="px-1.5 py-0.5 bg-gray-100 hover:bg-gray-200 dark:bg-[#151c2e] dark:hover:bg-white/10 text-gray-700 dark:text-gray-300 text-[10px] rounded font-mono"
                    >
                      20点
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        userCustomizedSlTp.current = true;
                        if (horizontalLines.length > 0) {
                          const closest = [...horizontalLines].sort((a, b) => Math.abs(a.price - entryPrice) - Math.abs(b.price - entryPrice))[0];
                          setSlPrice(formatPriceNumber(closest.price, entryPrice));
                        } else if (rectangles.length > 0) {
                          const lastRect = rectangles[rectangles.length - 1];
                          const chosenPrice = orderDirection === 'long' ? lastRect.price2 : lastRect.price1;
                          setSlPrice(formatPriceNumber(chosenPrice, entryPrice));
                        }
                      }}
                      disabled={horizontalLines.length === 0 && rectangles.length === 0}
                      className="px-1.5 py-0.5 bg-purple-600/15 text-purple-600 dark:text-purple-400 hover:bg-purple-600/25 disabled:opacity-30 text-[10px] rounded font-semibold"
                    >
                      画线价格
                    </button>
                  </div>
                </div>
              </div>

              {/* 4. Take Profit (TP) */}
              <div className="space-y-1 bg-white dark:bg-[#0b0f19] p-2 rounded-lg border border-gray-200 dark:border-white/10">
                <div className="flex justify-between items-center text-[11px]">
                  <span className="font-medium text-emerald-500 dark:text-emerald-400 flex items-center space-x-1">
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>止盈价格</span>
                  </span>
                  <span className="text-gray-500 dark:text-gray-400 font-mono text-[10px]">
                    {formatPips(tpDistance, entryPrice)}
                  </span>
                </div>
                <div className="flex items-center space-x-1.5">
                  <input
                    type="number"
                    step="any"
                    value={tpPrice}
                    onChange={(e) => {
                      userCustomizedSlTp.current = true;
                      setTpPrice(e.target.value);
                      const newTp = parseFloat(e.target.value);
                      if (!isNaN(newTp) && entryPrice > 0 && slDistance > 0) {
                        const newTpDist = Math.abs(newTp - entryPrice);
                        setRiskRewardRatio(Math.round((newTpDist / slDistance) * 100) / 100);
                      }
                    }}
                    placeholder="0.00"
                    className="flex-1 min-w-0 px-2 py-0.5 text-xs font-mono font-bold text-emerald-500 dark:text-emerald-400 bg-gray-50 dark:bg-[#151c2e] border border-gray-300 dark:border-white/10 rounded focus:outline-none focus:border-emerald-500"
                  />
                  <div className="flex items-center space-x-1 shrink-0">
                    {[1.0, 1.5, 2.0, 3.0].map(rr => (
                      <button
                        key={rr}
                        type="button"
                        onClick={() => handleApplyRR(rr)}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono transition ${
                          Math.abs(riskRewardRatio - rr) < 0.05 ? 'bg-[#089981] text-white font-bold' : 'bg-gray-100 dark:bg-[#151c2e] text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white'
                        }`}
                      >
                        1:{rr}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => {
                        userCustomizedSlTp.current = true;
                        if (horizontalLines.length > 0) {
                          const closest = [...horizontalLines].sort((a, b) => Math.abs(a.price - entryPrice) - Math.abs(b.price - entryPrice))[0];
                          setTpPrice(formatPriceNumber(closest.price, entryPrice));
                        } else if (rectangles.length > 0) {
                          const lastRect = rectangles[rectangles.length - 1];
                          const chosenPrice = orderDirection === 'long' ? lastRect.price1 : lastRect.price2;
                          setTpPrice(formatPriceNumber(chosenPrice, entryPrice));
                        }
                      }}
                      disabled={horizontalLines.length === 0 && rectangles.length === 0}
                      className="px-1.5 py-0.5 bg-purple-600/15 text-purple-600 dark:text-purple-400 hover:bg-purple-600/25 disabled:opacity-30 text-[10px] rounded font-semibold"
                    >
                      画线价格
                    </button>
                  </div>
                </div>
              </div>

              {/* Metrics Summary Box */}
              <div className="p-2 bg-white dark:bg-[#0b0f19] rounded-lg border border-gray-200 dark:border-white/10 space-y-1.5 text-xs">
                <div className="flex justify-between items-center text-[11px]">
                  <span className="text-gray-600 dark:text-gray-400 font-medium">推荐开仓手数:</span>
                  <div className="flex items-center space-x-1.5">
                    <label className="text-[10px] text-purple-600 dark:text-purple-400 cursor-pointer flex items-center space-x-0.5">
                      <input
                        type="checkbox"
                        checked={autoSizing}
                        onChange={(e) => setAutoSizing(e.target.checked)}
                        className="w-3 h-3 text-purple-600 focus:ring-purple-500 rounded bg-white dark:bg-[#151c2e] border-gray-300 dark:border-white/10"
                      />
                      <span>自动控仓</span>
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      disabled={autoSizing}
                      value={activeLots}
                      onChange={(e) => setLotSize(e.target.value)}
                      className="w-16 px-1.5 py-0.5 text-xs font-mono font-bold bg-gray-50 dark:bg-[#151c2e] border border-gray-300 dark:border-white/10 rounded text-gray-900 dark:text-white text-right"
                    />
                    <span className="text-[10px] text-gray-500">手</span>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-1 pt-1 border-t border-gray-200 dark:border-white/10 text-[11px]">
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500 text-[10px]">预估止损亏损:</span>
                    <span className="font-mono font-bold text-rose-500 dark:text-rose-400">
                      -${projectedLoss.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500 text-[10px]">预估止盈收益:</span>
                    <span className="font-mono font-bold text-emerald-500 dark:text-emerald-400">
                      +${projectedProfit.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500 text-[10px]">设定盈亏比:</span>
                    <span className="font-mono font-bold text-purple-600 dark:text-purple-400">
                      1 : {currentRR.toFixed(2)}
                    </span>
                  </div>
                  <div className="flex justify-between items-center">
                    <span className="text-gray-500 text-[10px]">单笔风险:</span>
                    <span className="font-mono font-bold text-amber-500 dark:text-amber-400">
                      ${riskAmount.toFixed(0)} ({riskPercent}%)
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Bottom Actions: Order Execution Button & Messages */}
            <div className="space-y-1 pt-1">
              {position ? (
                <button
                  type="button"
                  onClick={closePosition}
                  className="w-full py-2 bg-amber-500 hover:bg-amber-600 text-white rounded-lg font-bold text-xs shadow-md transition shrink-0"
                >
                  市价平仓当前持仓
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => openOrder(orderDirection)}
                  className={`w-full py-2 rounded-lg font-bold text-xs text-white shadow-md transition flex items-center justify-center space-x-1.5 active:scale-98 shrink-0 ${
                    orderDirection === 'long'
                      ? 'bg-[#089981] hover:bg-emerald-600'
                      : 'bg-[#f23645] hover:bg-rose-600'
                  }`}
                >
                  {orderDirection === 'long' ? (
                    <>
                      <TrendingUp className="w-4 h-4" />
                      <span>看涨做多下单 (BUY {activeLots}手 | 1:{currentRR.toFixed(1)})</span>
                    </>
                  ) : (
                    <>
                      <TrendingDown className="w-4 h-4" />
                      <span>看跌做空下单 (SELL {activeLots}手 | 1:{currentRR.toFixed(1)})</span>
                    </>
                  )}
                </button>
              )}

              {orderErrorMsg && (
                <div className="text-xs text-rose-500 flex items-center space-x-1 pt-0.5 font-medium shrink-0">
                  <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>{orderErrorMsg}</span>
                </div>
              )}

              {saveSuccessMsg && (
                <div className="text-xs text-emerald-400 flex items-center space-x-1 pt-0.5 font-medium shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{saveSuccessMsg}</span>
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* 3. TRADINGVIEW STRATEGY TESTER BOTTOM DOCK */}
      <div className="border-t border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-[#0f1422] flex flex-col shrink-0 z-10">
        {/* Dock Tab Bar (Height ~38px) */}
        <div className="px-3 py-1.5 bg-gray-50 dark:bg-[#0f1422] flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 dark:border-white/10 text-xs">
          {/* Left Dock Tabs */}
          <div className="flex items-center space-x-3 font-bold">
            <button
              type="button"
              onClick={() => {
                setBottomDockTab('strategy');
                setIsBottomDockOpen(true);
              }}
              className={`flex items-center space-x-1.5 pb-1 border-b-2 transition ${
                bottomDockTab === 'strategy' && isBottomDockOpen
                  ? 'border-purple-600 text-gray-900 dark:text-white'
                  : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
              }`}
            >
              <BarChart2 className="w-3.5 h-3.5 text-purple-600 dark:text-purple-400" />
              <span>回测结果统计与策略报告 (Strategy Tester)</span>
              <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-purple-50 dark:bg-purple-950/50 text-purple-600 dark:text-purple-400 font-mono border border-purple-200 dark:border-purple-800/40">
                {replayTrades.length} 笔
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setBottomDockTab('trading');
                setIsBottomDockOpen(true);
              }}
              className={`flex items-center space-x-1.5 pb-1 border-b-2 transition ${
                bottomDockTab === 'trading' && isBottomDockOpen
                  ? 'border-purple-600 text-gray-900 dark:text-white'
                  : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
              }`}
            >
              <DollarSign className="w-3.5 h-3.5 text-amber-500" />
              <span>模拟交易账户 (Paper Trading)</span>
              {position && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              )}
            </button>
          </div>

          {/* Right Dock Action Buttons & Minimize/Maximize */}
          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={exportTradesCSV}
              disabled={replayTrades.length === 0}
              className={`px-2.5 py-1 rounded text-xs font-semibold flex items-center space-x-1 transition border ${
                replayTrades.length === 0
                  ? 'bg-gray-100 dark:bg-[#0b0f19] border-gray-200 dark:border-white/10 text-gray-400 dark:text-gray-500 cursor-not-allowed'
                  : 'bg-white dark:bg-[#0b0f19] hover:bg-gray-100 dark:hover:bg-white/10 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-white/10'
              }`}
              title="导出当前回测的全部交易记录为 CSV 文件"
            >
              <Download className="w-3 h-3" />
              <span>导出成交 (CSV)</span>
            </button>

            <button
              type="button"
              onClick={saveTradesToJournal}
              disabled={saveLoading || replayTrades.length === 0}
              className={`px-2.5 py-1 rounded text-xs font-semibold flex items-center space-x-1 text-white transition ${
                replayTrades.length === 0
                  ? 'bg-gray-400 dark:bg-gray-700 cursor-not-allowed'
                  : 'bg-purple-600 hover:bg-purple-700'
              }`}
              title="将本次K线回测的所有交易记录归档保存至 TradeZen 交易日记"
            >
              <Save className="w-3 h-3" />
              <span>{saveLoading ? '保存中...' : '保存至交易日记'}</span>
            </button>

            {replayTrades.length > 0 && (
              <button
                type="button"
                onClick={handleResetBacktestSession}
                className="px-2 py-1 rounded text-xs font-semibold text-rose-500 dark:text-rose-400 hover:bg-rose-500/20 border border-rose-500/30 transition flex items-center space-x-1"
                title="清空本次回测成交流水"
              >
                <Trash2 className="w-3 h-3" />
                <span>清空数据</span>
              </button>
            )}

            {/* Collapse / Expand Toggle */}
            <button
              type="button"
              onClick={() => setIsBottomDockOpen(!isBottomDockOpen)}
              className="p-1 hover:bg-gray-200 dark:hover:bg-white/10 rounded text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white transition"
              title={isBottomDockOpen ? '收起底栏' : '展开底栏'}
            >
              {isBottomDockOpen ? <ChevronDown className="w-4 h-4" /> : <ChevronDown className="w-4 h-4 rotate-180" />}
            </button>
          </div>
        </div>

        {/* Dock Content Body */}
        {isBottomDockOpen && (
          <div className="px-3 py-2 bg-white dark:bg-[#0b0f19] max-h-[212px] overflow-y-auto">
            {bottomDockTab === 'strategy' ? (
              <div className="space-y-2">
                {/* Sub-tabs inside Strategy Tester */}
                <div className="border-b border-gray-200 dark:border-white/10 pb-1.5 flex space-x-6 text-xs font-bold">
                  <button
                    type="button"
                    onClick={() => setStatsTab('summary')}
                    className={`pb-1 border-b-2 flex items-center space-x-1.5 transition ${
                      statsTab === 'summary'
                        ? 'border-purple-600 text-purple-600 dark:text-purple-400'
                        : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
                    }`}
                  >
                    <BarChart2 className="w-3.5 h-3.5" />
                    <span>核心绩效指标 (Summary)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatsTab('curve')}
                    className={`pb-1 border-b-2 flex items-center space-x-1.5 transition ${
                      statsTab === 'curve'
                        ? 'border-purple-600 text-purple-600 dark:text-purple-400'
                        : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
                    }`}
                  >
                    <TrendingUp className="w-3.5 h-3.5" />
                    <span>资金权益曲线 (Equity Curve)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatsTab('trades')}
                    className={`pb-1 border-b-2 flex items-center space-x-1.5 transition ${
                      statsTab === 'trades'
                        ? 'border-purple-600 text-purple-600 dark:text-purple-400'
                        : 'border-transparent text-gray-500 hover:text-gray-800 dark:text-gray-400 dark:hover:text-gray-200'
                    }`}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>成交流水明细 ({replayTrades.length})</span>
                  </button>
                </div>

                {/* Tab 1: Summary */}
                {statsTab === 'summary' && (
                  <div className="space-y-2">
                    {/* Primary 6 KPIs */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                      <div className="bg-gray-50 dark:bg-[#0f1422] px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10">
                        <p className="text-[11px] text-gray-500 dark:text-gray-400 font-medium">当前/最终净值</p>
                        <p className={`text-base sm:text-lg font-bold font-mono mt-0.5 leading-tight ${currentEquity >= accountCapital ? 'text-emerald-500 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'}`}>
                          ${currentEquity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </p>
                        <span className="text-[10px] text-gray-500 font-mono">
                          初始: ${accountCapital.toLocaleString()}
                        </span>
                      </div>

                      <div className="bg-gray-50 dark:bg-[#0f1422] px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10">
                        <p className="text-[11px] text-gray-500 dark:text-gray-400 font-medium">累计净利润 (Net Profit)</p>
                        <p className={`text-base sm:text-lg font-bold font-mono mt-0.5 leading-tight ${totalNetProfit >= 0 ? 'text-emerald-500 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'}`}>
                          {totalNetProfit >= 0 ? `+$${totalNetProfit.toFixed(2)}` : `-$${Math.abs(totalNetProfit).toFixed(2)}`}
                        </p>
                        <span className={`text-[10px] font-bold ${totalNetProfit >= 0 ? 'text-emerald-500 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'}`}>
                          {totalNetProfit >= 0 ? '+' : ''}{netProfitPercent}% 收益率
                        </span>
                      </div>

                      <div className="bg-gray-50 dark:bg-[#0f1422] px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10">
                        <p className="text-[11px] text-gray-500 dark:text-gray-400 font-medium">胜率 (Win Rate)</p>
                        <p className="text-base sm:text-lg font-bold font-mono mt-0.5 leading-tight text-gray-900 dark:text-white">
                          {winRate}%
                        </p>
                        <span className="text-[10px] text-gray-500">
                          赢 {winningTrades.length} / 输 {losingTrades.length} / 平 {breakEvenTrades.length}
                        </span>
                      </div>

                      <div className="bg-gray-50 dark:bg-[#0f1422] px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10">
                        <p className="text-[11px] text-gray-500 dark:text-gray-400 font-medium">利润因子 (Profit Factor)</p>
                        <p className="text-base sm:text-lg font-bold font-mono mt-0.5 leading-tight text-purple-600 dark:text-purple-400">
                          {profitFactor}
                        </p>
                        <span className="text-[10px] text-gray-500 font-mono">
                          毛利 ${totalGrossProfit.toFixed(1)} / 毛损 ${totalGrossLoss.toFixed(1)}
                        </span>
                      </div>

                      <div className="bg-gray-50 dark:bg-[#0f1422] px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10">
                        <p className="text-[11px] text-gray-500 dark:text-gray-400 font-medium">最大资金回撤 (Drawdown)</p>
                        <p className="text-base sm:text-lg font-bold font-mono mt-0.5 leading-tight text-rose-500 dark:text-rose-400">
                          -${maxDrawdownAmount.toFixed(2)}
                        </p>
                        <span className="text-[10px] text-gray-500">
                          峰值回撤: -{maxDrawdownPercent.toFixed(1)}%
                        </span>
                      </div>

                      <div className="bg-gray-50 dark:bg-[#0f1422] px-3 py-2 rounded-xl border border-gray-200 dark:border-white/10">
                        <p className="text-[11px] text-gray-500 dark:text-gray-400 font-medium">平均单笔盈亏 (Avg Trade)</p>
                        <p className={`text-base sm:text-lg font-bold font-mono mt-0.5 leading-tight ${parseFloat(avgTradeProfit) >= 0 ? 'text-emerald-500 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'}`}>
                          {parseFloat(avgTradeProfit) >= 0 ? `+$${avgTradeProfit}` : `-$${Math.abs(parseFloat(avgTradeProfit))}`}
                        </p>
                        <span className="text-[10px] text-gray-500 font-mono">
                          总计 {totalTradesCount} 笔已平仓
                        </span>
                      </div>
                    </div>

                    {/* Secondary Metric Grid */}
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                      <div className="bg-gray-100/70 dark:bg-[#0f1422]/70 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-white/10">
                        <p className="text-[10px] text-gray-500 dark:text-gray-400">平均盈亏比 (Avg R:R)</p>
                        <p className="text-sm font-bold font-mono text-purple-600 dark:text-purple-400">1:{avgRR}</p>
                      </div>
                      <div className="bg-gray-100/70 dark:bg-[#0f1422]/70 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-white/10">
                        <p className="text-[10px] text-gray-500 dark:text-gray-400">均胜 / 均亏 (Win/Loss)</p>
                        <p className="text-sm font-bold font-mono text-gray-800 dark:text-gray-200">+${avgWin} / -${avgLoss}</p>
                      </div>
                      <div className="bg-gray-100/70 dark:bg-[#0f1422]/70 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-white/10">
                        <p className="text-[10px] text-gray-500 dark:text-gray-400">最大单笔盈利 (Max Win)</p>
                        <p className="text-sm font-bold font-mono text-emerald-500 dark:text-emerald-400">+${maxWin}</p>
                      </div>
                      <div className="bg-gray-100/70 dark:bg-[#0f1422]/70 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-white/10">
                        <p className="text-[10px] text-gray-500 dark:text-gray-400">最大单笔亏损 (Max Loss)</p>
                        <p className="text-sm font-bold font-mono text-rose-500 dark:text-rose-400">-${maxLoss}</p>
                      </div>
                      <div className="bg-gray-100/70 dark:bg-[#0f1422]/70 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-white/10">
                        <p className="text-[10px] text-gray-500 dark:text-gray-400">最长连胜 / 连亏</p>
                        <p className="text-sm font-bold font-mono text-gray-800 dark:text-gray-200">{maxConsecutiveWins} 胜 / {maxConsecutiveLosses} 亏</p>
                      </div>
                      <div className="bg-gray-100/70 dark:bg-[#0f1422]/70 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-white/10">
                        <p className="text-[10px] text-gray-500 dark:text-gray-400">夏普比率 (Sharpe Ratio)</p>
                        <p className="text-sm font-bold font-mono text-purple-600 dark:text-purple-400">{sharpeRatio}</p>
                      </div>
                    </div>

                    {/* Equity curve mini preview */}
                    <div className="pt-2">
                      <div className="flex items-center justify-between mb-2">
                        <h4 className="text-xs font-bold text-gray-700 dark:text-gray-300">资金曲线趋势速览</h4>
                        <button
                          type="button"
                          onClick={() => setStatsTab('curve')}
                          className="text-xs text-purple-600 dark:text-purple-400 hover:underline flex items-center space-x-0.5"
                        >
                          <span>查看全屏交互资金曲线</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      </div>
                      <ReplayEquityCurve data={equityCurveData} initialCapital={accountCapital} />
                    </div>
                  </div>
                )}

                {/* Tab 2: Curve */}
                {statsTab === 'curve' && (
                  <div className="space-y-4">
                    <ReplayEquityCurve data={equityCurveData} initialCapital={accountCapital} />
                  </div>
                )}

                {/* Tab 3: Trades List */}
                {statsTab === 'trades' && (
                  <div className="space-y-3">
                    <div className="flex items-center space-x-1.5 bg-gray-100 dark:bg-[#0f1422] p-1 rounded-lg border border-gray-200 dark:border-white/10 w-fit">
                      <button
                        type="button"
                        onClick={() => setTradeFilter('all')}
                        className={`px-3 py-1 rounded text-xs font-semibold transition ${
                          tradeFilter === 'all' ? 'bg-purple-600 text-white' : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'
                        }`}
                      >
                        全部交易 ({totalTradesCount})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTradeFilter('win')}
                        className={`px-3 py-1 rounded text-xs font-semibold transition ${
                          tradeFilter === 'win' ? 'bg-[#089981] text-white' : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'
                        }`}
                      >
                        盈利单 ({winningTrades.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setTradeFilter('loss')}
                        className={`px-3 py-1 rounded text-xs font-semibold transition ${
                          tradeFilter === 'loss' ? 'bg-[#f23645] text-white' : 'text-gray-600 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white'
                        }`}
                      >
                        亏损单 ({losingTrades.length})
                      </button>
                    </div>

                    {filteredTrades.length === 0 ? (
                      <div className="text-center py-10 bg-gray-50 dark:bg-[#0f1422] rounded-xl border border-gray-200 dark:border-white/10">
                        <Layers className="w-8 h-8 text-gray-400 dark:text-gray-500 mx-auto mb-2" />
                        <p className="text-xs font-semibold text-gray-700 dark:text-gray-300">当前筛选暂无交易记录</p>
                        <p className="text-[11px] text-gray-500 mt-0.5">在上方图表放置多空标尺并前进K线模拟交易</p>
                      </div>
                    ) : (
                      <div className="border border-gray-200 dark:border-white/10 rounded-xl overflow-hidden bg-white dark:bg-[#0f1422]">
                        <div className="overflow-x-auto max-h-96 no-scrollbar">
                          <table className="min-w-full divide-y divide-gray-200 dark:divide-white/10 text-xs">
                            <thead className="bg-gray-100 dark:bg-[#0b0f19] text-gray-600 dark:text-gray-400 font-semibold sticky top-0 z-10">
                              <tr>
                                <th className="px-3.5 py-2.5 text-left">#</th>
                                <th className="px-3.5 py-2.5 text-left">方向</th>
                                <th className="px-3.5 py-2.5 text-left">品种</th>
                                <th className="px-3.5 py-2.5 text-left">开仓时间</th>
                                <th className="px-3.5 py-2.5 text-left">平仓时间</th>
                                <th className="px-3.5 py-2.5 text-right">手数</th>
                                <th className="px-3.5 py-2.5 text-right">开仓价</th>
                                <th className="px-3.5 py-2.5 text-right">平仓价</th>
                                <th className="px-3.5 py-2.5 text-right">止损 (SL)</th>
                                <th className="px-3.5 py-2.5 text-right">止盈 (TP)</th>
                                <th className="px-3.5 py-2.5 text-center">盈亏比</th>
                                <th className="px-3.5 py-2.5 text-left">离场原因</th>
                                <th className="px-3.5 py-2.5 text-right">单笔净盈亏</th>
                                <th className="px-3.5 py-2.5 text-center">操作</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-gray-200 dark:divide-white/10 bg-white dark:bg-[#0f1422] font-mono">
                              {filteredTrades.map((t) => (
                                <tr 
                                  key={t.id}
                                  onClick={() => setReviewTrade(t)}
                                  className="hover:bg-gray-50 dark:hover:bg-white/5 cursor-pointer transition-colors"
                                >
                                  <td className="px-3.5 py-2 text-gray-500 font-sans">{t.id}</td>
                                  <td className="px-3.5 py-2">
                                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${
                                      t.direction === 'long' ? 'bg-[#089981]/20 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30' : 'bg-[#f23645]/20 text-rose-600 dark:text-rose-400 border border-rose-500/30'
                                    }`}>
                                      {t.direction === 'long' ? 'BUY 多' : 'SELL 空'}
                                    </span>
                                  </td>
                                  <td className="px-3.5 py-2 font-bold font-sans text-gray-900 dark:text-white">{t.symbol}</td>
                                  <td className="px-3.5 py-2 text-gray-500 dark:text-gray-400 text-[11px]">{t.entryTime}</td>
                                  <td className="px-3.5 py-2 text-gray-500 dark:text-gray-400 text-[11px]">{t.exitTime}</td>
                                  <td className="px-3.5 py-2 text-right text-gray-700 dark:text-gray-300">{t.size}</td>
                                  <td className="px-3.5 py-2 text-right text-gray-700 dark:text-gray-300">{t.entryPrice}</td>
                                  <td className="px-3.5 py-2 text-right text-gray-700 dark:text-gray-300">{t.exitPrice}</td>
                                  <td className="px-3.5 py-2 text-right text-rose-500 dark:text-rose-400">{t.stopLoss || '-'}</td>
                                  <td className="px-3.5 py-2 text-right text-emerald-500 dark:text-emerald-400">{t.takeProfit || '-'}</td>
                                  <td className="px-3.5 py-2 text-center text-purple-600 dark:text-purple-400 font-sans">
                                    {t.rrRatio ? `1:${t.rrRatio.toFixed(1)}` : '-'}
                                  </td>
                                  <td className="px-3.5 py-2 font-sans">
                                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                      t.exitReason === 'Take Profit' 
                                        ? 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400' 
                                        : t.exitReason === 'Stop Loss'
                                        ? 'bg-rose-500/20 text-rose-600 dark:text-rose-400'
                                        : 'bg-gray-100 dark:bg-[#0b0f19] text-gray-600 dark:text-gray-400'
                                    }`}>
                                      {t.exitReason === 'Take Profit' ? '止盈触发' : (t.exitReason === 'Stop Loss' ? '止损触发' : '手动平仓')}
                                    </span>
                                  </td>
                                  <td className={`px-3.5 py-2 text-right font-bold ${t.profit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                                    {t.profit >= 0 ? `+$${t.profit.toFixed(2)}` : `-$${Math.abs(t.profit).toFixed(2)}`}
                                    <span className="text-[10px] ml-1 font-normal opacity-75">
                                      ({t.profit >= 0 ? '+' : ''}{t.pnlPercent}%)
                                    </span>
                                  </td>
                                  <td className="px-3.5 py-2 text-center font-sans" onClick={(e) => e.stopPropagation()}>
                                    <button
                                      type="button"
                                      onClick={() => setReviewTrade(t)}
                                      className="px-2 py-0.5 bg-purple-600/15 hover:bg-purple-600/30 text-purple-600 dark:text-purple-400 rounded text-[11px] font-semibold transition"
                                    >
                                      复盘
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            ) : (
              /* Paper Trading Account View */
              <div className="space-y-4">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="bg-gray-50 dark:bg-[#0f1422] p-3 rounded-xl border border-gray-200 dark:border-white/10">
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">账户余额 (Balance)</p>
                    <p className="text-lg font-bold font-mono text-gray-900 dark:text-white mt-1">${currentBalance.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</p>
                  </div>
                  <div className="bg-gray-50 dark:bg-[#0f1422] p-3 rounded-xl border border-gray-200 dark:border-white/10">
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">实时动态净值 (Equity)</p>
                    <p className={`text-lg font-bold font-mono mt-1 ${liveEquity >= accountCapital ? 'text-emerald-500 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'}`}>
                      ${liveEquity.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                    </p>
                  </div>
                  <div className="bg-gray-50 dark:bg-[#0f1422] p-3 rounded-xl border border-gray-200 dark:border-white/10">
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">当前浮动盈亏 (Unrealized PnL)</p>
                    <p className={`text-lg font-bold font-mono mt-1 ${floatingProfit >= 0 ? 'text-emerald-500 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'}`}>
                      {position ? (floatingProfit >= 0 ? `+$${floatingProfit}` : `-$${Math.abs(floatingProfit)}`) : '$0.00'}
                    </p>
                  </div>
                  <div className="bg-gray-50 dark:bg-[#0f1422] p-3 rounded-xl border border-gray-200 dark:border-white/10">
                    <p className="text-[11px] text-gray-500 dark:text-gray-400">已平仓净利润 (Realized PnL)</p>
                    <p className={`text-lg font-bold font-mono mt-1 ${totalNetProfit >= 0 ? 'text-emerald-500 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'}`}>
                      {totalNetProfit >= 0 ? `+$${totalNetProfit.toFixed(2)}` : `-$${Math.abs(totalNetProfit).toFixed(2)}`}
                    </p>
                  </div>
                </div>

                {position ? (
                  <div className="bg-gray-50 dark:bg-[#0f1422] p-4 rounded-xl border border-gray-200 dark:border-white/10 flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center space-x-3">
                      <span className={`px-2.5 py-1 rounded text-xs font-bold text-white ${
                        position.direction === 'long' ? 'bg-[#089981]' : 'bg-[#f23645]'
                      }`}>
                        {position.direction.toUpperCase()} {position.size} 手
                      </span>
                      <span className="font-bold text-gray-900 dark:text-white">{position.symbol}</span>
                      <span className="text-gray-500 dark:text-gray-400 text-xs">开仓: <b className="text-gray-800 dark:text-gray-200">{position.entryPrice}</b></span>
                      <span className="text-gray-500 dark:text-gray-400 text-xs">止损: <b className="text-rose-500 dark:text-rose-400">{position.stopLoss || '-'}</b></span>
                      <span className="text-gray-500 dark:text-gray-400 text-xs">止盈: <b className="text-emerald-500 dark:text-emerald-400">{position.takeProfit || '-'}</b></span>
                      <span className="text-xs font-bold font-mono">
                        浮盈: <b className={floatingProfit >= 0 ? 'text-emerald-500 dark:text-emerald-400' : 'text-rose-500 dark:text-rose-400'}>
                          {floatingProfit >= 0 ? `+$${floatingProfit}` : `-$${Math.abs(floatingProfit)}`} ({floatingPct}%)
                        </b>
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={closePosition}
                      className="px-4 py-1.5 bg-amber-500 hover:bg-amber-600 text-white rounded-lg font-bold text-xs shadow transition"
                    >
                      立即平仓
                    </button>
                  </div>
                ) : (
                  <div className="text-center py-8 bg-gray-50 dark:bg-[#0f1422] rounded-xl border border-gray-200 dark:border-white/10 text-gray-500 dark:text-gray-400 text-xs">
                    当前无活跃持仓。点击上方买卖按钮或使用多空标尺开立模拟头寸。
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* TraderSync 风格单笔交易逐根复盘模态窗 */}
      {reviewTrade && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-xs">
          <div className="bg-white dark:bg-[#0b0f19] rounded-2xl w-full max-w-4xl border border-gray-200 dark:border-white/10 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
            <div className="flex items-center justify-between p-4 border-b border-gray-200 dark:border-white/10 bg-gray-50 dark:bg-[#0f1422]">
              <div className="flex items-center space-x-2">
                <div className="p-1.5 bg-purple-600/15 text-purple-600 dark:text-purple-400 rounded-lg">
                  <Sparkles className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                </div>
                <div>
                  <h3 className="font-bold text-gray-900 dark:text-white text-sm sm:text-base">
                    TraderSync 风格单笔交易逐根动态复盘 #{reviewTrade.id} ({reviewTrade.symbol})
                  </h3>
                  <p className="text-xs text-gray-500 dark:text-gray-400">
                    还原开仓前上下文，动态测算持仓期 MAE/MFE 极值与离场落袋效率
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setReviewTrade(null)}
                className="p-1.5 rounded-lg text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white hover:bg-gray-100 dark:hover:bg-white/10 transition"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto">
              <ErrorBoundary fallbackTitle="单笔交易逐根动态复盘图表加载异常">
                <TradeExecutionChart
                  symbol={reviewTrade.symbol}
                  direction={reviewTrade.direction}
                  entryPrice={reviewTrade.entryPrice}
                  exitPrice={reviewTrade.exitPrice}
                  stopLoss={reviewTrade.stopLoss || undefined}
                  takeProfit={reviewTrade.takeProfit || undefined}
                  entryTime={reviewTrade.entryTime}
                  exitTime={reviewTrade.exitTime}
                  size={reviewTrade.size}
                  profit={reviewTrade.profit}
                  exitReason={reviewTrade.exitReason}
                  height={400}
                />
              </ErrorBoundary>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
