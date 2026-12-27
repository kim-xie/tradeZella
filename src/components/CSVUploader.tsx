import React, { useState, useEffect, useRef } from 'react';
import axios from 'axios';
import Button from './common/Button';
import { SERVER_BASE_URL as API_BASE_URL, getSyncToken } from '../services/api';
import { getEffectiveBrokerTimezone } from './calendar/calendarUtils';
import { useRealtimeTrades } from '../services/realtime';
import { RefreshCw, Upload, CheckCircle2, AlertCircle, AlertTriangle, Download, Database, FileSpreadsheet, FileCode, Radio, Copy, Check, BarChart2, Zap, X, Globe, ShieldAlert, ChevronDown, ChevronUp, HelpCircle, Compass } from 'lucide-react';

export interface UploadSuccessInfo {
  count?: number;
  message?: string;
  platform?: string;
  skippedCount?: number;
}

interface CSVUploaderProps {
  onUploadSuccess: (info?: UploadSuccessInfo) => void;
}

const CSVUploader: React.FC<CSVUploaderProps> = ({ onUploadSuccess }) => {
  const [activeTab, setActiveTab] = useState<'ea' | 'file'>('ea');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const [sourceTimezone, setSourceTimezone] = useState<string>('auto');

  // EA Token state
  const [eaToken, setEaToken] = useState<string>('');
  const [copiedToken, setCopiedToken] = useState<boolean>(false);
  const [copiedUrl, setCopiedUrl] = useState<boolean>(false);
  const [loadingToken, setLoadingToken] = useState<boolean>(false);
  const { isConnected: isRealtimeConnected } = useRealtimeTrades();
  const [showFaqGuide, setShowFaqGuide] = useState<boolean>(false);

  useEffect(() => {
    fetchEAToken();
  }, []);

  const fetchEAToken = async () => {
    try {
      setLoadingToken(true);
      const token = await getSyncToken();
      setEaToken(token);
      return token;
    } catch (err: any) {
      console.warn('Failed to load EA sync token:', err);
      return '';
    } finally {
      setLoadingToken(false);
    }
  };

  const handleDownloadEA = async (type: 'mq5' | 'mq4') => {
    const fileName = type === 'mq5' ? 'TradeZen_Sync_EA.mq5' : 'TradeZen_Sync_EA.mq4';
    try {
      const res = await fetch(`/downloads/${fileName}`);
      if (!res.ok) throw new Error('读取 EA 模板文件失败');
      let text = await res.text();

      // 获取当前最新的 API 地址与 Token
      let targetToken = eaToken;
      if (!targetToken) {
        targetToken = await fetchEAToken();
      }
      const targetUrl = apiEndpointUrl || (typeof window !== 'undefined' ? `${window.location.origin}/api` : 'http://localhost:5000/api');

      // 1. 将 远程服务 API 地址 (InpServerUrl) 自动写入源码默认值
      text = text.replace(
        /input\s+string\s+InpServerUrl\s*=\s*"[^"]*";/,
        `input string InpServerUrl          = "${targetUrl}";`
      );

      // 2. 将 个人专属同步密钥 (InpApiToken) 自动写入源码默认值
      if (targetToken) {
        text = text.replace(
          /input\s+string\s+InpApiToken\s*=\s*"[^"]*";/,
          `input string InpApiToken           = "${targetToken}";`
        );
      }

      // 创建 Blob 触发浏览器下载
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      const blobUrl = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(blobUrl);

      setSuccessMessage(`已下载 ${fileName}！已自动内置您的专属密钥。提示：仅限您本人使用，切勿直接发给他人，以免数据混淆。`);
    } catch (err: any) {
      console.warn('动态注入参数下载失败，回退为直接下载原始文件:', err);
      const link = document.createElement('a');
      link.href = `/downloads/${fileName}`;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setSuccessMessage(`已下载原始 ${fileName}，请在挂载时填入下方个人密钥。`);
    }
  };

  const handleCopyText = (text: string, type: 'token' | 'url') => {
    if (!text) return;
    navigator.clipboard.writeText(text);
    if (type === 'token') {
      setCopiedToken(true);
      setTimeout(() => setCopiedToken(false), 2000);
    } else {
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    }
  };

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    if (event.target.files) {
      setSelectedFile(event.target.files[0]);
      setError(null);
      setSuccessMessage(null);
    }
  };

  const handleUpload = async () => {
    if (!selectedFile) {
      setError('请先选择要上传的报表文件（支持 HTML、XML、Excel、CSV、TSV 格式）。');
      return;
    }

    const formData = new FormData();
    formData.append('file', selectedFile);
    formData.append('timezone', sourceTimezone);
    if (sourceTimezone === 'auto') {
      const effectiveTz = getEffectiveBrokerTimezone();
      formData.append('fallbackTimezone', effectiveTz === 'eet' ? 'broker' : effectiveTz);
    }

    setUploading(true);
    setError(null);
    setSuccessMessage(null);

    try {
      const token = localStorage.getItem('token');
      if (!token) {
        setError('未检测到登录 Token，请先登录。');
        setUploading(false);
        return;
      }

      const response = await axios.post(`${API_BASE_URL}/api/trades/upload`, formData, {
        headers: {
          'Content-Type': 'multipart/form-data',
          Authorization: `Bearer ${token}`,
        },
      });

      const resData = response.data || {};
      const count = resData.count ?? 0;
      const skippedCount = resData.skippedCount ?? 0;
      const platform = resData.platform || '报表';
      const msg = resData.message || (count > 0 ? `成功从 ${platform} 解析导入 ${count} 笔交易！` : '上传成功！');

      setSuccessMessage(msg);
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
      onUploadSuccess({
        count,
        skippedCount,
        message: msg,
        platform,
      });
    } catch (err: any) {
      setError(err.response?.data?.message || '文件上传与解析失败，请检查文件格式。');
    } finally {
      setUploading(false);
    }
  };

  const downloadFile = (content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const downloadSampleMT4HTML = () => {
    const htmlContent = `<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN">
<html>
<head><title>Statement: 108239 - Trader</title></head>
<body>
<table cellspacing=1 cellpadding=2 border=0 width=800>
  <tr bgcolor="#C0C0C0" align="right">
    <th>Ticket</th><th>Open Time</th><th>Type</th><th>Size</th><th>Item</th><th>Price</th><th>S / L</th><th>T / P</th><th>Close Time</th><th>Price</th><th>Commission</th><th>Taxes</th><th>Swap</th><th>Profit</th>
  </tr>
  <tr bgcolor="#FFFFFF" align="right">
    <td>10823901</td><td>2026.11.13 14:20:00</td><td>buy</td><td>0.50</td><td>EURUSD</td><td>1.08500</td><td>1.08200</td><td>1.09100</td><td>2026.11.13 18:35:10</td><td>1.08950</td><td>-3.50</td><td>0.00</td><td>0.00</td><td>225.00</td>
  </tr>
  <tr bgcolor="#FFFFFF" align="right">
    <td>10824055</td><td>2026.11.14 09:15:30</td><td>sell</td><td>1.00</td><td>GBPUSD</td><td>1.26800</td><td>1.27200</td><td>1.26200</td><td>2026.11.14 11:40:00</td><td>1.26420</td><td>-7.00</td><td>0.00</td><td>-1.20</td><td>380.00</td>
  </tr>
  <tr bgcolor="#C0C0C0" align="right">
    <td colspan=12><b>Closed P/L:</b></td><td colspan=2><b>605.00</b></td>
  </tr>
</table>
</body>
</html>`;
    downloadFile(htmlContent, "mt4_statement_sample.htm", "text/html");
  };

  const downloadSampleMT5HTML = () => {
    const htmlContent = `<!DOCTYPE html>
<html>
<head><title>Report: 500123</title></head>
<body>
<div class="header">Positions</div>
<table>
  <tr>
    <th>Time</th><th>Position</th><th>Symbol</th><th>Type</th><th>Volume</th><th>Price</th><th>S / L</th><th>T / P</th><th>Time</th><th>Price</th><th>Commission</th><th>Swap</th><th>Profit</th>
  </tr>
  <tr>
    <td>2026.11.14 03:34:56</td><td>50671100</td><td>NAS100</td><td>sell</td><td>0.10</td><td>27828.9</td><td>28005.0</td><td>0.0</td><td>2026.11.14 06:51:12</td><td>28005.1</td><td>0.00</td><td>0.00</td><td>-17.62</td>
  </tr>
  <tr>
    <td>2026.11.14 03:22:42</td><td>50670977</td><td>XAUUSD</td><td>buy</td><td>1.00</td><td>3880.91</td><td>0.0</td><td>0.0</td><td>2026.11.14 03:35:59</td><td>3882.82</td><td>-5.00</td><td>0.00</td><td>191.00</td>
  </tr>
</table>
</body>
</html>`;
    downloadFile(htmlContent, "mt5_report_sample.html", "text/html");
  };

  const downloadSampleMT5XML = () => {
    const xmlContent = `<?xml version="1.0"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet" xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Worksheet ss:Name="Positions">
  <Table>
   <Row>
    <Cell><Data ss:Type="String">Time</Data></Cell>
    <Cell><Data ss:Type="String">Position</Data></Cell>
    <Cell><Data ss:Type="String">Symbol</Data></Cell>
    <Cell><Data ss:Type="String">Type</Data></Cell>
    <Cell><Data ss:Type="String">Volume</Data></Cell>
    <Cell><Data ss:Type="String">Price</Data></Cell>
    <Cell><Data ss:Type="String">S / L</Data></Cell>
    <Cell><Data ss:Type="String">T / P</Data></Cell>
    <Cell><Data ss:Type="String">Time</Data></Cell>
    <Cell><Data ss:Type="String">Price</Data></Cell>
    <Cell><Data ss:Type="String">Commission</Data></Cell>
    <Cell><Data ss:Type="String">Swap</Data></Cell>
    <Cell><Data ss:Type="String">Profit</Data></Cell>
   </Row>
   <Row>
    <Cell><Data ss:Type="String">2026.11.14 03:34:56</Data></Cell>
    <Cell><Data ss:Type="Number">50671100</Data></Cell>
    <Cell><Data ss:Type="String">NAS100</Data></Cell>
    <Cell><Data ss:Type="String">sell</Data></Cell>
    <Cell><Data ss:Type="Number">0.10</Data></Cell>
    <Cell><Data ss:Type="Number">27828.9</Data></Cell>
    <Cell><Data ss:Type="Number">0.0</Data></Cell>
    <Cell><Data ss:Type="Number">0.0</Data></Cell>
    <Cell><Data ss:Type="String">2026.11.14 06:51:12</Data></Cell>
    <Cell><Data ss:Type="Number">28005.1</Data></Cell>
    <Cell><Data ss:Type="Number">0.00</Data></Cell>
    <Cell><Data ss:Type="Number">0.00</Data></Cell>
    <Cell><Data ss:Type="Number">-17.62</Data></Cell>
   </Row>
  </Table>
 </Worksheet>
</Workbook>`;
    downloadFile(xmlContent, "mt5_report_sample.xml", "application/xml");
  };

  const downloadSampleTradeZenCSV = () => {
    const csvContent = "symbol,direction,size,entryPrice,exitPrice,entryTime,exitTime,manualPnl,stopLoss,takeProfit,notes,tags\n" +
      "EURUSD,long,1.0,1.10250,1.10650,2026-11-10 09:30:00,2026-11-10 15:45:00,400.00,1.09900,1.10800,Trend Breakout,Forex;Trend\n" +
      "XAUUSD,short,0.5,3885.20,3870.50,2026-11-11 14:00:00,2026-11-11 18:20:00,735.00,3895.00,3865.00,Resistance Rejection,Gold";
    downloadFile(csvContent, "tradezen_sample.csv", "text/csv");
  };

  const downloadSampleMT5CSV = () => {
    const csvContent = "Position,Time,Symbol,Type,Volume,Price,S / L,T / P,Time,Price,Commission,Swap,Profit\n" +
      "50671100,2026.11.14 03:34:56,NAS100,sell,0.10,27828.9,0.0,0.0,2026.11.14 06:51:12,28005.1,0.00,0.00,-17.62\n" +
      "50670977,2026.11.14 03:22:42,XAUUSD,buy,1.00,3880.91,0.0,0.0,2026.11.14 03:35:59,3882.82,0.00,0.00,191.00";
    downloadFile(csvContent, "mt5_report_sample.csv", "text/csv");
  };

  const apiEndpointUrl = API_BASE_URL
    ? `${API_BASE_URL}/api`
    : (typeof window !== 'undefined' ? `${window.location.origin}/api` : 'http://localhost:5000/api');

  return (
    <div className="p-5 border-t border-gray-200 dark:border-gray-700 bg-gray-50/50 dark:bg-navy-900/50 rounded-xl mt-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 mb-4 border-b border-gray-200 dark:border-gray-700">
        <div>
          <h2 className="text-base font-semibold text-gray-900 dark:text-white flex items-center space-x-2">
            <Database className="w-5 h-5 text-purple-600" />
            <span>交易与行情同步中心（复盘与统计）</span>
            <span className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/60 ml-1">
              智能防重已开启
            </span>
          </h2>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
            支持 MQL EA 自动实时直推（订单+K线）及全格式离线报表导入
          </p>
        </div>

        {/* Tab 切换 */}
        <div className="flex flex-wrap space-x-1 mt-3 sm:mt-0 bg-gray-200 dark:bg-navy-800 p-1 rounded-lg">
          <button
            onClick={() => { setActiveTab('ea'); setError(null); setSuccessMessage(null); fetchEAToken(); }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center space-x-1.5 ${
              activeTab === 'ea'
                ? 'bg-white dark:bg-navy-700 text-purple-600 dark:text-purple-400 shadow-sm'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900'
            }`}
          >
            <Radio className="w-3.5 h-3.5 text-emerald-500 animate-pulse" />
            <span>MQL EA 自动直推 (订单+K线)</span>
          </button>
          <button
            onClick={() => { setActiveTab('file'); setError(null); setSuccessMessage(null); }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors flex items-center space-x-1.5 ${
              activeTab === 'file'
                ? 'bg-white dark:bg-navy-700 text-purple-600 dark:text-purple-400 shadow-sm'
                : 'text-gray-600 dark:text-gray-400 hover:text-gray-900'
            }`}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>报表文件导入 (全格式)</span>
          </button>
        </div>
      </div>

      {/* Tab 1: MQL EA 自动直推 */}
      {activeTab === 'ea' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-navy-800 p-4 rounded-lg border border-gray-200 dark:border-gray-700">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-gray-200 dark:border-gray-700">
              <div>
                <h3 className="text-sm font-semibold text-gray-900 dark:text-white flex flex-wrap items-center gap-2">
                  <span className="flex items-center space-x-1.5">
                    <Zap className="w-4 h-4 text-amber-500" />
                    <span>TradeZen MQL 同步网桥（EA 直推插件）</span>
                  </span>
                  <span className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                    isRealtimeConnected
                      ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-700'
                      : 'bg-gray-100 dark:bg-navy-700 text-gray-500 dark:text-gray-400 border-gray-200 dark:border-gray-600'
                  }`}>
                    <span className={`w-1.5 h-1.5 rounded-full mr-1.5 ${isRealtimeConnected ? 'bg-emerald-500 animate-ping' : 'bg-gray-400'}`} />
                    {isRealtimeConnected ? '网页实时接收端: 已就绪 (SSE推送到屏)' : '网页实时接收端: 连接中'}
                  </span>
                </h3>
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                  挂载在图表上即可全自动将<b>平仓订单</b>与<b>历史K线数据</b>实时推送到远程服务器，零延迟且无需第三方收费服务。
                </p>
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => handleDownloadEA('mq5')}
                  className="px-3 py-1.5 bg-purple-600 hover:bg-purple-700 active:bg-purple-800 text-white text-xs font-medium rounded-lg flex items-center space-x-1.5 shadow-sm transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>下载 MT5 EA (.mq5)</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleDownloadEA('mq4')}
                  className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 active:bg-indigo-800 text-white text-xs font-medium rounded-lg flex items-center space-x-1.5 shadow-sm transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>下载 MT4 EA (.mq4)</span>
                </button>
              </div>
            </div>

            {/* 专属安全与防混淆提示 */}
            <div className="mt-3.5 p-3 bg-amber-50/90 dark:bg-amber-950/40 rounded-lg border border-amber-200 dark:border-amber-800/60 flex items-start space-x-2.5 text-xs text-amber-800 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 flex-shrink-0 mt-0.5" />
              <div className="space-y-1">
                <div className="font-semibold text-amber-900 dark:text-amber-100 flex items-center gap-1.5">
                  <span>专属密钥安全提示（仅限本人挂载，请勿分享）</span>
                  <span className="text-[10px] px-1.5 py-0.2 rounded bg-amber-200/70 dark:bg-amber-900/80 text-amber-900 dark:text-amber-200 font-bold">重要</span>
                </div>
                <p className="text-[11px] leading-relaxed text-amber-700 dark:text-amber-300">
                  点击下载的 EA 已自动烧录<b>您个人的专属同步密钥</b>。<b>请切勿直接把下载好的 EA 发送给他人使用</b>，否则他人账户里的所有交易订单将直接记入您的 TradeZen 账单，造成胜率与数据混乱。
                </p>
                <p className="text-[11px] text-amber-600 dark:text-amber-400">
                  👥 <b>他人如何使用：</b>让朋友登录他自己的 TradeZen 账号并在其页面点击下载，系统会自动为他生成其个人的专属 EA。
                </p>
              </div>
            </div>

            {/* 参数与密钥卡片 */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-3">
              <div className="bg-gray-50 dark:bg-navy-900/60 p-3 rounded-lg border border-gray-200 dark:border-gray-700">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-gray-700 dark:text-gray-300">
                    1. 远程服务 API 地址 (<code className="text-purple-600">InpServerUrl</code>)
                  </span>
                  <button
                    type="button"
                    onClick={() => handleCopyText(apiEndpointUrl, 'url')}
                    className="text-xs text-purple-600 hover:text-purple-700 flex items-center space-x-1"
                  >
                    {copiedUrl ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedUrl ? '已复制' : '复制'}</span>
                  </button>
                </div>
                <div className="mt-1.5 p-2 bg-white dark:bg-navy-800 rounded font-mono text-xs text-gray-800 dark:text-gray-200 border border-gray-200 dark:border-gray-700 break-all select-all">
                  {apiEndpointUrl}
                </div>
              </div>

              <div className="bg-gray-50 dark:bg-navy-900/60 p-3 rounded-lg border border-gray-200 dark:border-gray-700">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-gray-700 dark:text-gray-300">
                    2. 个人专属同步密钥 (<code className="text-purple-600">InpApiToken</code>)
                    <span className="ml-1.5 text-[10px] text-amber-600 dark:text-amber-400 font-normal">
                      (私密·仅限本人)
                    </span>
                  </span>
                  <div className="flex items-center space-x-2">
                    <button
                      type="button"
                      onClick={fetchEAToken}
                      className="text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                      title="刷新 Token"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${loadingToken ? 'animate-spin' : ''}`} />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleCopyText(eaToken, 'token')}
                      className="text-xs text-purple-600 hover:text-purple-700 flex items-center space-x-1"
                    >
                      {copiedToken ? <Check className="w-3.5 h-3.5 text-green-500" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedToken ? '已复制' : '复制密钥'}</span>
                    </button>
                  </div>
                </div>
                <div className="mt-1.5 p-2 bg-white dark:bg-navy-800 rounded font-mono text-xs text-gray-800 dark:text-gray-200 border border-gray-200 dark:border-gray-700 truncate select-all">
                  {eaToken ? `${eaToken.substring(0, 32)}...` : '正在生成同步密钥...'}
                </div>
              </div>
            </div>

            {/* 4步快速指引 */}
            <div className="mt-4 pt-4 border-t border-gray-200 dark:border-gray-700">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 mb-2.5">
                <span className="text-xs font-semibold text-gray-800 dark:text-gray-200">
                  4 步挂载操作指引（从零起点到自动同步）：
                </span>
                <button
                  type="button"
                  onClick={() => setShowFaqGuide(prev => !prev)}
                  className="text-xs text-purple-600 dark:text-purple-400 hover:text-purple-700 dark:hover:text-purple-300 flex items-center space-x-1 font-medium transition self-start sm:self-auto"
                >
                  <HelpCircle className="w-3.5 h-3.5" />
                  <span>{showFaqGuide ? '收起避坑指南' : '新手避坑指南 (编译/导航/目录常见疑问)'}</span>
                  {showFaqGuide ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2.5 text-[11px]">
                <div className="p-2.5 bg-gray-50 dark:bg-navy-900/40 rounded border border-gray-200 dark:border-gray-700 flex flex-col justify-between">
                  <div>
                    <div className="font-semibold text-purple-600 dark:text-purple-400 flex items-center justify-between">
                      <span>第一步：放置 EA 插件</span>
                      <span className="text-[10px] font-normal px-1 py-0.2 bg-purple-100 dark:bg-purple-900/50 text-purple-700 dark:text-purple-300 rounded">放置与编译</span>
                    </div>
                    <p className="mt-1 text-gray-600 dark:text-gray-400 leading-relaxed">
                      点击上方按钮下载 EA。在 MT5/MT4 顶部点击菜单<b>「文件 (File)」➔「打开数据文件夹 (Open Data Folder)」</b>，依次双击进入 <code className="bg-gray-200 dark:bg-navy-800 px-1 rounded font-mono">MQL5/Experts</code>（MT4 为 <code className="bg-gray-200 dark:bg-navy-800 px-1 rounded font-mono">MQL4/Experts</code>）粘贴放入。随后按键盘 <kbd className="px-1 py-0.5 bg-gray-200 dark:bg-navy-800 rounded font-mono text-[10px]">F4</kbd> 打开编辑器按 <kbd className="px-1 py-0.5 bg-gray-200 dark:bg-navy-800 rounded font-mono text-[10px]">F7</kbd> 编译（或在导航器右键「刷新」自动编译生成可执行文件）。
                    </p>
                  </div>
                </div>

                <div className="p-2.5 bg-gray-50 dark:bg-navy-900/40 rounded border border-gray-200 dark:border-gray-700 flex flex-col justify-between">
                  <div>
                    <div className="font-semibold text-indigo-600 dark:text-indigo-400 flex items-center justify-between">
                      <span>第二步：开启 WebRequest</span>
                      <span className="text-[10px] font-normal px-1 py-0.2 bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 rounded">放行网络</span>
                    </div>
                    <p className="mt-1 text-gray-600 dark:text-gray-400 leading-relaxed">
                      在客户端菜单<b>「工具 (Tools)」➔「选项 (Options)」</b>（快捷键 <kbd className="px-1 py-0.5 bg-gray-200 dark:bg-navy-800 rounded font-mono text-[10px]">Ctrl+O</kbd>）➔ 切换到<b>「EA交易」</b>：勾选<b>“允许算法交易”</b>和<b>“允许 WebRequest 用于所列的 URL”</b>，将上方 API 地址加入列表。
                    </p>
                  </div>
                </div>

                <div className="p-2.5 bg-gray-50 dark:bg-navy-900/40 rounded border border-gray-200 dark:border-gray-700 flex flex-col justify-between">
                  <div>
                    <div className="font-semibold text-emerald-600 dark:text-emerald-400 flex items-center justify-between">
                      <span>第三步：挂载并填入密钥</span>
                      <span className="text-[10px] font-normal px-1 py-0.2 bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 rounded">调出导航</span>
                    </div>
                    <p className="mt-1 text-gray-600 dark:text-gray-400 leading-relaxed">
                      按快捷键 <kbd className="px-1 py-0.5 bg-gray-200 dark:bg-navy-800 rounded font-mono text-[10px]">Ctrl+N</kbd>（或菜单「查看」➔「导航」）打开左侧导航器，右键「专家顾问」点击<b>刷新</b>；将 EA 拖拽到图表中央。下载的 EA <b>已内置您的密钥与地址</b>，确认后直接点确定。
                    </p>
                  </div>
                </div>

                <div className="p-2.5 bg-gray-50 dark:bg-navy-900/40 rounded border border-gray-200 dark:border-gray-700 flex flex-col justify-between">
                  <div>
                    <div className="font-semibold text-amber-600 dark:text-amber-400 flex items-center justify-between">
                      <span>第四步：全自动双向同步</span>
                      <span className="text-[10px] font-normal px-1 py-0.2 bg-amber-100 dark:bg-amber-900/50 text-amber-700 dark:text-amber-300 rounded">状态确认</span>
                    </div>
                    <p className="mt-1 text-gray-600 dark:text-gray-400 leading-relaxed">
                      确保顶部工具栏<b>「算法交易 (Algo Trading)」</b>按钮为绿色三角 ▶️（若为红色方块点击开启）。按 <kbd className="px-1 py-0.5 bg-gray-200 dark:bg-navy-800 rounded font-mono text-[10px]">Ctrl+T</kbd> 打开底部工具箱 ➔ 切换到<b>「专家」</b>日志，即可查看秒级订单与分批 K 线推送！
                    </p>
                  </div>
                </div>
              </div>

              {/* 新手避坑指南展开面板 */}
              {showFaqGuide && (
                <div className="mt-3 p-3.5 bg-purple-50/80 dark:bg-navy-900/90 rounded-xl border border-purple-200 dark:border-purple-800/60 text-xs animate-in fade-in slide-in-from-top-1 duration-200 space-y-2.5">
                  <div className="font-semibold text-purple-900 dark:text-purple-200 flex items-center gap-1.5 border-b border-purple-200/60 dark:border-purple-800/40 pb-2">
                    <Compass className="w-4 h-4 text-purple-600 dark:text-purple-400" />
                    <span>新手常见疑问速查与保姆级排查指引：</span>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px] leading-relaxed">
                    <div className="p-2.5 bg-white dark:bg-navy-800 rounded-lg border border-purple-100 dark:border-purple-900/40">
                      <div className="font-semibold text-purple-700 dark:text-purple-300">
                        Q1: 放入目录后，是不是要先执行编译 (Compile)？
                      </div>
                      <p className="text-gray-600 dark:text-gray-400 mt-1">
                        <b>是的，强烈建议按 F4 ➔ F7 快速编译</b>：因为下载的是 <code className="text-purple-600 font-mono">.mq5</code> 源码。在 MT5 中按键盘 <b>F4</b> 打开 MetaEditor 编辑器，左侧展开 Experts 双击打开刚放进去的文件，按键盘 <b>F7（编写/Compile）</b>，下方提示 <span className="text-emerald-600 font-semibold">0 error(s)</span> 即生成执行程序，回到 MT5 刷新即可看到。
                      </p>
                    </div>

                    <div className="p-2.5 bg-white dark:bg-navy-800 rounded-lg border border-purple-100 dark:border-purple-900/40">
                      <div className="font-semibold text-indigo-700 dark:text-indigo-300">
                        Q2: 界面左侧找不到“导航”窗口怎么办？
                      </div>
                      <p className="text-gray-600 dark:text-gray-400 mt-1">
                        在 MT5 界面直接按键盘快捷键 <b>Ctrl + N</b>（或点击顶部菜单栏<b>「查看 (View)」➔「导航 (Navigator)」</b>），即可立刻调出左侧导航器。找到「专家顾问 (Expert Advisors)」，右键点击<b>「刷新」</b>即可列出刚编译的 EA。
                      </p>
                    </div>

                    <div className="p-2.5 bg-white dark:bg-navy-800 rounded-lg border border-purple-100 dark:border-purple-900/40">
                      <div className="font-semibold text-emerald-700 dark:text-emerald-300">
                        Q3: 怎么确认 EA 已经在正常运行并开始同步？
                      </div>
                      <p className="text-gray-600 dark:text-gray-400 mt-1">
                        ① 图表右上角会显示 <code className="text-emerald-600 font-mono">TradeZen_Sync_EA</code> 名称且小图标为蓝绿色；② 顶部工具栏中央的「算法交易」按钮保持开启（绿色三角 ▶️）；③ 按 <b>Ctrl + T</b> 打开底部工具箱，在「专家 (Experts)」日志页能看到直推成功的打印。
                      </p>
                    </div>

                    <div className="p-2.5 bg-white dark:bg-navy-800 rounded-lg border border-purple-100 dark:border-purple-900/40">
                      <div className="font-semibold text-amber-700 dark:text-amber-300">
                        Q4: 专家日志提示「4060 错误」或「WebRequest 被禁止」？
                      </div>
                      <p className="text-gray-600 dark:text-gray-400 mt-1">
                        说明 MT5 缺少网络白名单授权。请按快捷键 <b>Ctrl + O</b> 打开选项 ➔ 切换到「EA交易」➔ 务必勾选「允许 WebRequest 用于所列的 URL」，将上方完整的 API 地址（或主域名）添加到列表中并保存即可。
                      </p>
                    </div>
                  </div>
                </div>
              )}

              {/* 订单范围与K线自定义范围与实时流同步说明 */}
              <div className="mt-3 p-3 bg-purple-50/60 dark:bg-purple-950/30 rounded-lg border border-purple-200/70 dark:border-purple-800/50 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
                <div className="flex items-start space-x-2">
                  <BarChart2 className="w-4 h-4 text-purple-600 dark:text-purple-400 flex-shrink-0 mt-0.5" />
                  <div>
                    <span className="font-semibold text-purple-900 dark:text-purple-200">
                      支持实时增量同步控制开关与灵活历史范围：
                    </span>
                    <p className="text-gray-600 dark:text-gray-400 text-[11px] mt-0.5">
                      • <b>口径完全统一</b>：EA 实时同步与 MT5 HTML 报表导入已统一为<b>「完整已平仓持仓 (Position)」</b>维度（含双向手续费、费用与库存费，自动按 Position ID 去重不重复）。<br />
                      • <b>实时增量订单同步开关</b>：参数 <code className="text-purple-700 dark:text-purple-300 font-mono">InpLiveOrderSync</code> 默认开启（<code className="text-emerald-600 font-semibold">true</code>），历史单同步后只要有新平仓将毫秒级自动推送；<b>若不需要实时同步，只需在 EA 输入参数中将其设为 false 即可预防自动同步</b>。<br />
                      • <b>订单历史范围</b>：在 EA 中配置 <code className="text-purple-700 dark:text-purple-300 font-mono">InpOrderSyncMode</code>，支持「全部历史（默认，与HTML报表一致）」、「本月」、「本周」、「今年」或指定天数。<br />
                      • <b>K线实时增量流开关</b>：同样配备 <code className="text-purple-700 dark:text-purple-300 font-mono">InpLiveCandleSync</code> 开关（默认 true），历史K线同步完后自动保持每 15 秒/新K线增量推送，也可随时关闭。
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Tab 2: 报表文件全格式导入 */}
      {activeTab === 'file' && (
        <div className="space-y-4">
          {/* 报表时区转换配置 */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-3 bg-white dark:bg-navy-800 rounded-lg border border-gray-200 dark:border-gray-700 text-xs">
            <div className="flex items-center space-x-2">
              <Globe className="w-4 h-4 text-purple-600 dark:text-purple-400 flex-shrink-0" />
              <div>
                <span className="font-semibold text-gray-800 dark:text-gray-200">
                  报表来源时区转换：
                </span>
                <span className="text-gray-500 dark:text-gray-400 ml-1">
                  (导入后将自动转换为上海/北京时间 UTC+8)
                </span>
              </div>
            </div>
            <select
              value={sourceTimezone}
              onChange={(e) => setSourceTimezone(e.target.value)}
              className="px-2.5 py-1.5 bg-gray-50 dark:bg-navy-900 border border-gray-300 dark:border-gray-600 rounded-md text-xs text-gray-800 dark:text-gray-200 focus:outline-none focus:ring-1 focus:ring-purple-500 font-medium"
            >
              <option value="auto">自动识别 (优先识别文件/表头时区 + 联动EA券商时区) - 推荐</option>
              <option value="broker">券商服务器时区 (EET/EEST 美式夏令时: 冬+6h/夏+5h)</option>
              <option value="utc">UTC+0 零时区 (+8h 换算为北京时间)</option>
              <option value="utc3">UTC+3 固定时区 (+5h 换算为北京时间)</option>
              <option value="utc2">UTC+2 固定时区 (+6h 换算为北京时间)</option>
              <option value="est">美东时间 (EST/EDT: 冬+13h/夏+12h 换算为北京时间)</option>
              <option value="shanghai">原报表已是北京时间 (无需转换)</option>
            </select>
          </div>

          <div className="flex flex-col sm:flex-row items-center space-y-3 sm:space-y-0 sm:space-x-4">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.htm,.html,.xml,.xlsx,.xls,.tsv,.txt"
              onChange={handleFileChange}
              className="block w-full text-sm text-gray-900 dark:text-gray-300
                         file:mr-4 file:py-2 file:px-4
                         file:rounded-md file:border-0
                         file:text-sm file:font-semibold
                         file:bg-purple-50 file:text-purple-700
                         dark:file:bg-purple-900/40 dark:file:text-purple-300
                         hover:file:bg-purple-100 dark:hover:file:bg-purple-900/60 cursor-pointer"
            />
            <Button
              onClick={handleUpload}
              disabled={uploading || !selectedFile}
              variant="gradient"
              className="w-full sm:w-auto text-xs py-2 px-5 whitespace-nowrap"
            >
              {uploading ? '正在解析导入...' : '开始导入报表'}
            </Button>
          </div>

          <div className="flex flex-col space-y-2.5 text-xs text-gray-500 dark:text-gray-400 pt-2 border-t border-gray-200 dark:border-gray-700">
            <div>
              <span className="font-semibold text-gray-800 dark:text-gray-200 block mb-1">
                支持上传的报表格式（自动智能识别与解析）：
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-2 text-[11px]">
                <div className="p-2 bg-white dark:bg-navy-800 rounded border border-gray-200 dark:border-gray-700">
                  <div className="font-medium text-purple-600 dark:text-purple-400 flex items-center space-x-1">
                    <FileCode className="w-3.5 h-3.5" />
                    <span>MT4 报表</span>
                  </div>
                  <p className="mt-0.5 text-gray-500 dark:text-gray-400">
                    HTML 户口结单、HTML 详细报告、导出的 CSV/TSV
                  </p>
                </div>
                <div className="p-2 bg-white dark:bg-navy-800 rounded border border-gray-200 dark:border-gray-700">
                  <div className="font-medium text-indigo-600 dark:text-indigo-400 flex items-center space-x-1">
                    <FileCode className="w-3.5 h-3.5" />
                    <span>MT5 HTML 报告</span>
                  </div>
                  <p className="mt-0.5 text-gray-500 dark:text-gray-400">
                    MT5 右键导出的 HTML Web 网页报告
                  </p>
                </div>
                <div className="p-2 bg-white dark:bg-navy-800 rounded border border-gray-200 dark:border-gray-700">
                  <div className="font-medium text-emerald-600 dark:text-emerald-400 flex items-center space-x-1">
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>MT5 XML / Excel</span>
                  </div>
                  <p className="mt-0.5 text-gray-500 dark:text-gray-400">
                    XML (MS Office Excel 2003 XML / SpreadsheetML)、.xlsx、.xls
                  </p>
                </div>
                <div className="p-2 bg-white dark:bg-navy-800 rounded border border-gray-200 dark:border-gray-700">
                  <div className="font-medium text-amber-600 dark:text-amber-400 flex items-center space-x-1">
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>CSV / TSV 数据</span>
                  </div>
                  <p className="mt-0.5 text-gray-500 dark:text-gray-400">
                    TradeZen 标准 CSV、券商 CSV、终端表格复制保存的数据
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="text-gray-400">下载示例报表文件:</span>
              <button
                type="button"
                onClick={downloadSampleMT5HTML}
                className="text-indigo-600 dark:text-indigo-400 hover:underline flex items-center space-x-1 bg-indigo-50 dark:bg-indigo-950/40 px-2 py-0.5 rounded border border-indigo-200 dark:border-indigo-800"
              >
                <Download className="w-3 h-3" />
                <span>MT5 HTML</span>
              </button>
              <button
                type="button"
                onClick={downloadSampleMT5XML}
                className="text-emerald-600 dark:text-emerald-400 hover:underline flex items-center space-x-1 bg-emerald-50 dark:bg-emerald-950/40 px-2 py-0.5 rounded border border-emerald-200 dark:border-emerald-800"
              >
                <Download className="w-3 h-3" />
                <span>MT5 XML</span>
              </button>
              <button
                type="button"
                onClick={downloadSampleMT4HTML}
                className="text-purple-600 dark:text-purple-400 hover:underline flex items-center space-x-1 bg-purple-50 dark:bg-purple-950/40 px-2 py-0.5 rounded border border-purple-200 dark:border-purple-800"
              >
                <Download className="w-3 h-3" />
                <span>MT4 HTML</span>
              </button>
              <button
                type="button"
                onClick={downloadSampleMT5CSV}
                className="text-gray-600 dark:text-gray-400 hover:underline flex items-center space-x-1 bg-gray-100 dark:bg-navy-800 px-2 py-0.5 rounded border border-gray-300 dark:border-gray-700"
              >
                <Download className="w-3 h-3" />
                <span>MT5 CSV</span>
              </button>
              <button
                type="button"
                onClick={downloadSampleTradeZenCSV}
                className="text-gray-600 dark:text-gray-400 hover:underline flex items-center space-x-1 bg-gray-100 dark:bg-navy-800 px-2 py-0.5 rounded border border-gray-300 dark:border-gray-700"
              >
                <Download className="w-3 h-3" />
                <span>TradeZen 标准</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 提示信息 */}
      {error && (
        <div className="mt-3 p-3 bg-red-50 dark:bg-red-900/30 border border-red-200 dark:border-red-800 rounded-lg flex items-center space-x-2 text-xs text-red-700 dark:text-red-300">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {successMessage && (
        <div className="mt-3 p-3 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300 dark:border-emerald-700/60 rounded-lg flex items-center justify-between text-xs text-emerald-800 dark:text-emerald-200 shadow-xs animate-in fade-in">
          <div className="flex items-center space-x-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 flex-shrink-0" />
            <span className="font-medium">{successMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setSuccessMessage(null)}
            className="text-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-200 p-0.5 ml-2 cursor-pointer"
            title="关闭提示"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};

export default CSVUploader;
